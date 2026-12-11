import { AsyncLocalStorage } from "node:async_hooks";
import { groqGenerate, GroqUsage } from "@/lib/groq";

type GroqOptions = Parameters<typeof groqGenerate>[1];

export interface GroqOpRecord {
    operation: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    /** true until lib/groq.ts exposes real usage — chars/4 heuristic, hidden reasoning tokens NOT counted */
    tokensAreEstimated: boolean;
    candidatesIn: number;
    candidatesOut: number;
    durationMs: number;
    ok: boolean;
    error?: string;
    truncated?: boolean;
}

export interface SearchMetrics {
    ops: GroqOpRecord[];
    duplicatesRemoved: number;
    rejectedByValidation: number;
    enrichmentFailures: number;
    skippedEnrichmentKnown: number;
    returned: number;
}

const store = new AsyncLocalStorage<SearchMetrics>();
const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export function bumpMetric(key: Exclude<keyof SearchMetrics, "ops">, n = 1) {
    const m = store.getStore();
    if (m && n) m[key] += n;
}
export function setReturned(n: number) {
    const m = store.getStore();
    if (m) m.returned = n;
}

export async function trackedGroq(
    operation: string,
    prompt: string,
    options: GroqOptions,
    candidatesIn = 0,
): Promise<{ raw: string; record: GroqOpRecord }> {
    const record: GroqOpRecord = {
        operation, promptTokens: estimateTokens(prompt), completionTokens: 0, totalTokens: 0,
        tokensAreEstimated: true, candidatesIn, candidatesOut: 0, durationMs: 0, ok: false,
    };
    store.getStore()?.ops.push(record);
    const t0 = Date.now();
    const got: { usage?: GroqUsage } = {}; // holder object so TS doesn't narrow the closure assignment away
    try {
        const raw = await groqGenerate(prompt, { ...options, onUsage: (u) => { got.usage = u; } });
        if (got.usage) {
            record.promptTokens = got.usage.promptTokens;
            record.completionTokens = got.usage.completionTokens;
            record.tokensAreEstimated = false;
            record.truncated = got.usage.finishReason === "length";
        } else {
            record.completionTokens = estimateTokens(raw);
        }
        record.ok = true;
        return { raw, record };
    } catch (e) {
        record.error = (e instanceof Error ? e.message : String(e)).slice(0, 200);
        throw e;
    } finally {
        record.durationMs = Date.now() - t0;
        record.totalTokens = record.promptTokens + record.completionTokens;
    }
}

/** Server-side logging only — nothing here is added to the API response. */
export async function runSearchWithMetrics<T>(fn: () => Promise<T>): Promise<T> {
    const metrics: SearchMetrics = {
        ops: [], duplicatesRemoved: 0, rejectedByValidation: 0,
        enrichmentFailures: 0, skippedEnrichmentKnown: 0, returned: 0,
    };
    const t0 = Date.now();
    return store.run(metrics, async () => {
        try {
            return await fn();
        } finally {
            const total = metrics.ops.reduce((s, o) => s + o.totalTokens, 0);
            console.info("[search-metrics]", JSON.stringify({
                durationMs: Date.now() - t0,
                groqCalls: metrics.ops.length,
                totalTokens: total,
                tokensAreEstimated: metrics.ops.some((o) => o.tokensAreEstimated),
                tokensPerReturnedCandidate: metrics.returned ? Math.round(total / metrics.returned) : null,
                returned: metrics.returned,
                duplicatesRemoved: metrics.duplicatesRemoved,
                rejectedByValidation: metrics.rejectedByValidation,
                enrichmentFailures: metrics.enrichmentFailures,
                skippedEnrichmentKnown: metrics.skippedEnrichmentKnown,
                ops: metrics.ops,
            }));
        }
    });
}

export function salvageCandidates(raw: string): Array<Record<string, any>> {
    const key = raw.indexOf('"candidates"');
    if (key === -1) return [];
    const start = raw.indexOf("[", key);
    if (start === -1) return [];
    const out: Array<Record<string, any>> = [];
    let depth = 0, objStart = -1, inStr = false, esc = false;
    for (let i = start + 1; i < raw.length; i++) {
        const ch = raw[i];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === "\\") esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === "{") { if (depth++ === 0) objStart = i; }
        else if (ch === "}") {
            if (--depth === 0 && objStart !== -1) {
                try { out.push(JSON.parse(raw.slice(objStart, i + 1))); } catch { /* skip bad object */ }
                objStart = -1;
            }
        }
    }
    return out;
}
// Emoji, pictographs, flags, keycaps, skin tones, ZWJ and variation selectors.
const EMOJI_RE =
    /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u20E3\uFE0E\uFE0F\u200D]/gu;

// Other invisible / decorative characters that sneak into display names.
const JUNK_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

/**
 * "Mayank Gupta 🪿" -> "Mayank Gupta"
 * Returns "" when nothing name-like is left (caller should fall back).
 */
export function cleanPersonName(name?: string | null): string {
    if (!name) return "";
    return name
        .normalize("NFC")
        .replace(EMOJI_RE, " ")
        .replace(JUNK_RE, "")
        .replace(/\s+/g, " ")
        .replace(/^[\s|\-–—·•,:;_*~]+|[\s|\-–—·•,:;_*~]+$/g, "") // dangling separators
        .trim();
}
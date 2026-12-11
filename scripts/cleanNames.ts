import { db } from "@/lib/db";
import { cleanPersonName } from "@/lib/normalizer/cleanName";

async function main() {
  const rows = await db.candidate.findMany({ select: { id: true, fullName: true } });
  let fixed = 0;
  for (const r of rows) {
    const clean = cleanPersonName(r.fullName);
    if (clean && clean !== r.fullName) {
      await db.candidate.update({ where: { id: r.id }, data: { fullName: clean } });
      fixed++;
    }
  }
  console.log(`Cleaned ${fixed} of ${rows.length} names`);
}
main().finally(() => db.$disconnect());
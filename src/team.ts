// Shared by the desktop planner and the host. Do not infer roles from private bot files.
export type Specialist = { id: string; displayName: string; specialty?: string };
export type TeamPlan = {
  id: string; owner: string; ownerName: string;
  assignments: { bot: string; name: string; text: string }[];
};
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().trim();
export function matches(text: string, specialist: Specialist) {
  const query = normalize(text);
  const tags = new Set(normalize(specialist.specialty ?? '').split(/[,、;\n]/u).map(t => t.trim()).filter(Boolean));
  return [...tags].filter(t => query.includes(t));
}
export function suggest(texts: string[], available: Specialist[]) {
  const candidates = texts.map(text => available.map(bot => ({ bot: bot.id, score: matches(text, bot).length }))
    .filter(c => c.score).sort((a, b) => b.score - a.score));
  const result = texts.map(() => '');
  const used = new Set<string>();
  // Prefer a unique, stronger match. Ties and missing matches need a human decision.
  const order = candidates.map((_, i) => i).sort((a, b) => (candidates[b][0]?.score ?? 0) - (candidates[a][0]?.score ?? 0));
  for (const i of order) {
    const [first, next] = candidates[i].filter(c => !used.has(c.bot));
    if (!first || first.score === next?.score) continue;
    used.add(first.bot);
    result[i] = first.bot;
  }
  return result;
}

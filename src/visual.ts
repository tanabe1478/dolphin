import { z } from 'zod';

export const visualInstructions = `For trends, composition, sequential processes, timelines or searchable sortable tables, prefer one dolphin-viz fenced block after a short summary. Body is strict JSON, not code: {"title":"Overview","views":[{"type":"line","title":"Trend","unit":"kg","items":[["Jan",2],["Feb",3]]}]}. Use 1–6 views as tabs. line: 2–60 [label,number] pairs. donut: 1–8 nonnegative pairs with positive sum. Optional unit for charts only. flow or timeline: items are 1–20 [step or date,description] string pairs. table: columns string array (1–8), rows of equal width (1–100 rows, string or number cells); no items. Each view needs a title. Use only these fields. Label illustrative data explicitly; never invent observations. Use libre-ui or libre-md instead for calculators.`;

const title = z.string().trim().min(1).max(100);
const number = z.number().min(-1e15).max(1e15);
const point = z.tuple([title, number]);
const chart = { title, unit: z.string().max(20).optional() };
const steps = z.array(z.tuple([title, z.string().trim().min(1).max(800)])).min(1).max(20);
const view = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('line'), ...chart, items: z.array(point).min(2).max(60) }),
  z.strictObject({ type: z.literal('donut'), ...chart, items: z.array(point).min(1).max(8) })
    .refine(v => v.items.every(([, n]) => n >= 0) && v.items.some(([, n]) => n > 0)),
  z.strictObject({ type: z.literal('flow'), title, items: steps }),
  z.strictObject({ type: z.literal('timeline'), title, items: steps }),
  z.strictObject({ type: z.literal('table'), title, columns: z.array(title).min(1).max(8),
    rows: z.array(z.array(z.union([z.string().max(500), number])).min(1).max(8)).min(1).max(100) })
    .refine(v => v.rows.every(row => row.length === v.columns.length)),
]);
const schema = z.strictObject({ title, views: z.array(view).min(1).max(6) });
export type Visual = z.infer<typeof schema>;
export type View = Visual['views'][number];

export function readVisual(source: string): Visual | undefined {
  if (source.length > 32000 || !source.startsWith('```dolphin-viz')) return;
  const match = /^```dolphin-viz[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/.exec(source);
  if (!match) return;
  try {
    const data: unknown = JSON.parse(match[1]);
    // Do not traverse unbounded arrays before checking the outer limits.
    if (!data || typeof data !== 'object' || !('views' in data) || !Array.isArray(data.views) || data.views.length > 6) return;
    return schema.safeParse(data).data;
  } catch { return; }
}

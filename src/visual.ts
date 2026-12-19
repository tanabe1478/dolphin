import { z } from 'zod';

export const visualInstructions = `For trends, composition, sequential processes, timelines or searchable sortable tables, prefer one dolphin-viz fenced block after a short summary. Body is strict JSON, not code: {"title":"Overview","views":[{"type":"line","title":"Trend","unit":"kg","items":[["Jan",2],["Feb",3]]}]}. Use 1–6 views as tabs. line: 2–60 [label,number] pairs. donut: 1–8 nonnegative pairs with positive sum. Optional unit only for line and donut. flow or timeline: items are 1–20 [step or date,description] string pairs. table: columns string array (1–8), rows of equal width (1–100 rows, string or number cells); no items. Also prefer dolphin-viz for these views:
radar: max positive number and items 3–10 [label,value] from 0 to max. scatter: x and y axis titles, items 1–80 [label,xNumber,yNumber]. heatmap: columns and labels (row names), values rectangular numeric matrix up to 12x12. gantt: items 1–20 [task,startDate,endDate] inclusive YYYY-MM-DD.
flowchart (branches), architecture (system dependencies) or mindmap (tree): nodes 2–16 [unique short name,description], edges 1–24 [sourceName,targetName,relation] with exact names; order nodes for reading. For mindmap first node is root, one incoming edge per other node, no cycles. For editable checklists and schedules use type planner, items 1–20 [task,date] string pairs; date YYYY-MM-DD or empty. Edits, drag order and preview are temporary, never sent to tools or chat. Never request secrets or approvals. Optional top-level theme (ocean, forest, sunset, violet) and icon (chart, calendar, layers, compass, list, idea) apply to the whole card. Each view needs a title. Use only these fields. Label illustrative data explicitly; never invent observations. Use libre-ui or libre-md instead for calculators.`;

const title = z.string().trim().min(1).max(100);
const number = z.number().min(-1e15).max(1e15);
const point = z.tuple([title, number]);
const chart = { title, unit: z.string().max(20).optional() };
const steps = z.array(z.tuple([title, z.string().trim().min(1).max(800)])).min(1).max(20);
const date = z.iso.date();
const graph = z.strictObject({ type: z.enum(['flowchart','architecture','mindmap']), title,
  nodes: z.array(z.tuple([title, z.string().max(500)])).min(2).max(16),
  edges: z.array(z.tuple([title, title, title])).min(1).max(24),
}).refine(({ nodes, edges, type }) => {
  const names = new Set(nodes.map(([name]) => name));
  if (names.size !== nodes.length || edges.some(([a,b]) => a === b || !names.has(a) || !names.has(b))) return false;
  if (type !== 'mindmap') return true;
  if (nodes.length > 16 || edges.length !== nodes.length - 1 || !nodes.length) return false;
  const seen = new Set([nodes[0][0]]);
  for (let pass = 0; pass < nodes.length; pass++) {
    // Allow edges in arbitrary order; reaching all nodes with n-1 edges guarantees a tree.
    for (const [from,to] of edges) if (seen.has(from)) seen.add(to);
  }
  return seen.size === names.size;
});
const view = z.discriminatedUnion('type', [
  graph,
  z.strictObject({ type: z.literal('planner'), title, items: z.array(z.tuple([
    title.regex(/^[^\r\n]+$/), z.union([date.refine(d => !d.startsWith('0000')), z.literal('')]),
  ])).min(1).max(20) }),
  z.strictObject({ type: z.literal('radar'), title, max: number.positive(), items: z.array(point).min(3).max(10) })
    .refine(v => v.items.every(([,n]) => n >= 0 && n <= v.max)),
  z.strictObject({ type: z.literal('scatter'), title, x: title, y: title, items: z.array(z.tuple([title,number,number])).min(1).max(80) }),
  z.strictObject({ type: z.literal('heatmap'), title, columns: z.array(title).min(1).max(12), labels: z.array(title).min(1).max(12),
    values: z.array(z.array(number).min(1).max(12)).min(1).max(12) })
    .refine(v => v.values.length === v.labels.length && v.values.every(row => row.length === v.columns.length)),
  z.strictObject({ type: z.literal('gantt'), title, items: z.array(z.tuple([title,date,date])).min(1).max(20) })
    .refine(v => v.items.every(([,start,end]) => start <= end)),
  z.strictObject({ type: z.literal('line'), ...chart, items: z.array(point).min(2).max(60) }),
  z.strictObject({ type: z.literal('donut'), ...chart, items: z.array(point).min(1).max(8) })
    .refine(v => v.items.every(([, n]) => n >= 0) && v.items.some(([, n]) => n > 0)),
  z.strictObject({ type: z.literal('flow'), title, items: steps }),
  z.strictObject({ type: z.literal('timeline'), title, items: steps }),
  z.strictObject({ type: z.literal('table'), title, columns: z.array(title).min(1).max(8),
    rows: z.array(z.array(z.union([z.string().max(500), number])).min(1).max(8)).min(1).max(100) })
    .refine(v => v.rows.every(row => row.length === v.columns.length)),
]);
const schema = z.strictObject({ title,
  theme: z.enum(['ocean','forest','sunset','violet']).optional(),
  icon: z.enum(['chart','calendar','layers','compass','list','idea']).optional(),
  views: z.array(view).min(1).max(6) });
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

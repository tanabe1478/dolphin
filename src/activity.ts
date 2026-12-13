import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { InboxDoc, LiveDoc, type ConversationId, type Harness } from '@earendil-works/pi-durable';

export type Operation = {
  id: string; name: string; server?: string; input: string; result?: string;
  state: 'running' | 'ok' | 'error' | 'unknown'; ms?: number;
};
export type Line = { id: string; at?: number; role: 'user' | 'assistant' | 'event' | 'tools'; text: string; calls?: Operation[]; job?: string; batch?: number };
const object = (x: unknown) => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {};
const symbol = (x: unknown) => typeof x === 'string' && /^[\w.:-]{1,100}$/.test(x) ? x : undefined;

// Do not forward tool bodies, reasoning, credentials, or arbitrary error strings to the renderer.
function inputSummary(args: Record<string, unknown>) {
  return Object.entries(args).slice(0, 24).map(([key, value]) => {
    if (!symbol(key)) return '…';
    if (['page', 'limit', 'offset', 'total', 'dry_run', 'confirm'].includes(key) && ['boolean', 'number'].includes(typeof value)) return `${key}: ${value}`;
    if (['kind', 'action', 'type'].includes(key) && symbol(value)) return `${key}: ${value}`;
    return `${key}: •••`;
  }).join('\n') || '引数なし';
}
function outputSummary(text: string) {
  try {
    const data = JSON.parse(text);
    const result = object(data?.structuredContent ?? data);
    const parts: string[] = [];
    for (const k of ['total', 'count', 'verified', 'saved', 'completed', 'batchRemaining']) {
      if (['number', 'boolean'].includes(typeof result[k])) parts.push(`${k}: ${result[k]}`);
    }
    if (Array.isArray(data)) parts.push(`${data.length} 件`);
    if (parts.length) return parts.join(' · ');
  } catch { /* A plain text result is private too. */ }
  return `応答 ${text.length.toLocaleString('ja-JP')} 文字（本文は非表示）`;
}

export async function timeline(harness: Harness, id: ConversationId, toolsOnly = false) {
  const conversation = await harness.conversation(id, ctx);
  if (!conversation) throw new Error('会話が見つかりません。');
  const page = await conversation.entries({ order: 'descending' }, 200, undefined, ctx);
  const live = await harness.snapshot(LiveDoc, id, ctx);
  const rows: Line[] = [];
  const calls = new Map<string, Operation>();
  for (const entry of [...page.items].reverse()) {
    const key = String(entry.id);
    if (!toolsOnly && ['dolphin.report', 'dolphin.event'].includes(entry.kind)) {
      const data = object(entry.data);
      const text = typeof entry.data === 'string' ? entry.data : data.text;
      if (typeof text === 'string') rows.push({ id: key, role: 'event', text,
        job: typeof data.job === 'string' ? data.job : undefined, batch: typeof data.batch === 'number' ? data.batch : undefined });
    }
    for (const message of entry.model ?? []) {
      if (message.role === 'toolResult') {
        const call = calls.get(message.toolCallId);
        if (call) {
          call.state = message.isError ? 'error' : 'ok';
          call.ms = message.durationMs;
          const text = message.content.map(c => c.type === 'text' ? c.text : '').join('');
          call.result = message.isError ? 'エラー（機密情報保護のため詳細は非表示）' : outputSummary(text);
          if (!toolsOnly && message.toolName === 'propose' && !message.isError && /^(承認済み|却下済み)/.test(text)) {
            const label = call.input.includes('kind: worker') ? '仕事' : '記憶候補';
            rows.push({ id: `${key}:decision`, role: 'event', text: `${label}を${text.startsWith('承認') ? '承認しました' : '却下しました'}` });
          }
        }
        continue;
      }
      if (message.role !== 'assistant' && message.role !== 'user') continue;
      const text = typeof message.content === 'string' ? message.content : message.content.map(c => c.type === 'text' ? c.text : '').join('');
      if (!toolsOnly && text) rows.push({ id: `${key}:text`, role: message.role, text, at: message.timestamp });
      if (message.role !== 'assistant') continue;
      for (const part of message.content) {
        if (part.type !== 'toolCall') continue;
        const args = object(part.arguments);
        const mcp = part.name === 'mcp_call';
        const op: Operation = { id: `${key}:${part.id}`, name: (mcp ? symbol(args.name) : undefined) ?? part.name,
          server: symbol(args.server), input: inputSummary(mcp ? object(args.arguments) : args),
          state: live?.tools?.some(t => t.callId === part.id && t.status !== 'done') ? 'running' : 'unknown' };
        calls.set(part.id, op);
        if (rows.at(-1)?.role !== 'tools') rows.push({ id: `${key}:tools`, role: 'tools', text: '', calls: [] });
        rows.at(-1)!.calls!.push(op);
      }
    }
  }
  const pending = toolsOnly ? [] : (await harness.snapshot(InboxDoc, id, ctx))?.items.flatMap(i =>
    i.mode !== 'write' && typeof i.content === 'string' ? [{ id: i.id, mode: i.mode, text: i.content }] : []) ?? [];
  return { rows, pending, waiting: live?.tools?.some(t => t.name === 'propose' && t.status === 'sleeping') ?? false, running: !!live?.run, retryAt: live?.generation?.retry?.at,
    partial: live?.generation?.message?.content.map(p => p.type === 'text' ? p.text : '').join('') ?? '' };
}

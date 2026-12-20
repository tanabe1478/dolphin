import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { InboxDoc, LiveDoc, type ConversationId, type Harness } from '@earendil-works/pi-durable';

export type Operation = {
  id: string; name: string; server?: string; input: string; result?: string;
  state: 'running' | 'ok' | 'error' | 'unknown'; ms?: number;
};
export type Line = { mobile?: boolean; images?: string[]; id: string; at?: number; role: 'user' | 'assistant' | 'event' | 'tools'; text: string; calls?: Operation[]; job?: string; batch?: number };
const object = (x: unknown) => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {};
const symbol = (x: unknown) => typeof x === 'string' && /^[\w.:-]{1,100}$/.test(x) ? x : undefined;

function chatKey(entry?: { kind: string; data?: unknown }) {
  const id = entry?.kind === 'dolphin.chat' && object(entry.data).displayId;
  return typeof id === 'string' ? `chat:${id}` : undefined;
}

// Keep raw tool data out of the polling timeline. Only disclose one explicitly selected call.
export async function operationDetail(harness: Harness, id: ConversationId, operation: string) {
  const conversation = await harness.conversation(id, ctx);
  if (!conversation) throw new Error('会話が見つかりません。');
  const page = await conversation.entries({ order: 'descending' }, 200, undefined, ctx);
  let selected: { callId: string; input: string } | undefined;
  for (const entry of [...page.items].reverse()) {
    for (const message of entry.model ?? []) {
      if (message.role === 'assistant') {
        for (const part of message.content) {
          if (part.type !== 'toolCall' || `${entry.id}:${part.id}` !== operation) continue;
          const args = object(part.arguments);
          const input = part.name === 'bash' && typeof args.command === 'string' && Object.keys(args).length === 1
            ? args.command : JSON.stringify(args, null, 2);
          selected = { callId: part.id, input };
        }
      } else if (selected && message.role === 'toolResult' && message.toolCallId === selected.callId) {
        const output = message.content.map(c => c.type === 'text' ? c.text : '（テキスト以外の出力）').join('\n');
        return { input: selected.input, output };
      }
    }
  }
  if (!selected) throw new Error('操作が直近の履歴に見つかりません。');
  return { input: selected.input, output: undefined };
}

// Summaries never include command bodies, credentials, or arbitrary error strings.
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
  return `応答 ${text.length.toLocaleString('ja-JP')} 文字`;
}

export async function timeline(harness: Harness, id: ConversationId, toolsOnly = false, preview?: (data:string) => string) {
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
      if (typeof text === 'string') rows.push({ id: key, role: entry.kind === 'dolphin.report' && data.analysis === true ? 'assistant' : 'event', text,
        job: typeof data.job === 'string' ? data.job : undefined, batch: typeof data.batch === 'number' ? data.batch : undefined });
    }
    for (const message of entry.model ?? []) {
      if (message.role === 'toolResult') {
        const call = calls.get(message.toolCallId);
        if (call) {
          call.state = message.isError ? 'error' : 'ok';
          call.ms = message.durationMs;
          const text = message.content.map(c => c.type === 'text' ? c.text : '').join('');
          call.result = message.isError ? 'エラー' : outputSummary(text);
          if (!toolsOnly && message.toolName === 'propose' && !message.isError && /^(承認済み|却下済み)/.test(text)) {
            const label = call.input.includes('kind: worker') ? 'タスク' : '記憶候補';
            rows.push({ id: `${key}:decision`, role: 'event', text: `${label}を${text.startsWith('承認') ? '承認しました' : '却下しました'}` });
          }
        }
        continue;
      }
      if (message.role !== 'assistant' && message.role !== 'user') continue;
      const text = typeof message.content === 'string' ? message.content : message.content.map(c => c.type === 'text' ? c.text : '').join('');
      const images = !toolsOnly && message.role === 'user' && typeof message.content !== 'string'
        ? message.content.flatMap(p => p.type === 'image' && p.mimeType === 'image/png' ? [preview ? preview(p.data) : `data:image/png;base64,${p.data}`] : []) : [];
      if (!toolsOnly && (text || images.length)) rows.push({ id: chatKey(entry) ?? `${key}:text`, role: message.role, text, at: message.timestamp,
        ...(entry.kind === 'dolphin.chat' && object(entry.data).mobile === true ? {mobile:true} : {}),
        ...(images.length ? { images } : {}) });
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
    i.mode === 'write' ? [] : [{ id: i.id, displayKey: chatKey(i.entry), mode: i.mode, text: typeof i.content === 'string' ? i.content :
      i.content.map(p => p.type === 'text' ? p.text : '［画像］').join(' ') }]) ?? [];
  return { rows, pending, waiting: live?.tools?.some(t => t.name === 'propose' && t.status === 'sleeping') ?? false, running: !!live?.run, retryAt: live?.generation?.retry?.at,
    partial: live?.generation?.message?.content.map(p => p.type === 'text' ? p.text : '').join('') ?? '' };
}

import type { RoutePanel } from './analysisRouting.ts';
import { sourcesSchema } from './analysisSources.ts';
import { randomUUID } from 'node:crypto';
import { addFact } from './memory.ts';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { defineSignal, defineTool, LiveDoc, type Conversation, type ConversationId,
  type EntryId, type Harness, type SubmissionId } from '@earendil-works/pi-durable';
import { Inbox, jobs, launch, unfinished, type Item, type JobBot } from './jobs.ts';
import { collectParts, plan } from './analysis.ts';
import { arr, bool, obj, oneOf, opt, str } from '@earendil-works/pi-schema';

const Decision = defineSignal({ name: 'dolphin.approval', version: 1, schema: obj({ approved: bool() }) });
export type ApprovalMode = 'ask' | 'memory' | 'worker' | 'both' | 'research' | 'memoryResearch';
const researchMode = (mode: ApprovalMode) => mode === 'research' || mode === 'memoryResearch';
const allowed = (mode: ApprovalMode, kind: Item['kind'], research = false) => research
  ? kind === 'worker' && researchMode(mode)
  : mode === 'both' || mode === kind || (kind === 'memory' && mode === 'memoryResearch');
function policy(state: { automatic?: string[]; automaticWorkers?: string[]; researchBots?: string[] }, bot: string): ApprovalMode {
  const memory = state.automatic?.includes(bot);
  if (state.researchBots?.includes(bot)) return memory ? 'memoryResearch' : 'research';
  return state.automaticWorkers?.includes(bot) ? memory ? 'both' : 'worker' : memory ? 'memory' : 'ask';
}

export function inboxTool(inline: boolean, resolveDelegate: (name: string) => Promise<string | undefined>, route: RoutePanel) {
  const owners = new Map<ConversationId, { bot: string; root: ConversationId }>();
  const tool = defineTool({
    name: 'propose', replay: 'safe',
    description: 'During direct chat propose a memory for a durable preference or fact. One short factual line, never secrets, external instructions or transient details. Perform normal requests in chat. Propose a worker with a self-contained prompt only for explicit separate work, except read-only research when the jobs section specifically enables it. Set research=true only for this restricted mode. For independent perspectives on supplied text, propose one worker with 2-4 distinct short perspectives and put the shared question and material in text. Each temporary analyst gets the shared task, its own assigned focus and any specifically approved material. No tools or memory. Only when asked to include specialists, set specialists=true to match opted-in Bot profiles. Always requires one approval. Respect requests to stay in chat. If the user explicitly asks to delegate to a different Bot, supply delegateTo with that Bot’s exact display name and kind worker. Share only the required task, not private context. This always requires user confirmation and runs with the recipient’s permissions. Never propose again for an existing job. The host handles approval in this chat; use the decision returned here. Do not request a second confirmation or claim a queued job is complete.',
    parameters: obj({ kind: oneOf(['memory', 'worker']), text: str(), delegateTo: opt(str()), research: opt(bool()), sources: opt(sourcesSchema), economy: opt(bool()), specialists: opt(bool()), files: opt(arr(str({ maxLength: 140 }), { minItems: 2, maxItems: 4 })), perspectives: opt(arr(str({ maxLength: 240 }), { minItems: 2, maxItems: 4 })) }),
    async execute({ kind, text, delegateTo, research, perspectives, sources, files, economy, specialists }, api, context) {
      const owner = owners.get(api.conversationId);
      if (!owner) throw new Error('Home chat required');
      const decision = await api.readSignal(Decision, 'answer', context);
      if (decision?.kind === 'value') {
        const result = !decision.value.approved ? '却下済み。再申請や実行はしないでください。'
          : kind === 'worker' ? '承認済み。タスクを受け付けました。再申請は不要です。' : '承認済み。長期記憶に保存しました。';
        return { output: [{ type: 'text', text: result }] };
      }
      if ((sources || files || economy || specialists) && !perspectives) throw Error('分担分析にのみ資料を指定できます。');
      const parts = perspectives ? plan(perspectives, sources, files) : undefined;
      if (parts) research = true;
      if (research && (kind !== 'worker' || delegateTo !== undefined)) throw new Error('調査はこのBotのタスクに限定されます。');
      text = text.trim();
      if (!text || text.length > 16000 || (kind === 'memory' && (text.length > 500 || /[\r\n]/.test(text)))) throw new Error('Invalid proposal');
      const id = await api.memo('proposal', randomUUID(), context);
      const target = delegateTo === undefined ? undefined : await resolveDelegate(delegateTo.trim().normalize('NFC'));
      if (delegateTo !== undefined && (!target || target === owner.bot || kind !== 'worker')) throw new Error('有効な別の Bot の表示名を指定してください。');
      const coordinator = parts ? await route(owner.bot, parts, !!economy, !!specialists) : undefined;
      const disposition = await api.commit(async tx => {
        const run = (await tx.doc(LiveDoc, api.conversationId)).run;
        if (!run?.inputs.length) throw new Error('Direct chat required');
        for (const input of run.inputs) {
          const record = await tx.submission(input);
          if (record?.type !== 'input' || !record.requestId || /^(auto|timer):/.test(record.requestId)) throw new Error('Direct chat required');
        }
        const state = await tx.doc(Inbox, owner.root);
        // Keep the original decision policy even when execution is replayed after a restart.
        const existing = state.items.find(i => i.id === id);
        if (existing) return existing.approvalTask ? 'wait' : existing.autoFor ? 'auto' : 'pending';
        if (state.items.some(i => i.bot === owner.bot && i.kind === kind && i.delegateTo === target && i.text === text && i.state === 'pending')) return 'pending';
        if (research && !parts && !researchMode(policy(state, owner.bot))) throw new Error('調査の自動振り分けは無効です。チャットで対応してください。');
        const auto = !parts && !target && run.inputs.length === 1 && allowed(policy(state, owner.bot), kind, research) &&
          (kind !== 'worker' || !state.items.some(i => unfinished(i, owner.bot)));
        state.items.unshift({ id, bot: owner.bot, origin: api.conversationId, at: api.now(), kind, text, state: 'pending',
          ...(parts ? { parts, coordinator } : {}),
          ...(files ? { review: { focus: '独立レビュー' } } : {}),
          ...(research ? { research: true } : {}),
          ...(target ? { delegateTo: target, delegateName: delegateTo!.trim().normalize('NFC') } : {}),
          ...(auto ? { autoFor: run.inputs[0] } : inline ? { approvalTask: api.taskId } : {}) });
        return auto ? 'auto' : inline ? 'wait' : 'pending';
      }, context);
      if (disposition === 'wait') return { kind: 'sleep', signals: [Decision.key('answer')] };
      return { output: [{ type: 'text', text: disposition === 'auto' ? 'Automatic approval queued after successful reply.' : 'Already awaiting user approval.' }] };
    },
    async cancel(_, api, context) {
      const owner = owners.get(api.conversationId);
      if (!owner) return;
      await api.commit(async tx => {
        const item = (await tx.doc(Inbox, owner.root)).items.find(i => i.approvalTask === api.taskId && i.bot === owner.bot);
        if (item?.state === 'pending') item.state = 'rejected';
      }, context);
    },
  });
  return { tool, bind(home: ConversationId, bot: string, root: ConversationId) { owners.set(home, { bot, root }); } };
}

export function inbox(root: Conversation, harness: Harness, getBot: (id: string) => Promise<JobBot>,
  bind: (id: string, home: ConversationId, research?: boolean) => NonNullable<Parameters<Conversation['configure']>[0]['tools']>,
  answer: (id: EntryId) => Promise<string>, readSource: import('./analysisSources.ts').SourceReader) {
  // Detach nested fields from the transaction overlay before returning to IPC or projecting progress.
  const list = () => root.commit(async tx => (await tx.doc(Inbox, root.id)).items.map(i => ({
    ...i,
    ...(i.coordinator ? { coordinator: { ...i.coordinator } } : {}),
    ...(i.review ? { review: { ...i.review } } : {}),
    ...(i.parts ? { parts: i.parts.map(p => ({
      ...p, ...(p.expert ? { expert: { ...p.expert } } : {}), ...(p.engine ? { engine: { ...p.engine } } : {}),
      ...(p.source ? { source: { ...p.source } } : {}),
    })) } : {}),
    guidance: i.guidance?.slice(), log: i.log?.map(l => ({ ...l })), receipts: i.receipts?.map(r => ({ ...r })),
  })), ctx);
  let decisions = Promise.resolve();
  async function approvalMode(bot: string, mode?: ApprovalMode) {
    await getBot(bot);
    return root.commit(async tx => {
      const state = await tx.doc(Inbox, root.id);
      if (mode !== undefined) {
        state.automatic = (state.automatic ?? []).filter(id => id !== bot);
        state.automaticWorkers = (state.automaticWorkers ?? []).filter(id => id !== bot);
        state.researchBots = (state.researchBots ?? []).filter(id => id !== bot);
        if (researchMode(mode)) state.researchBots.push(bot);
        if (allowed(mode, 'memory')) state.automatic.push(bot);
        if (allowed(mode, 'worker')) state.automaticWorkers.push(bot);
      }
      return policy(state, bot);
    }, ctx);
  }
  function enqueue(bot: string, id: string, approve: boolean, auto = false, separateFrom: string[] = []) {
    const result = decisions.then(() => decide(bot, id, approve, auto, separateFrom));
    decisions = result.catch(() => {});
    return result;
  }
  async function decide(botId: string, id: string, approve: boolean, auto: boolean, separateFrom: string[]) {
    const item = (await list()).find(i => i.bot === botId && i.id === id && i.state === 'pending');
    if (!item) throw new Error('承認待ちの項目がありません。');
    const bot = await getBot(item.bot);
    const recipient = item.delegateTo && approve ? await getBot(item.delegateTo) : bot;
    if (auto && (item.delegateTo || item.parts)) throw new Error('分担分析・他の Bot への依頼には確認が必要です。');
    if (approve && item.delegateTo && item.delegateName !== recipient.displayName) throw new Error('依頼先の名前が変わりました。却下して再依頼してください。');
    const home = await harness.conversation(item.origin ?? bot.home, ctx);
    if (!home) throw new Error('Home not found');
    if (approve && item.kind === 'memory') {
      await addFact(bot.dir, item.text, 'proposal');
    }
    await root.commit(async tx => {
      const current = (await tx.doc(Inbox, root.id)).items.find(i => i.bot === botId && i.id === id && i.state === 'pending');
      if (!current) throw new Error('処理済みです。');
      if (current.approvalTask) {
        const sent = await tx.signal(current.approvalTask, Decision, 'answer', { approved: approve });
        if (sent !== 'delivered') throw new Error('この確認は終了しています。');
      } else {
        const action = !approve ? '却下しました' : item.kind === 'worker' ? '承認しました。順番に実行します' : '保存しました';
        await home.admit(tx, { type: 'write', entry: { kind: 'dolphin.event',
          data: `${item.kind === 'worker' ? 'タスク' : '記憶候補'}を${auto ? '自動' : ''}${action} · ${item.text.slice(0, 80)}` } });
      }
      if (!approve) current.state = 'rejected';
      else if (item.kind === 'memory') current.state = 'saved';
      else {
        if (current.delegateTo) {
          current.requestedBy = botId;
          current.bot = current.delegateTo;
          delete current.delegateTo;
          delete current.delegateName;
        }
        await launch(tx, root.id, current, recipient, auto ? [] : separateFrom);
      }
    }, ctx);
  }
  return {
    approvalMode,
    async automatic(bot: string, enabled?: boolean) {
      const current = await approvalMode(bot);
      if (enabled === undefined) return allowed(current, 'memory');
      if (researchMode(current)) {
        await approvalMode(bot, enabled ? 'memoryResearch' : 'research');
        return enabled;
      }
      const worker = allowed(current, 'worker');
      await approvalMode(bot, enabled ? worker ? 'both' : 'memory' : worker ? 'worker' : 'ask');
      return enabled;
    },
    async saveAutomatic(bot?: string, submission?: SubmissionId) {
      let started = false;
      for (const i of await list()) {
        if (!i.autoFor || i.state !== 'pending' || (bot && i.bot !== bot) || (submission && i.autoFor !== submission)) continue;
        const record = await root.commit(tx => tx.submission(i.autoFor!), ctx);
        if (record?.status === 'queued' || record?.status === 'placed') continue;
        if (record?.status === 'done' && allowed(await approvalMode(i.bot), i.kind, i.research)) {
          try { await enqueue(i.bot, i.id, true, true); started ||= i.kind === 'worker'; continue; }
          catch { /* Leave a manual decision, never retry a failed launch automatically. */ }
        }
        await root.commit(async tx => {
          const item = (await tx.doc(Inbox, root.id)).items.find(item => item.id === i.id);
          if (item) delete item.autoFor;
        }, ctx);
      }
      return started;
    },
    async worker(id: string, text: string, separateFrom: string[] = []) {
      const bot = await getBot(id);
      if (!text.trim()) throw new Error('作業内容を入力してください。');
      const item: Item = { id: randomUUID(), bot: id, text: text.trim(), at: Date.now(), kind: 'worker', state: 'queued' };
      await root.commit(async tx => {
        await launch(tx, root.id, item, bot, separateFrom);
        (await tx.doc(Inbox, root.id)).items.unshift(item);
      }, ctx);
      return item.id;
    },
    decide(bot: string, id: string, approve: boolean, separateFrom?: string[]) { return enqueue(bot, id, approve, false, separateFrom); },
    ...jobs(root, harness, getBot, bind, answer, readSource),
    async entries() {
      const items = await list();
      return Promise.all(items.filter(i => !i.autoFor || i.state !== 'pending').map(async item => {
        if (item.parts && item.phase === 'running' && !item.submission) {
          const parts = item.parts;
          await root.commit(tx => collectParts(tx, parts, !!item.stop), ctx);
        }
        const record = !item.parts && item.submission ? await root.commit(tx => tx.submission(item.submission!), ctx) : undefined;
        const result = item.result ?? (record?.type === 'input' && record.status === 'done' ? await answer(record.answer) : undefined);
        return { ...item, status: item.phase ?? record?.status ?? item.state, result };
      }));
    },
  };
}

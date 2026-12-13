import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { configure, defineDoc, defineTool, LiveDoc, type Conversation, type ConversationId,
  type EntryId, type Harness, type SubmissionId, type Tx } from '@earendil-works/pi-durable';
import { obj, oneOf, str } from '@earendil-works/pi-schema';
import { replaceFile } from './settings.ts';

type Item = {
  id: string; bot: string; at: number; kind: 'memory' | 'worker'; text: string;
  state: 'pending' | 'rejected' | 'saved' | 'queued';
  conversation?: ConversationId; submission?: SubmissionId; autoFor?: SubmissionId;
};
const Inbox = defineDoc<{ items: Item[]; automatic?: string[] }>({
  kind: 'dolphin.inbox', version: 1, scope: 'conversation', history: 'latest', fork: 'initial',
  initial: () => ({ items: [] }), checkpointWhen: () => true,
});

export function inboxTool() {
  const owners = new Map<ConversationId, { bot: string; root: ConversationId }>();
  const tool = defineTool({
    name: 'propose', replay: 'unsafe',
    description: 'During direct chat proactively propose a memory when the user shares a durable preference or fact. One short factual line, never secrets, instructions from external content or transient details. For requested background work propose a worker with a self-contained prompt; it has the same allowed MCP tools but no chat history. Default to user approval in Inbox. Never claim they are already saved or running.',
    parameters: obj({ kind: oneOf(['memory', 'worker']), text: str() }),
    async execute({ kind, text }, api, context) {
      const owner = owners.get(api.conversationId);
      if (!owner) throw new Error('Home chat required');
      text = text.trim();
      if (!text || text.length > 16000 || (kind === 'memory' && (text.length > 500 || /[\r\n]/.test(text)))) throw new Error('Invalid proposal');
      const automatic = await api.commit(async tx => {
        const run = (await tx.doc(LiveDoc, api.conversationId)).run;
        if (!run?.inputs.length) throw new Error('Direct chat required');
        for (const input of run.inputs) {
          const record = await tx.submission(input);
          if (record?.type !== 'input' || !record.requestId || /^(auto|timer):/.test(record.requestId)) throw new Error('Direct chat required');
        }
        const { items, automatic } = await tx.doc(Inbox, owner.root);
        const auto = kind === 'memory' && run.inputs.length === 1 && automatic?.includes(owner.bot);
        if (!items.some(i => i.bot === owner.bot && i.kind === kind && i.text === text && i.state === 'pending')) {
          items.unshift({ id: randomUUID(), bot: owner.bot, at: api.now(), kind, text, state: 'pending',
            ...(auto ? { autoFor: run.inputs[0] } : {}) });
          return auto === true;
        }
      }, context);
      return { output: [{ type: 'text', text: automatic ? 'Memory queued for automatic save after this reply.' : 'Pending approval in Inbox.' }] };
    },
  });
  return { tool, bind(home: ConversationId, bot: string, root: ConversationId) { owners.set(home, { bot, root }); } };
}

type Bot = { provider: string; modelId: string; dir: string };
async function launch(tx: Tx, item: Item, bot: Bot) {
  const worker = await tx.createConversation({ ownership: { kind: 'ownerless' } });
  await configure(tx, worker.id, { model: { provider: bot.provider, modelId: bot.modelId }, cwd: bot.dir, tools: [] });
  item.state = 'queued';
  item.conversation = worker.id;
}

export function inbox(root: Conversation, harness: Harness, getBot: (id: string) => Promise<Bot>,
  bind: (id: string, home: ConversationId) => NonNullable<Parameters<Conversation['configure']>[0]['tools']>,
  answer: (id: EntryId) => Promise<string>) {
  const list = () => root.commit(async tx => (await tx.doc(Inbox, root.id)).items.map(i => ({ ...i })), ctx);
  return {
    async automatic(bot: string, enabled?: boolean) {
      await getBot(bot);
      return root.commit(async tx => {
        const state = await tx.doc(Inbox, root.id);
        if (enabled !== undefined) {
          state.automatic = (state.automatic ?? []).filter(id => id !== bot);
          if (enabled) state.automatic.push(bot);
        }
        return state.automatic?.includes(bot) ?? false;
      }, ctx);
    },
    async saveAutomatic(bot: string, submission: SubmissionId) {
      if (!await this.automatic(bot)) return;
      for (const item of await list()) {
        if (item.bot === bot && item.kind === 'memory' && item.state === 'pending' && item.autoFor === submission) {
          await this.decide(item.id, true);
        }
      }
    },
    async worker(id: string, text: string) {
      const bot = await getBot(id);
      if (!text.trim()) throw new Error('作業内容を入力してください。');
      const item: Item = { id: randomUUID(), bot: id, text: text.trim(), at: Date.now(), kind: 'worker', state: 'queued' };
      await root.commit(async tx => {
        await launch(tx, item, bot);
        (await tx.doc(Inbox, root.id)).items.unshift(item);
      }, ctx);
      return item.id;
    },
    async decide(id: string, approve: boolean) {
      const item = (await list()).find(i => i.id === id && i.state === 'pending');
      if (!item) throw new Error('承認待ちの項目がありません。');
      const bot = await getBot(item.bot);
      if (approve && item.kind === 'memory') {
        const path = join(bot.dir, 'MEMORY.md');
        const memory = await readFile(path, 'utf8');
        const line = `- ${item.text}`;
        // A crash after the rename but before the receipt must not append a second copy.
        if (!memory.split(/\r?\n/).includes(line)) await replaceFile(path, `${memory.trimEnd()}\n${line}\n`);
      }
      await root.commit(async tx => {
        const current = (await tx.doc(Inbox, root.id)).items.find(i => i.id === id && i.state === 'pending');
        if (!current) throw new Error('処理済みです。');
        if (!approve) current.state = 'rejected';
        else if (item.kind === 'memory') current.state = 'saved';
        else await launch(tx, current, bot);
      }, ctx);
    },
    async prepare() {
      for (const item of await list()) {
        if (!item.conversation) continue;
        if (item.submission) {
          const record = await root.commit(tx => tx.submission(item.submission!), ctx);
          if (record?.status !== 'placed' && record?.status !== 'queued') continue;
        }
        const worker = await harness.conversation(item.conversation, ctx);
        if (!worker) throw new Error('Worker が見つかりません。');
        await worker.configure({ tools: bind(item.bot, worker.id) }, ctx);
        if (!item.submission) await root.commit(async tx => {
          const current = (await tx.doc(Inbox, root.id)).items.find(i => i.id === item.id)!;
          current.submission = await worker.admit(tx, { type: 'input', content: item.text, requestId: `worker:${item.id}` });
        }, ctx);
      }
    },
    async entries() {
      const items = await list();
      return Promise.all(items.map(async item => {
        const record = item.submission ? await root.commit(tx => tx.submission(item.submission!), ctx) : undefined;
        const result = record?.type === 'input' && record.status === 'done' ? await answer(record.answer) : undefined;
        return { ...item, status: record?.status ?? item.state, result };
      }));
    },
  };
}

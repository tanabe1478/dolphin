import { defineDoc, type ConversationId } from '@earendil-works/pi-durable';
import type { ThinkingLevel } from '@earendil-works/pi-ai';

type Thread = { key: string; title: string; home: ConversationId };
export type Bot = { id: string; effort?: ThinkingLevel; specialty?: string; expertBrief?: string; displayName?: string; provider: string; modelId: string; home: ConversationId; threads?: Thread[] };

export const Catalog = defineDoc<{ bots: Bot[] }>({
  kind: 'dolphin.catalog', version: 1, scope: 'conversation', history: 'latest', fork: 'initial',
  initial: () => ({ bots: [] }), checkpointWhen: () => true,
});

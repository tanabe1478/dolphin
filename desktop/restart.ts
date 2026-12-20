import { randomUUID } from 'node:crypto';
import type { RestartMode } from '../src/restart.ts';

export type Offer = { key: string; mode: RestartMode; bot: string; thread?: string };
export function restartGate(show: (offer: Offer) => void, quit: (mode: RestartMode) => void) {
  const active = new Map<string, { bot: string; thread?: string }>();
  let pending: (Offer & { until: number }) | undefined;
  let closing = false;
  function offer(mode: RestartMode, request: string) {
    const target = active.get(request);
    active.delete(request);
    if (!target || closing || (pending && pending.until > Date.now())) return false;
    const card = { ...target, key: randomUUID(), mode };
    pending = { ...card, until: Date.now() + 300000 };
    show(card);
    return true;
  }
  return {
    async chat<T>(bot: string, thread: string | undefined, send: (request: string) => Promise<T>) {
      const request = randomUUID();
      active.set(request, { bot, thread });
      try { return await send(request); } finally { active.delete(request); }
    },
    offer,
    decide(key: string, approve: boolean) {
      if (!pending || pending.key !== key || closing) return false;
      const card = pending;
      pending = undefined;
      if (!approve || card.until <= Date.now()) return false;
      closing = true;
      quit(card.mode);
      return true;
    },
  };
}

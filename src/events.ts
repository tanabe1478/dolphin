import { defineExtension, defineTask, type Wake } from '@earendil-works/pi-durable';

// A timer only delivers input. Generation and its retries belong to the Home conversation.
export const Timer = defineTask<{ at: number; text: string }, { phase: 'arm' } | { phase: 'send' }, null>({
  name: 'dolphin.timer', version: 1,
  initial: () => ({ phase: 'arm' }),
  phases: {
    arm: (task, runtime, ctx) => runtime.sleepUntil(task.input.at, { phase: 'send' }, ctx),
    send: async (task, runtime, ctx) => {
      const home = await runtime.conversation(task.conversationId, ctx);
      if (!home) throw new Error('Home Chatが見つかりません。');
      await runtime.commit(async tx => {
        await home.admit(tx, { type: 'input', content: task.input.text, requestId: `timer:${task.id}` });
        return { status: 'terminal', outcome: { status: 'completed', result: null } };
      }, ctx);
    },
  },
  abort: (_, runtime, ctx) => runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
});

export const Events = defineExtension({ name: 'dolphin.events', tasks: [Timer] });

// The host running a single tick never holds the process for a future sleep.
export function tickHost() {
  let notify: (() => void) | undefined;
  return {
    onWake: () => notify?.(),
    async drain(harness: { resume(): void; wake(): Wake }) {
      harness.resume();
      while (harness.wake().active) {
        await new Promise<void>(resolve => { notify = resolve; });
      }
      notify = undefined;
      return harness.wake();
    },
  };
}

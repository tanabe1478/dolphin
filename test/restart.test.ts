import { expect, test, vi } from 'vitest';
import { restartGate, type Offer } from '../desktop/restart.ts';

test('restart requires an active request and a matching single-use approval; cancellation and timeout do nothing', async () => {
  const quit = vi.fn();
  const cards: Offer[] = [];
  const gate = restartGate(card => cards.push(card), quit);
  const clock = vi.spyOn(Date,'now').mockReturnValue(1);
  try {
    const old = await gate.chat('demo', undefined, async id => id);
    expect(gate.offer('restart',old)).toBe(false);
    const offer = () => gate.chat('demo','thread',async id => gate.offer('restart',id));
    expect(await offer()).toBe(true);
    expect(cards[0]).toMatchObject({ bot:'demo', thread:'thread', mode:'restart' });
    expect(await offer()).toBe(false);
    expect(gate.decide('wrong',true)).toBe(false);
    expect(gate.decide(cards[0].key,false)).toBe(false);
    expect(gate.decide(cards[0].key,true)).toBe(false);
    expect(await offer()).toBe(true);
    clock.mockReturnValue(300001);
    expect(gate.decide(cards[1].key,true)).toBe(false);
    expect(await offer()).toBe(true);
    expect(quit).not.toHaveBeenCalled();
    expect(gate.decide(cards[2].key,true)).toBe(true);
    expect(gate.decide(cards[2].key,true)).toBe(false);
    expect(quit).toHaveBeenCalledExactlyOnceWith('restart');
  } finally { clock.mockRestore(); }
});

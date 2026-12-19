import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';
import { suggest } from '../src/team.ts';

test('specialty matching is conservative on ties, missing tags and repeat candidates', () => {
  const bots = [{ id: 'a', displayName: 'A', specialty: '設計、TypeScript,設計' }, { id: 'b', displayName: 'B', specialty: '設計,テスト' }];
  expect(suggest(['設計', 'other'], bots)).toEqual(['', '']);
  expect(suggest(['設計', 'ＴｙｐｅＳｃｒｉｐｔの設計', 'テスト'], bots)).toEqual(['b', 'a', '']);
});

test('team intake is atomic, restart-safe and limited to independent read-only prompts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-team-'));
  const models = createModels(); const faux = fauxProvider(); models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  const open = () => openDolphin(dir, models, 'desktop');
  let app = await open();
  try {
    for (const id of ['alpha', 'beta', 'gamma']) await app.create(id, model, id);
    await app.remember('alpha', 'private-owner');
    await app.saveSetting('beta', 'specialty', '', '統計');
    await expect(app.saveSetting('beta', 'specialty', '', 'old')).rejects.toThrow('別の操作');
    const assignments = ['beta', 'gamma'].map(bot => ({ bot, name: bot, text: `analyze-${bot}` }));
    const plan = { id: randomUUID(), owner: 'alpha', ownerName: 'alpha', assignments };
    await expect(app.startTeam({ ...plan, assignments: [assignments[0], { ...assignments[1], name: 'renamed' }] })).rejects.toThrow('登録内容');
    await expect(app.startTeam({ ...plan, assignments: [assignments[0], assignments[0]] })).rejects.toThrow();
    expect(await app.inbox()).toHaveLength(0);
    const ids = await app.startTeam(plan);
    await expect(app.startTeam({ ...plan, id: randomUUID() })).rejects.toThrow('未完了');
    await app.close(); app = await open();
    expect((await app.settings('beta')).specialty).toBe('統計');
    expect(new Set(await app.startTeam(plan))).toEqual(new Set(ids));
    const prompts: string[] = [];
    const seen: string[][] = [];
    const answer = (req: { messages: readonly { role: string }[] }) => {
      prompts.push(JSON.stringify(req.messages));
      const tools: string[] = [];
      for (const message of req.messages) if (message.role === 'system' && 'toolsAdded' in message) {
        tools.push(...((message.toolsAdded as { name: string }[] | undefined) ?? []).map(t => t.name));
      }
      seen.push(tools.sort());
      return fauxAssistantMessage('team-result');
    };
    faux.setResponses([answer, answer]);
    await app.tick();
    expect(prompts).toHaveLength(2);
    expect(prompts.every(p => !p.includes('private-owner') && p.includes('analyze-beta') !== p.includes('analyze-gamma'))).toBe(true);
    expect((await app.inbox()).every(i => i.research && i.requestedBy === 'alpha' && i.teamId === plan.id && i.batch === 1)).toBe(true);
    expect(seen).toEqual([['job_status', 'job_update'], ['job_status', 'job_update']]);
    expect((await app.timeline('alpha')).rows.filter(r => r.text.includes('team-result'))).toHaveLength(2);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

import type { App } from 'electron';
import { expect, test, vi } from 'vitest';
import { startup } from '../desktop/startup.ts';

const path = 'C:\\Test Folder\\Dolphin.exe';
const item = { name: 'Dolphin', scope: 'user', path, args: [], enabled: true } as const;

test('custom Run entry survives re-reading despite false openAtLogin and omitted Chromium switches', async () => {
  let registered = true;
  const app = {
    getLoginItemSettings: () => ({ openAtLogin: false, launchItems: registered ? [item] : [{ ...item, scope: 'machine' }, { ...item, name: 'Other' }] }),
    setLoginItemSettings: vi.fn(({ openAtLogin }) => { registered = openAtLogin; }),
  };
  const run = (enabled?: boolean) => startup(app as unknown as App, path, enabled, async () => false);
  expect(await run()).toBe('on');
  expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  expect(await run(false)).toBe('off');
  expect(await run(true)).toBe('on');
  expect(app.setLoginItemSettings).toHaveBeenLastCalledWith({ path, name: 'Dolphin', args: ['--tray'], enabled: true, openAtLogin: true });
  expect(await run()).toBe('on');
});

test('old installations are not silently migrated and failed writes are reported', async () => {
  const app = { getLoginItemSettings: () => ({ launchItems: [] }), setLoginItemSettings: vi.fn() };
  const run = (enabled?: boolean) => startup(app as unknown as App, path, enabled, async () => true);
  expect(await run()).toBe('otherVersion');
  expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  await expect(run(true)).rejects.toThrow('変更を確認できません');
});

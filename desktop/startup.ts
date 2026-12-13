import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { App } from 'electron';

export type StartupState = 'on' | 'off' | 'otherVersion' | 'disabled' | 'unsupported';
const name = 'Dolphin';
const args = ['--tray'];

// Electron filters launchItems by executable path. Look for a previous installation
// only if the current path isn't listed. Never execute the command in the registry.
function previousRegistration(): Promise<boolean> {
  const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  return new Promise((resolve, reject) => {
    execFile(reg, ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', name],
      { windowsHide: true, timeout: 5000 }, (error, stdout) => {
        if (error?.code === 1) return resolve(false); // value not present
        if (error) return reject(new Error('Windows の自動起動設定を確認できませんでした。'));
        if (!/\bREG_SZ\s+"[^"\r\n]+\\Dolphin\.exe"\s+--tray\s*$/i.test(stdout)) {
          return reject(new Error('Dolphin と同名の別のスタートアップ項目があります。Windows の設定を確認してください。'));
        }
        resolve(true);
      });
  });
}

export async function startup(app: Pick<App, 'getLoginItemSettings' | 'setLoginItemSettings'>,
  path: string, enabled?: boolean, previous = previousRegistration): Promise<StartupState> {
  async function read(): Promise<StartupState> {
    // openAtLogin checks the AppUserModelID, not the custom Run value name.
    const { launchItems } = app.getLoginItemSettings({ path, args });
    const item = launchItems.find(i => i.scope === 'user' && i.name === name);
    if (!item) return await previous() ? 'otherVersion' : 'off';
    // Chromium omits switches such as --tray from launchItems[].args.
    return item.enabled ? 'on' : 'disabled';
  }
  const state = await read();
  if (enabled === undefined || state === (enabled ? 'on' : 'off')) return state;
  app.setLoginItemSettings({ name, path, args, openAtLogin: enabled, enabled });
  const updated = await read();
  if (updated !== (enabled ? 'on' : 'off')) throw new Error('自動起動の変更を確認できませんでした。Windows の「アプリ → スタートアップ」を確認してください。');
  return updated;
}

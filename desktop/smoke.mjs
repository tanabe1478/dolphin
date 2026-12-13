import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';

const dir = await mkdtemp(join(tmpdir(), 'dolphin-desktop-'));
let desktop;
try {
  const packaged = process.argv.includes('--packaged');
  desktop = await _electron.launch({ executablePath: packaged ? join(process.cwd(), process.env.DOLPHIN_BUILD_DIR || 'release', 'win-unpacked/Dolphin.exe') : undefined,
    args: [`--user-data-dir=${dir}`, ...(packaged ? [] : ['dist/desktop/entry.cjs'])], timeout: 15000,
    env: { ...process.env, DOLPHIN_HOME: join(dir, 'home'), PI_CODING_AGENT_DIR: join(dir, 'pi') } });
  const page = await desktop.firstWindow({ timeout: 12000 });
  page.setDefaultTimeout(10000);
  page.on('pageerror', console.error);
  try {
    await page.getByLabel('表示名').fill('秘書のあおい 🐬');
    await page.locator('select option').nth(1).waitFor({ state: 'attached' });
    await page.getByLabel('モデル').selectOption({ index: 1 });
    await page.getByLabel('役割').fill('テスト');
    await page.getByRole('button', { name: 'Bot を作成', exact: true }).click();
    await page.getByLabel('メッセージ').fill('こんにちは');
    await page.getByRole('button', { name: /Inbox/ }).click();
    await page.getByText('まだ履歴はありません。').waitFor();
    await page.getByRole('button', { name: 'アプリ設定' }).click();
    if (packaged) await page.getByRole('checkbox').waitFor();
    await page.getByRole('button', { name: '秘書のあおい 🐬', exact: true }).click();
    await page.getByRole('button', { name: '自動実行', exact: true }).click();
    await page.getByText('まだ設定はありません。').waitFor();
    await page.getByRole('button', { name: 'MCP' }).click();
    await page.getByRole('button', { name: '接続を確認' }).click();
    await page.getByText('0 件のツールが利用できます。').waitFor();
    await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); });
    await page.locator('summary').filter({ hasText: 'Google Workspace' }).click();
    await page.getByLabel('Gmail', { exact: true }).selectOption('read');
    assert.equal(await page.getByLabel('Google カレンダー', { exact: true }).inputValue(), '');
    await page.locator('summary').filter({ hasText: 'Linear' }).click();
    await desktop.evaluate(() => {
      globalThis.fetch = async (url, init) => {
        if (String(url) !== 'https://mcp.linear.app/mcp/readonly' || new Headers(init.headers).get('authorization') !== 'Bearer test-key') throw new Error('Unexpected request');
        if (init.method === 'GET') return new Response(null, { status: 405 });
        const message = JSON.parse(init.body);
        if (message.id === undefined) return new Response(null, { status: 202 });
        const result = message.method === 'initialize'
          ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'linear-test', version: '1' } }
          : { tools: [{ name: 'list_issues', inputSchema: { type: 'object' } }] };
        return Response.json({ jsonrpc: '2.0', id: message.id, result });
      };
    });
    await page.getByLabel('Linear API キー（必須）').fill('test-key');
    await page.getByRole('button', { name: 'Linear に接続' }).click();
    await page.getByText('接続しました。', { exact: true }).waitFor();
    await page.getByRole('button', { name: '接続を確認' }).click();
    await page.getByText('dolphin-linear / list_issues').waitFor();
    await page.getByRole('button', { name: 'Linear を解除' }).click();
    await page.getByText('この Bot の接続情報を削除しました。').waitFor();
    await page.getByLabel('サーバー名（必須）').fill('demo-server');
    await page.getByLabel('起動コマンド（必須）').fill('node');
    await page.getByRole('button', { name: 'サーバーを保存' }).click();
    await page.getByText('demo-server を保存しました。').waitFor();
    await page.getByRole('button', { name: '全 Bot から削除' }).click();
    await page.getByText('demo-server を削除しました。').waitFor();
    await page.getByRole('button', { name: '設定', exact: true }).click();
    await page.getByRole('textbox', { name: '表示名' }).fill('あおい さん');
    await page.getByRole('button', { name: '表示名 を保存' }).click();
    await page.getByRole('heading', { name: 'あおい さん' }).waitFor();
    await page.getByRole('textbox', { name: '長期記憶 · MEMORY.md' }).fill('新しい記憶');
    await page.getByRole('button', { name: '長期記憶 · MEMORY.md を保存' }).click();
    await page.getByText('長期記憶 · MEMORY.md を保存しました。').waitFor();
    await page.getByRole('button', { name: 'チャット' }).click();
    assert.equal(await page.getByLabel('メッセージ').inputValue(), 'こんにちは');
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
    console.log('Desktop smoke passed');
  } catch (error) { console.error(await page.locator('body').innerText()); throw error; }
} finally {
  await desktop?.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}

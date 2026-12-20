import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';

const dir = await mkdtemp(join(tmpdir(), 'dolphin-desktop-'));
let desktop;
try {
  const packaged = process.argv.includes('--packaged');
  await mkdir(join(dir, 'pi'));
  await writeFile(join(dir, 'pi', 'auth.json'), JSON.stringify({
    'openai-codex': { type: 'oauth', access: 'test-only', refresh: 'test-only', expires: Date.now() + 3600000 },
  }));
  desktop = await _electron.launch({ executablePath: packaged ? join(process.cwd(), process.env.DOLPHIN_BUILD_DIR || 'release', 'win-unpacked/Dolphin.exe') : undefined,
    args: [`--user-data-dir=${dir}`, ...(packaged ? [] : ['dist/desktop/entry.cjs'])], timeout: 15000,
    env: { ...process.env, DOLPHIN_HOME: join(dir, 'home'), PI_CODING_AGENT_DIR: join(dir, 'pi') } });
  const page = await desktop.firstWindow({ timeout: 12000 });
  page.setDefaultTimeout(10000);
  page.on('pageerror', console.error);
  try {
    const titlebar = await page.locator('.window-titlebar').boundingBox();
    assert.equal(titlebar?.height, 38);
    assert.equal(await page.locator('.window-titlebar').innerText(), 'Dolphin');
    await page.getByLabel('表示名').fill('秘書のあおい 🐬');
    const png = join(dir, 'avatar.png');
    await writeFile(png, await page.locator('header').screenshot());
    await desktop.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, png);
    await page.getByRole('button', { name: 'アイコンを選択' }).click();
    await page.getByAltText('作成する Bot のアイコン').waitFor();
    await page.getByRole('button', { name: '選択を取り消す' }).click();
    await page.getByRole('button', { name: 'アイコンを選択' }).click();
    await page.getByAltText('作成する Bot のアイコン').waitFor();
    await page.locator('#model option[value^="openai-codex/"]').first().waitFor({ state: 'attached' });
    const choices = await page.locator('#model optgroup option').evaluateAll(options => options.map(o => o.value));
    assert.deepEqual(choices, await page.evaluate(() => window.dolphin.models()));
    await page.getByLabel('モデル').selectOption({ index: 1 });
    await page.getByLabel('役割').fill('テスト');
    await page.getByRole('button', { name: 'Bot を作成', exact: true }).click();
    await page.getByLabel('メッセージ').fill('/restart');
    await page.getByLabel('メッセージ').press('Control+Enter');
    const restartCard = page.getByRole('region', { name: 'Dolphin の再起動確認' });
    await restartCard.getByRole('button', { name: 'Dolphin を再起動' }).waitFor();
    await restartCard.getByRole('button', { name: 'キャンセル' }).click();
    await restartCard.waitFor({ state: 'detached' });
    // Synthetic paste: leave the real system clipboard untouched.
    const pasteShot = () => page.getByLabel('メッセージ').evaluate(async field => {
      const canvas = document.createElement('canvas');
      canvas.width = 3000; canvas.height = 300;
      canvas.getContext('2d').fillRect(0,0,3000,300);
      const transfer = new DataTransfer();
      transfer.items.add(new File([await new Promise(resolve => canvas.toBlob(resolve))], 'shot.png', {type:'image/png'}));
      field.dispatchEvent(new ClipboardEvent('paste',{ bubbles:true, cancelable:true, clipboardData:transfer }));
    });
    await pasteShot();
    const shotPreview = page.getByAltText('添付画像 1');
    await shotPreview.waitFor();
    assert.equal(await shotPreview.evaluate(async el => { await el.decode(); return el.naturalWidth; }),2560);
    assert.ok(await page.getByRole('button',{name:'送信 ↑'}).isEnabled());
    const shotPng = (await shotPreview.getAttribute('src')).split(',')[1];
    const checkShot = value => page.evaluate(async data => {
      try { await window.dolphin.chat('missing-bot','',()=>{},'followUp',undefined,[data]); } catch (e) { return String(e); }
    },value);
    assert.match(await checkShot('not-a-png'),/画像を読み込めません/);
    assert.match(await checkShot(shotPng),/Botが見つかりません/);
    await page.getByRole('button',{name:'画像 1 を削除'}).click();
    await shotPreview.waitFor({state:'detached'});
    await page.getByLabel('メッセージ').fill('こんにちは');
    const switcher = page.locator('.model-trigger');
    await switcher.click();
    const findModel = page.getByRole('searchbox', { name: 'モデルを検索' });
    // The popover's toggle effect resets the search before loading the options.
    await page.getByRole('button', { name: choices[1], exact: true }).waitFor();
    const effort=page.locator('#model-menu select[aria-label=エフォート]');
    await effort.waitFor();
    const info=await page.evaluate(async()=> (await window.dolphin.list())[0].inference);
    assert.deepEqual(await effort.locator('option').evaluateAll(options=>options.map(o=>o.value)),info.options);
    if(info.options.length>1){
      await effort.selectOption(info.options[1]);
      await page.waitForFunction(async value=>(await window.dolphin.list())[0].inference.value===value,info.options[1]);
      await effort.selectOption('default');
      await page.waitForFunction(async ()=>(await window.dolphin.list())[0].inference.value==='default');
    }
    await findModel.fill('missing-model-xyz');
    await page.getByText('一致するモデルはありません。').waitFor();
    await findModel.fill(choices[1]);
    await page.getByRole('button', { name: choices[1], exact: true }).click();
    await switcher.filter({ hasText: choices[1] }).waitFor();
    assert.equal(await page.getByLabel('メッセージ').inputValue(), 'こんにちは');
    assert.equal(await page.evaluate(async () => (await window.dolphin.settings((await window.dolphin.list())[0].id)).model), choices[1]);
    await page.getByText('＋ 新しい会話').click();
    await page.getByLabel('会話名').fill('調査用');
    await page.getByRole('button', { name: '会話を作成' }).click();
    await page.locator('h1').filter({ hasText: '調査用' }).waitFor();
    assert.equal(await page.getByLabel('メッセージ').inputValue(), '');
    await page.getByLabel('メッセージ').fill('別の下書き');
    await page.getByRole('button', { name: 'ホーム', exact: true }).click();
    assert.equal(await page.getByLabel('メッセージ').inputValue(), 'こんにちは');
    await page.locator('nav img.avatar').evaluate(img => img.decode());
    assert.equal(await page.locator('header img.avatar').evaluate(img => img.naturalWidth), 96);
    await page.getByRole('button', { name: /Inbox/ }).click();
    await page.getByText('まだ履歴はありません。').waitFor();
    if (!packaged) await desktop.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('startup');
      ipcMain.handle('startup', () => 'on');
    });
    await page.getByRole('button', { name: 'アプリ設定' }).click();
    await page.getByText('Dolphin Mobile · 端末登録').waitFor();
    assert.ok(await page.getByRole('button',{name:'端末登録用QRを発行'}).isEnabled());
    assert.equal(await page.evaluate(()=>window.dolphin.sharedChat({action:'state'})),undefined);
    await page.getByText('Dolphin Mobile · 接続テスト').waitFor();
    assert.equal(await page.evaluate(async () => (await window.dolphin.mobile({action:'state'})).state),undefined);
    await page.getByLabel('接続テスト用 HTTPS アドレス').fill('https://pc.demo-test.ts.net');
    await desktop.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0,checkboxChecked:false});});
    await page.getByText('通信テストを開始').click();
    assert.equal(await page.evaluate(async () => (await window.dolphin.mobile({action:'state'})).probe),undefined);
    await page.getByText('パスキー認証のテスト（任意）').click();
    await page.getByLabel('PC の HTTPS アドレス').fill('https://pc.demo-test.ts.net');
    await page.getByLabel('Tailscale ログイン名').fill('test@example.invalid');
    await desktop.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0,checkboxChecked:false});});
    await page.getByText('この起動中だけ有効にする').click();
    await page.getByText('この起動中だけ有効にする').waitFor();
    assert.equal(await page.evaluate(async () => (await window.dolphin.mobile({action:'state'})).state),undefined);
    const startupBox = await page.getByRole('checkbox', { name: 'ログイン時に自動起動' }).boundingBox();
    assert.ok(startupBox && startupBox.width <= 24 && startupBox.height <= 24, 'Startup checkbox should not stretch like a text field');
    if (packaged) {
      const toggle = page.getByRole('checkbox', { name: 'ログイン時に自動起動' });
      await toggle.waitFor();
      // Exercise IPC and re-reading on remount without writing to Windows startup.
      await desktop.evaluate(({ app }) => {
        let enabled = false;
        app.setLoginItemSettings = settings => {
          if (settings.name !== 'Dolphin' || settings.path !== process.execPath || settings.args.join(' ') !== '--tray') throw new Error('Unexpected startup command');
          enabled = settings.openAtLogin && settings.enabled;
        };
        app.getLoginItemSettings = () => ({ openAtLogin: false, launchItems: [
          { name: 'Dolphin', path: process.execPath, args: [], scope: 'user', enabled },
        ] });
      });
      const reopen = async () => {
        await page.getByRole('button', { name: /Inbox/ }).click();
        await toggle.waitFor({ state: 'detached' });
        await page.getByRole('button', { name: 'アプリ設定' }).click();
      };
      await reopen();
      await toggle.click();
      await page.getByText('この版の自動起動は有効です。').waitFor();
      await reopen();
      await toggle.waitFor();
      assert.equal(await toggle.isChecked(), true);
    }
    await page.getByRole('button', { name: '秘書のあおい 🐬', exact: true }).click();
    await page.getByRole('button', { name: '設定', exact: true }).click();
    await page.getByRole('button', { name: '自動実行', exact: true }).click();
    await page.getByText('まだ設定はありません。').waitFor();
    await page.getByRole('button', { name: 'MCP' }).click();
    await page.getByRole('button', { name: '接続を確認', exact: true }).click();
    await page.getByText('0 件のツールが利用できます。').waitFor();
    await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); });
    await page.locator('summary').filter({ hasText: 'Google Workspace' }).click();
    const cliLogin = page.getByRole('radio', { name: /既存の Google Workspace CLI/ });
    assert.equal(await cliLogin.isChecked(), true);
    await page.getByRole('radio', { name: /OAuth クライアント JSON/ }).check();
    await page.getByRole('button', { name: 'JSON を選択して Google に接続' }).waitFor();
    await cliLogin.check();
    await page.getByRole('button', { name: 'gws で接続' }).waitFor();
    await page.getByLabel('Gmail', { exact: true }).selectOption('read');
    assert.equal(await page.getByLabel('Google カレンダー', { exact: true }).inputValue(), '');
    await page.locator('summary').filter({ hasText: 'Linear' }).click();
    await desktop.evaluate(({ shell }) => {
      const localFetch = globalThis.fetch;
      shell.openExternal = async link => {
        const url = new URL(link);
        if (url.origin !== 'https://mcp.linear.app' || url.searchParams.get('scope') !== 'read') throw new Error('Unexpected authorization');
        const redirect = new URL(url.searchParams.get('redirect_uri'));
        if (redirect.hostname !== '127.0.0.1') throw new Error('Unexpected callback');
        redirect.searchParams.set('state', url.searchParams.get('state'));
        redirect.searchParams.set('code', 'test-code');
        await localFetch(redirect);
      };
      globalThis.fetch = async (url, init) => {
        if (String(url) === 'https://mcp.linear.app/register') return Response.json({ client_id: 'test-client' });
        if (String(url) === 'https://mcp.linear.app/token') {
          const fresh = init.body.get('grant_type') === 'refresh_token';
          return Response.json({ token_type: 'Bearer', access_token: fresh ? 'second-token' : 'first-token', refresh_token: 'test-refresh', expires_in: fresh ? 3600 : 1 });
        }
        const authorization = new Headers(init.headers).get('authorization');
        if (String(url) !== 'https://mcp.linear.app/mcp/readonly' || !['Bearer test-key', 'Bearer first-token', 'Bearer second-token'].includes(authorization)) throw new Error('Unexpected request');
        if (init.method === 'GET') return new Response(null, { status: 405 });
        const message = JSON.parse(init.body);
        if (message.id === undefined) return new Response(null, { status: 202 });
        const result = message.method === 'initialize'
          ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'linear-test', version: '1' } }
          : { tools: [{ name: 'list_issues', inputSchema: { type: 'object' } }] };
        return Response.json({ jsonrpc: '2.0', id: message.id, result });
      };
    });
    await page.getByRole('button', { name: 'ブラウザで Linear に接続' }).click();
    await page.getByText('OAuth · 読み取り専用 · 1 ツール').waitFor();
    await page.getByRole('button', { name: 'Linear の接続を確認' }).click();
    await page.getByText(/自動移行で使用できない操作：get_issue、save_issue/).waitFor();
    await page.getByRole('button', { name: '接続を確認', exact: true }).click();
    await page.getByText('dolphin-linear / list_issues').waitFor();
    await page.getByRole('radio', { name: 'Linear API キーを利用' }).check();
    await page.getByLabel('Linear API キー（必須）').fill('test-key');
    await page.getByRole('button', { name: 'Linear に接続' }).click();
    await page.getByText('API キー · 読み取り専用 · 1 ツール').waitFor();
    await page.getByRole('button', { name: '接続を確認', exact: true }).click();
    await page.getByText('dolphin-linear / list_issues').waitFor();
    const approvals = page.getByText('操作ごとの承認（MCP）', { exact: true });
    await approvals.click();
    const rule = page.getByRole('combobox', { name: /dolphin-linear \/ list_issues/ });
    await rule.selectOption('ask');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('select')).some(s => !s.disabled && s.value === 'ask' && s.closest('label')?.textContent.includes('list_issues')));
    await approvals.click();
    await page.getByRole('button', { name: 'Linear を解除' }).click();
    await page.getByText('この Bot の接続情報を削除しました。').waitFor();
    await page.getByLabel('サーバー名（必須）').fill('demo-server');
    await page.getByLabel('起動コマンド（必須）').fill('node');
    await page.getByRole('button', { name: 'サーバーを保存' }).click();
    await page.getByText('demo-server を保存しました。').waitFor();
    await page.getByRole('button', { name: '全 Bot から削除' }).click();
    await page.getByText('demo-server を削除しました。').waitFor();
    await page.getByRole('button', { name: '設定', exact: true }).click();
    await page.getByAltText('現在のアイコン').waitFor();
    await page.getByRole('button', { name: 'アイコンを選択' }).click();
    await page.getByText('アイコンを保存しました。').waitFor();
    await page.locator('nav img.avatar').evaluate(img => img.decode());
    assert.equal(await page.locator('header img.avatar').evaluate(img => img.naturalWidth), 96);
    const project = join(dir, 'project'), notes = join(dir, 'notes');
    await mkdir(project); await mkdir(notes);
    await desktop.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
      dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
    }, [project, notes]);
    const workspace = page.getByRole('form', { name: '作業フォルダと権限' });
    await workspace.getByLabel('フルアクセス').check();
    await workspace.getByText(/フォルダ外のファイル操作/).waitFor();
    await workspace.getByRole('button', { name: '作業フォルダを追加' }).click();
    await workspace.getByRole('list', { name: '選択した作業フォルダ' }).getByText(project).waitFor();
    await workspace.getByRole('list', { name: '選択した作業フォルダ' }).getByText(notes).waitFor();
    await workspace.getByRole('button', { name: `${notes} を削除` }).click();
    await workspace.getByRole('button', { name: '作業権限を保存' }).click();
    await workspace.getByText('保存をキャンセルしました。').waitFor();
    await workspace.getByText('保存済み：無効').waitFor();
    await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); });
    await workspace.getByLabel('ツールを個別に選ぶ').check();
    await workspace.getByLabel('読み取り (read)').check();
    await workspace.getByRole('button', { name: '作業権限を保存' }).click();
    await workspace.getByText('作業権限を保存しました。次の実行から反映されます。').waitFor();
    await page.getByRole('textbox', { name: '表示名' }).fill('あおい さん');
    await page.getByLabel('得意分野（チーム調査用）').fill('統計、設計');
    await page.getByText('専門Botとして分担に参加（任意）').click();
    assert.equal(await page.getByLabel('分担用の役割').inputValue(),'');
    await page.getByLabel('分担用の役割').fill('評価尺度の偏りを点検する');
    await page.getByLabel('役割・人格').fill('テスト用の役割');
    await page.getByRole('button', { name: '設定を保存', exact: true }).click();
    await page.getByText('表示名・得意分野・分担用の役割・人格 · SOUL.md を保存しました。').waitFor();
    await page.getByRole('heading', { name: 'あおい さん' }).waitFor();
    await page.getByText(/詳細設定 · 長期記憶/).click();
    await page.getByRole('textbox', { name: '長期記憶 · MEMORY.md' }).fill('新しい記憶');
    await page.getByRole('button', { name: '長期記憶 · MEMORY.md を保存' }).click();
    await page.getByText('長期記憶 · MEMORY.md を保存しました。').waitFor();
    await page.getByText('記憶の変更履歴（直近20件）').click();
    await page.getByText(/手動編集前/).click();
    await page.getByRole('button', { name: 'この版を下書きに戻す' }).click();
    assert.match(await page.getByLabel('長期記憶 · MEMORY.md', { exact: true }).inputValue(), /# Memory/);
    await page.getByRole('button', { name: '編集を取り消す' }).click();
    assert.equal(await page.getByLabel('長期記憶 · MEMORY.md', { exact: true }).inputValue(), '新しい記憶');
    await page.getByRole('button', { name: 'チャット' }).click();
    assert.equal(await page.getByLabel('メッセージ').inputValue(), 'こんにちは');
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    await page.getByRole('button', { name: '設定', exact: true }).click();
    await workspace.getByText('保存済み：ツールを個別に選ぶ').waitFor();
    assert.equal(await page.getByLabel('役割・人格').inputValue(), 'テスト用の役割');
    assert.equal(await workspace.getByLabel('読み取り (read)').isChecked(), true);
    await workspace.getByLabel('無効').check();
    await workspace.getByRole('button', { name: '作業権限を保存' }).click();
    await workspace.getByText('保存済み：無効').waitFor();
    await page.getByRole('button', { name: '初期状態に戻す' }).click();
    await page.getByText('アイコンを初期状態に戻しました。').waitFor();
    await page.locator('nav img.avatar').waitFor({ state: 'detached' });
    const bot = await page.evaluate(async () => (await window.dolphin.list())[0].id);
    await desktop.evaluate(({ ipcMain }, id) => {
      const run = { bot: id, rule: 'aria-to-linear', scheduledAt: 60000, at: 317*60000, text: '【保留】テスト3件', status: 'done', label:'保留', submission: 37, unread: true };
      ipcMain.removeHandler('runs'); ipcMain.removeHandler('acknowledgeRun');
      ipcMain.handle('runs', (_, only) => run.unread || only === 'all' ? [run] : []);
      ipcMain.handle('acknowledgeRun', (_, key) => { if (key !== 37) throw Error('invalid key'); run.unread = false; });
      const items = [id, 'other'].map(bot => ({ bot, id: bot, kind: 'memory', status: 'pending', text: `candidate-${bot}` }));
      ipcMain.removeHandler('inbox'); ipcMain.removeHandler('decide');
      ipcMain.handle('inbox', () => items);
      ipcMain.handle('decide', (_, bot, key, approve) => {
        if (bot !== id || key !== id || approve !== false) throw new Error('wrong Bot decision');
        items.shift();
      });
    }, bot);
    await page.getByRole('button', { name: /Inbox/ }).click();
    await page.getByRole('button', { name: /Inbox.*未確認 1/ }).waitFor();
    await page.getByText(/5時間16分遅れ/).waitFor();
    await page.getByText('チーム調査を依頼').click();
    await page.getByLabel('報告先のホーム').selectOption(bot);
    await page.getByLabel('調査内容').fill('統計の確認');
    await page.getByRole('button', { name: '担当を推薦' }).click();
    await page.getByText('一致：統計').waitFor();
    assert.equal(await page.getByLabel('1件目の担当').inputValue(), bot);
    assert.ok(await page.getByRole('button', { name: '共有内容を確認' }).isEnabled());
    await page.getByRole('button', { name: /あおい さん · 承認待ち 1 件を確認/ }).click();
    await page.getByText(`candidate-${bot}`).waitFor();
    await page.locator('nav .thread-picker').getByRole('button',{name:/調査用/}).click();
    await page.locator('nav .approval-link').filter({hasText:'ホーム'}).click();
    await page.getByText(`candidate-${bot}`).waitFor();
    const reports = page.getByRole('region', { name: '未確認の自動実行結果' });
    await reports.locator('summary').click();
    await reports.getByText('【保留】テスト3件').waitFor();
    await reports.getByRole('button', { name: 'この報告を確認済みにする' }).click();
    await reports.waitFor({ state: 'detached' });
    assert.equal(await page.getByText('candidate-other').count(), 0);
    await page.getByRole('button', { name: '却下' }).click();
    await page.getByLabel('メッセージ').waitFor();
    await page.locator('header').getByRole('button', { name: '設定', exact: true }).waitFor();
    await page.locator('header').getByRole('button', { name: 'タスク', exact: true }).waitFor();
    await page.getByLabel('提案の承認').selectOption('worker');
    await page.getByText(/許可済みの外部操作を含むタスクを自動開始/).waitFor();
    await page.getByLabel('提案の承認').selectOption('ask');
    await page.getByRole('button', { name: 'Inbox · 承認待ち 1' }).waitFor();
    await desktop.evaluate(({ ipcMain }, id) => {
      const job = { bot: id, kind: 'worker', id: 'job', conversation: 12, at: Date.now(), status: 'partial', text: 'テスト作業',
        receipts: [{ key: 'item-1', done: true, note: '確認済みテスト' }], total: 3 };
      ipcMain.removeHandler('inbox'); ipcMain.removeHandler('controlJob');
      ipcMain.handle('inbox', () => [job, { ...job, bot: 'other', text: '他のタスク' }]);
      ipcMain.handle('controlJob', (_, bot, key, action) => {
        if (bot !== id || key !== 'job') throw new Error('wrong job');
        job.status = { pause: 'paused', resume: 'queued', cancel: 'cancelled' }[action];
      });
    }, bot);
    await page.getByRole('button', { name: /Inbox/ }).click();
    await page.getByRole('button', { name: /あおい さん/ }).click();
    await page.locator('.work-card').click();
    await page.locator('summary').filter({ hasText: 'テスト作業' }).waitFor();
    assert.equal(await page.getByText('他のタスク').count(), 0);
    assert.equal(await page.locator('.activity').getByRole('progressbar').evaluate(p => p.value / p.max), 1 / 3);
    await page.locator('.activity').getByRole('button', { name: '一時停止' }).click();
    await page.getByRole('button', { name: '照合して再開' }).waitFor();
    assert.equal(await page.locator('.activity button').filter({ hasText: '再開' }).count(), 1);
    await page.getByRole('button', { name: '照合して再開' }).click();
    await page.getByText('順番待ち', { exact: true }).waitFor();
    await page.getByText('キャンセル', { exact: true }).click();
    await page.getByRole('button', { name: 'タスクをキャンセルする' }).click();
    await page.getByText('キャンセル済み', { exact: true }).waitFor();
    await desktop.evaluate(({ ipcMain }, bot) => {
      const item={bot,id:'split',kind:'worker',text:'資料を分担分析',status:'pending',research:true,
        parts:[{focus:'コストの評価'},{focus:'運用性の評価'}]};
      for(const name of ['inbox','timeline','decide'])ipcMain.removeHandler(name);
      ipcMain.handle('inbox',()=>[item]);
      ipcMain.handle('timeline',()=>({rows:item.result?[{id:'report',role:'assistant',job:'split',batch:1,text:'分担分析の報告'}]:[],pending:[],running:false}));
      ipcMain.handle('decide',(_,owner,key,approved)=>{
        if(owner!==bot||key!=='split'||!approved)throw Error('unexpected analysis decision');
        Object.assign(item,{status:'completed',phase:'completed',batch:1,conversation:23,result:'統合された結論'});
        for(const part of item.parts)Object.assign(part,{state:'done',result:part.focus+'の詳細'});
      });
    },bot);
    await page.getByRole('button', { name: /Inbox/ }).click();
    await page.getByRole('button', { name: /あおい さん · 承認待ち 1 件を確認/ }).click();
    await page.locator('.approval').getByText('コストの評価').waitFor();
    await page.getByRole('button',{name:'分担分析を開始'}).click();
    await page.locator('.conversation').getByText('統合された結論').waitFor();
    await page.locator('.conversation .perspectives summary').click();
    await page.locator('.conversation').getByText('運用性の評価の詳細').waitFor();
    await desktop.evaluate(({ ipcMain }, { id, avatar }) => {
      const paused = { bot: id, kind: 'worker', id: 'old', conversation: 17, at: Date.now(), phase: 'paused', status: 'paused', text: '中断したタスク' };
      const model = { provider: 'openai-codex', modelId: 'gpt-5.6-sol' };
      const bots = [{ ...model, id, displayName: 'あおい さん' }, { ...model, id: 'second', displayName: 'もう一人', avatar }];
      ipcMain.removeHandler('operationDetail');
      globalThis.smokeDetailRequests = [];
      ipcMain.handle('operationDetail', (_, bot, operation, source) => {
        globalThis.smokeDetailRequests.push(operation);
        if (bot !== id || source.thread || source.job) throw new Error('wrong operation');
        if (operation === 'failed') return { input: 'failed command', output: 'sample error' };
        if (operation === 'tool') return { input: 'example command', output: 'one\ntwo\nthree' };
        throw new Error('unknown operation');
      });
      ipcMain.removeHandler('approvalMode');
      ipcMain.handle('approvalMode', () => 'ask');
      let release;
      const delayed = new Promise(resolve => { release = resolve; });
      let answered = false;
      for (const key of ['inbox','list','controlJob','chat','timeline','stopChat']) ipcMain.removeHandler(key);
      ipcMain.handle('list', () => bots);
      ipcMain.handle('inbox', () => [paused, { ...paused, id: 'archived', mergedInto: paused.id, status: 'cancelled', text: '統合前のタスク' }]);
      ipcMain.handle('controlJob', (_, bot, key, action) => {
        if (bot !== id || key !== 'old' || action !== 'resume') throw new Error('unexpected resume');
        paused.status = 'completed';
      });
      const partial = [
        '続きの返答', '', '```dolphin-app', JSON.stringify({ title: '料金試算', columns: 2, duration: 4,
          inputs: [['n','台数',1,8,1,2]], steps: [['cost','mul','n',100],['pos','mul','t',50]],
          cards: [{ type: 'metric', label: '料金', value: 'cost', unit: '円' },
            { type: 'canvas', label: '台数表示', shapes: [['rect',0,0,'cost',100,'mint']] },
            { type: 'svg', label: '移動', shapes: [['circle','pos',100,12,0,'sky']] }],
        }), '```', '', '```dolphin-viz', JSON.stringify({ title: '高度な可視化', theme: 'forest', icon: 'calendar', views: [
          { type: 'planner', title: '日程案', items: [['調査',''],['設計','2026-04-02']] },
          { type: 'radar', title: '性能', max: 10, items: [['速度', 3], ['品質', 8], ['費用', 6]] },
          { type: 'scatter', title: '分布', x: '時間', y: '金額', items: [['サンプルA', -2, 7], ['サンプルB', 0, 7]] },
          { type: 'heatmap', title: '密度', labels: ['北'], columns: ['朝','夜'], values: [[2,9]] },
          { type: 'gantt', title: '計画', items: [['実装', '2026-04-01','2026-04-03'],['検証','2026-04-04','2026-04-04']] },
        ] }), '```', '', '```dolphin-viz', JSON.stringify({ title: '図解サンプル', views: [
          ...['flowchart','architecture','mindmap'].map((type,i) => ({ type, title: ['分岐','構成図','思考地図'][i],
            nodes: [['受付','起点'],['記録','ログを保管'],['分析','集計を作成']], edges: [['受付','記録','保存'],['受付','分析','集計']] })),
        ] }), '```', '', '```dolphin-viz', JSON.stringify({ title: '可視化サンプル', views: [
          { type: 'line', title: '推移', unit: '件', items: [['月曜', 2], ['火曜', 5]] },
          { type: 'donut', title: '構成比', items: [['未処理', 1], ['処理済', 3]] },
          { type: 'flow', title: '工程', items: [['入力', 'データ'], ['確認', '照合する']] },
          { type: 'timeline', title: '経過', items: [['初日', '作業開始']] },
          { type: 'table', title: '実績一覧', columns: ['対象', '金額'], rows: [['東京', 12], ['大阪', 3]] },
        ] }), '```', '', '```libre-md', '## 参加費',
        '~~~ui-script', 'const [n,set]=useState(1);', '~~~',
        '<metric>合計 {n*500} 円</metric>',
        '<button key="add" onClick={()=>set(n+1)}>追加する</button>',
        '<progress value={n} max={10}/>',
      ].join('\n');
      let sentImage, imageKey, replyKey;
      ipcMain.handle('chat', async (event, target, message, request, delivery, thread, images) => {
        if (target === id && message === '' && images?.length === 1 && images[0].startsWith('iVBOR')) {
          imageKey = `chat:${request}`;
          sentImage = 'data:image/png;base64,'+images[0]; return 'received';
        }
        if (target === id && message === '時間のかかる作業') return delayed;
        if (target !== 'second') throw new Error('unexpected proposal');
        replyKey = `chat:${request}`;
        event.sender.send('progress', request, { text: partial, tools: [] });
        await new Promise(resolve => ipcMain.once('smoke-finish-answer', resolve));
        answered = true; return '別のBotの応答';
      });
      ipcMain.handle('stopChat', () => release('停止'));
      ipcMain.handle('timeline', (_, target) => ({ running: false, rows: target === id ? [
        ...(sentImage ? [{ id:imageKey, role:'user', text:'', images:[sentImage] }] : []),
        { id: '1', role: 'tools', calls: [
          { id: 'tool', state: 'ok', name: 'bash', input: 'command: •••', ms: 150, result: '応答 13 文字' },
          { id: 'failed', state: 'error', name: 'bash', input: 'command: •••', result: 'エラー' },
        ] },
        { id: '2', role: 'event', text: paused.status === 'completed' ? '既存のタスクを再開済み' : '一時停止中' },
      ] : answered ? [{ id: replyKey, role: 'user', text: 'すぐ終わる作業' }, { id: '4', role: 'assistant', text: '## 調査結果\n\n別のBotの応答\n\n| 項目 | 結果 |\n|---|---|\n| 接続 | ✅ |\n\n- 復旧済み\n\n`backend_unavailable`' }, { id: '5', role: 'assistant', text: partial + '\n---\n<text>参加者 {n} 人</text>\n```' }] : [] }));
    }, { id: bot, avatar: `data:image/png;base64,${(await readFile(png)).toString('base64')}` });
    await page.getByRole('button', { name: /Inbox/ }).click();
    await page.getByRole('button', { name: /あおい さん/ }).click();
    const success = page.locator('.operation.ok > summary');
    const failure = page.locator('.operation.error > summary');
    await failure.waitFor();
    assert.equal(await page.locator('.operation[open]').count(), 0);
    assert.deepEqual(await desktop.evaluate(() => globalThis.smokeDetailRequests), []);
    await success.click();
    await page.getByText('example command').waitFor();
    assert.equal(await page.locator('.operation pre').last().textContent(), 'one\ntwo\nthree');
    assert.deepEqual(await desktop.evaluate(() => globalThis.smokeDetailRequests), ['tool']);
    await success.click();
    await page.getByText('example command').waitFor({ state: 'detached' });
    await failure.press('Enter');
    await page.getByText('sample error').waitFor();
    await page.locator('.operations > summary').click();
    await page.getByText('sample error').waitFor({ state: 'detached' });
    await desktop.evaluate(({ ipcMain }, bot) => {
      ipcMain.removeHandler('handoff');
      ipcMain.handle('handoff', (_, source, job, recipient, batch) => {
        if (source !== bot || job !== 'old' || recipient !== 'second' || batch !== 0) throw new Error('wrong handoff');
      });
    }, bot);
    await page.locator('.work-card').click();
    assert.equal(await page.locator('.activity').getByText('統合前のタスク').count(), 0);
    await page.getByText('別の Bot に引き継ぐ').click();
    await page.getByLabel('引き継ぎ先').selectOption('second');
    await page.getByRole('button', { name: '引き継いで再開' }).click();
    await page.getByText('もう一人 に引き継ぎました。').waitFor();
    await page.getByRole('button', { name: '閉じる', exact: true }).click();
    await page.getByLabel('メッセージ').fill('タスクを再開して');
    await page.getByRole('button', { name: '送信 ↑' }).click();
    await page.getByText('既存のタスクを再開済み').waitFor();
    await page.getByLabel('メッセージ').fill('');
    await pasteShot();
    await shotPreview.waitFor();
    await page.getByLabel('メッセージ').press('Control+Enter');
    await page.getByAltText('送信した画像 1').waitFor();
    await shotPreview.waitFor({ state:'detached' });
    await page.getByLabel('メッセージ').fill('時間のかかる作業');
    // No persisted text row is returned for this request. Observe both DOM commits.
    const order = page.locator('.conversation').evaluate(log => new Promise(resolve => {
      const states = [];
      const observer = new MutationObserver(() => {
        const user = [...log.querySelectorAll('.user')].find(el => el.textContent.includes('時間のかかる作業'));
        const status = log.querySelector('.assistant [role=status]');
        if (user || status) states.push(user ? (status ? 'both' : 'user') : 'status');
        if (status) {
          observer.disconnect();
          resolve([states[0], user?.nextElementSibling?.contains(status)]);
        }
      });
      observer.observe(log, { subtree:true, childList:true });
    }));
    await page.getByRole('button', { name: '送信 ↑' }).click();
    await page.getByRole('button', { name: '応答を停止' }).waitFor();
    await page.locator('.assistant [role=status]').waitFor();
    assert.deepEqual(await order, ['user',true]);
    assert.equal(await page.getByAltText('送信した画像 1').count(),1);
    await page.getByRole('button', { name: 'もう一人' }).click();
    await page.getByLabel('メッセージ').fill('すぐ終わる作業');
    await page.getByRole('button', { name: '送信 ↑' }).click();
    // Interact before the later document blocks and closing fence arrive.
    await page.locator('.liui').getByText('参加費', { exact: true }).waitFor();
    await page.getByText('合計 500 円').waitFor();
    await page.getByRole('progressbar', { name: '進捗' }).waitFor();
    const advanced = page.getByRole('region', { name: '高度な可視化' });
    assert.equal(await advanced.getAttribute('data-theme'), 'forest');
    await advanced.getByLabel('配色テーマ').selectOption('violet');
    await advanced.getByLabel('1件目の項目').fill('仕様確認');
    await advanced.getByLabel('1件目の日付').fill('2026-04-01');
    await advanced.getByLabel('1件目を完了').check();
    await advanced.getByRole('button', { name: '全画面表示' }).click();
    await page.getByRole('dialog', { name: '全画面表示' }).waitFor();
    const rows = advanced.locator('.viz-plan-row');
    await rows.first().locator('.viz-grip').dragTo(rows.last().locator('.viz-grip'));
    assert.equal(await advanced.getByLabel('2件目の項目').inputValue(), '仕様確認');
    await advanced.getByRole('button', { name: '2件目を上へ' }).click();
    await advanced.getByRole('button', { name: '計画をプレビュー' }).click();
    const preview = page.getByRole('dialog', { name: '計画のプレビュー' });
    await preview.getByText('完了 · 2026-04-01 · 仕様確認', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'hidden' });
    await advanced.getByRole('button', { name: '元のサイズに戻す' }).click();
    await advanced.getByRole('button', { name: '全画面表示' }).waitFor();
    assert.equal(await advanced.getByLabel('1件目の項目').inputValue(), '仕様確認');
    assert.equal(await advanced.getAttribute('data-theme'), 'violet');
    await advanced.getByRole('button', { name: '＋ 項目を追加' }).click();
    assert.ok(await advanced.getByRole('button', { name: '計画をプレビュー' }).isDisabled());
    await advanced.getByRole('button', { name: '3件目を除く' }).click();
    await advanced.getByRole('button', { name: '性能' }).click();
    await advanced.getByRole('button', { name: /品質/ }).click();
    await advanced.locator('[aria-live]').filter({ hasText: '品質 · 8 / 10' }).waitFor();
    await advanced.getByRole('button', { name: '分布' }).click();
    await advanced.getByRole('button', { name: /サンプルB/ }).click();
    await advanced.locator('[aria-live]').filter({ hasText: 'サンプルB · 0, 7' }).waitFor();
    await advanced.getByRole('button', { name: '密度' }).click();
    await advanced.getByRole('button', { name: '北 夜 9' }).click();
    await advanced.getByText('北 · 夜：9').waitFor();
    await advanced.getByRole('button', { name: '日程案' }).click();
    assert.equal(await advanced.getByLabel('1件目の項目').inputValue(), '仕様確認');
    await advanced.getByRole('button', { name: '計画', exact: true }).click();
    await advanced.getByRole('button', { name: '検証' }).click();
    await advanced.getByText(/検証 · .*1日間/).waitFor();
    const diagrams = page.getByRole('region', { name: '図解サンプル' });
    for (const name of ['分岐','構成図','思考地図']) {
      await diagrams.getByRole('button', { name, exact: true }).click();
      await diagrams.getByRole('button', { name: /記録/ }).click();
      await diagrams.locator('.viz-focus:visible').filter({ hasText: 'ログを保管' }).waitFor();
    }
    const viz = page.getByRole('region', { name: '可視化サンプル' });
    await viz.getByRole('button', { name: /月曜/ }).click();
    await viz.locator('.viz-value:visible').filter({ hasText: '2 件' }).waitFor();
    await viz.getByRole('button', { name: '構成比' }).click();
    await viz.getByRole('button', { name: /処理済/ }).click();
    await viz.locator('.viz-ring text').filter({ hasText: '75.0%' }).waitFor();
    await viz.getByRole('button', { name: '工程' }).click();
    await viz.getByText('2. 確認').click();
    await viz.getByText('照合する').waitFor();
    await viz.getByRole('button', { name: '経過' }).click();
    await viz.getByText('作業開始').waitFor();
    await viz.getByRole('button', { name: '実績一覧' }).click();
    await viz.getByRole('button', { name: /金額/ }).click();
    assert.equal(await viz.locator('tbody td').first().innerText(), '大阪');
    await viz.getByRole('searchbox').fill('東京');
    assert.equal(await viz.locator('tbody tr').count(), 1);
    const add = page.getByRole('button', { name: '追加する' });
    await add.click();
    const original = await add.elementHandle();
    await page.getByText('合計 1000 円').waitFor();
    await desktop.evaluate(({ ipcMain }) => ipcMain.emit('smoke-finish-answer'));
    await page.getByText('別のBotの応答').waitFor();
    assert.equal(await page.locator('.user').getByText('すぐ終わる作業',{exact:true}).count(),1);
    await page.getByRole('heading', { name: '調査結果' }).waitFor();
    assert.equal(await page.locator('.assistant table:not(.viz table)').count(), 1);
    assert.equal(await viz.getByRole('searchbox').inputValue(), '東京');
    assert.equal(await page.locator('.assistant code').getByText('backend_unavailable').count(), 1);
    await page.getByRole('button', { name: '送信 ↑' }).waitFor();
    // Both the original metric and the appended block must use the same state.
    await page.getByText('合計 1000 円').waitFor();
    await page.getByText('参加者 2 人').waitFor();
    assert.ok(await original.evaluate(el => el.isConnected && el === document.activeElement));
    await page.keyboard.press('Enter');
    await page.getByText('参加者 3 人').waitFor();
    await page.getByRole('button', { name: '停止してリセット' }).click();
    await page.getByText('参加者 3 人').waitFor({ state: 'detached' });
    await page.locator('.liui').getByRole('button', { name: '再開' }).click();
    await page.getByText('合計 500 円').waitFor();
    assert.equal(await page.locator('.assistant img.avatar').count(), 2);
    await page.locator('.assistant img.avatar').first().evaluate(img => img.decode());
    assert.equal(await page.locator('.user .bubble').count(), 1);
    const left = await page.locator('.assistant .bubble').first().boundingBox();
    const right = await page.locator('.user .bubble').boundingBox();
    const icon = await page.locator('.assistant img.avatar').first().boundingBox();
    assert.ok(icon.x + icon.width < left.x && left.x < right.x);
    const mini = page.getByRole('region', { name: '料金試算' });
    await mini.getByRole('button', { name: 'ミニアプリを開く' }).click();
    await mini.getByText('200 円', { exact: true }).waitFor();
    await mini.getByLabel('台数', { exact: true }).press('ArrowRight');
    await mini.getByText('300 円', { exact: true }).waitFor();
    await mini.getByRole('button', { name: '再生', exact: true }).click();
    await mini.locator('svg circle:not([cx="0"])').waitFor();
    await mini.getByRole('button', { name: '一時停止' }).click();
    assert.equal(await mini.locator('canvas').evaluate(c => c.getContext('2d').getImageData(10,10,1,1).data[3]), 255);
    await mini.getByRole('button', { name: 'この版を端末に保存' }).click();
    await mini.getByText('現在の設定をこの端末のミニアプリに保存しました。').waitFor();
    await mini.getByRole('button', { name: 'アプリを閉じる' }).click();
    await page.getByRole('button', { name: 'ミニアプリ', exact: true }).click();
    const library = page.getByRole('dialog', { name: '保存したミニアプリ' });
    await library.getByText('300 円', { exact: true }).waitFor();
    await library.getByRole('button', { name: '修正依頼を下書き' }).click();
    assert.match(await page.getByLabel('メッセージ').inputValue(), /料金試算.*\n変更したい点：$/);
    await page.getByLabel('メッセージ').fill('');
    await page.getByRole('button', { name: /あおい さん/ }).click();
    await page.getByRole('button', { name: '応答を停止' }).click();
    await page.getByRole('button', { name: '送信 ↑' }).waitFor();
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
    console.log('Desktop smoke passed');
  } catch (error) { console.error(await page.locator('body').innerText()); throw error; }
} finally {
  await desktop?.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}

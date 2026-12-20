// Real Durable documents, accelerated time and a scripted provider. No shared profile or network tools.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';
import { createModels, fauxAssistantMessage as message, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { openDolphin } from '../src/dolphin.ts';

const dir = await mkdtemp(join(tmpdir(), 'dolphin-endurance-'));
const update = (action, n, note) => message([fauxToolCall('job_update', {
  action, ...(n ? { key: `entry-${n}` } : {}), note, total: 117,
})], { stopReason: 'toolUse' });
async function runWork() {
  const models = createModels();
  const fake = fauxProvider(); models.setProvider(fake.provider);
  const model = `${fake.getModel().provider}/${fake.getModel().id}`;
  const open = () => openDolphin(join(dir, 'simulation'), models, 'desktop');
  let app = await open();
  const realNow = Date.now;
  let now = realNow(); Date.now = () => now;
  const snapshots = [];
  try {
    await app.create('alpha', model, 'demo', '整理担当');
    await app.create('beta', model, 'demo', '企画担当');
    const id = await app.worker('alpha', '資料を分類して一覧に登録する。元の記録と登録先を照合し、登録済みの場合は重複して作成しない。');
    let n = 0;
    for (let batch = 1; batch <= 25; batch++) {
      now += 120000;
      const seq = [];
      const hold = batch === 14;
      const end = Math.min(117, n + (hold ? 1 : 5));
      while (n < end) {
        n++;
        seq.push(update('checkpoint', n, '照合中'), update('item_done', n, `資料 ${n} の分類と登録内容を照合しました。`));
      }
      const note = hold ? '登録先の候補が2件あります。どちらを採用しますか？' : n === 117 ? '完了しました。' : '次の5件を確認します。';
      seq.push(hold ? update('question', 67, note) : update(n === 117 ? 'completed' : 'partial', 0, note),
        message(`今回の処理で累計 ${n} 件になりました。\n分類と元資料との照合を行い、登録結果を確認しました。\n${note}`));
      if (hold) {
        const first = seq.shift();
        seq.unshift(async () => {
          snapshots.push({ inbox: await app.inbox(), timeline: await app.timeline('alpha'), list: await app.list() });
          return first;
        });
      }
      fake.setResponses(seq);
      await app.tick();
      const inbox = await app.inbox();
      assert.equal(inbox[0].status, hold ? 'blocked' : n === 117 ? 'completed' : 'partial');
      assert.equal(inbox[0].receipts.filter(r => r.done).length, n);
      assert.equal(inbox[0].batch, batch);
      if ([13, 14, 25].includes(batch)) snapshots.push({ inbox, timeline: await app.timeline('alpha'), list: await app.list() });
      if (batch === 7 || hold) { await app.close(); app = await open(); }
      if (hold) {
        now += 3600000; await app.tick();
        assert.equal((await app.inbox())[0].status, 'blocked');
        await app.controlJob('alpha', id, 'resume', { batch, answer: '最初の候補を使用' });
      }
    }
    const [final] = await app.inbox();
    assert.equal(new Set(final.receipts.map(r => r.key)).size, 117);
    assert.equal(final.log.length, 25);
    assert.equal((await app.history('beta')).length, 0);
    return snapshots;
  } finally { Date.now = realNow; await app.close(); }
}

let desktop;
try {
  const snapshots = await runWork();
  const packaged = process.argv.includes('--packaged');
  desktop = await _electron.launch({
    executablePath: packaged ? join(process.cwd(), process.env.DOLPHIN_BUILD_DIR || 'release', 'win-unpacked/Dolphin.exe') : undefined,
    args: [`--user-data-dir=${dir}`, ...(packaged ? [] : ['dist/desktop/entry.cjs'])],
    env: { ...process.env, DOLPHIN_HOME: join(dir, 'home'), PI_CODING_AGENT_DIR: join(dir, 'pi') },
  });
  const page = await desktop.firstWindow(); page.setDefaultTimeout(6000);
  await page.getByLabel('表示名').waitFor();
  const [a, b] = await page.evaluate(async () => {
    const api = window.dolphin;
    return [await api.create('整理 担当', 'openai-codex/gpt-6.3-astra', 'demo'), await api.create('企画担当', 'openai-codex/gpt-6.3-astra', 'demo')];
  });
  await page.reload();
  await page.getByRole('button', { name: '＋ グループ' }).click();
  await page.getByLabel('グループ名').fill('会議室');
  await page.getByLabel('整理 担当').check(); await page.getByLabel('企画担当').check();
  await page.getByRole('button', { name: 'グループを作成' }).click();
  const input = page.getByLabel('グループへのメッセージ');
  await input.fill('@unknown test');
  assert.ok(await page.getByRole('button', { name: '送信 ↑' }).isDisabled());
  // Keep real group creation and routing UI; do not submit any real model requests.
  await desktop.evaluate(({ ipcMain }, members) => {
    const turns = [];
    for (const key of ['postGroup', 'groupHistory']) ipcMain.removeHandler(key);
    ipcMain.handle('postGroup', (_, id, text, targets, request) => {
      if (targets.length !== 1 || targets[0] !== members[turns.length]) throw new Error('wrong addressee');
      turns.push({ id: request, text, replies: [{ bot: targets[0], result: `response ${turns.length}` }] });
    });
    ipcMain.handle('groupHistory', () => turns);
  }, [a, b]);
  await input.fill('@整理 担当 test'); await page.getByRole('button', { name: '送信 ↑' }).click();
  await page.getByText('response 0').waitFor();
  await page.getByRole('button', { name: '@企画担当' }).click(); await input.fill('next');
  await page.getByRole('button', { name: '送信 ↑' }).click(); await page.getByText('response 1').waitFor();
  for (const snapshot of snapshots) {
    await desktop.evaluate(({ ipcMain }, data) => {
      for (const [key, value] of Object.entries({ ...data, approvalMode: 'ask', rules: [], jobTrace: [] })) {
        ipcMain.removeHandler(key); ipcMain.handle(key, () => value);
      }
    }, snapshot);
    await page.reload();
    await page.locator('.work-card').waitFor();
    const batch = snapshot.inbox[0].batch;
    for (const [width, height] of [[1060, 760], [760, 560], [700, 520]]) {
      await desktop.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), [width, height]);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const metrics = await page.evaluate(() => ({
        chat: document.querySelector('ol.conversation').clientHeight,
        send: document.querySelector('.chat button[type=submit]').getBoundingClientRect().bottom,
        height: innerHeight, cards: document.querySelectorAll('.work-card').length,
        bubbles: document.querySelectorAll('.assistant').length,
      }));
      console.log({ batch, status: snapshot.inbox[0].status, width, ...metrics });
      if (process.env.DOLPHIN_CAPTURE_DIR) await page.screenshot({ path: join(process.env.DOLPHIN_CAPTURE_DIR, `${snapshot.inbox[0].status}-${width}.png`) });
      assert.equal(metrics.cards, 1); assert.equal(metrics.bubbles, 0);
      assert.ok(metrics.send <= metrics.height && metrics.chat >= metrics.height * 0.35);
    }
    if (snapshot.inbox[0].status === 'running') {
      await desktop.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('guideJob');
        ipcMain.handle('guideJob', (_, id, key, text) => {
          if (id !== 'alpha' || text !== '表で報告して') throw new Error('wrong instruction');
        });
      });
      await page.locator('.work-card').click();
      await page.getByRole('button', { name: 'このタスクに追加指示' }).click();
      await page.getByLabel('メッセージ').fill('表で報告して');
      await page.getByRole('button', { name: 'タスクに指示', exact: true }).click();
      await page.getByText(/タスクへの追加指示を記録しました/).waitFor();
    }
    if (snapshot.inbox[0].status === 'blocked') {
      await page.locator('nav').getByText(/判断が必要/).waitFor();
      await page.locator('.work-card').click();
      await page.getByRole('button', { name: 'この項目を保留して残りを続行' }).waitFor();
      await page.getByLabel('回答・追加指示').fill('最初の候補を使用');
      await page.getByText('実行履歴 · 14 件').waitFor();
      if (process.env.DOLPHIN_CAPTURE_DIR) await page.screenshot({ path: join(process.env.DOLPHIN_CAPTURE_DIR, 'decision.png') });
      await desktop.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('controlJob');
        ipcMain.handle('controlJob', (_, bot, key, action, decision) => {
          if (bot !== 'alpha' || action !== 'resume' || decision.answer !== '最初の候補を使用' || decision.batch !== 14) throw new Error('answer mismatch');
        });
      });
      await page.getByRole('button', { name: '回答して再開' }).click();
      await page.getByText('再開を受け付けました。').waitFor();
    }
  }
} finally {
  if (desktop) await desktop.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}

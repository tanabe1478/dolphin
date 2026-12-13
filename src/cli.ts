import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { webhookServer } from './webhook.ts';
import { isBotId, openDolphin } from './dolphin.ts';

const help = `node src/cli.ts <command>
  models [provider]
  auth [provider]  (default: openai-codex)
  create <表示名> <provider/model> "役割"
  list
  mcp <id>
  remember <id> "覚えておくこと"
  chat <id> "メッセージ" [requestId]
  schedule <id> <ISO日時（Z または ±HH:MM 付き）> "メッセージ"
  tick
  runs
  listen [port]
  result <予約ID>`;

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd || cmd === '--help') return console.log(help);
  const models = await ModelRuntime.create();
  try {
    await run(models, cmd, args);
  } finally {
    await models.settleCredentialWrites();
  }
}

async function run(models: ModelRuntime, cmd: string, args: string[]) {
  if (cmd === 'auth' && args.length <= 1) {
    const provider = args[0] ?? 'openai-codex';
    if (!models.getModels(provider).length) throw new Error(`未対応のプロバイダー: ${provider}`);
    if (!models.hasConfiguredAuth(provider)) throw new Error(`${provider}: 未設定。Pi で /login ${provider} を実行してください。`);
    console.log(`${provider}: 設定あり${models.isUsingOAuth(provider) ? ' (OAuth)' : ''}（接続未確認）`);
    return;
  }
  if (cmd === 'models' && args.length <= 1) {
    for (const m of models.getAvailableSnapshot()) {
      if (!args[0] || m.provider === args[0]) console.log(`${m.provider}/${m.id}`);
    }
    return;
  }
  const base = process.env.DOLPHIN_HOME || join(homedir(), '.dolphin');
  if (cmd === 'listen' && args.length <= 1) {
    const port = Number(args[0] ?? 8765);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(help);
    const server = webhookServer(process.env.DOLPHIN_WEBHOOK_SECRET ?? '', async (id, event, accepted) => {
      const app = await openDolphin(base, models, 'tick');
      try { return await app.webhook(id, event, accepted); }
      finally { await app.close(); await models.settleCredentialWrites(); }
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.once('close', resolve);
      server.listen(port, '127.0.0.1', () => console.error(`http://127.0.0.1:${port}/events`));
    });
    return;
  }
  const app = await openDolphin(base, models, cmd === 'tick' ? 'tick' : 'interactive');
  try {
    const [id, value, extra] = args;
    if (cmd === 'mcp' && args.length === 1) {
      console.log(JSON.stringify(await app.mcpTools(id), null, 2));
    } else if (cmd === 'tick' && !args.length) {
      const wake = await app.tick();
      console.log(JSON.stringify({ active: wake.active, next: wake.at === undefined ? null : new Date(wake.at).toISOString(), errors: wake.errors }));
      if (wake.errors) process.exitCode = 1;
    } else if (cmd === 'runs' && !args.length) {
      console.log(JSON.stringify(await app.runs(), null, 2));
    } else if (cmd === 'schedule' && args.length === 3) {
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(value)) throw new Error(help);
      console.log(await app.schedule(id, Date.parse(value), extra));
    } else if (cmd === 'result' && args.length === 1 && /^\d+$/.test(id)) {
      console.log(JSON.stringify(await app.result(Number(id))));
    } else if (cmd === 'create' && args.length === 3) {
      // Retain the original CLI's predictable IDs for existing scripts.
      if (isBotId(id)) {
        await app.create(id, value, extra);
        console.log(`作成しました: ${id}`);
      } else {
        const key = await app.createNamed(id, value, extra);
        console.log(`作成しました: ${id} (ID: ${key})`);
      }
    } else if (cmd === 'list' && !args.length) {
      for (const b of await app.list()) console.log(`${b.id}\t${b.displayName}\t${b.provider}/${b.modelId}`);
    } else if (cmd === 'remember' && args.length === 2) {
      await app.remember(id, value);
      console.log('保存しました。');
    } else if (cmd === 'chat' && (args.length === 2 || args.length === 3)) {
      const requestId = extra ?? randomUUID();
      console.error(`requestId: ${requestId}`);
      console.log(await app.chat(id, value, requestId));
    } else throw new Error(help);
  } finally {
    await app.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

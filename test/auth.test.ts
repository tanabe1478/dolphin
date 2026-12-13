import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

test('CLI uses the selected Pi profile for Codex without printing credentials', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-auth-'));
  const run = (...args: string[]) => spawnSync(process.execPath, args, {
    env: { ...process.env, OPENAI_API_KEY: '', OPENCODE_GO_API_KEY: '', PI_CODING_AGENT_DIR: dir, DOLPHIN_HOME: join(dir, 'data') },
    encoding: 'utf8', timeout: 10000,
  });
  try {
    const missing = run('src/cli.ts', 'auth');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('/login openai-codex');
    await writeFile(join(dir, 'auth.json'), JSON.stringify({
      'opencode-go': { type: 'api_key', key: 'fake-go-key' },
      'openai-codex': { type: 'oauth', access: 'fake-access', refresh: 'fake-refresh', expires: Date.now() + 3600000 },
    }));
    const available = run('src/cli.ts', 'models');
    expect(available.status, available.stderr).toBe(0);
    expect(available.stdout).toMatch(/^openai-codex\//m);
    expect(available.stdout).toMatch(/^opencode-go\//m);
    expect(available.stdout).not.toMatch(/^openai\/|fake-go-key|fake-access|fake-refresh/m);
    const configured = run('src/cli.ts', 'auth');
    expect(configured.status, configured.stderr).toBe(0);
    expect(configured.stdout).toContain('OAuth');
    expect(configured.stdout + configured.stderr).not.toMatch(/fake-access|fake-refresh/);
    const resolved = run('--input-type=module', '-e', `
      import { ModelRuntime } from '@earendil-works/pi-coding-agent';
      const runtime = await ModelRuntime.create();
      const model = runtime.getModel('openai-codex', 'gpt-6.3-astra');
      if (!model || (await runtime.getAuth(model))?.auth.apiKey !== 'fake-access') process.exitCode = 1;
      await runtime.settleCredentialWrites();
    `);
    expect(resolved.status, resolved.stderr).toBe(0);
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 35000);

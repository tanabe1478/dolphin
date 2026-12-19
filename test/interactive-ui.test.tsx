import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';
import { MarkdownText } from '../ui/Markdown.tsx';

test('saved App fences and mixed documents mount as widgets, ordinary code stays code', () => {
  const block = (language: string) => '```' + language + '\nfunction App(){return <text>test</text>}\n```';
  const content = [block('dolphin-ui'), block('libre-ui'), '```libre-md\n## 参加費\n```', block('jsx')].join('\n\n');
  const html = renderToStaticMarkup(<MarkdownText>{content}</MarkdownText>);
  expect(html.match(/class="liui"/g)).toHaveLength(3);
  expect(html).toContain('class="language-jsx"');
});

test('desktop advertises both Libre formats without changing CLI prompts for the same bot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-libre-'));
  const models = createModels(), faux = fauxProvider();
  models.setProvider(faux.provider);
  const prompts: string[] = [];
  faux.setResponses([0, 1].map(() => input => {
    prompts.push(input.messages.filter(m => m.role === 'system').flatMap(m => Object.values(m.sections ?? {})).join('\n'));
    return fauxAssistantMessage('ok');
  }));
  try {
    for (const mode of ['interactive', 'desktop'] as const) {
      const app = await openDolphin(dir, models, mode);
      try {
        if (mode === 'interactive') await app.create('demo', `${faux.getModel().provider}/${faux.getModel().id}`, 'helper');
        await app.chat('demo', '参加費を計算したい', mode);
      } finally { await app.close(); }
    }
    expect(prompts[0]).not.toMatch(/libre-(ui|md)/);
    expect(prompts[1]).toContain('```libre-ui');
    expect(prompts[1]).toContain('```libre-md');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

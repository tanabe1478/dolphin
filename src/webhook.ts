import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { z } from 'zod';

const Event = z.strictObject({
  rule: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  id: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/),
  timestamp: z.number().int(),
});

type Deliver = (id: string, event: string, accepted: (submission: number, duplicate: boolean) => void) => Promise<boolean>;

export function webhookServer(secret: string, deliver: Deliver) {
  if (secret.length < 32) throw new Error('DOLPHIN_WEBHOOK_SECRET に32文字以上のランダムな秘密を設定してください。');
  return createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/events') return res.writeHead(404).end();
    const signature = req.headers['x-dolphin-signature'];
    if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return res.writeHead(401).end();
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return res.writeHead(413).end();
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      const mac = createHmac('sha256', secret).update(body).digest();
      if (!timingSafeEqual(mac, Buffer.from(signature, 'hex'))) return res.writeHead(401).end();
      let event: z.infer<typeof Event>;
      try { event = Event.parse(JSON.parse(body.toString('utf8'))); }
      catch { return res.writeHead(400).end(); }
      if (Math.abs(Date.now() - event.timestamp) > 300000) return res.writeHead(401).end();
      const found = await deliver(event.rule, event.id, (submission, duplicate) => {
        res.writeHead(202, { 'Content-Type': 'application/json' }).end(JSON.stringify({ submission, duplicate }));
      });
      if (!found) res.writeHead(404).end();
    } catch {
      if (!res.headersSent) res.writeHead(503, { 'Retry-After': '5' }).end();
      else console.error('Webhook 受付後の実行に失敗しました。tick で再開してください。');
    }
  });
}

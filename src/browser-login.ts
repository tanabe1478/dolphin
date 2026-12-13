import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

export type OpenBrowser = (url: string) => Promise<void>;

// A single-use loopback callback. Only the provider-specific code constructs the authorization URL.
export async function browserLogin(provider: string, issuer: string, open: OpenBrowser,
  authorize: (redirect: string) => Promise<URL>) {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const callback = Promise.withResolvers<string>();
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? '/', 'http://127.0.0.1');
    const iss = url?.searchParams.get('iss');
    if (req.method !== 'GET' || url?.pathname !== '/callback' || url.searchParams.get('state') !== state ||
        (iss != null && iss !== issuer)) {
      res.writeHead(400).end(); return;
    }
    const code = url.searchParams.get('code');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('このタブを閉じて Dolphin に戻ってください。');
    if (code && !url.searchParams.has('error')) callback.resolve(code);
    else callback.reject(new Error(`${provider} の認証がキャンセルされました。`));
  });
  const timer = setTimeout(() => callback.reject(new Error(`${provider} 認証がタイムアウトしました。`)), 180000);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('認証ポートを開けません。');
    const redirect_uri = `http://127.0.0.1:${address.port}/callback`;
    const url = await authorize(redirect_uri);
    if (url.origin !== issuer) throw new Error('認証先が一致しません。');
    const params = { redirect_uri, response_type: 'code', state, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url') };
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    const [, code] = await Promise.all([open(url.href), callback.promise]);
    return { redirect_uri, code, code_verifier: verifier, grant_type: 'authorization_code' };
  } finally {
    clearTimeout(timer);
    server.close(); server.closeAllConnections();
  }
}

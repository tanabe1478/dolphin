// This standalone page never loads Electron preload, model-generated content, or remote scripts.
export const mobilePage = `<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Dolphin Mobile</title>
<link rel="stylesheet" href="/mobile.css"><main><small>DOLPHIN · MOBILE</small><h1>PC に接続</h1>
<p id="status" role="status">認証を準備しています…</p><strong id="code"></strong>
<button id="action" disabled>パスキーでログイン</button>
<aside>接続テスト専用です。会話やファイルへのアクセスはありません。</aside></main>
<script src="/passkey.js"></script><script src="/mobile.js"></script></html>`;
export const mobileStyle = `body{background:#101923;color:#eef6ff;font:17px/1.65 system-ui;margin:0}
main{max-width:420px;margin:12vh auto;padding:24px}small,strong{color:#67e8cc;letter-spacing:.13em}
strong{font-size:2rem}h1{font-size:1.7rem}button{font:inherit;font-weight:700;background:#67e8cc;color:#101923;
width:100%;padding:14px;border:0;border-radius:14px;margin:18px 0}button:disabled{opacity:.5}aside{font-size:.85rem;color:#b6c6d6}`;
export const mobileScript = `
const action = document.getElementById('action'), statusText = document.getElementById('status'), code = document.getElementById('code');
let secret = location.hash.slice(1);
history.replaceState(null,'','/');
let connected = false;
function paint(message) {
  statusText.textContent = message;
  action.textContent = secret ? 'パスキーを作成' : connected ? 'ログアウト' : 'パスキーでログイン';
  action.disabled = false;
}
async function post(path, body={}) {
  const result = await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'});
  if (!result.ok) throw Error();
  return result.json();
}
let timer;
function lock() { clearTimeout(timer); connected=false; code.textContent=''; paint('パスキーで本人確認してください。'); }
window.addEventListener('pageshow',event=>{ if (event.persisted) lock(); });
document.addEventListener('visibilitychange',()=>{if(document.hidden && connected){lock();post('logout').catch(()=>{});}});
action.onclick = async () => {
  action.disabled=true;
  try {
    if (connected) { await post('logout'); lock(); return; }
    if (secret) {
      const optionsJSON = await post('register',{secret});
      secret='';
      const response = await SimpleWebAuthnBrowser.startRegistration({optionsJSON});
      const result = await post('register-finish',response);
      code.textContent=result.code;
      paint('この番号をPCと照合してPCで許可した後、ログインしてください。');
    } else {
      const optionsJSON = await post('login');
      const response = await SimpleWebAuthnBrowser.startAuthentication({optionsJSON});
      await post('login-finish',response);
      await post('status');
      code.textContent=''; connected=true; paint('認証に成功しました。PC に接続しました。');
      timer=setTimeout(lock,15*60000);
    }
  } catch { paint('操作できませんでした。PC側の登録状態・有効期限と接続を確認してください。'); }
};
paint(secret?'自分のPCで発行したQRコードの場合のみ登録してください。':'登録済みのブラウザで本人確認してください。');`;

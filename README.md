# Dolphin

Pi Durable 1.10.0 を使った個人用 Bot デスクトップアプリ・CLI。Node.js 24、Orca 不要。

## デスクトップ版（Electron + React）

```sh
npm ci
npm start
```

Windows x64 用のインストーラーは `npm run installer` で `release/` に作成する（開発用の署名なし NSIS）。`node desktop/smoke.mjs --packaged` は `release/win-unpacked/Dolphin.exe` を一時プロファイルで検証する。インストール版の「アプリ設定」で Windows ログイン時にトレイで起動する設定を切り替えられる。既定はオフ。アンインストール前に自動起動を解除すること。

作成時は「表示名」に日本語・空白・絵文字などを入力できる（例：秘書のあおい 🐬）。内部 ID は自動生成される。既存 Bot の表示名は初期状態では従来の ID。「設定」から表示名を変更しても会話・記憶・MCP 権限・自動実行の紐づけは変わらない。同じ表示名は重複登録できない。

初回は Electron 本体のダウンロードが必要。Pi でログイン済みのモデルを選んで Bot を作成する。モデル一覧は認証状態に関係なくカタログ全体を表示する。CLI と同じ保存先を使う。チャットは Ctrl + Enter または送信ボタンで送信する。Pi Durable の進捗から生成中の回答、実行中のツール名、再試行予定を表示する。短い回答では途中経過なしで完了することもある。履歴は直近200エントリのユーザー・アシスタントのテキストのみ。

Bot を選んで「自動実行」を開くと、設定・状態・次回予定を確認できる。会話で作成したルールはモデルを呼ばずに一時停止・再開できる。ファイルのルールは読み取り専用。結果は左の「自動実行の履歴」で確認する。「MCP」→「接続を確認」は、許可されたローカルサーバーを起動してツール一覧と入力スキーマを取得する。「MCP」のサーバー管理では登録・変更・削除と、選択中の Bot に許可するツール名の編集ができる。引数とツール名は1行に1つずつ記入する。許可欄を空にすると、その Bot からの利用を停止する。起動コマンド・引数は全 Bot で共有し、削除は他の Bot の許可や環境変数も削除する。保存・削除前に確認画面が出る。環境変数の値は画面に渡さず、更新時も保持する。コマンド引数は画面に表示されるため、秘密は入れない。変更は次に Core を開いたときから有効。

「設定」ではモデル・人格（`SOUL.md`）・長期記憶（`MEMORY.md`）を個別に保存できる。モデル変更は次回実行から適用され、過去の会話も新しいモデルに送信され得る。保存前に画面を切り替えると設定の編集中の内容は破棄される。読み込み後に CLI などから対象が変更された場合は保存を拒否する。入力を退避してから再度開くこと。

**起動時から既存の予約・自動実行・中断した作業も処理する。** 試用には別の `DOLPHIN_HOME` を指定する。閉じるボタンではトレイに格納し、終了はトレイの右クリックメニューから行う。終了時は実行中の処理を待つ。デスクトップ版が次回期限に合わせて `tick` を実行し、設定変更の検出のため最長60秒間隔で確認する。バックグラウンド処理中も通常チャットと履歴参照は可能。設定変更と次の定期チェックは処理が終わるまで待つ。非フォーカス時にデスクトップの `tick` で完了した自動実行は件数のみ OS に通知する。Webhook の待ち受けは別途 `listen` が必要。

`npm run smoke` は一時ディレクトリで実際に Electron を起動し Bot 作成とウィンドウの非表示を検査する。モデルに送信しない。

### Inbox・承認待ち・Worker

- 直接のチャットで Bot が `propose` ツールを使って記憶や作業を提案すると、Inbox に承認待ちとして表示される。モデル次第で候補が出ないこともある。秘密を含む情報は入力しない。却下しても提案内容は履歴に残る。
- 記憶候補は承認後に `MEMORY.md` に追加する。Bot の設定で確認なしの自動保存を選択すると、直接チャットが正常に完了したときだけその入力の候補を追加する。予約・Worker からは提案できない。自動保存失敗時は Inbox を確認する。
- 作業提案を承認するか、メッセージ入力欄の「別の会話でバックグラウンド実行」で直接依頼する。後者は再確認なし。次の実行時に Worker が独立した Pi Durable Conversation で作業する。Home の会話履歴は渡さないので必要な情報を依頼文に含める。モデルは依頼時点、人格・記憶・許可した MCP は実行時のものを利用する。結果は Inbox に残る。
- 承認の対象は記憶候補と作業提案のみ。MCP 呼び出しごとの承認ではない。外部への変更を伴うツールの許可に注意する。

## CLI

`create` は日本語の表示名にも対応。従来の ID 形式で指定すると互換性のためそのまま ID として使う。`list` は内部 ID・表示名・モデルを表示する。以降の CLI 操作や `mcp.json`・`automations.json` の手動設定には、表示名ではなく内部 ID を使う。

```sh
npm ci
node src/cli.ts auth
node src/cli.ts models openai-codex
node src/cli.ts create reviewer openai-codex/gpt-6.3-astra "設計のレビュー担当。判断の理由を簡潔に説明する。"
node src/cli.ts list
node src/cli.ts remember reviewer "回答は日本語を希望"
node src/cli.ts chat reviewer "レビューを依頼する際の確認事項を3つ挙げて"
```

## Pi のログインを使う

Pi で `/login openai-codex` を済ませていれば、`openai-codex/…` の Bot はそのログインを使う。未設定の場合だけ Pi でログインしてから上の手順を実行する。`auth [provider]` は設定の有無のみ、`models [provider]` はカタログのみを表示する。トークンの有効性や契約上のモデル利用可否を確認するには `chat` が必要。

Pi SDK の `ModelRuntime` が Pi と同じプロファイル（既定 `~/.pi/agent`、変更時は `PI_CODING_AGENT_DIR`）から認証とモデル設定を読む。Dolphin は認証情報をコピーしない。OAuth 更新時は SDK が Pi 側の認証情報を書き換える。信頼できるプロファイルだけを指定すること。

`openai/…` は `openai-codex/…` とは別で API 課金の対象になり得る。`OPENAI_API_KEY` や `ANTHROPIC_API_KEY` も引き続き利用できる。既存 Bot のプロバイダーは自動変更しない。

保存先は `~/.dolphin`（`DOLPHIN_HOME` で変更可能。作成後は同じ絶対パスを使う）。`bots/<id>/SOUL.md` と `MEMORY.md` は直接編集でき、次のリクエストで読み直す。手動の `remember` に加えてデスクトップの Inbox で記憶候補を管理できる。既定ではモデルにファイル操作やシェルを許可していない。会話と両ファイルの内容はモデルに送られ、以前の内容も SQLite の履歴に残る。秘密情報を記録しないこと。

`dolphin.sqlite` の root Conversation に Bot 台帳を持ち、各 Home は独立した Conversation。`writer.sqlite` は同じ保存先への複数プロセスの同時書き込みを防ぐロック用。明示的に `listen` を起動した場合を除き CLI は常駐しない。次の `chat` で未完了の処理も再開するため、他の Bot の保留中の入力も実行され得る。中断したときは表示された requestId を指定して同じ入力を再送する。

```sh
node src/cli.ts chat reviewer "同じ入力" <requestId>
```

同一 Home の同じ ID は既存の受付結果を参照する。別の依頼には使い回さない。モデルへの通信自体は再試行され得る。作成中に失敗してホームだけが残った場合は、内容を確認して別の場所に退避してから再作成する。既存フォルダは上書きしない。

## Google Workspace・Linear（デスクトップ版）

Bot を選択 →「MCP」→「サービス連携」で設定する。Orca や Orca Cloud のアカウントは不要。認証情報は Bot ごとに Electron の `safeStorage` で暗号化して `bots/<内部ID>/connectors.enc` に保存する。Windows では現在の OS ユーザーに紐づく。別の OS ユーザーにコピーしても復号できない。連携解除はローカルの情報を削除するだけで、必要に応じてサービス側でも許可を取り消す。設定変更は次に Core を開いたときから適用され、実行中の処理は中断しない。

**チャット・自動実行・Worker が同じ権限を使う。** 書き込みは明示的に許可した場合だけで、実行ごとの承認はない。メールなどの外部データはモデルに渡り、会話にも残る。まず読み取りだけで試す。デスクトップ版の自動実行を利用すること。単独の CLI、`listen` は OS 暗号化した連携を読み込まない。`dolphin-google` と `dolphin-linear` は組み込みサーバー名として予約。

### Google Workspace

1. [Google Cloud Console](https://console.cloud.google.com/) の自分のプロジェクトで必要な API だけを有効にする。Gmail API、Google Calendar API、Google Drive API、Google Docs API、Google Sheets API、People API（連絡先）。
2. Google Auth Platform で同意画面を設定。外部・テスト中なら自分をテストユーザーに追加。クライアントを **デスクトップ アプリ** として作り、OAuth クライアントの JSON をダウンロードする。サービスアカウントの鍵とは異なる。JSON はリポジトリやチャットに貼らない。
3. 「Google Workspace」を展開し必要なサービスを選ぶ。「JSON を選択して Google に接続」→ OS ブラウザで認証 → Dolphin でアカウントと権限を確認。認証時のみ localhost に一時的なコールバックを開く。外部・テスト中は Google の制限で短期間で再認証が必要になることがある。
4. 「接続を確認」でツール一覧を確認する。Google は一覧取得だけでは API の有効化や実際の読み取り権限を検証しない。チャットで「今日のカレンダーの予定を教えて」などを試す。

| サービス | 読み取り | 追加で許可できる操作 |
| --- | --- | --- |
| Gmail | 検索・本文・最新 ID | 下書き作成（送信ツールなし。OAuth の `gmail.compose` 自体は送信も可能） |
| Calendar | カレンダー一覧・期間内の予定 | 出席者なしの予定作成 |
| Drive | ファイル名などのメタデータ検索 | ルートにフォルダ作成 |
| Docs | 本文とリビジョン | 新規作成・リビジョン一致時の末尾追記 |
| Sheets | A1 範囲の値 | RAW で行追加 |
| Contacts | 名前・メールアドレス一覧 | なし |

監視例：「`dolphin-google` の `gmail_latest` を引数 `{}`、path `["latestId"]` で5分ごとに監視して。変化したら受信トレイを検索し、重要なメールを要約して。返信はしないで」。初回は基準値のみ。最新 ID の変化なのでアーカイブでも発火し得る。個々の新着配送やプッシュ通知ではない。

### Linear

[Linear の公式 MCP](https://linear.app/docs/mcp) に直接接続する。Linear の個人設定 → Security & access でアクセス先と権限を絞った API キーを発行し、「Linear」に入力する。既定は `https://mcp.linear.app/mcp/readonly`。書き込みを許可したときだけ `/mcp` を使う。接続時に表示されたツール名だけを許可する。ツール構成や権限を変更する場合は再接続。`watch` は読み取り専用エンドポイントにもあるツールだけが対象。例：「Linear で自分に割り当てられた未完了の課題を一覧にして」。Orca Cloud 経由のメンション受信や Linear アプリとしての返信は対象外。

## Bot ごとの MCP ツール（ローカル stdio）

`~/.dolphin/mcp.json`（`DOLPHIN_HOME` 指定時はその直下）に設定する。以下は例で、実際のサーバーの起動コマンド・ツール名に置き換える。

```json
{
  "mcpServers": {
    "inbox": {
      "command": "node",
      "args": ["C:/tools/inbox-server.mjs"],
      "allow": { "reviewer": ["search_messages", "get_message"] }
    }
  }
}
```

`node src/cli.ts mcp reviewer` は実際にサーバーを起動し、公開されたツールのうち許可したものの名前・説明・入力スキーマを表示する。LLM は呼ばない。空の一覧なら Bot ID とツール名を確認する。設定は CLI 起動ごとに読み直す。既存の Bot にも適用される。

通常の `chat` と予約実行で、Bot は `mcp_list` で探索し `mcp_call` で呼び出す。呼び出し時にも Bot とサーバーとツール名の組を検査する。`allow` は必須で、記載のない Bot には提供しない。Pi や Orca の MCP 設定は自動継承しない。接続は必要時のみで CLI 終了時に閉じる。任意の HTTP サーバー、汎用 MCP OAuth、購読は未対応。

**信頼するローカルサーバーだけを登録すること。** サーバーはユーザー権限で動作し、サンドボックスではない。作業ディレクトリは Dolphin の保存先。任意の `env` 設定は平文なので秘密はサーバー側で管理する。ツールの引数と結果は会話履歴に残り、モデルにも送信される。外部コンテンツによる誤操作を避けるため、まず読み取り専用のツール・アカウントに限定する。許可した操作には都度の承認はなく、予約実行でも使える。

MCP は Bot が起きた後に使う能力であり、プロセスが終了した状態での新着通知ではない。`schedule` から検索を依頼する場合、新着がなくてもモデルを呼ぶ。変化を検知してからモデルを呼ぶ場合は次の `watch` を使う。

## 繰り返し・変更監視・Webhook

### 会話で設定する

```sh
node src/cli.ts chat reviewer "平日の毎朝9時（日本時間）に、今日の確認事項をまとめて。IDはmorningで登録して"
node src/cli.ts chat reviewer "自分の自動実行の一覧を見せて"
node src/cli.ts chat reviewer "morning を平日の朝8時半（日本時間）に変更して"
node src/cli.ts chat reviewer "morning を一時停止して"
node src/cli.ts chat reviewer "morning を再開して"
```

Bot は Pi Durable の `automation` ツールで cron・変更監視・Webhook を管理する。会話で作ったルールは SQLite に保存され、同じ Bot への直接のチャットからのみ変更できる。予約・Webhook などで起動したターンからの管理操作は拒否する。直接のチャットでは別途確認画面を出さずに変更が反映される。ファイルで設定したルールは一覧のみ。ID は全 Bot・両方式で重複させない。

会話で作った cron は登録時に次回時刻を決める。タイムゾーン省略時は実行環境のローカル時刻。監視の初回基準値は次の `tick` で取得する。**登録だけでは OS が Dolphin を起動するようにはならない**。定期的な `tick`、Webhook 用の `listen` は別途必要。

### ファイルで設定する

保存先直下の `automations.json` に配列で記述する。使うルールだけを残す。下の `watch` は `search_messages` が `structuredContent` として `{ "latestId": "..." }` を返す場合の例。実際の引数・戻り値に合わせて変更する。

```json
[
  {
    "id": "morning", "type": "cron", "bot": "reviewer",
    "cron": "0 9 * * 1-5", "timezone": "Asia/Tokyo",
    "prompt": "今日の確認事項を3つに絞って"
  },
  {
    "id": "changes", "type": "watch", "bot": "reviewer",
    "cron": "*/15 * * * *", "server": "inbox", "tool": "search_messages",
    "args": { "limit": 1 }, "path": ["latestId"],
    "prompt": "inbox の最新メッセージを検索し、対応が必要なら理由をまとめて。返信はしないこと。"
  },
  {
    "id": "ready", "type": "webhook", "bot": "reviewer",
    "prompt": "連携先に更新があったので、最新の状況を調べて報告して"
  }
]
```

- **開始**: 保存後に `node src/cli.ts tick` を一度実行する。初回は次回時刻の登録と監視の基準値取得のみ。時刻判定は `tick` だけで行う。以後は OS のタスクスケジューラなどから定期的に `tick` を起動する。`listen` はタイマーを動かさない。
- **日時**: cron は分・時・日・月・曜日の5項目。`timezone` は省略すると UTC。停止中に複数回分の期限を過ぎた場合、次の `tick` で1回にまとめる。
- **監視**: `mcp.json` で許可した読み取り専用ツールを指定する。実際に読み取り専用かは利用者が確認すること。`structuredContent` がなければ `content` を使う。`path` はキーの列（例: `["0", "text"]`）。省略時は全体。選択値の JSON のハッシュだけを保存し、前回と異なるときだけ固定の `prompt` を Home に送る。取得データ自体はプロンプトに挿入しない。削除や並び替えでも変化し得るため、目的に合う安定した値を選ぶ。取得失敗・パス欠落時は基準を維持し、`tick` は `errors` に ID を表示して非ゼロで終了する。
- **停止・変更**: `"enabled": false` にして `tick` を実行するかルールを削除する。設定変更後は新しい基準で開始する。すでに受け付けた入力は取り消さない。
- **結果**: `node src/cli.ts runs` は直近100件の受付と回答を新しい順に表示する。単発の `schedule` は別途 `result` を使う。

### ローカル Webhook 受信（任意）

32文字以上のランダムな共有鍵を環境変数 `DOLPHIN_WEBHOOK_SECRET` に設定し、`node src/cli.ts listen 8765` を起動する。待ち受け先は `127.0.0.1` のみ。送信側も同じ鍵を使い、次の形式で通知する（Node.js の `.mjs` の例）。

```js
import { createHmac } from 'node:crypto';
const body = JSON.stringify({ rule: 'ready', id: 'build-123', timestamp: Date.now() });
const signature = createHmac('sha256', process.env.DOLPHIN_WEBHOOK_SECRET).update(body).digest('hex');
const response = await fetch('http://127.0.0.1:8765/events', {
  method: 'POST', body, headers: { 'x-dolphin-signature': signature }
});
console.log(response.status, await response.text());
```

本文はこの3項目のみ、最大4096バイト。タイムスタンプは UNIX ミリ秒で前後5分以内。署名は本文の生バイト列に対する HMAC-SHA256（小文字 hex）。イベントごとに異なる `id` を付ける。同じ Home・ルール・ID の再送は既存の受付を返す。`202` は保存完了で、回答は `runs` で確認する。他の処理が保存先を使用中などで `503` なら同じ ID で時刻と署名を更新して再送する。共有鍵は全 Webhook ルールを起動できるため信頼できる送信元に限定する。外部サービス固有の署名やペイロードには変換が必要。

## イベント駆動の単発実行

```sh
node src/cli.ts schedule reviewer 2030-01-01T09:00:00+09:00 "前回の議論から確認事項をまとめて"
node src/cli.ts tick
node src/cli.ts result 14
```

`14` は例。`schedule` が返した数値を使う。予約は一度限りで、時刻はタイムゾーン必須。`schedule` は SQLite にタスクを登録するだけ。登録直後に `tick` を呼ぶと、Pi Durable が予約を休眠状態にし、実行可能な処理がなくなったところで `{"active":false,"next":"2030-01-01T00:00:00.000Z"}` のように次回起動時刻を UTC で返して終了する。`next` が `null` なら次の時刻指定はない。`next` にはモデルの再試行時刻も含まれる。

**自動起動は未設定**。期限以降に手動または OS のタスクスケジューラから再び `tick` を呼ぶ。遅れて起動しても期限の過ぎた予約を処理する。通常の `chat` も同じ Harness を再開するため、予約が実行されることがある。重複起動でロックに失敗した場合は後で再実行する。

期限到達時、Home Chat への入力受付とタイマー完了を同じコミットで保存する。`tick` の終了は回答成功を意味しない。`result` は処理を起動せず、予約の状態を返す。`sleeping` は時刻待ち、`placed` は入力済み、`done` は回答付き、`unanswered` は回答失敗。予約は元の Home Chat と文脈を共有し、実行にはその時点の Pi 認証が必要。

`npm run check` で型検査、`npm test` で実 SQLite と Pi AI の faux provider を使ったオフラインテスト。Node.js の `node:sqlite` に関する ExperimentalWarning が表示される場合がある。

# 自動実行と予約

[← README](../README.md)

デスクトップ版では「設定」→「自動実行」でルールと次回予定を確認し、結果は Inbox で確認する。会話で作ったルールは画面から一時停止・再開できる。以下の CLI 例では [CLI ガイド](cli.md) の `reviewer` を使う。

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

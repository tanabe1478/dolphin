# CLI・Pi 認証・データ保存

[← README](../README.md)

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

Pi で `/login openai-codex` を済ませていれば、`openai-codex/…` の Bot はそのログインを使う。未設定の場合だけ Pi でログインしてから上の手順を実行する。`auth [provider]` は設定の有無のみ、`models [provider]` は Pi の認証設定で利用可能と判定されたチャットモデルを表示する。トークンの有効性や契約上のモデル利用可否を確認するには `chat` が必要。

Pi SDK の `ModelRuntime` が Pi と同じプロファイル（既定 `~/.pi/agent`、変更時は `PI_CODING_AGENT_DIR`）から認証とモデル設定を読む。Dolphin は認証情報をコピーしない。OAuth 更新時は SDK が Pi 側の認証情報を書き換える。信頼できるプロファイルだけを指定すること。

`openai/…` は `openai-codex/…` とは別で API 課金の対象になり得る。`OPENAI_API_KEY` や `ANTHROPIC_API_KEY` も引き続き利用できる。既存 Bot のプロバイダーは自動変更しない。

## 保存先と中断時の再送

保存先は `~/.dolphin`（`DOLPHIN_HOME` で変更可能。作成後は同じ絶対パスを使う）。`bots/<id>/SOUL.md` と `MEMORY.md` は直接編集でき、次のリクエストで読み直す。手動の `remember` に加えてデスクトップのチャットで記憶候補を管理できる。既定ではモデルにファイル操作やシェルを許可していない。会話と両ファイルの内容はモデルに送られ、以前の内容も SQLite の履歴に残る。秘密情報を記録しないこと。

`dolphin.sqlite` の root Conversation に Bot 台帳を持ち、各 Home は独立した Conversation。`writer.sqlite` は同じ保存先への複数プロセスの同時書き込みを防ぐロック用。明示的に `listen` を起動した場合を除き CLI は常駐しない。次の `chat` で未完了の処理も再開するため、他の Bot の保留中の入力も実行され得る。中断したときは表示された requestId を指定して同じ入力を再送する。

```sh
node src/cli.ts chat reviewer "同じ入力" <requestId>
```

同一 Home の同じ ID は既存の受付結果を参照する。別の依頼には使い回さない。モデルへの通信自体は再試行され得る。作成中に失敗してホームだけが残った場合は、内容を確認して別の場所に退避してから再作成する。既存フォルダは上書きしない。

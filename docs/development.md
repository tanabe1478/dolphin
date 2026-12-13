# ビルドとテスト

[← README](../README.md)

## Windows インストーラー

Windows x64 用のインストーラーは `npm run installer` で `release/` に作成する（開発用の署名なし NSIS）。`node desktop/smoke.mjs --packaged` は `release/win-unpacked/Dolphin.exe` を一時プロファイルで検証する。インストール版の「アプリ設定」で Windows ログイン時にトレイで起動する設定を切り替えられる。既定はオフ。アンインストール前に自動起動を解除すること。

## テスト

`npm run smoke` は一時ディレクトリで実際に Electron を起動し、作成・設定・下書き・承認・操作などを検査する。`npm run smoke:long` は模擬プロバイダー・加速時計・実 SQLite で117件を25バッチに分け、再起動2回・判断待ち・再開を経た状態を Electron に読み込む。3サイズで送信ボタン、報告集約と会話領域を確認し、グループの宛先も検査する。実モデルや外部業務には送信しない。

`npm run check` で型検査、`npm test` で実 SQLite と Pi AI の faux provider を使ったオフラインテスト。Node.js の `node:sqlite` に関する ExperimentalWarning が表示される場合がある。

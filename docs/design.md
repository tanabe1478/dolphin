# UI design workflow

Dolphin のUIは、実装とFigmaを次の役割に分けて管理します。

- **Figma**: 見た目の基準。`03 Screens` のレイアウト、`02 Components` の状態、`01 Foundations` の値に実装を合わせる。
- **実装 (`ui/`)**: 動作、実データ、権限、アクセシビリティを担う。サンプル文言・件数・状態は固定せず、Windows のウィンドウ操作はネイティブのまま維持する。
- **デザイントークン**: Figma Variables を `ui/style.css` の `:root` に反映する。自動同期は行っていない。

## Figma file

[Dolphin UI Design System](https://www.figma.com/design/OwyAnCYrKcuNADluOnJr0R)

ページ構成:

- `00 Cover`: 方針と状態
- `01 Foundations`: 色、書体、角丸、影
- `02 Components`: 再利用するUI部品
- `03 Screens`: 承認済みの画面設計
- `99 AI Playground`: AIが作成・変更する下書き

## Current coverage

- Foundations: CSS由来の18色、UI/等幅書体、角丸、影
- Components: タイトルバー、サイドバー、ナビゲーション、アバター、ボタン、入力、切り替え、メッセージ、操作履歴、Markdown、タスクカード、ワークスペース、サービス接続、ツール、活動表示、設定トグル
- Screens: `Desktop / Chat`（1060×760）、`Compact / Chat`（700×520）、`Desktop / Inbox`、`Desktop / Bot Settings`、`Desktop / MCP`、`Desktop / Activity`、`Desktop / App Settings`（デスクトップ画面は各1060×760）
- Saved versions: `Initial foundation`、`Core components v1`、`Chat screens v1`、`Supporting screens v1`（各段階の変更前バージョンも保存）

## Change flow

1. 見た目や操作設計を変える場合は、Figmaの対象フレームまたは選択範囲へのリンクをIssueや依頼に添える。
2. AIによる新規案は原則として `99 AI Playground`、複製フレーム、または複製ファイルに作る。
3. 人が確認した案だけを `02 Components` または `03 Screens` に反映する。
4. 実装後は画面とFigmaを比較し、意図的な差分かを確認する。実装を機械的にFigmaへ上書きしない。
5. 色・余白・角丸などを変更した場合は、CSSトークンとFigma Variablesの対応も確認する。

小さな不具合修正はコードを先に直して構いません。新しい画面、共通部品、配色、情報設計を伴う変更はFigmaで合意してから実装します。

## MCP

開発エージェントはFigmaのリモートMCPを使用します。個人のOAuth情報はユーザー設定に保存し、リポジトリには追加しません。

安全のため、Figma MCPで本番相当のページを変更するときは次を守ります。

- ファイルまたは選択範囲のリンクを明示する
- 大きな変更を一度に行わず、基礎・部品・画面に分ける
- 既存ページへ書き込む前に複製または保存バージョンを作る
- MCPの生成結果は人がFigma上で確認する

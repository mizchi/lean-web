# lean-web

ブラウザの Monaco Editor で Lean 4 のコードを編集し、型エラー、未解決ゴール、`#eval` の値を確認する Playground。入力が 350 ms 止まると自動で再検査する。Cmd/Ctrl+Enter で即座に検査できる。波線にカーソルを合わせると診断が表示され、下部の結果をクリックすると該当箇所に移動する。「開く」で手元の `.lean` ファイルを読み込める。編集内容はタブ内に保持する。

## ローカルで試す

Node.js 24.4.0 以上、pnpm、Git、curl、just を使う。TUI とネイティブ検査には elan も必要。

```sh
just web
```

`just web` を実行し、ターミナルに表示された URL を開く。既定では起動時に OS が空きポートをランダムに割り当てる。ブックマークなどで URL を固定するには、`just web 9000` のようにポートを指定する。この場合の URL は http://127.0.0.1:9000/lean-web/ になる。

`just build` は静的サイトを `dist/lean-web/` に生成する。`just web` はビルド後に [serve.mjs](serve.mjs) で配信する。WASM の共有メモリに必要なクロスオリジン分離はサイト配下の Service Worker が設定する。HTTPS または loopback の URL でトップレベルのタブを開く。

## 家庭教師に質問する

ログイン済みの `claude` または `agy` CLI がある環境で `just tutor` を実行し、ターミナルに表示された URL を開いて「家庭教師」を選ぶ。`just web` と同様に、既定では起動時にランダムな空きポートを使う。`just tutor 9000` で起動すると http://127.0.0.1:9000/lean-web/ で開ける。固定の回答で試すには `LEAN_WEB_TUTOR_MOCK=1 just tutor` を使う。

`just tutor` はサイトをビルドしてから Node.js で [tutor.mjs](tutor.mjs) を起動する。ビルド済みの `dist/` を使う場合は `node tutor.mjs` で直接起動できる。プロキシ単体のテストは `node --test tests/tutor.test.mjs tests/materials.test.mjs` で実行できる。

家庭教師と教材の API は `tutor.mjs` が配信するページから使える。サーバーの起動ごとに新しいセッショントークンを発行し、教材の一覧・本文の取得を含む各リクエストにブラウザが自動で添える。`just web` と GitHub Pages では質問・相談・教材の読み書き・資料のアップロードが無効になり、Lean の編集と検査はそのまま使える。

質問したい箇所にカーソルを置き、必要ならコードを選択する。ヒントはゴールの言い換え（L0）、概念・補題（既定の L1）、方針（L2）から選べる。一手分（L3）や修正全体（L4）のコードが欲しいときは、段階を選んで質問にもその旨を書く。「エディタに適用」で質問送信時の選択範囲を置き換える。未選択または空白だけなら、送信時のカーソル位置に挿入する。送信後にコードを編集した場合は再度質問する。

「送信」を押すと、質問とヒントの段階、ファイル名、リビジョン、カーソル位置、選択範囲、周辺コード、直近の検査結果（`#eval` の出力を含む）、選択中の教材の冒頭 4,000 文字をローカルのプロキシ経由で選択した AI に渡す。音声入力はブラウザの音声認識を使い、認識結果を質問欄に入れる。音声はブラウザによって外部で処理される場合がある。

どちらの CLI にも標準入力からプロンプトを渡す。既定の Claude はツールを無効にする。agy は一時ディレクトリで `--sandbox --mode plan --disable-slash-commands` を指定し、入出力に `stream-json` を使う。回答は届いた分から順に表示する。途中のテキストを取得できない場合は全文を一度に表示する。適用したコードは Ctrl+Z で取り消せる。

質問と教材相談は Claude と agy を合わせて同時に 2 件まで。`LEAN_WEB_TUTOR_MOCK=1` で固定の回答を返す場合はこの上限の対象外。資料の抽出は別枠で同時に 2 件まで。各上限に達すると HTTP 429 を返す。接続が切れると、そのリクエストの CLI を終了する。

## 教材を作って学ぶ

`just tutor` の「教材」で学びたいテーマを相談する。「下書きに反映」で回答中の Markdown を取り込み、編集して「教材として保存」を押す。保存済みの教材を選ぶと本文を表示する。Lean コードの「エディタに読み込む」は現在のバッファを置き換える。教材の選択を解除すると家庭教師への送信内容から教材が外れる。

保存済みの教材を選んで下書きを編集し、「教材を更新」を押すと同じ教材を更新できる。読み込み時の `updatedAt` が現在の版と異なるとサーバーは HTTP 409 を返し、下書きは画面に残る。

参考資料を選択するとローカルのプロキシがテキストを抽出する。PDF には `pdftotext`、EPUB には `unzip` が必要。EPUB の本文は 4,096 ファイルまでで、書籍の指定順に読む。読み順を取得できない場合はファイル名順に読む。相談時は直近 6 往復の相談履歴と下書き、選択中の資料の先頭 12,000 文字までを AI に送る。

- 教材は `materials/<id>.md` に保存する。質問、相談、教材保存の JSON は各 1 MiB まで。
- PDF / EPUB は 20 MiB まで。原本は抽出後に破棄し、`materials/sources/<id>.txt` に 2,000,000 文字まで保存する。ブラウザには先頭 60,000 文字までを返す。
- `materials/` は Git の追跡対象外。環境変数 `LEAN_WEB_MATERIALS_DIR` で保存先を変更できる。教材の公開や再ビルドによる消失を防ぐため、`dist/` と静的配信ディレクトリの外を指定する。

## WASM とプレビュー

ブラウザ版は Lean **4.33.0-pre** のブラウザ用ビルドを使う。WASM と対応するライブラリのリビジョンは `62b6a229`。初回は圧縮済み WASM 約 17 MiB と `Init` スナップショット約 100 MiB を読み込む。標準ライブラリのオブジェクトファイルは必要になったときに同じサイトから取得する。Lean の検査はブラウザ内で完結する。

ローカルの Chromium では、サンプル表示後に短い `#eval` を編集してから結果が変わるまで約 1.8 秒だった。明示的な `import` を加えると、その環境を Worker ごとに読み直す。`Std.Data.HashMap` の検査には同じ端末で数十秒かかる。

各 Worker は `lean --json --incr-load` でバッファ全体を検査する。編集が続くと前の Worker を終了する。ブラウザに同梱するモジュールは `Init`、`Std`、`Lean`、`Batteries`。独自の Lake プロジェクトや mathlib は下記の TUI で開ける。

`just wasm` はリポジトリの `.cache/emsdk/` に Emscripten **4.0.22** を用意し、固定した Lean の静的ライブラリから `lean.wasm` と `lean.js` を再リンクする。上流リリースの SHA-256 で両方を検証してからサイトに組み込む。この手順と高速な `just build` が使う配布バイナリは同一。取得元とハッシュは [build.mjs](scripts/build.mjs) にある。再リンク時のみ、上流の `cauli/lean4` のスクリプトを実行するために `python3` が必要。[上流のリンクキット](https://github.com/cauli/lean4/releases/tag/browser-62b6a22-compact1) · [ライブラリの配布元](https://github.com/live-codes/browser-lean/tree/a8aed095534e67061e2626b94e8e69193099091d/public)

## GitHub Pages

リポジトリの **Settings → Pages → Source** で **GitHub Actions** を選ぶ。`main` で **Actions → Lean Web → Run workflow** を実行すると、WASM の再リンク、Chromium での E2E、Pages へのデプロイの順に進む。push と pull request ではビルドと E2E を実行する。配布ディレクトリの中身がプロジェクトサイトの `/lean-web/` に対応する。[workflow](.github/workflows/pages.yml)

## Zed 拡張

Lean のコードと証明ゴールを左右に並べる拡張は、[mizchi/zed-lean-extension](https://github.com/mizchi/zed-lean-extension) に移動した。インストール手順とサンプルもそちらにある。

## ターミナル版とテスト

```sh
just tui
just tui /path/to/project/Example.lean
```

TUI は Node.js の標準ライブラリで動作し、elan 経由で `lean` または `lake env lean` を起動する。Ctrl+R または F5 で検査、Ctrl+Q で終了する。編集内容はメモリ上にだけ保持する。付属の例題にはネイティブ Lean 4.36.0 を使う。Lake の依存モジュールを使うファイルは、そのプロジェクトで先に `lake build` しておく。

`just test` は Node.js のテスト（家庭教師、教材、資料抽出、ネイティブ検査、ハイライト）と Playwright のブラウザテストを実行する。EPUB のテストには `unzip` が必要。`pdftotext` がない環境では PDF のテストをスキップする。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
just test
```

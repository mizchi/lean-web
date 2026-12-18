# lean-web

ブラウザ内で Lean 4 のコードを編集し、型エラー、未解決ゴール、`#eval` の値を確認する Playground。入力が 350 ms 止まると自動で再検査する。「開く」で手元の `.lean` ファイルを読み込める。編集内容はタブ内に保持する。

## ローカルで試す

Node.js 24 以上、pnpm、Git、curl、just を使う。TUI とネイティブ検査には elan も必要。

```sh
just web
# http://127.0.0.1:8741/lean-web/
```

`just build` は静的サイトを `dist/lean-web/` に生成する。`just web` はビルド後に [serve.mjs](serve.mjs) で配信する。ポートは `just web 9000` のように指定できる。WASM の共有メモリに必要なクロスオリジン分離はサイト配下の Service Worker が設定する。HTTPS または loopback の URL でトップレベルのタブを開く。

## 家庭教師に質問する

ログイン済みの `claude` CLI がある環境で `just tutor` を実行し、http://127.0.0.1:8741/lean-web/ の「家庭教師」を開く。ポートを変えるには `just tutor 9000` のように指定する。固定の回答で試すには `LEAN_WEB_TUTOR_MOCK=1 just tutor` を使う。

`just tutor` はサイトをビルドしてから Node.js で [tutor.mjs](tutor.mjs) を起動する。ビルド済みの `dist/` を使う場合は `node tutor.mjs` で直接起動できる。プロキシ単体のテストは `node --test tests/tutor.test.mjs` で実行できる。`just web` と GitHub Pages には質問用のプロキシはない。

質問したい箇所にカーソルを置き、必要ならコードを選択する。ヒントはゴールの言い換え（L0）、概念・補題（既定の L1）、方針（L2）から選べる。一手分（L3）や修正全体（L4）のコードが欲しいときは、段階を選んで質問にもその旨を書く。「エディタに適用」で、適用時の選択範囲を置き換える。選択がなければカーソル位置に挿入する。

「送信」を押すと、質問とヒントの段階、ファイル名、リビジョン、カーソル位置、選択範囲、周辺コード、直近の検査結果（`#eval` の出力を含む）をローカルのプロキシ経由で Claude に渡す。音声入力はブラウザの音声認識を使い、認識結果を質問欄に入れる。音声はブラウザによって外部で処理される場合がある。

## WASM とプレビュー

ブラウザ版は Lean **4.33.0-pre** のブラウザ用ビルドを使う。WASM と対応するライブラリのリビジョンは `62b6a229`。初回は圧縮済み WASM 約 17 MiB と `Init` スナップショット約 100 MiB を読み込む。標準ライブラリのオブジェクトファイルは必要になったときに同じサイトから取得する。ファイルのアップロードや検査 API は使わない。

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

`just test` は Node.js のテスト（家庭教師、ネイティブ検査、ハイライト）と Playwright のブラウザテストを実行する。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
just test
```

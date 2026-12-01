# lean-web

ブラウザ内で Lean 4 のコードを編集し、型エラー、未解決ゴール、`#eval` の値を確認する Playground。入力が 350 ms 止まると自動で再検査する。「開く」で手元の `.lean` ファイルを読み込める。編集内容はタブ内に保持する。

## ローカルで試す

Node.js 24、pnpm、Python 3、Git、curl、just を使う。

```sh
just web
# http://127.0.0.1:8741/lean-web/
```

`just build` は静的サイトを `dist/lean-web/` に生成する。HTTP サーバーはこのディレクトリのファイルを配信するだけでよい。WASM の共有メモリに必要なクロスオリジン分離はサイト配下の Service Worker が設定する。HTTPS または loopback の URL でトップレベルのタブを開く。

## WASM とプレビュー

ブラウザ版は Lean **4.33.0-pre** のブラウザ用ビルドを使う。WASM と対応するライブラリのリビジョンは `62b6a229`。初回は圧縮済み WASM 約 17 MiB と `Init` スナップショット約 100 MiB を読み込む。標準ライブラリのオブジェクトファイルは必要になったときに同じサイトから取得する。ファイルのアップロードや検査 API は使わない。

ローカルの Chromium では、サンプル表示後に短い `#eval` を編集してから結果が変わるまで約 1.8 秒だった。明示的な `import` を加えると、その環境を Worker ごとに読み直す。`Std.Data.HashMap` の検査には同じ端末で数十秒かかる。

各 Worker は `lean --json --incr-load` でバッファ全体を検査する。編集が続くと前の Worker を終了する。ブラウザに同梱するモジュールは `Init`、`Std`、`Lean`、`Batteries`。独自の Lake プロジェクトや mathlib は下記の TUI で開ける。

`just wasm` は リポジトリの `.cache/emsdk/` に Emscripten **4.0.22** を用意し、固定した Lean の静的ライブラリから `lean.wasm` と `lean.js` を再リンクする。上流リリースの SHA-256 で両方を検証してからサイトに組み込む。この手順と高速な `just build` が使う配布バイナリは同一。取得元とハッシュは [build.py](scripts/build.py) にある。[上流のリンクキット](https://github.com/cauli/lean4/releases/tag/browser-62b6a22-compact1) · [ライブラリの配布元](https://github.com/live-codes/browser-lean/tree/a8aed095534e67061e2626b94e8e69193099091d/public)

## GitHub Pages

リポジトリの **Settings → Pages → Source** で **GitHub Actions** を選ぶ。`main` で **Actions → Lean Web → Run workflow** を実行すると、WASM の再リンク、Chromium での E2E、Pages へのデプロイの順に進む。push と pull request ではビルドと E2E を実行する。配布ディレクトリの中身がプロジェクトサイトの `/lean-web/` に対応する。[workflow](.github/workflows/pages.yml)

## Zed 拡張

Lean のコードと証明ゴールを左右に並べる拡張は、[mizchi/zed-lean-extension](https://github.com/mizchi/zed-lean-extension) に移動した。インストール手順とサンプルもそちらにある。

## ターミナル版とテスト

```sh
just tui
just tui /path/to/project/Example.lean
```

TUI には uv と elan が必要。Ctrl+R または F5 で検査、Ctrl+Q で終了する。付属の例題にはネイティブ Lean 4.36.0 を使う。Lake の依存モジュールを使うファイルは、そのプロジェクトで先に `lake build` しておく。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
just test
```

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

## Zed で証明をプレビューする

Zed の開発拡張 **Lean Web Preview** は、編集中の Lean ファイルに対応する証明ゴール、ローカル仮定、期待される型、診断、`#eval` の値を Markdown ペインに表示する。エディタ上の未保存の変更も対象になる。

1. Rust を rustup で、Lean を elan で用意し、このリポジトリのルートで `just zed` を実行する。
2. Zed の拡張一覧で **Install Dev Extension** を選び、このリポジトリの [zed](zed) ディレクトリを指定する。拡張 ID は既存の Lean 4 拡張と同じ `lean4`。インストールしたプロファイルではこちらが有効になる。
3. プロジェクトフォルダーを Zed で開き、[Scratch.lean](Scratch.lean) を選ぶ。初回は拡張が `.lake/InfoView.md` を開く。Markdown ソースが開いた場合は、そのタブで **markdown: open preview to the side** を実行し、左ペインを Lean ファイルに戻す。
4. `decide` の先頭にカーソルを置くと `⊢ triangle 4 = 10` が見える。`#eval triangle 6` の引数を `7` に変えると、保存する前に評価値が `21` から `28` に変わる。

ペインを再表示するには Lean ファイルを選び、コマンドパレットで **lsp command selector: toggle → Lean 4: Open InfoView** を実行する。生成先の `.lake/InfoView.md` を直接開くこともできる。

Zed 版はホストの Lean を使う。プロジェクトルートに `lakefile.toml` または `lakefile.lean` があれば `lake serve --`、単独ファイルなら `lean --server` を起動する。Lake プロジェクトでは Lake ファイルを含むフォルダーを開く。開発拡張はビルドしたチェックアウトのプロキシを使うので、移動後は `just zed` と開発拡張の再インストールを行う。

[Zed の起動処理](zed/src/lib.rs) と、[固定した上流の InfoView 実装](vendor/zed-lean4) を個別に変更できる。`just test-zed` は単独ファイルとローカルの Lake ライブラリを使うプロジェクトの両方で、カーソル移動、未保存の変更、評価値、エラー表示を検証する。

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

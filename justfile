set positional-arguments

default:
    @just --list

build:
    pnpm install --frozen-lockfile
    pnpm build

# Emscripten 4.0.22 で Lean を再リンクしてサイトを生成
wasm:
    pnpm install --frozen-lockfile
    bash scripts/build-wasm.sh

web port="8741": build
    @echo "http://127.0.0.1:{{port}}/lean-web/"
    python3 -m http.server "$1" --bind 127.0.0.1 --directory dist

tui *args:
    @uv run --locked playground.py "$@"

test: build
    uv run --locked python -m unittest discover -s tests
    pnpm test

# Zed の開発拡張と、ローカルの Lean を起動するネイティブプロキシ
zed:
    git submodule update --init vendor/zed-lean4
    cargo build --locked --release --manifest-path vendor/zed-lean4/Cargo.toml -p lean-proxy --target-dir vendor/zed-lean4/target
    rustup target add wasm32-wasip2
    cargo build --locked --release --manifest-path zed/Cargo.toml --target wasm32-wasip2

test-zed: zed
    python3 zed/tests/test_preview.py

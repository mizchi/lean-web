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

tutor port="8741": build
    @echo "http://127.0.0.1:{{port}}/lean-web/"
    node tutor.mjs "$1"

tui *args:
    @uv run --locked playground.py "$@"

test: build
    uv run --locked python -m unittest discover -s tests
    node --test tests/tutor.test.mjs
    pnpm test

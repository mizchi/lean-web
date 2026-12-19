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

web port="": build
    @node serve.mjs ${1:+"$1"}

tutor port="": build
    @node tutor.mjs ${1:+"$1"}

tui *args:
    @node playground.mjs "$@"

test: build
    node --test tests/*.test.mjs
    pnpm test

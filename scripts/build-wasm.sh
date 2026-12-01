#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/.."
sdk="$PWD/.cache/emsdk"
revision=15915cad554b707837024dc2758b6a1c5b94b036

if [[ ! -d "$sdk/.git" ]]; then
  mkdir -p .cache
  git clone --quiet --depth 1 --branch 4.0.22 https://github.com/emscripten-core/emsdk "$sdk"
fi
if [[ "$(git -C "$sdk" rev-parse HEAD)" != "$revision" ]]; then
  echo "Expected emsdk 4.0.22 at $sdk" >&2
  exit 1
fi
"$sdk/emsdk" install 4.0.22
"$sdk/emsdk" activate 4.0.22
source "$sdk/emsdk_env.sh"
exec python3 scripts/build.py --relink

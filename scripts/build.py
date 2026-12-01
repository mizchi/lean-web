"""Assemble the GitHub Pages project directory, including its paired Lean runtime."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
SITE = ROOT / "dist" / "lean-web"
LEAN = "62b6a2291302d4bbeace37642a066b7510d0145c"
MIRROR = "a8aed095534e67061e2626b94e8e69193099091d"
RECIPE = "fb896a60f96a452cbf477aef31dcfbbff3c78f8b"
SNAPSHOT_SHA = "d91cda15128ac8df3611bd43fa36ff0bd866924c3522521a80d43fc19d1ff7c9"
WASM_SHA = "08d3ae8ee5dec8bae165ad5102e604eca016d74d2303e0b5748690df679a764e"
GLUE_SHA = "63aa7b004435f3d90cf19d7c3b3e3284726701ea06da8bc70b015125e1a38b24"


def checkout(repo, revision, paths):
    target = CACHE / revision
    if not (target / ".git").is_dir():
        subprocess.run(["git", "init", "-q", str(target)], check=True)
    def git(*args):
        return subprocess.run(["git", "-C", str(target), *args], check=True)
    if not (target / ".git" / "lean-web-ready").exists():
        git("sparse-checkout", "set", "--skip-checks", *paths)
        git("fetch", "--quiet", "--depth=1", "--filter=blob:none", f"https://github.com/{repo}.git", revision)
        git("checkout", "--quiet", "--detach", revision)
        # Keep the completion marker inside Git; the relink recipe requires a clean tree.
        (target / ".git" / "lean-web-ready").touch()
    return target


def verified(path, digest):
    with path.open("rb") as stream:
        sha = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            sha.update(chunk)
    if sha.hexdigest() != digest:
        raise ValueError(f"Unexpected SHA-256 for {path.name}")
    return path


def download(name, url, digest):
    target = CACHE / name
    if not target.exists():
        with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
            partial = Path(tmp) / name
            subprocess.run(["curl", "-fLsS", "--retry", "3", "-o", str(partial), url], check=True)
            verified(partial, digest).replace(target)
    return verified(target, digest)


def relink(recipe):
    archive = download("linkkit.tar.gz", "https://github.com/cauli/lean4/releases/download/"
                       "browser-62b6a22-compact1/linkkit-62b6a22.tar.gz",
                       "1d8345533bd03b8cb72fee36d4ca2c084315414e9561a1d055680af6dc1d2c90")
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        subprocess.run(["tar", "xzf", str(archive), "-C", tmp], check=True)
        out = Path(tmp) / "linked"
        subprocess.run(["python3", str(recipe / "docker-wasm/relink-desktop-release.py"),
                        str(Path(tmp) / "linkkit"), str(out)], check=True)
        target = CACHE / "linked"
        target.mkdir(exist_ok=True)
        for name in ("lean.js", "lean.wasm"):
            shutil.copyfile(out / name, target / name)


def library_files(mirror):
    core = mirror / "lean-wasm"
    manifest = json.loads((core / "core-layer.json").read_text())
    if manifest["leanCommit"] != LEAN:
        raise ValueError("Core libraries do not match the Lean runtime")
    for pack in manifest["packs"]:
        data = gzip.decompress((core / "core-lib" / pack["file"]).read_bytes())
        for entry in pack["entries"]:
            start = entry["offset"]
            yield entry["path"], data[start:start + entry["bytes"]]
    base = mirror / "lean-lib"
    for path in sorted(base.rglob("*.gz")):
        name = path.relative_to(base).with_suffix("").as_posix()
        if name.endswith((".olean", ".ir", ".ir.sig")):
            yield name, gzip.decompress(path.read_bytes())


def pack_libraries(mirror, destination):
    index = {}
    chunk = bytearray()
    number = 0
    def flush():
        (destination / f"lib-{number}.gz.bin").write_bytes(gzip.compress(chunk, compresslevel=1, mtime=0))
        chunk.clear()
    for name, data in library_files(mirror):
        if chunk and len(chunk) + len(data) > 8 * 1024 * 1024:
            flush()
            number += 1
        index[name] = [number, len(chunk), len(data)]
        chunk.extend(data)
    if chunk:
        flush()
    (destination / "library.json").write_text(json.dumps(index, separators=(",", ":")))


def assemble(site, do_link):
    CACHE.mkdir(exist_ok=True)
    mirror = checkout("live-codes/browser-lean", MIRROR, ["public/lean-wasm", "public/lean-lib"]) / "public"
    recipe = checkout("cauli/lean4", RECIPE, ["docker-wasm", "src/emscripten-exports.txt", "src/wasm-dlsym.js"])
    if do_link:
        relink(recipe)
    runtime = site / "runtime"
    runtime.mkdir(parents=True, exist_ok=True)
    linked = CACHE / "linked"
    if (linked / "lean.wasm").exists():
        shutil.copyfile(verified(linked / "lean.js", GLUE_SHA), runtime / "lean.js")
        binary = verified(linked / "lean.wasm", WASM_SHA).read_bytes()
        (runtime / "lean.wasm.gz.bin").write_bytes(gzip.compress(binary, compresslevel=6, mtime=0))
    else:
        shutil.copyfile(verified(mirror / "lean-wasm/lean.js", GLUE_SHA), runtime / "lean.js")
        wasm = mirror / "lean-wasm/lean.wasm.gz"
        if hashlib.sha256(gzip.decompress(wasm.read_bytes())).hexdigest() != WASM_SHA:
            raise ValueError("WASM does not match the release")
        shutil.copyfile(wasm, runtime / "lean.wasm.gz.bin")
    snapshot = download("init.snap", f"https://lean.cau.li/lean-wasm/snapshots/init.snap?v={LEAN}-dlsym1-compact1",
                        SNAPSHOT_SHA)
    parts = []
    offset = 0
    with snapshot.open("rb") as stream:
        for data in iter(lambda: stream.read(16 * 1024 * 1024), b""):
            name = f"init-{len(parts)}.gz.bin"
            (runtime / name).write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
            parts.append({"name": name, "offset": offset, "size": len(data)})
            offset += len(data)
    (runtime / "snapshot.json").write_text(json.dumps({"bytes": offset, "parts": parts}))
    pack_libraries(mirror, runtime)
    modules = ROOT / "node_modules"
    shutil.copytree(ROOT / "web", site, dirs_exist_ok=True)
    shutil.copyfile(ROOT / "Scratch.lean", site / "Scratch.lean")
    shutil.copyfile(modules / "coi-serviceworker/coi-serviceworker.min.js", site / "coi.js")
    shutil.copyfile(modules / "fflate/umd/index.js", runtime / "fflate.js")
    notices = site / "licenses"
    notices.mkdir(exist_ok=True)
    subprocess.run(["node", "scripts/bundle-editor.mjs", str(site)], cwd=ROOT, check=True)
    for src, name in [(recipe / "LICENSE", "Lean.txt"), (recipe / "LICENSES", "Lean-third-party.txt"),
                      (modules / "fflate/LICENSE", "fflate.txt"), (modules / "coi-serviceworker/LICENSE", "coi.txt")]:
        shutil.copyfile(src, notices / name)
    (site / ".nojekyll").touch()



def build(do_link):
    SITE.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=SITE.parent) as tmp:
        stage = Path(tmp) / "next"
        assemble(stage, do_link)
        if SITE.exists():
            SITE.rename(Path(tmp) / "previous")
        stage.rename(SITE)
    print(f"Built {SITE}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--relink", action="store_true", help="link lean.wasm with Emscripten 4.0.22")
    build(parser.parse_args().relink)

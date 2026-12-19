import {lstatSync, realpathSync} from 'node:fs'
import {join, parse, resolve, sep} from 'node:path'

export const DIST = join(import.meta.dirname, 'dist')

// Resolve links before '..' and keep missing components without creating the store.
function resolveDirectory(path) {
  const {root} = parse(path)
  let dir = root || process.cwd()
  for (const part of path.slice(root.length).split(sep)) {
    dir = resolve(dir, part)
    if (lstatSync(dir, {throwIfNoEntry: false})) dir = realpathSync.native(dir)
  }
  return dir
}

function inside(dir, root) {
  return dir === root || dir.startsWith(join(root, sep))
}

export function resolvePaths(staticRoot = DIST) {
  const store = process.env.LEAN_WEB_MATERIALS_DIR || join(import.meta.dirname, 'materials')
  const dir = resolveDirectory(store)
  const dist = resolveDirectory(staticRoot)
  const buildRoot = staticRoot === DIST ? dist : resolveDirectory(DIST)
  // Reject both links into the site and paths depending on links inside the site.
  if (inside(dir, dist) || inside(dir, buildRoot) ||
      inside(resolve(store), resolve(staticRoot)) || inside(resolve(store), DIST)) {
    throw new Error('LEAN_WEB_MATERIALS_DIR は dist と静的配信ディレクトリの外に指定してください。')
  }
  return {dist, dir}
}

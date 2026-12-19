import {randomUUID} from 'node:crypto'
import {constants, lstat, mkdir, mkdtempDisposable, open, readdir, rename, rm, rmdir} from 'node:fs/promises'
import {join} from 'node:path'

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

const validId = /^[a-zA-Z0-9_-]+$/

function materialPath(dir, id) {
  if (typeof id !== 'string' || !validId.test(id)) throw new RequestError('教材 ID が不正です。')
  return join(dir, id + '.md')
}

export async function ensureDirectory(dir) {
  await mkdir(dir, {recursive: true})
  if (!(await lstat(dir)).isDirectory()) throw new RequestError('保存先が不正です。')
}

function heading(markdown) {
  let fence = 0
  for (const line of markdown.split(/\r?\n/)) {
    const ticks = /^ *(`{3,})(.*)$/.exec(line)
    if (fence) {
      if (ticks && ticks[1].length >= fence && !ticks[2].trim()) fence = 0
    } else if (ticks) {
      fence = ticks[1].length
    } else {
      const title = /^#{1,6}[ \t]+(.+)$/.exec(line)?.[1].trim()
      if (title) return title
    }
  }
}

// Keep a fallback title in a Markdown comment only for documents without a heading.
const titleComment = /^<!-- lean-web-title: ([\w-]+) -->\n/

/** @typedef {{id: string, title: string, updatedAt: string}} MaterialSummary */

/** @returns {Promise<MaterialSummary & {markdown: string}>} */
export async function getMaterial(dir, id) {
  const file = materialPath(dir, id)
  await ensureDirectory(dir)
  if (!(await lstat(file)).isFile()) throw new RequestError('教材が見つかりません。', 404)
  await using handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  const info = await handle.stat()
  if (!info.isFile()) throw new RequestError('教材が見つかりません。', 404)
  const contents = await handle.readFile('utf8')
  const metadata = titleComment.exec(contents)
  const markdown = metadata ? contents.slice(metadata[0].length) : contents
  const title = heading(markdown) || (metadata && Buffer.from(metadata[1], 'base64url').toString()) || id
  return {id, title, updatedAt: info.mtime.toISOString(), markdown}
}

export async function listMaterials(dir) {
  await ensureDirectory(dir)
  const materials = []
  for (const file of await readdir(dir, {withFileTypes: true})) {
    if (!file.isFile() || !file.name.endsWith('.md')) continue
    const id = file.name.slice(0, -3)
    if (!validId.test(id)) continue
    const {title, updatedAt} = await getMaterial(dir, id)
    materials.push({id, title, updatedAt})
  }
  return {materials: materials.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))}
}

// Publish a nonempty directory atomically. rename cannot replace another nonempty
// directory. The only entry is both the owner's unique token and the pending file.
async function reserve(stage, lock, conflict) {
  for (;;) {
    try {
      return await rename(stage, lock)
    } catch (error) {
      if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error
    }
    const entries = await readdir(lock).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return []
    })
    if (!entries.length) continue
    const [owner] = entries
    const pid = /^([1-9]\d*)-[\da-f-]{36}$/.exec(owner)?.[1]
    if (entries.length !== 1 || !pid) throw conflict
    try {
      process.kill(Number(pid), 0)
    } catch (error) {
      // A reused PID or an inaccessible process must keep the reservation.
      if (error.code !== 'ESRCH') throw conflict
      // Another reaper may already have replaced the lock. Only remove this token.
      await rm(join(lock, owner), {force: true})
      continue
    }
    throw conflict
  }
}

/** @returns {Promise<MaterialSummary>} */
export async function saveMaterial(dir, {id = randomUUID(), title, markdown, updatedAt}) {
  const file = materialPath(dir, id)
  if (typeof markdown !== 'string' || !markdown.trim()) throw new RequestError('教材の本文を入力してください。')
  const first = heading(markdown)
  title = first || (typeof title === 'string' && title.trim())
  if (!title) throw new RequestError('見出しまたはタイトルを入力してください。')
  const prefix = first && !titleComment.test(markdown) ? '' :
    `<!-- lean-web-title: ${Buffer.from(title).toString('base64url')} -->\n`
  await ensureDirectory(dir)
  const conflict = new RequestError('教材が変更されています。下書きをコピーしてから教材を再読み込みしてください。', 409)
  const inspect = () => lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  const current = await inspect()
  if ((current && !current.isFile()) || current?.mtime.toISOString() !== updatedAt) throw conflict

  const lock = file + '.lock'
  const owner = process.pid + '-' + randomUUID()
  await using stage = await mkdtempDisposable(join(dir, '.save-'))
  await using handle = await open(join(stage.path, owner), 'wx')
  await reserve(stage.path, lock, conflict)
  const tmp = join(lock, owner)
  try {
    await handle.writeFile(prefix + markdown)
    let {mtime} = await handle.stat()
    // ISO revisions must advance even for two saves within a millisecond.
    if (current && mtime <= current.mtime) {
      await handle.utimes(mtime, new Date(current.mtime.getTime() + 1))
      mtime = (await handle.stat()).mtime
    }
    // A previous writer may have published between inspect() and reserve().
    const latest = await inspect()
    if (current?.ino !== latest?.ino || current?.mtimeMs !== latest?.mtimeMs ||
        current?.ctimeMs !== latest?.ctimeMs) throw conflict
    await rename(tmp, file)
    return {id, title, updatedAt: mtime.toISOString()}
  } catch (error) {
    await rm(tmp, {force: true})
    throw error
  } finally {
    // A subsequent writer may already own the directory.
    await rmdir(lock).catch(error => {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
    })
  }
}

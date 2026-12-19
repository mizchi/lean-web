import {randomUUID} from 'node:crypto'
import {lstat, mkdir, readFile, readdir, rename, rm, writeFile} from 'node:fs/promises'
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
  return /^#{1,6}[ \t]+(.+)$/m.exec(markdown)?.[1].trim()
}

// Keep a fallback title in a Markdown comment only for documents without a heading.
const titleComment = /^<!-- lean-web-title: ([\w-]+) -->\n/

/** @typedef {{id: string, title: string, updatedAt: string}} MaterialSummary */

/** @returns {Promise<MaterialSummary & {markdown: string}>} */
export async function getMaterial(dir, id) {
  const file = materialPath(dir, id)
  await ensureDirectory(dir)
  const info = await lstat(file)
  if (!info.isFile()) throw new RequestError('教材が見つかりません。', 404)
  const contents = await readFile(file, 'utf8')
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

/** @returns {Promise<MaterialSummary>} */
export async function saveMaterial(dir, {id = randomUUID(), title, markdown}) {
  const file = materialPath(dir, id)
  if (typeof markdown !== 'string' || !markdown.trim()) throw new RequestError('教材の本文を入力してください。')
  const first = heading(markdown)
  title = first || (typeof title === 'string' && title.trim())
  if (!title) throw new RequestError('見出しまたはタイトルを入力してください。')
  const prefix = first && !titleComment.test(markdown) ? '' :
    `<!-- lean-web-title: ${Buffer.from(title).toString('base64url')} -->\n`
  await ensureDirectory(dir)
  // Write beside the destination and rename, never follow an existing link on write.
  const tmp = join(dir, randomUUID() + '.tmp')
  try {
    await writeFile(tmp, prefix + markdown, {flag: 'wx'})
    await rename(tmp, file)
  } finally {
    await rm(tmp, {force: true})
  }
  return {id, title, updatedAt: (await lstat(file)).mtime.toISOString()}
}

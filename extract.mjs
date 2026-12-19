import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtempDisposable, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename, extname, join} from 'node:path'
import {promisify} from 'node:util'
import {ensureDirectory, RequestError} from './materials.mjs'

const run = promisify(execFile)
const MAX_CHARS = 2_000_000
const entities = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  copy: '©', times: '×', le: '≤', ge: '≥', rarr: '→', forall: '∀', exist: '∃',
}

function plainText(html) {
  return html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(?:p|div|br|li|h[1-6]|tr|section|body)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (entity, key) => {
      if (key[0] !== '#') return Object.hasOwn(entities, key) ? entities[key] : entity
      const n = Number(key.slice(1).replace(/^x/i, '0x'))
      return n <= 0x10ffff ? String.fromCodePoint(n) : entity
    })
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

async function extractOutput(command, args, cwd, convert = text => text) {
  try {
    const {stdout} = await run(command, args, {cwd, timeout: 30_000, maxBuffer: 32 * 1024 * 1024})
    return convert(stdout)
  } catch (error) {
    // Highly compressed books can exceed the child buffer before we truncate the text.
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && args[0] !== '-Z1') {
      const partial = convert(error.stdout)
      if (partial.length > MAX_CHARS) return partial
    }
    if (error.code === 'ENOENT') throw new RequestError(command + ' が PATH に見つかりません。', 500)
    throw new RequestError(command + ' で資料を読み取れませんでした。' + (error.stderr || error.message))
  }
}

async function readEpub(cwd) {
  const listing = await extractOutput('unzip', ['-Z1', 'book.epub'], cwd)
  // Never unpack paths to disk or pass option names or wildcard patterns to unzip.
  const files = listing.split(/\r?\n/).filter(name =>
    /\.(x?html?|opf)$/i.test(name) && !/^[-/]|[\\*?[\]]|(?:^|\/)\.\.(?:\/|$)/.test(name))
  let text = ''
  for (const file of files.sort()) {
    const body = await extractOutput('unzip', ['-p', 'book.epub', file], cwd, plainText)
    if (body) text += (text ? '\n\n' : '') + body
    if (text.length > MAX_CHARS) break
  }
  return text
}

export async function extract(dir, filename, data) {
  const name = basename(filename.replaceAll('\\', '/')).replace(/[\x00-\x1f\x7f]/g, '')
  const ext = extname(name).toLowerCase()
  if (ext !== '.pdf' && ext !== '.epub') throw new RequestError('PDF または EPUB を指定してください。')
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'lean-web-source-'))
  await writeFile(join(tmp.path, 'book' + ext), data)
  const raw = ext === '.epub' ? await readEpub(tmp.path) :
    await extractOutput('pdftotext', ['book.pdf', '-'], tmp.path)
  const text = raw.slice(0, MAX_CHARS).toWellFormed()
  const id = randomUUID()
  await ensureDirectory(dir)
  const sources = join(dir, 'sources')
  await ensureDirectory(sources)
  await writeFile(join(sources, id + '.txt'), text, {flag: 'wx'})
  return {id, name, chars: text.length, truncated: raw.length > MAX_CHARS, text: text.slice(0, 60_000).toWellFormed()}
}

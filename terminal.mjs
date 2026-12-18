import {basename, dirname} from 'node:path'
import {stdin, stdout} from 'node:process'
import {emitKeypressEvents} from 'node:readline'
import {check} from './checker.mjs'
import {highlight} from './highlight.mjs'

/** @typedef {{lines: string[], row: number, column: number}} Editor */

// Column is a code point offset, independent of UTF-16 indices and screen cells.
/** @param {Editor} editor */
function edit(editor, input, key) {
  const {lines, row, column} = editor
  const chars = [...lines[row]]
  const previous = () => {
    editor.row--
    editor.column = [...lines[editor.row]].length
  }
  switch (key) {
    case 'home': editor.column = 0; return
    case 'end': editor.column = chars.length; return
    case 'left':
      if (column) editor.column--
      else if (row) previous()
      return
    case 'right':
      if (column < chars.length) editor.column++
      else if (row + 1 < lines.length) {
        editor.row++
        editor.column = 0
      }
      return
    case 'up':
    case 'down':
      editor.row = Math.max(0, Math.min(lines.length - 1, row + (key === 'up' ? -1 : 1)))
      editor.column = Math.min(column, [...lines[editor.row]].length)
      return
    case 'return':
    case 'enter':
      lines.splice(row, 1, chars.slice(0, column).join(''), chars.slice(column).join(''))
      editor.row++
      editor.column = 0
      return
    case 'backspace':
      if (!column) {
        if (row) {
          previous()
          lines[row - 1] += lines.splice(row, 1)[0]
        }
        return
      }
      editor.column--
      chars.splice(editor.column, 1)
      break
    case 'delete':
      if (column === chars.length && row + 1 < lines.length) {
        lines[row] += lines.splice(row + 1, 1)[0]
        return
      }
      chars.splice(column, 1)
      break
    default:
      if (!input || (input !== '\t' && /\p{Cc}/u.test(input))) return
      chars.splice(column, 0, input)
      editor.column += [...input].length
  }
  lines[row] = chars.join('')
}

function formatMessages(messages) {
  return messages.map(({severity, line, column, text}) => {
    const where = line ? '  ' + line + ':' + (column ?? 'None') : ''
    return severity + where + '\n' + text
  }).join('\n\n') || '診断はありません。'
}

const colors = {
  plain: 'dce9ed', keyword: 'dab6ef', type: '8ed6dc', number: 'a4bdff',
  string: 'efbf89', comment: '99b2a4', error: 'ffad99', label: 'bde4dc',
}
const rgb = hex => hex.match(/../g).map(pair => parseInt(pair, 16)).join(';')
const fg = Object.fromEntries(Object.entries(colors).map(([key, hex]) => [key, '\x1b[38;2;' + rgb(hex) + 'm']))
const background = hex => '\x1b[48;2;' + rgb(hex) + 'm'
const panel = background('101c26')
const resultPanel = background('152631')
const label = background('21414a') + fg.label
const move = (y, x) => '\x1b[' + (y + 1) + ';' + (x + 1) + 'H'

function width(char) {
  if (/[\p{M}\u200d]/u.test(char)) return 0
  return /[\t\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\u{20000}-\u{3ffff}\p{Emoji_Presentation}]/u.test(char) ? 2 : 1
}

// Clip before inserting ANSI escapes. Never interpret control characters in a
// file name, source or Lean's output as terminal commands.
function fit(text, size, styles, left = 0) {
  let out = ''
  let pos = -left
  let index = 0
  let style
  for (const char of text) {
    const next = pos + width(char)
    if (next > size) break
    if (pos >= 0) {
      if (styles && style !== styles[index]) {
        style = styles[index]
        out += fg[style]
      }
      out += char === '\t' ? '  ' : /\p{Cc}/u.test(char) ? '�' : char
    } else if (next > 0) {
      out += ' '
    }
    index++
    pos = next
  }
  return out + ' '.repeat(size - Math.max(0, pos))
}

function wrap(text, size) {
  const lines = []
  for (const line of text.split('\n')) {
    let part = ''
    let cells = 0
    for (const char of line) {
      if (cells + width(char) > size) {
        lines.push(part)
        part = ''
        cells = 0
      }
      part += char
      cells += width(char)
    }
    lines.push(part)
  }
  return lines
}

function draw(editor, view, filename, status, output) {
  const columns = stdout.columns || 80
  const rows = stdout.rows || 24
  if (columns < 12 || rows < 6) {
    stdout.write('\x1b[2J\x1b[HCtrl+Q')
    return
  }
  const narrow = columns < 78
  const editorWidth = narrow ? columns : Math.floor(columns * 0.6)
  const editorHeight = narrow ? Math.floor((rows - 2) * 0.6) : rows - 2
  const resultX = narrow ? 0 : editorWidth
  const resultY = narrow ? 1 + editorHeight : 1
  const resultWidth = columns - resultX
  const resultHeight = rows - resultY - 2
  const {lines, row, column} = editor
  const gutter = String(lines.length).length + 2
  const cursor = [...lines[row]].slice(0, column).reduce((cells, char) => cells + width(char), 0)
  view.top = Math.max(0, row - editorHeight + 2, Math.min(row, view.top))
  view.left = Math.max(0, cursor - editorWidth + gutter + 1, Math.min(cursor, view.left))

  let frame = '\x1b[?25l' + move(0, 0) + panel + fg.label + fit(' Lean Playground', columns)
  frame += move(1, 0) + label + fit(' ' + filename, editorWidth)
  const styles = highlight(lines)
  for (let y = 0; y < editorHeight - 1; y++) {
    const i = view.top + y
    const number = i < lines.length ? String(i + 1) : ''
    frame += move(y + 2, 0) + panel + fg.comment + number.padStart(gutter - 1) + ' '
    frame += fit(lines[i] ?? '', editorWidth - gutter, styles[i], view.left)
  }

  frame += move(resultY, resultX) + label + fit(' ' + status, resultWidth)
  const wrapped = wrap(output, resultWidth - 2)
  view.scroll = Math.max(0, Math.min(view.scroll, wrapped.length - resultHeight))
  for (let y = 0; y < resultHeight; y++) {
    frame += move(resultY + 1 + y, resultX) + resultPanel + fg.plain
    frame += ' ' + fit(wrapped[view.scroll + y] ?? '', resultWidth - 2) + ' '
  }
  frame += move(rows - 1, 0) + label + fit(' Ctrl+R / F5 検査   Ctrl+Q 終了   PgUp/PgDn 結果', columns)
  frame += '\x1b[0m' + move(2 + row - view.top, gutter + cursor - view.left) + '\x1b[?25h'
  stdout.write(frame)
}

export function run(path, source) {
  const editor = {lines: source.split('\n'), row: 0, column: 0}
  const view = {top: 0, left: 0, scroll: 0}
  const controller = new AbortController()
  let busy = false
  let checked
  let pending

  function render() {
    // A check or resize may repaint before a queued keystroke does.
    clearImmediate(pending)
    pending = undefined
    let status = '検査結果'
    if (busy) status = '検査中…'
    else if (checked) {
      status += checked.ok ? ' · 成功' : ' · 失敗'
      if (checked.source !== editor.lines.join('\n')) status += ' · 編集あり'
    }
    draw(editor, view, basename(path), status, checked?.output ?? 'Ctrl+R で検査')
  }

  async function inspect() {
    if (busy) return
    busy = true
    const source = editor.lines.join('\n')
    render()
    const result = await check(source, dirname(path), controller.signal)
    if (controller.signal.aborted) return
    checked = {source, ok: result.ok, output: formatMessages(result.messages)}
    view.scroll = 0
    busy = false
    render()
  }

  function quit() {
    controller.abort()
    clearImmediate(pending)
    stdin.off('keypress', onKey)
    stdout.off('resize', render)
    stdin.pause()
    stdin.setRawMode(false)
    stdout.write('\x1b[0m\x1b[?25h\x1b[?1049l')
  }

  function onKey(input, key) {
    if (key.ctrl && (key.name === 'q' || key.name === 'c')) return quit()
    if ((key.ctrl && key.name === 'r') || key.name === 'f5') return inspect()
    if (key.ctrl || key.meta) return
    if (key.name === 'pageup') view.scroll -= 5
    else if (key.name === 'pagedown') view.scroll += 5
    else edit(editor, input, key.name)
    // Coalesce pasted characters into a single repaint.
    pending ??= setImmediate(render)
  }

  emitKeypressEvents(stdin)
  stdin.setRawMode(true)
  stdin.on('keypress', onKey)
  stdout.on('resize', render)
  process.once('SIGTERM', quit)
  process.once('SIGINT', quit)
  stdout.write('\x1b[?1049h')
  render()
}

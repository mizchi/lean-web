import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {statSync} from 'node:fs'
import {constants} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {text} from 'node:stream/consumers'

/** @typedef {{severity: string, line: number | null, column: number | null, text: string}} Message */
/** @typedef {{ok: boolean, messages: Message[]}} Result */

function leanCommand(directory) {
  const args = ['--json', '--stdin']
  for (let cwd = resolve(directory); ; cwd = dirname(cwd)) {
    if (['lakefile.lean', 'lakefile.toml'].some(file => statSync(join(cwd, file), {throwIfNoEntry: false})?.isFile())) {
      return {command: 'lake', args: ['env', 'lean', ...args], cwd}
    }
    if (cwd === dirname(cwd)) return {command: 'lean', args, cwd: directory}
  }
}

function message(severity, text, pos) {
  return {severity, line: pos?.line ?? null, column: pos?.column == null ? null : pos.column + 1, text}
}

function diagnostics(stdout, stderr, code) {
  const messages = []
  const lines = stdout.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)
  if (lines.at(-1) === '') lines.pop()
  for (const line of lines) {
    let item
    try {
      item = JSON.parse(line)
    } catch {
      // Lean can mix plain output and JSON diagnostics on stdout.
    }
    if (item && typeof item === 'object' && 'severity' in item && 'data' in item) {
      if (!item.isSilent) messages.push(message(item.severity, item.data, item.pos))
    } else {
      messages.push(message('information', line))
    }
  }
  const detail = stderr.replace(/\r\n?/g, '\n').trim()
  if (detail || (code !== 0 && !messages.length)) {
    messages.push(message(code === 0 ? 'information' : 'error', detail || 'Lean exited with status ' + code))
  }
  return {ok: code === 0, messages}
}

/**
 * @param {string} source
 * @param {string} directory
 * @param {AbortSignal} [signal] Cancel a pending check when the editor exits.
 * @returns {Promise<Result>}
 */
export async function check(source, directory, signal = undefined) {
  const timeout = AbortSignal.timeout(20_000)
  try {
    const {command, args, cwd} = leanCommand(directory)
    const child = spawn(command, args, {
      cwd, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, killSignal: 'SIGKILL',
    })
    // A failing process can close its input before reading the entire buffer.
    child.stdin.on('error', () => {})
    child.stdin.end(source)
    const [[code, killedBy], stdout, stderr] = await Promise.all([
      once(child, 'close'), text(child.stdout), text(child.stderr),
    ])
    return diagnostics(stdout, stderr, code ?? -constants.signals[killedBy])
  } catch (error) {
    const reason = timeout.aborted ? '検査が 20 秒でタイムアウトしました。' : error.message
    return {ok: false, messages: [message('error', reason)]}
  }
}

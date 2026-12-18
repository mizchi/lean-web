import {readFileSync, realpathSync, statSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {run} from './terminal.mjs'

const args = process.argv.slice(2)
const usage = 'Usage: node playground.mjs [file]'
const path = resolve(args[0] ?? join(import.meta.dirname, 'Scratch.lean'))
if (args.length > 1) {
  console.error(usage)
  process.exitCode = 2
} else if (args[0] === '--help' || args[0] === '-h') {
  console.log(usage)
} else if (!statSync(path, {throwIfNoEntry: false})?.isFile()) {
  console.error('File not found: ' + path)
  process.exitCode = 2
} else if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('Lean Playground requires an interactive terminal.')
  process.exitCode = 1
} else {
  run(realpathSync(path), readFileSync(path, 'utf8').replace(/\r\n?/g, '\n'))
}

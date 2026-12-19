import assert from 'node:assert/strict'
import {test} from 'node:test'
import {highlight} from '../highlight.mjs'

test('editing the opening line recolors the nested comment below', () => {
  const lines = ['/- outer /- inner -/', '#eval 42', '-/']
  const [, before] = highlight(lines)
  assert.deepEqual(before, Array(8).fill('comment'))

  lines[0] = '-- closed'
  const [, after] = highlight(lines)
  assert.deepEqual(after, ['keyword', 'keyword', 'keyword', 'keyword', 'keyword', 'plain', 'number', 'number'])
  assert.equal(new Set([before[0], after[0], after[6]]).size, 3)
})

test('strings protect comment markers and comments protect quotes', () => {
  const [first, second] = highlight(['def x : Type := "-- /- \\"x\\"" -- "', '/- " -/ sorry'])
  assert.equal(first[0], 'keyword')
  assert.equal(first[8], 'type')
  assert.equal(first[17], 'string')
  assert.equal(first.at(-1), 'comment')
  assert.equal(second.at(-1), 'error')
})

test('an entire string containing an opening delimiter cannot start a comment', () => {
  const [quoted, command] = highlight(['#eval "/-"', '#eval "𝒜"'])
  assert.deepEqual(quoted.slice(6), Array(4).fill('string'))
  assert.equal(command[0], 'keyword')
  assert.deepEqual(command.slice(6), Array(3).fill('string'))
})

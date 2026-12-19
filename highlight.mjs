export const keywords = new Set(`
  import unif_hint renaming inline hiding lemma variable theorem axiom inductive structure universe alias
  precedence postfix prefix infix infixl infixr notation end private using namespace instance section protected
  export set_option extends open example opaque def macro elab syntax macro_rules where abbrev noncomputable
  class attribute mutual scoped local forall fun obtain from have show assume let if else then by in with
  calc match nomatch do at
`.trim().split(/\s+/))
export const types = new Set(['Type', 'Prop', 'Sort'])

/** @typedef {'plain' | 'keyword' | 'type' | 'number' | 'string' | 'comment' | 'error'} Style */

function classify(token) {
  if (token.startsWith('#') || keywords.has(token)) return 'keyword'
  if (types.has(token)) return 'type'
  if (token === 'sorry' || token === 'admit') return 'error'
  if (/^\d/.test(token)) return 'number'
  return 'plain'
}

// One style per Unicode code point. Re-scan from the beginning on edits so that
// changing a delimiter also updates lines below the visible editor window.
/** @param {string[]} lines @returns {Style[][]} */
export function highlight(lines) {
  let depth = 0
  let inString = false
  const code = /--.*|\/-|"|#?[\p{L}_][\p{L}\p{M}\p{N}_'!?]*|0x[\da-fA-F]+|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|./suy
  const string = /\\.|[^"\\]+|./suy
  const comment = /\/-|-\/|[^/-]+|./suy
  return lines.map(line => {
    const styles = []
    for (let i = 0; i < line.length;) {
      const pattern = depth ? comment : inString ? string : code
      pattern.lastIndex = i
      const [token] = pattern.exec(line)
      let style
      if (depth || (!inString && token === '/-')) {
        if (token === '/-') depth++
        if (token === '-/') depth--
        style = 'comment'
      } else if (inString || token === '"') {
        if (token === '"') inString = !inString
        style = 'string'
      } else {
        style = token.startsWith('--') ? 'comment' : classify(token)
      }
      for (const _ of token) styles.push(style)
      i += token.length
    }
    return styles
  })
}

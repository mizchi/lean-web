import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main.js'
import {keywords, types} from '../highlight.mjs'

// Lean runs in its own WASM worker. No Monaco language service is needed.
globalThis.MonacoEnvironment = {getWorker: () => new Worker('data:text/javascript,close()')}

monaco.languages.register({id: 'lean', extensions: ['.lean']})
monaco.languages.setLanguageConfiguration('lean', {
  comments: {lineComment: '--', blockComment: ['/-', '-/']},
  brackets: [['(', ')'], ['[', ']'], ['{', '}'], ['⟨', '⟩']],
})
monaco.languages.setMonarchTokensProvider('lean', {
  keywords: [...keywords, 'termination_by', 'decreasing_by', 'deriving', 'partial', 'unsafe', 'return'],
  types: [...types, 'Nat', 'Int', 'Bool', 'List', 'String', 'True', 'False'],
  tactics: ('rfl exact apply intro intros cases induction rw rewrite simp simp_all simpa have refine ' +
    'constructor assumption contradiction trivial decide omega ring linarith norm_num rcases ' +
    'obtain generalize revert specialize unfold change ext funext left right split next ' +
    'first all_goals repeat done skip aesop subst use exists').split(' '),
  tokenizer: {
    root: [
      [/--.*$/, 'comment'],
      [/\/-/, 'comment', '@comment'],
      [/"/, 'string', '@string'],
      [/#\w+|@(?:\[[^\]]*\]|\w*)/, 'meta'],
      [/0[xX][\da-fA-F]+|0[bB][01]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
      [/[a-zA-Z_][\w'!?]*/, {cases: {
        '@keywords': 'keyword', '@tactics': 'tactic', '@types': 'type',
        'sorry|admit': 'invalid', 'true|false': 'number', '@default': 'identifier',
      }}],
      [/[∀∃λ]/, 'keyword'],
    ],
    comment: [
      [/\/-/, 'comment', '@push'], [/-\//, 'comment', '@pop'], [/[^/-]+|./, 'comment'],
    ],
    string: [
      [/\\./, 'string'], [/"/, 'string', '@pop'], [/[^"\\]+|./, 'string'],
    ],
  },
})
monaco.editor.defineTheme('lean-light', {
  base: 'vs', inherit: true,
  colors: {
    'editor.foreground': '#1d3730', 'editorLineNumber.foreground': '#6a796d',
    'editor.lineHighlightBackground': '#f6faf7', 'editor.selectionBackground': '#cbe5db',
    'editorCursor.foreground': '#154c41',
  },
  rules: [
    {token: 'keyword', foreground: '753480'}, {token: 'meta', foreground: '753480'},
    {token: 'type', foreground: '00596d'}, {token: 'tactic', foreground: '00596d'},
    {token: 'comment', foreground: '586c5e'}, {token: 'string', foreground: '7c4416'},
    {token: 'number', foreground: '284aaa'}, {token: 'invalid', foreground: 'aa302d'},
  ],
})

export function createEditor(element) {
  const editor = monaco.editor.create(element, {
    language: 'lean', theme: 'lean-light', automaticLayout: true,
    tabSize: 2, detectIndentation: false, minimap: {enabled: false}, lineNumbersMinChars: 3,
    fontSize: 15, lineHeight: 25, fontFamily: getComputedStyle(element).getPropertyValue('--mono'),
    scrollBeyondLastLine: false, padding: {top: 12, bottom: 12}, folding: false,
    wordBasedSuggestions: 'off', unicodeHighlight: {ambiguousCharacters: false},
  })
  // Allow Ctrl+Z as well as Cmd+Z on macOS.
  if (/Mac/.test(navigator.platform)) {
    editor.addCommand(monaco.KeyMod.WinCtrl | monaco.KeyCode.KeyZ, () => editor.trigger('keyboard', 'undo'))
  }
  return editor
}

const severities = {
  error: monaco.MarkerSeverity.Error,
  warning: monaco.MarkerSeverity.Warning,
  information: monaco.MarkerSeverity.Info,
}

// Lean counts code points, Monaco columns count UTF-16 code units.
export function marker(model, {line, column, severity, text}) {
  if (!line || line > model.getLineCount()) return
  const chars = Array.from(model.getLineContent(line))
  const index = Math.min(chars.length, (column || 1) - 1)
  const startColumn = chars.slice(0, index).join('').length + 1
  return {
    startLineNumber: line, endLineNumber: line, startColumn,
    endColumn: startColumn + (chars[index]?.length ?? 0),
    message: text, severity: severities[severity],
  }
}

export function setMarkers(model, markers) {
  monaco.editor.setModelMarkers(model, 'lean', markers)
}

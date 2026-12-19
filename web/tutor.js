import {chat, message} from './chat.js'

function setupMic(question, reportError) {
  const mic = document.querySelector('#mic')
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!Recognition) {
    mic.disabled = true
    mic.title = 'このブラウザは音声入力に対応していません。'
    return
  }

  let active
  function finish() {
    active = null
    mic.setAttribute('aria-pressed', 'false')
    question.readOnly = false
  }
  mic.onclick = () => {
    if (active) return active.stop()
    const prefix = question.value
    try {
      const recognition = new Recognition()
      recognition.lang = 'ja-JP'
      recognition.interimResults = true
      recognition.onresult = event => {
        if (active === recognition) {
          question.value = prefix + Array.from(event.results, result => result[0].transcript).join('')
        }
      }
      recognition.onerror = event => {
        if (event.error !== 'aborted') reportError('音声入力を利用できません。マイクの権限や接続を確認してください。')
      }
      recognition.onend = () => { if (active === recognition) finish() }
      active = recognition
      question.readOnly = true
      mic.setAttribute('aria-pressed', 'true')
      recognition.start()
    } catch {
      finish()
      reportError('音声入力を開始できませんでした。')
    }
  }
  return () => {
    active?.abort()
    finish()
  }
}

// Keep model output as text, including any HTML in the Lean source.
function renderAnswer(entry, answer) {
  entry.replaceChildren()
  let end = 0
  let suggestion = ''
  for (const match of answer.matchAll(/^[ \t]*```lean[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*$/gim)) {
    const code = document.createElement('pre')
    suggestion = match[1]
    code.textContent = suggestion
    entry.append(answer.slice(end, match.index).trim(), code)
    end = match.index + match[0].length
  }
  entry.append(answer.slice(end).trim())
  return suggestion
}

export function setupTutor(editor, getContext) {
  const backend = document.querySelector('#backend')
  const messages = document.querySelector('#messages')
  const question = document.querySelector('#question')
  const level = document.querySelector('#hint-level')
  const send = document.querySelector('#send')
  const apply = document.querySelector('#apply')

  const stopMic = setupMic(question, error => message(messages, '音声入力', error))
  document.querySelector('#ask').onsubmit = async event => {
    event.preventDefault()
    const text = question.value.trim()
    if (!text || send.disabled) return
    stopMic?.()
    const packet = {...getContext(), question: text, hintLevel: level.value, backend: backend.value}
    const version = editor.getModel().getVersionId()
    const {lineNumber, column} = editor.getPosition()
    const range = packet.selection.trim() ? editor.getSelection() : {
      startLineNumber: lineNumber, startColumn: column, endLineNumber: lineNumber, endColumn: column,
    }
    message(messages, 'あなた · ' + level.value, text)
    send.disabled = true
    send.textContent = '回答待ち…'
    apply.hidden = true
    question.value = ''
    try {
      const entry = await chat(messages, packet)
      const suggestion = renderAnswer(entry, entry.textContent)
      apply.hidden = !suggestion.trim()
      apply.onclick = () => {
        apply.hidden = true
        if (editor.getModel().getVersionId() !== version) {
          message(messages, '適用できません', '質問後にコードが変わりました。もう一度質問してください。')
          return
        }
        editor.pushUndoStop()
        editor.executeEdits('tutor', [{range, text: suggestion}])
        editor.pushUndoStop()
        editor.focus()
      }
      messages.scrollTop = messages.scrollHeight
    } catch (error) {
      message(messages, '送信エラー', error.message)
      if (!question.value) question.value = text
    } finally {
      send.disabled = false
      send.textContent = '送信'
    }
  }

  return stopMic
}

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
  const pane = document.querySelector('#tutor')
  const toggle = document.querySelector('#toggle-tutor')
  const messages = document.querySelector('#messages')
  const question = document.querySelector('#question')
  const level = document.querySelector('#hint-level')
  const send = document.querySelector('#send')
  const apply = document.querySelector('#apply')
  let suggestion = ''

  function message(who, text) {
    const entry = document.createElement('div')
    const label = document.createElement('strong')
    label.textContent = who
    entry.append(label, text)
    messages.append(entry)
    messages.scrollTop = messages.scrollHeight
    return entry
  }
  const stopMic = setupMic(question, error => message('音声入力', error))
  toggle.disabled = false
  toggle.onclick = () => {
    pane.hidden = !pane.hidden
    toggle.setAttribute('aria-expanded', String(!pane.hidden))
    if (pane.hidden) {
      stopMic?.()
      editor.focus()
    } else {
      question.focus()
    }
  }
  document.querySelector('#close-tutor').onclick = toggle.onclick

  document.querySelector('#ask').onsubmit = async event => {
    event.preventDefault()
    const text = question.value.trim()
    if (!text || send.disabled) return
    stopMic?.()
    const packet = {...getContext(), question: text, hintLevel: level.value}
    message('あなた · ' + level.value, text)
    send.disabled = true
    send.textContent = '回答待ち…'
    apply.hidden = true
    question.value = ''
    try {
      const response = await fetch('tutor', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(packet),
      })
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('家庭教師を使うには、ローカルで just tutor を起動してください。')
      }
      const {answer, error} = await response.json()
      if (!response.ok || !answer) throw new Error(error || '回答を取得できませんでした。')
      suggestion = renderAnswer(message('家庭教師', ''), answer)
      apply.hidden = !suggestion.trim()
      messages.scrollTop = messages.scrollHeight
    } catch (error) {
      message('送信エラー', error.message)
      if (!question.value) question.value = text
    } finally {
      send.disabled = false
      send.textContent = '送信'
    }
  }

  apply.onclick = () => {
    editor.dispatch(editor.state.replaceSelection(suggestion))
    editor.focus()
    apply.hidden = true
  }
}

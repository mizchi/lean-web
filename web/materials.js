import {chat, message, readJSON} from './chat.js'

// A Markdown draft may itself contain fenced Lean blocks.
function latestDraft(answer) {
  const start = [...answer.matchAll(/^ *`{3,}markdown[ \t]*\r?\n/gim)].at(-1)
  if (!start) return ''
  const body = answer.slice(start.index + start[0].length)
  return body.match(/^([\s\S]*)\r?\n *`{3,}[ \t]*$/m)?.[1].trim() ?? ''
}

// Use only text nodes for user and model content, including raw HTML.
function inline(node, text) {
  let end = 0
  for (const match of text.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*/g)) {
    const part = document.createElement(match[1] ? 'code' : 'strong')
    part.textContent = match[1] ?? match[2]
    node.append(text.slice(end, match.index), part)
    end = match.index + match[0].length
  }
  node.append(text.slice(end))
}

function renderMaterial(view, material, load) {
  view.replaceChildren()
  const lines = material.markdown.split(/\r?\n/)
  let list
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const item = /^ *(?:([-*+])|\d+\.)\s+(.+)$/.exec(line)
    if (item) {
      const type = item[1] ? 'ul' : 'ol'
      if (list?.localName !== type) {
        list = document.createElement(type)
        view.append(list)
      }
      const li = document.createElement('li')
      inline(li, item[2])
      list.append(li)
      continue
    }
    list = null
    if (!line.trim()) continue
    const fence = /^ *```\s*(\w*)/.exec(line)
    if (fence) {
      const start = ++i
      while (i < lines.length && !/^ *```\s*$/.test(lines[i])) i++
      const pre = document.createElement('pre')
      pre.textContent = lines.slice(start, i).join('\n')
      view.append(pre)
      if (fence[1].toLowerCase() === 'lean') {
        const button = document.createElement('button')
        button.textContent = 'エディタに読み込む'
        button.onclick = () => load(material.title + '.lean', pre.textContent)
        view.append(button)
      }
      continue
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    const block = document.createElement(heading ? 'h' + Math.min(6, heading[1].length + 1) : 'p')
    inline(block, heading?.[2] ?? line)
    view.append(block)
  }
}

export function setupMaterials(load) {
  const list = document.querySelector('#material-list')
  const view = document.querySelector('#material-view')
  const status = document.querySelector('#material-status')
  const draft = document.querySelector('#draft')
  const save = document.querySelector('#save-material')
  const sourceFile = document.querySelector('#source-file')
  const preview = document.querySelector('#source-preview')
  const clearSource = document.querySelector('#clear-source')
  const sourceQuestion = 'この資料をもとに教材を作る'
  const backend = document.querySelector('#consult-backend')
  const tutorBackend = document.querySelector('#backend')
  const question = document.querySelector('#consult-question')
  const log = document.querySelector('#consult-messages')
  const send = document.querySelector('#consult-send')
  const reflect = document.querySelector('#reflect')
  const compose = document.querySelector('#create-material')
  const history = []
  let current, source
  let suggestion = ''

  backend.onchange = () => { tutorBackend.value = backend.value }
  tutorBackend.onchange = () => { backend.value = tutorBackend.value }

  async function refresh() {
    try {
      const {materials} = await readJSON(await fetch('materials'))
      list.replaceChildren(new Option('教材を選択', ''))
      for (const {id, title} of materials) list.add(new Option(title, id))
      if (current) list.value = current.id
    } catch (error) {
      status.classList.remove('saved')
      status.textContent = error.message
    }
  }

  list.onchange = async () => {
    const id = list.value
    current = undefined
    view.hidden = true
    compose.open = !id
    status.textContent = ''
    status.classList.remove('saved')
    if (!id) return
    try {
      const material = await readJSON(await fetch('materials/' + id))
      if (id !== list.value) return
      current = material
      renderMaterial(view, material, load)
      view.hidden = false
    } catch (error) {
      status.textContent = error.message
    }
  }

  function resetSource() {
    source = undefined
    preview.textContent = ''
    clearSource.hidden = true
    if (question.value === sourceQuestion) question.value = ''
  }

  clearSource.onclick = () => {
    sourceFile.value = ''
    resetSource()
  }

  sourceFile.onchange = async () => {
    const file = sourceFile.files[0]
    resetSource()
    if (!file) return
    preview.textContent = '資料を読み込み中…'
    sourceFile.disabled = send.disabled = true
    try {
      const response = await fetch('extract?name=' + encodeURIComponent(file.name), {method: 'POST', body: file})
      source = await readJSON(response)
      const limit = source.truncated ? '（上限で切り捨て）' : ''
      preview.textContent = `${source.name} · ${source.chars} 文字${limit}\n${source.text.slice(0, 350)}`
      clearSource.hidden = false
      if (!question.value) question.value = sourceQuestion
    } catch (error) {
      preview.textContent = error.message
    } finally {
      if (!source) sourceFile.value = ''
      sourceFile.disabled = send.disabled = false
    }
  }

  document.querySelector('#consult').onsubmit = async event => {
    event.preventDefault()
    const text = question.value.trim()
    if (!text || send.disabled || sourceFile.disabled) return
    const packet = {
      mode: 'consult', question: text, backend: backend.value, draft: draft.value,
      source: source?.text.slice(0, 12_000).toWellFormed(), history: history.slice(-6),
    }
    send.disabled = sourceFile.disabled = true
    reflect.hidden = true
    question.value = ''
    message(log, 'あなた', text)
    try {
      const entry = await chat(log, packet)
      history.push({question: text, answer: entry.textContent})
      suggestion = latestDraft(entry.textContent)
      reflect.hidden = !suggestion
    } catch (error) {
      message(log, '送信エラー', error.message)
      if (!question.value) question.value = text
    } finally {
      send.disabled = sourceFile.disabled = false
    }
  }

  reflect.onclick = () => {
    draft.value = suggestion
    draft.focus()
    reflect.hidden = true
  }

  save.onclick = async () => {
    save.disabled = true
    status.classList.remove('saved')
    try {
      const {title} = await readJSON(await fetch('materials', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({markdown: draft.value, title: draft.value.split('\n')[0]}),
      }))
      status.textContent = '「' + title + '」を保存しました。'
      status.classList.add('saved')
      await refresh()
      list.focus()
    } catch (error) {
      status.textContent = error.message
    } finally {
      save.disabled = false
    }
  }
  return {refresh, getMaterial: () => current?.markdown.slice(0, 4000).toWellFormed()}
}

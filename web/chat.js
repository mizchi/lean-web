import {post, tutorRequired} from './session.js'

export async function readJSON(response) {
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error(tutorRequired)
  }
  const data = await response.json()
  if (!response.ok || data.error) throw new Error(data.error || '通信に失敗しました。')
  return data
}

export function message(log, who, text = '') {
  const entry = document.createElement('div')
  const label = document.createElement('strong')
  label.textContent = who
  const body = document.createElement('span')
  body.textContent = text
  entry.append(label, body)
  log.append(entry)
  log.scrollTop = log.scrollHeight
  return body
}

export async function chat(log, packet) {
  const response = await post('tutor', {...packet, stream: true})
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const {answer} = await readJSON(response)
    if (typeof answer !== 'string' || !answer.trim()) throw new Error('回答を取得できませんでした。')
    return message(log, '家庭教師', answer)
  }

  let body
  const text = document.createTextNode('')
  let pending = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split('\n')
    pending = lines.pop()
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line)
      if (event.type === 'error') throw new Error(event.error)
      if (event.type === 'done') {
        if (!body) throw new Error('回答を取得できませんでした。')
        return body
      }
      if ((event.type === 'delta' || event.type === 'replace') && event.text) {
        if (!body) {
          body = message(log, '家庭教師')
          body.append(text)
        }
        if (event.type === 'replace') text.data = event.text
        else text.appendData(event.text)
        log.scrollTop = log.scrollHeight
      }
    }
  }
  throw new Error('回答が途中で途切れました。')
}

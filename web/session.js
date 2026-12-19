const token = document.querySelector('meta[name="lean-web-tutor-token"]')?.content
export const tutorAvailable = Boolean(token)
export const tutorRequired = '家庭教師と教材を使うには、ローカルで just tutor を起動してください。'

function sessionHeaders() {
  if (!token) throw new Error(tutorRequired)
  return {'X-Lean-Web-Tutor-Token': token}
}

export function get(path) {
  return fetch(path, {mode: 'same-origin', redirect: 'error', headers: sessionHeaders()})
}

export function post(path, data) {
  const headers = sessionHeaders()
  const file = data instanceof File
  if (!file) headers['Content-Type'] = 'application/json'
  return fetch(path, {
    method: 'POST', mode: 'same-origin', redirect: 'error', headers,
    body: file ? data : JSON.stringify(data),
  })
}

const token = document.querySelector('meta[name="lean-web-tutor-token"]')?.content
export const tutorAvailable = Boolean(token)
export const tutorRequired = '家庭教師と教材を使うには、ローカルで just tutor を起動してください。'

export function post(path, data) {
  if (!token) throw new Error(tutorRequired)
  const headers = {'X-Lean-Web-Tutor-Token': token}
  const file = data instanceof File
  if (!file) headers['Content-Type'] = 'application/json'
  return fetch(path, {
    method: 'POST', mode: 'same-origin', redirect: 'error', headers,
    body: file ? data : JSON.stringify(data),
  })
}

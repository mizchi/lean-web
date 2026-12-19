import assert from 'node:assert/strict'
import {join} from 'node:path'
import {zipSync, strToU8} from 'fflate'

// Test the proxy independently of the WASM build.
export const web = join(import.meta.dirname, '../web')

export async function tutorHeaders(origin) {
  const page = await fetch(origin + '/')
  assert.equal(page.status, 200)
  assert.equal(page.headers.get('cache-control'), 'no-store')
  const token = (await page.text()).match(/<meta name="lean-web-tutor-token" content="([a-f0-9]{64})">/)?.[1]
  assert.ok(token)
  return {'X-Lean-Web-Tutor-Token': token}
}

export function epubFixture(body = '第一章 &amp; &#x4E8C; &lt;Lean&gt;', spine = ['two', 'ten']) {
  const opf = spine ? `<package><manifest>
    <item id="ten" href="text/chapter10.html"/>
    <item href='text/chapter2%20intro.xhtml#start' id='two'/>
    </manifest><spine>${spine.map(id => `<itemref idref="${id}"/>`).join('')}</spine></package>` : '<broken/>'
  return Buffer.from(zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'),
    'OPS/book.opf': strToU8(opf),
    'OPS/text/chapter10.html': strToU8('<p>続き</p>'),
    'OPS/text/chapter2 intro.xhtml': strToU8('<html><style>hidden</style><body><h1>' + body + '</h1></body></html>'),
    'cover.jpg': strToU8('hidden'),
  }))
}

// Single-page PDF with a standard built-in font.
export function pdfFixture() {
  const content = 'BT /F1 12 Tf 20 40 Td (Lean PDF) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ]
  let pdf = '%PDF-1.4\n'
  let table = 'xref\n0 6\n0000000000 65535 f \n'
  for (const [index, object] of objects.entries()) {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  return Buffer.from(pdf + table + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`)
}

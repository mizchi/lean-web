import {build} from 'esbuild'
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'

const site = process.argv[2]
const {metafile} = await build({
  entryPoints: ['web/app.js'], outfile: join(site, 'app.js'),
  bundle: true, minify: true, format: 'esm', metafile: true,
})

const notices = new Map()
for (const file of Object.keys(metafile.inputs)) {
  if (!file.startsWith('node_modules/')) continue
  let dir = dirname(file)
  while (!existsSync(join(dir, 'LICENSE'))) {
    const parent = dirname(dir)
    if (parent === dir) throw new Error('No license found for ' + file)
    dir = parent
  }
  const {name} = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  if (!notices.has(name)) notices.set(name, name + '\n' + readFileSync(join(dir, 'LICENSE'), 'utf8'))
}
writeFileSync(join(site, 'licenses/editor.txt'), [...notices.values()].join('\n\n'))

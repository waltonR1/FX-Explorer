import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// Ship the project's own license alongside the independently licensed dependencies.
await writeFile('public/license.txt', await readFile('LICENSE', 'utf8'))

// Preserve license text and NOTICE attribution in the static distribution.
const packages = [
  'vue',
  '@vue/shared',
  '@vue/reactivity',
  '@vue/runtime-core',
  '@vue/runtime-dom',
  'echarts',
  'zrender',
  'tslib',
  'idb',
  'workbox-window',
  'workbox-core',
  'workbox-routing',
  'workbox-precaching',
  'workbox-strategies',
  'workbox-expiration',
  'workbox-cacheable-response',
]
const entries = [
  'FX Explorer — third-party software licenses\nGenerated from locked npm dependencies. Exchange-rate data is governed separately by ECB terms.\n',
]
for (const name of packages) {
  const directory = resolve('node_modules', name)
  const info = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8'))
  entries.push(`\n${'='.repeat(72)}\n${name} ${info.version}\n${'='.repeat(72)}\n`)
  const files = (await readdir(directory)).filter((file) => /^(LICENSE|NOTICE)(\..*)?$/i.test(file))
  if (!files.length) throw new Error(`Missing license for ${name}`)
  for (const file of files)
    entries.push(`${file}\n${await readFile(resolve(directory, file), 'utf8')}\n`)
}
await writeFile('public/third-party-licenses.txt', entries.join('\n'))

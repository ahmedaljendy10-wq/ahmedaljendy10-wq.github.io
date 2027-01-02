// ينسخ ملفات الموقع الثابتة إلى dist دون ملفات الخادم والأدوات.
import { cp, rm, readdir, mkdir } from 'node:fs/promises'
const skip = new Set(['.git', 'dist', 'node_modules', 'netlify', 'scripts', 'package.json', 'package-lock.json', 'netlify.toml', '.netlify', '.gitignore'])
await rm('dist', { recursive: true, force: true })
await mkdir('dist')
for (const name of await readdir('.')) {
  if (skip.has(name)) continue
  await cp(name, `dist/${name}`, { recursive: true })
}
console.log('dist ready')

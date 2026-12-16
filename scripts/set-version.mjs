// Sets the app's version everywhere it is written: package.json, the Cargo workspace and
// src-tauri/tauri.conf.json. The release workflow refuses a tag that does not match.
//
// Usage: pnpm version:set 0.2.0

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const version = process.argv[2]
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('usage: pnpm version:set <major.minor.patch>')
  process.exit(1)
}

const root = join(import.meta.dirname, '..')
const edit = (file, pattern) => {
  const path = join(root, file)
  const text = readFileSync(path, 'utf8')
  if (!pattern.test(text)) throw new Error(`no version found in ${file}`)
  writeFileSync(path, text.replace(pattern, `$1"${version}"`))
}

edit('package.json', /("version": )"[^"]+"/)
edit('src-tauri/tauri.conf.json', /("version": )"[^"]+"/)
edit('Cargo.toml', /(\[workspace\.package\]\nversion = )"[^"]+"/)
console.log(`version set to ${version}; run cargo check to update Cargo.lock`)

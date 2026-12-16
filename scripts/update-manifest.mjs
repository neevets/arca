// Writes `latest.json`, the file the installed app downloads to learn about new versions
// (see `plugins.updater` in src-tauri/tauri.conf.json). It names the signed installer of
// this release and carries its signature, which the app checks before installing.
//
// Usage: node scripts/update-manifest.mjs <tag> <owner/repo> <bundle-dir>

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [tag, repo, dir] = process.argv.slice(2)
if (!tag || !repo || !dir) {
  console.error('usage: node scripts/update-manifest.mjs <tag> <owner/repo> <bundle-dir>')
  process.exit(1)
}

const installers = readdirSync(dir).filter((f) => f.endsWith('-setup.exe'))
if (installers.length !== 1) {
  console.error(`expected one installer in ${dir}, found: ${installers.join(', ') || 'none'}`)
  process.exit(1)
}
const installer = installers[0]
const signature = readFileSync(join(dir, `${installer}.sig`), 'utf8').trim()

const manifest = {
  version: tag.replace(/^v/, ''),
  notes: `Arca ${tag}`,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature,
      url: `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(installer)}`,
    },
  },
}

writeFileSync(join(dir, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`latest.json: ${manifest.version} -> ${installer}`)

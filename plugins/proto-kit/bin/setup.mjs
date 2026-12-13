#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TEMPLATES = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates')

export const setup = (root) => {
  const written = []
  const devcontainer = join(root, '.devcontainer', 'devcontainer.json')
  if (!existsSync(devcontainer)) {
    mkdirSync(dirname(devcontainer), { recursive: true })
    writeFileSync(devcontainer, readFileSync(join(TEMPLATES, 'devcontainer.json')))
    written.push('.devcontainer/devcontainer.json')
  }
  const gitignore = join(root, '.gitignore')
  const present = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : ''
  const lines = present.split('\n').map((line) => line.trim())
  const missing = readFileSync(join(TEMPLATES, 'gitignore'), 'utf8')
    .split('\n')
    .filter((line) => line && !lines.includes(line))
  if (missing.length) {
    writeFileSync(gitignore, `${present}${present && !present.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`)
    written.push('.gitignore')
  }
  return written.length ? `wrote ${written.join(', ')}: commit them and push the default branch, then create the Codespace` : 'nothing to write: the repository is set up for proto-kit'
}

const runsAsCli = (url) => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url))
  } catch {
    return false
  }
}

if (runsAsCli(import.meta.url)) {
  console.log(setup(resolve(process.argv[2] ?? '.')))
}

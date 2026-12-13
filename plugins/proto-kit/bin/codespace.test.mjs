import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { addressOf, answer, appPort, approve, start, CodespaceError, demo, main, promptOf, run, runScript, USAGE, waitAdvice } from './codespace.mjs'
import { setup } from './setup.mjs'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..')
const repo = () => mkdtempSync(join(tmpdir(), 'proto-'))
const recorder = (status = 0, stdout = '') => {
  const scripts = []
  const bash = (script) => {
    scripts.push(script)
    return { status, stdout, stderr: status ? 'failed' : '' }
  }
  return { bash, scripts }
}

test('help prints the relay usage', () => {
  assert.equal(main([]), USAGE)
  assert.match(USAGE, /new .*setup\.mjs/)
  assert.match(USAGE, /skills\/proto-build\/plugin\.sh sign-in/)
})

test('the prompt carries the request unchanged and names the skill', () => {
  const prompt = promptOf('만들어 줘\n두 줄', 'o/r')
  assert.ok(prompt.startsWith('만들어 줘\n두 줄'))
  assert.match(prompt, /skill proto-build/)
  assert.match(prompt, /\.scratch\/handback\.md/)
})

test('the run script starts copilot with the plugin in the background', () => {
  const script = runScript('hello')
  assert.match(script, /--plugin-dir ~\/proto-kit/)
  assert.match(script, /--model gpt-6\.2-sol/)
  assert.match(script, /docker info/)
  assert.match(script, /echo \$! > \.scratch\/agent\.pid/)
  assert.match(script, /bin\/pull-images\.sh/)
  assert.ok(script.includes(Buffer.from('hello').toString('base64')))
})

test('run needs a request and remembers it', () => {
  const root = repo()
  assert.throws(() => run(root, recorder()), CodespaceError)
  mkdirSync(join(root, '.scratch'))
  writeFileSync(join(root, '.scratch', 'request.md'), 'build it\n')
  const { bash, scripts } = recorder()
  run(root, { bash, env: { GITHUB_REPOSITORY: 'o/r' } })
  assert.equal(scripts.length, 1)
  assert.equal(readFileSync(join(root, '.scratch', 'last-request.md'), 'utf8'), 'build it\n')
})

test('answer needs Q-NNN and words, and continues the last request', () => {
  const root = repo()
  mkdirSync(join(root, '.scratch'))
  writeFileSync(join(root, '.scratch', 'answer.md'), 'yes please')
  assert.throws(() => answer(root, recorder()), /Q-NNN/)
  writeFileSync(join(root, '.scratch', 'answer.md'), 'Q-002\n승인')
  assert.throws(() => answer(root, recorder()), /no earlier run/)
  writeFileSync(join(root, '.scratch', 'last-request.md'), 'build it')
  const { bash, scripts } = recorder()
  answer(root, { bash, env: {} })
  const prompt = Buffer.from(scripts[0].match(/echo (\S+) \| base64 -d > \.scratch\/agent-request\.md/)[1], 'base64').toString()
  assert.match(prompt, /answered Q-002: "승인"/)
  assert.match(prompt, /build it/)
})

test('a failed start of the run is reported', () => {
  const root = repo()
  mkdirSync(join(root, '.scratch'))
  writeFileSync(join(root, '.scratch', 'request.md'), 'x')
  assert.throws(() => run(root, recorder(4)), /failed/)
})

test('wait advice follows the run line', () => {
  assert.match(waitAdvice('run: going, last activity 5s ago'), /wait again/)
  assert.match(waitAdvice('run: stuck, no activity for 20m'), /resume/)
  assert.match(waitAdvice('run: finished, exit 0\nhandback:\nQ-001'), /ask-the-user/)
})

test('the app port comes from the devcontainer, 3000 otherwise', () => {
  const root = repo()
  assert.equal(appPort(root), 3000)
  mkdirSync(join(root, '.devcontainer'))
  writeFileSync(join(root, '.devcontainer', 'devcontainer.json'), JSON.stringify({ forwardPorts: [4000, 5000] }))
  assert.equal(appPort(root), 4000)
  writeFileSync(join(root, '.devcontainer', 'devcontainer.json'), '{ // comment\n}')
  assert.throws(() => appPort(root), /plain JSON/)
})

test('the address is the Codespace port URL inside a Codespace', () => {
  assert.equal(addressOf(3000, { CODESPACE_NAME: 'cs', GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev' }), 'https://cs-3000.app.github.dev')
  assert.equal(addressOf(3000, {}), 'http://localhost:3000')
})

test('demo leaves a running app alone and starts one that does not answer', () => {
  const root = repo()
  const up = recorder(0, 'up')
  assert.match(demo(root, { bash: up.bash, env: {} }), /answers on port 3000/)
  assert.ok(!up.scripts.some((script) => script.includes('scripts/demo.sh')))
  let calls = 0
  const scripts = []
  const later = (script) => {
    scripts.push(script)
    calls += 1
    return { status: 0, stdout: calls > 2 ? 'up' : '', stderr: '' }
  }
  assert.match(demo(root, { bash: later, env: {}, pause: 1, tries: 3 }), /answers/)
  assert.ok(scripts.some((script) => script.includes('setsid -w bash scripts/demo.sh')))
  assert.throws(() => demo(root, { bash: recorder(0, '').bash, env: {}, pause: 1, tries: 1 }), /does not answer/)
})

test('setup writes the devcontainer and gitignore once', () => {
  const root = repo()
  writeFileSync(join(root, '.gitignore'), 'dist/')
  assert.match(setup(root), /wrote \.devcontainer\/devcontainer\.json, \.gitignore/)
  const devcontainer = JSON.parse(readFileSync(join(root, '.devcontainer', 'devcontainer.json'), 'utf8'))
  assert.ok(devcontainer.features['ghcr.io/devcontainers/features/docker-in-docker:2'])
  assert.deepEqual(devcontainer.forwardPorts, [3000])
  assert.equal(readFileSync(join(root, '.gitignore'), 'utf8'), 'dist/\n.scratch/*\n!.scratch/domain/\nnode_modules/\n.env\n')
  assert.match(setup(root), /nothing to write/)
})

test('versions agree: plugin.json, plugin.sh, marketplace and changelog', () => {
  const version = JSON.parse(readFileSync(join(PLUGIN, 'plugin.json'), 'utf8')).version
  assert.match(readFileSync(join(PLUGIN, 'skills', 'proto-build', 'plugin.sh'), 'utf8'), new RegExp(`^version=${version.replace(/\./g, '\\.')}$`, 'm'))
  const market = JSON.parse(readFileSync(join(PLUGIN, '..', '..', '.github', 'plugin', 'marketplace.json'), 'utf8'))
  assert.equal(market.metadata.version, version)
  assert.equal(market.plugins.find((plugin) => plugin.name === 'proto-kit').version, version)
  assert.match(readFileSync(join(PLUGIN, 'CHANGELOG.md'), 'utf8'), new RegExp(`^## ${version.replace(/\./g, '\\.')}$`, 'm'))
})

test('run starts a new request that needs its own approval', () => {
  const root = repo()
  mkdirSync(join(root, '.scratch'))
  writeFileSync(join(root, '.scratch', 'request.md'), 'build it')
  writeFileSync(join(root, '.scratch', 'approved'), 'Q-002 earlier')
  run(root, { bash: recorder().bash, env: {} })
  assert.ok(!existsSync(join(root, '.scratch', 'approved')))
})

test('approve records the approval and starts the build run, and takes it back when the run does not start', () => {
  const root = repo()
  mkdirSync(join(root, '.scratch'))
  writeFileSync(join(root, '.scratch', 'answer.md'), 'Q-002\n승인')
  writeFileSync(join(root, '.scratch', 'last-request.md'), 'build it')
  assert.throws(() => approve(root, { bash: recorder(4).bash, env: {} }), /failed/)
  assert.ok(!existsSync(join(root, '.scratch', 'approved')))
  const { bash, scripts } = recorder()
  assert.match(approve(root, { bash, env: {}, now: new Date('2026-12-13T00:00:00Z') }), /approved/)
  assert.equal(readFileSync(join(root, '.scratch', 'approved'), 'utf8'), 'Q-002 2026-12-13T00:00:00.000Z\n승인\n')
  const prompt = Buffer.from(scripts[0].match(/echo (\S+) \| base64 -d > \.scratch\/agent-request\.md/)[1], 'base64').toString()
  assert.match(prompt, /approved the plan \(Q-002\)/)
})

test('start installs the commit hook', () => {
  const { bash, scripts } = recorder()
  start(repo(), 'main', { bash, env: { COPILOT_GITHUB_TOKEN: 'x' } })
  assert.ok(scripts.some((script) => script.includes('git config core.hooksPath "$HOME/proto-kit/hooks"')))
})

test('the commit hook keeps code out until the plan is approved', () => {
  const root = repo()
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' })
  git('init', '-q')
  git('config', 'core.hooksPath', join(PLUGIN, 'hooks'))
  mkdirSync(join(root, 'docs'))
  mkdirSync(join(root, 'app'))
  mkdirSync(join(root, '.scratch'))
  writeFileSync(join(root, 'docs', 'DOMAIN.md'), 'x')
  git('add', 'docs')
  assert.equal(git('commit', '-q', '-m', 'plan').status, 0)
  writeFileSync(join(root, 'app', 'page.tsx'), 'x')
  git('add', 'app')
  const refused = git('commit', '-q', '-m', 'code')
  assert.notEqual(refused.status, 0)
  assert.match(refused.stderr, /not approved yet.*app\/page\.tsx/)
  writeFileSync(join(root, '.scratch', 'approved'), 'Q-002')
  assert.equal(git('commit', '-q', '-m', 'code').status, 0)
})

test('the run script finds tools in ~/.local/bin', () => {
  assert.match(runScript('x'), /export PATH="\$HOME\/\.local\/bin:\$PATH"/)
})

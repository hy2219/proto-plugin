import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { compose, finalPhase, isProto, PAGE, PHASES, rootOf, startServer } from './server.mjs'
import { phaseOf, PHASES as ENGINE_PHASES, state } from '../../../bin/codespace.mjs'

const spec = (over = {}) => ({ id: null, spec: false, plan: false, tasks: false, ...over })

test('engine and canvas share the phases', () => assert.deepEqual(PHASES, ENGINE_PHASES))

test('phaseOf follows the files', () => {
  const base = { requested: true, going: true, approved: false, question: null, approval: false, spec: spec() }
  assert.equal(phaseOf({ ...base, requested: false }), 'request')
  assert.equal(phaseOf(base), 'analyse')
  assert.equal(phaseOf({ ...base, spec: spec({ id: '001-x', spec: true }) }), 'spec')
  assert.equal(phaseOf({ ...base, going: false, question: 'Q-001', spec: spec({ spec: true }) }), 'interview')
  assert.equal(phaseOf({ ...base, spec: spec({ spec: true, plan: true }) }), 'plan')
  assert.equal(phaseOf({ ...base, answered: true, spec: spec({ spec: true }) }), 'plan', 'an answered interview never steps back to spec')
  assert.equal(phaseOf({ ...base, going: false, question: 'Q-002', approval: true, spec: spec({ plan: true }) }), 'approval')
  assert.equal(phaseOf({ ...base, approved: true }), 'build')
  assert.equal(phaseOf({ ...base, approved: true, going: false }), 'built')
})

test('finalPhase reads the pull request of the branch', () => {
  assert.equal(finalPhase('built', 'proto/a', []), 'build')
  assert.equal(finalPhase('built', 'proto/a', [{ branch: 'proto/a', state: 'OPEN' }]), 'review')
  assert.equal(finalPhase('built', 'proto/a', [{ branch: 'proto/a', state: 'MERGED' }]), 'merged')
  assert.equal(finalPhase('plan', 'proto/a', [{ branch: 'proto/a', state: 'MERGED' }]), 'plan')
})

test('compose marks a silent Codespace stale', () => {
  const now = Date.now()
  const seen = { codespace: { name: 'c', state: 'Available' }, reachable: true, receivedAt: now - 60_000, state: { phase: 'plan', branch: 'b', commits: [] } }
  const out = compose(seen, [], now)
  assert.equal(out.phase, 'plan')
  assert.equal(out.codespace.stale, true)
  assert.equal(compose(null, []).phase, 'request')
})

test('state reads the repository on disk', () => {
  const root = mkdtempSync(join(tmpdir(), 'proto-state-'))
  mkdirSync(join(root, '.scratch', 'domain'), { recursive: true })
  mkdirSync(join(root, 'specs', '001-x'), { recursive: true })
  writeFileSync(join(root, '.scratch', 'last-request.md'), 'build\n')
  writeFileSync(join(root, '.scratch', 'handback.md'), '# Q-002 — plan\n\nApproval: Q-002\n')
  writeFileSync(join(root, 'specs', '001-x', 'spec.md'), '')
  writeFileSync(join(root, 'specs', '001-x', 'plan.md'), '')
  const bash = (script) => ({ status: script.startsWith('[ -f') ? 1 : 0, stdout: script.startsWith('git log') ? 'abc\t2026-12-13T00:00:00+09:00\tPlan\n' : 'proto/x\n' })
  const out = state(root, { bash })
  assert.equal(out.phase, 'approval')
  assert.equal(out.question, 'Q-002')
  assert.equal(out.questionTitle, 'Q-002 — plan')
  assert.deepEqual(out.spec, { id: '001-x', spec: true, plan: true, tasks: false })
  assert.equal(out.commits[0].subject, 'Plan')
})

test('isProto and rootOf find the repository', () => {
  const root = mkdtempSync(join(tmpdir(), 'proto-root-'))
  mkdirSync(join(root, '.git'))
  mkdirSync(join(root, '.devcontainer'))
  mkdirSync(join(root, 'app'))
  writeFileSync(join(root, '.devcontainer', 'devcontainer.json'), '{"name":"proto"}')
  assert.equal(isProto(root), true)
  assert.equal(rootOf({ input: { repo: join(root, 'app') } }), root)
})

test('server serves the page and the state', async () => {
  const { server, url } = await startServer('/x', async () => ({ phase: 'plan' }))
  try {
    assert.match(await (await fetch(url)).text(), /만드는 과정/)
    assert.deepEqual(await (await fetch(url + 'api/state')).json(), { phase: 'plan' })
    assert.ok(PAGE.includes('/api/state'))
  } finally {
    server.close()
  }
})

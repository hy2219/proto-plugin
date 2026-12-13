#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REMOTE_PLUGIN = '~/proto-kit'
export const MODEL = 'gpt-6.2-sol'
const TOKEN = 'COPILOT_GITHUB_TOKEN'
const REQUEST = join('.scratch', 'request.md')
const ANSWER = join('.scratch', 'answer.md')
const LAST_REQUEST = join('.scratch', 'last-request.md')
const DEVCONTAINER = join('.devcontainer', 'devcontainer.json')
const APPROVED = join('.scratch', 'approved')
export const PLAN_PATHS = '^(docs/|specs/|data/|\\.specify/|\\.github/|\\.scratch/|README\\.md$|AGENTS\\.md$|\\.gitignore$)'

export const USAGE = `usage: bash ~/proto-kit/bin/in-codespace.sh <command>   (runs in the repository's Codespace; the requester's machine only relays with gh)

The relay runs every command below itself and asks the requester only what it names; the requester runs none. A repository without ${DEVCONTAINER} starts with new. The same on every OS (gh with GH_TOKEN and GITHUB_TOKEN removed from the shell first: the session token cannot use Codespaces,
and an answer "not accessible by integration" or "cannot create codespaces" means gh ran with it or is not signed in as the requester:
bash <plugin>/skills/proto-build/plugin.sh sign-in starts that; every ssh and cp takes "-- -o IdentityAgent=none" so a password-manager ssh agent never blocks it):
  new          a repository without ${DEVCONTAINER}, before its first Codespace: node <plugin>/bin/setup.mjs <checkout>,
               commit what it wrote and push the default branch (git only; an empty repository gets its first commit this way)
  find         gh codespace list -R <owner/repo>                     the one whose display name is proto
  create       gh codespace create -R <owner/repo> -b <default branch> -m standardLinux32gb --display-name proto --idle-timeout 240m
               first, so the Codespace starts with ${TOKEN} (the value never shows):
                 gh api user/codespaces/secrets/${TOKEN}/repositories --jq ".repositories[].full_name"   lists <owner/repo>: done, ask nothing
                 otherwise ask the requester once, and on their yes:
                 listed others: gh api repos/<owner/repo> --jq .id   then   gh api -X PUT user/codespaces/secrets/${TOKEN}/repositories/<id>
                 not found: gh auth token | gh secret set ${TOKEN} --user --repos <owner/repo>   (gh's own sign-in with all its scopes, say so; the one pipe)
  ssh          gh codespace ssh -c <name> -- -o IdentityAgent=none <command words>
  copy in      gh codespace cp -e -r -c <name> -- -o IdentityAgent=none <local path> remote:<path>
  start        once per Codespace, and again after a rebuild:
               ssh: rm -rf proto-kit
               copy in: <plugin> to remote:   and   the files of .scratch to remote:/workspaces/<repository name>/.scratch/
               ssh: bash proto-kit/bin/in-codespace.sh start <default branch>
  run          write the requester's words, unchanged, to .scratch/request.md, copy it in to remote:/workspaces/<repository name>/.scratch/, ssh: ... run
               files the requester gives with it go to .scratch/domain/ and are copied in first
  answer       ask the handback's points one at a time, each with its options as the choices (the recommended first), then write
               .scratch/answer.md (first line Q-NNN, then each point with the requester's words), copy it in the same way, ssh: ... answer
  approve      the handback's question has a line Approval: Q-NNN: first show the requester the whole handback as written (its pictures and tables),
               then ask; when they approve it: write .scratch/answer.md the same way, ssh: ... approve
               (offer them approve and change as the choices; a change, or anything but a plain yes, goes by answer)
  open         ssh: ... demo: it starts the app when it does not answer and prints the address the requester opens in their browser
  rebuild      gh codespace rebuild -c <name> --full, then start again

Commands here:
  start <branch>   bring the checkout to origin/<branch> (pushed); install the commit hook that keeps code out until the plan is approved; check the Copilot token and Docker
  run              start Copilot in the background with .scratch/request.md, a new request that needs its own approval; one run at a time
  answer           start the next run with .scratch/answer.md and the last request
  approve          record the approval of the plan (.scratch/approved, which the commit hook needs before code), then start the build run
  resume           continue the last request after a run that was cut off (the Codespace stopped, or stop)
  wait [<minutes>] wait until the run ends (default 30), then print status
  status           the run (going with its last activity, stuck, or finished with its exit code) and its handback or last lines
  stop             stop the run and everything it started
  demo             bash scripts/demo.sh unless the app already answers, then the address to open
  state            the progress as JSON, for the canvas`

export class CodespaceError extends Error {}

export const quote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`

export const workspaceOf = (env = process.env, cwd = process.cwd()) => {
  if (env.CODESPACE_VSCODE_FOLDER && existsSync(env.CODESPACE_VSCODE_FOLDER)) return env.CODESPACE_VSCODE_FOLDER
  if (env.RepositoryName && existsSync(`/workspaces/${env.RepositoryName}`)) return `/workspaces/${env.RepositoryName}`
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' })
  if (top.status === 0 && top.stdout.trim()) return top.stdout.trim()
  throw new CodespaceError('no repository here: run this in the Codespace, where /workspaces/<repository name> is the checkout')
}

export const bashIn = (root) => (script, options = {}) => {
  const result = spawnSync('bash', ['-c', script], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, ...options })
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? String(result.error ?? '') }
}

const must = (result, what) => {
  if (result.status !== 0) throw new CodespaceError(`${what} failed: ${result.stderr.trim() || result.stdout.trim()}`)
  return result.stdout.trim()
}

const repoOf = (env) => env.GITHUB_REPOSITORY ?? '<owner/repo>'

const GOING = '[ -f .scratch/agent.pid ] && pgrep -s "$(cat .scratch/agent.pid)" -f copilot > /dev/null 2>&1'

export const QUIET_SECONDS = 15 * 60

const QUIET = 'quiet=$(f=$(ls -t "$HOME"/.copilot/session-state/*/events.jsonl 2>/dev/null | head -n 1); [ -n "$f" ] && echo $(( $(date +%s) - $(date -r "$f" +%s) )))'

export const syncScript = (ref) =>
  [
    `{ ! { ${GOING}; } || { echo "a run is still going: wait for it or stop it first" >&2; exit 5; }; }`,
    'git fetch -q origin',
    `{ git switch -q ${quote(ref)} 2>/dev/null || git switch -q -c ${quote(ref)} --track ${quote(`origin/${ref}`)}; }`,
    `git merge -q --ff-only ${quote(`origin/${ref}`)}`,
    `[ "$(git symbolic-ref --short HEAD)" = ${quote(ref)} ]`,
    'mkdir -p .scratch',
  ].join(' && ')

export const start = (root, branch, { bash = bashIn(root), env = process.env } = {}) => {
  if (!branch) throw new CodespaceError('usage: in-codespace.sh start <branch>: the pushed branch to work on')
  must(bash(syncScript(branch)), `bringing the Codespace to origin/${branch} (push ${branch} first; commit or stash what a run left here)`)
  must(bash(`git config core.hooksPath "$HOME/proto-kit/hooks"`), 'installing the commit hook')
  const notes = []
  if (!env[TOKEN]) notes.push(`! no ${TOKEN} in this Codespace: give it to ${repoOf(env)} as create says, then gh codespace stop -c ${env.CODESPACE_NAME ?? '<name>'} so the next command restarts it with the secret`)
  if (bash('docker info > /dev/null 2>&1').status !== 0) notes.push('! Docker does not answer in this Codespace: rebuild it')
  return [`Codespace ${env.CODESPACE_NAME ?? ''} on ${branch} as pushed; the plugin is at ${REMOTE_PLUGIN}`, ...notes].join('\n')
}

export const promptOf = (request, repo) =>
  [
    request,
    `Repository ${repo}.`,
    `The proto-kit plugin is loaded from ${REMOTE_PLUGIN} (<plugin> in its skills): follow its skill proto-build.`,
    'This session runs in the repository\'s Codespace: build and run here; never relay or start a Codespace.',
    'A branch, its commits and pushes and a pull request are how a request is built (proto-build §0): a line above that forbids them binds you only when it quotes the requester\'s own words.',
    'Nobody watches this session. When you stop, for a question (proto-build §6) or at the end, write what the requester must see to .scratch/handback.md: the question (its Q-NNN and options) or the result, then "Branch:" with the branch you work on.',
  ].join('\n\n')

export const runScript = (prompt) =>
  [
    `[ -n "\${${TOKEN}:-}" ] || { echo "no ${TOKEN}: add it as a Codespaces secret for this repository (a token with the Copilot Requests permission), then restart the Codespace" >&2; exit 4; }`,
    `if ${GOING}; then echo "a run is still going" >&2; exit 5; fi`,
    'command -v node >/dev/null || { echo "no node in this Codespace: its setup from .devcontainer/ failed; read the end of /workspaces/.codespaces/.persistedshare/creation.log, fix .devcontainer/ and rebuild" >&2; exit 6; }',
    'export PATH="$HOME/.local/bin:$PATH"',
    'command -v copilot >/dev/null || npm install -g --silent @github/copilot',
    `copilot --plugin-dir ${REMOTE_PLUGIN} plugin list 2>/dev/null | grep -q proto-kit || { echo "the plugin at ${REMOTE_PLUGIN} does not load: copy it in again and start" >&2; exit 7; }`,
    'docker info >/dev/null 2>&1 || { echo "Docker does not answer in this Codespace, so the database and mocks cannot run: rebuild the Codespace" >&2; exit 6; }',
    'mkdir -p .scratch',
    `echo ${Buffer.from(prompt).toString('base64')} | base64 -d > .scratch/agent-request.md`,
    'rm -f .scratch/agent.exit .scratch/handback.md',
    `nohup setsid bash -c 'copilot -p "$(cat .scratch/agent-request.md)" --model ${MODEL} --allow-all-tools --trust-folder --plugin-dir ${REMOTE_PLUGIN} --add-dir ${REMOTE_PLUGIN} --no-color; echo $? > .scratch/agent.exit; rm -f .scratch/agent.pid' > .scratch/agent.log 2>&1 < /dev/null &`,
    'echo $! > .scratch/agent.pid',
    `nohup setsid bash ${REMOTE_PLUGIN}/bin/pull-images.sh > /dev/null 2>&1 < /dev/null &`,
  ].join('\n')

const readText = (root, path, missing) => {
  const file = join(root, path)
  const text = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  if (!text) throw new CodespaceError(missing)
  return text
}

const launch = (bash, prompt) => {
  const result = bash(runScript(prompt))
  if (result.status !== 0) throw new CodespaceError(result.stderr.trim() || 'the run did not start')
}

const FOLLOW = 'now wait, and wait again while it is going: keep the turn open until it ends, since a question it stops on reaches the requester only through you'

const earlierRequest = (root) => {
  if (!existsSync(join(root, LAST_REQUEST))) throw new CodespaceError('no earlier run to continue: use run')
  return readFileSync(join(root, LAST_REQUEST), 'utf8').trim()
}

export const run = (root, { bash = bashIn(root), env = process.env } = {}) => {
  const request = readText(root, REQUEST, `no request: write it to ${REQUEST} on the requester's machine and copy it in to remote:/workspaces/<repository name>/.scratch/`)
  rmSync(join(root, APPROVED), { force: true })
  rmSync(join(root, ANSWER), { force: true })
  launch(bash, promptOf(request, repoOf(env)))
  writeFileSync(join(root, LAST_REQUEST), `${request}\n`)
  return `the run started; ${FOLLOW}`
}

const answerOf = (root) => {
  const [first, ...rest] = readText(root, ANSWER, `no answer: write ${ANSWER} (first line Q-NNN, then the requester's words) and copy it in`).split('\n')
  const question = first.trim()
  const words = rest.join('\n').trim()
  if (!/^Q-\d+$/.test(question) || !words) throw new CodespaceError(`${ANSWER} needs Q-NNN on its first line and the requester's words after it`)
  return { question, words }
}

export const answer = (root, { bash = bashIn(root), env = process.env } = {}) => {
  const { question, words } = answerOf(root)
  const earlier = earlierRequest(root)
  const continued = `The requester answered ${question}: "${words}". Record it in docs/OPEN_QUESTIONS.md next to the question, quoted with the date (proto-build §6). Then continue this earlier request from where it stopped:\n\n${earlier}`
  launch(bash, promptOf(continued, repoOf(env)))
  return `the run started with the answer; ${FOLLOW}`
}

export const approve = (root, { bash = bashIn(root), env = process.env, now = new Date() } = {}) => {
  const { question, words } = answerOf(root)
  const earlier = earlierRequest(root)
  writeFileSync(join(root, APPROVED), `${question} ${now.toISOString()}\n${words}\n`)
  const continued = `The requester approved the plan (${question}): "${words}". Record it in docs/OPEN_QUESTIONS.md next to the question, quoted with the date. The commit hook now lets code in: build it (proto-build §4, §5). The earlier request:\n\n${earlier}`
  try {
    launch(bash, promptOf(continued, repoOf(env)))
  } catch (error) {
    rmSync(join(root, APPROVED), { force: true })
    throw error
  }
  return `the plan is approved and the build run started; ${FOLLOW}`
}

export const resume = (root, { bash = bashIn(root), env = process.env } = {}) => {
  const earlier = earlierRequest(root)
  const words = `The run before this one was cut off part way. What it wrote and committed is still here. Read git status, git log and docs/OPEN_QUESTIONS.md first, keep the work that is done, push the commits that are not pushed, and ask again nothing already answered. Then continue this earlier request from where it stopped:\n\n${earlier}`
  launch(bash, promptOf(words, repoOf(env)))
  return `the run started where the earlier one was cut off; ${FOLLOW}`
}

export const STATUS_SCRIPT = [
  `if ${GOING}; then ${QUIET}; if [ -z "$quiet" ]; then echo "run: going"; elif [ "$quiet" -gt ${QUIET_SECONDS} ]; then echo "run: stuck, no activity for $((quiet / 60))m: stop, then resume"; else echo "run: going, last activity \${quiet}s ago"; fi; elif [ -f .scratch/agent.exit ]; then echo "run: finished, exit $(cat .scratch/agent.exit)"; elif [ -f .scratch/agent.pid ]; then echo "run: cut off (the Codespace stopped while it ran)"; else echo "run: none"; fi`,
  `if [ ! -f .scratch/approved ]; then n=$( { git status --porcelain | cut -c4-; base=$(git merge-base HEAD origin/HEAD 2>/dev/null) && git diff --name-only "$base" HEAD; } | grep -vE ${quote(PLAN_PATHS)} | sort -u | grep -c .); [ "$n" -gt 0 ] && echo "! $n files outside the plan changed before the approval: the run must stop at the approval question"; fi; true`,
  `if ! { ${GOING}; } && [ -f .scratch/handback.md ]; then echo "handback:"; cat .scratch/handback.md; else tail -n 3 .scratch/agent.log 2>/dev/null | cut -c1-160; fi; true`,
].join('\n')

export const status = (root, { bash = bashIn(root), env = process.env } = {}) => `Codespace ${env.CODESPACE_NAME ?? ''} (${repoOf(env)})\n${must(bash(STATUS_SCRIPT), 'reading the run')}`

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export const waitAdvice = (text) =>
  /^run: going/m.test(text)
    ? 'still going: tell the requester in a line that it is building, then wait again without ending the turn'
    : /^run: stuck/m.test(text)
      ? 'stuck: stop, then resume continues the request; ask the requester nothing'
      : /^run: cut off/m.test(text)
        ? 'cut off: start the Codespace again (the next ssh does), then resume continues the request; ask the requester nothing'
        : 'ended: with a question (Q-NNN) in the handback, ask the requester it with your ask-the-user tool when you have one, its options as choices (for a line Approval: Q-NNN: show the whole handback as written first, then approve and change), and send their answer (approve for a plain approval of that question, answer for anything else); with the result, run open and give the requester the result and the address in their language, plainly by the rules of skill explain. No handback: the last lines and gh pr view'

export const wait = (root, minutes = 30, options = {}, pause = 30_000) => {
  const until = Date.now() + Number(minutes) * 60_000
  let text = status(root, options)
  while (/^run: going/m.test(text) && Date.now() < until) {
    sleep(pause)
    text = status(root, options)
  }
  return `${text}\n${waitAdvice(text)}`
}

export const PHASES = ['request', 'analyse', 'spec', 'interview', 'plan', 'approval', 'build', 'review', 'merged']

export const phaseOf = ({ requested, going, approved, answered, question, approval, spec }) => {
  if (!requested) return 'request'
  if (approved) return going ? 'build' : 'built'
  if (!going && approval) return 'approval'
  if (!going && question) return 'interview'
  if (spec.plan || spec.tasks || (going && answered)) return 'plan'
  if (spec.spec) return 'spec'
  return 'analyse'
}

const latestSpec = (root) => {
  const dir = join(root, 'specs')
  const ids = existsSync(dir) ? readdirSync(dir).filter((name) => /^\d{3}-/.test(name)).sort() : []
  const id = ids.at(-1)
  if (!id) return { id: null, spec: false, plan: false, tasks: false }
  const has = (file) => existsSync(join(dir, id, file))
  return { id, spec: has('spec.md'), plan: has('plan.md'), tasks: has('tasks.md') }
}

export const state = (root, { bash = bashIn(root) } = {}) => {
  const read = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : '')
  const going = bash(GOING).status === 0
  const handback = going ? '' : read(join('.scratch', 'handback.md'))
  const inbox = join(root, '.scratch', 'domain')
  const spec = latestSpec(root)
  const facts = {
    requested: existsSync(join(root, LAST_REQUEST)),
    going,
    approved: existsSync(join(root, APPROVED)),
    answered: existsSync(join(root, ANSWER)),
    question: handback.match(/\bQ-\d+\b/)?.[0] ?? null,
    approval: /^Approval:\s*Q-\d+/m.test(handback),
    spec,
  }
  const quiet = going ? Number(bash(`${QUIET}; echo "$quiet"`).stdout.trim()) || null : null
  const log = bash('git log -n 8 --format=%h%x09%cI%x09%s').stdout.trim()
  return {
    phase: phaseOf(facts),
    phases: PHASES,
    going,
    quietSeconds: quiet,
    approved: facts.approved,
    question: facts.question,
    questionTitle: handback.split('\n').find((line) => line.trim())?.replace(/^#+\s*/, '').slice(0, 160) ?? null,
    exit: existsSync(join(root, '.scratch', 'agent.exit')) ? read(join('.scratch', 'agent.exit')).trim() : null,
    inbox: existsSync(inbox) ? readdirSync(inbox).length : 0,
    spec,
    branch: bash('git symbolic-ref --short HEAD').stdout.trim(),
    commits: log ? log.split('\n').map((line) => { const [hash, at, ...subject] = line.split('\t'); return { hash, at, subject: subject.join('\t') } }) : [],
  }
}

export const STOP_SCRIPT = [
  `if ${GOING}; then`,
  '  sid="$(cat .scratch/agent.pid)"; alive() { ps -o stat= -s "$sid" | grep -qv "^Z"; }; pkill -TERM -s "$sid"',
  '  for _ in 1 2 3 4 5 6 7 8 9 10; do alive || break; sleep 1; done',
  '  if alive; then pkill -KILL -s "$sid"; sleep 1; fi',
  '  if alive; then echo "the run did not stop: processes of session $sid are still there" >&2; exit 5; fi',
  'fi',
  'rm -f .scratch/agent.pid',
].join('\n')

export const stop = (root, { bash = bashIn(root) } = {}) => {
  must(bash(STOP_SCRIPT), 'stopping the run')
  return 'the run is stopped'
}

export const appPort = (root) => {
  const path = join(root, DEVCONTAINER)
  if (!existsSync(path)) return 3000
  try {
    const port = JSON.parse(readFileSync(path, 'utf8')).forwardPorts?.[0]
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : 3000
  } catch {
    throw new CodespaceError(`${DEVCONTAINER} is not plain JSON: fix it so its forwardPorts name the app's port first`)
  }
}

export const answersScript = (port) => `curl -s -o /dev/null --max-time 3 "http://localhost:${port}" && echo up; true`

export const DEMO_SCRIPT = '[ -f scripts/demo.sh ] || { echo "no scripts/demo.sh: the build writes it (proto-build §4); run the request first" >&2; exit 6; }; mkdir -p .scratch; setsid -w bash scripts/demo.sh < /dev/null > .scratch/demo.log 2>&1 || { tail -n 20 .scratch/demo.log >&2; exit 6; }'

export const addressOf = (port, env = process.env) =>
  env.CODESPACE_NAME && env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN ? `https://${env.CODESPACE_NAME}-${port}.${env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}` : `http://localhost:${port}`

export const demo = (root, { bash = bashIn(root), env = process.env, pause = 3_000, tries = 40 } = {}) => {
  const port = appPort(root)
  const answers = () => must(bash(answersScript(port)), 'checking the app') === 'up'
  if (!answers()) {
    must(bash(DEMO_SCRIPT), 'scripts/demo.sh')
    let left = tries
    while (!answers() && left-- > 0) sleep(pause)
    if (!answers()) throw new CodespaceError(`the app does not answer on port ${port} after scripts/demo.sh: read .scratch/demo.log and .scratch/app.log here`)
  }
  return `the app answers on port ${port}. The requester opens ${addressOf(port, env)} in a browser signed in to GitHub as themselves (the port is private to them).\nOn a machine with gh, the same app opens at http://localhost:${port} while gh codespace ports forward ${port}:${port} -c ${env.CODESPACE_NAME ?? '<name>'} runs.`
}

export const main = ([command, ...rest], root = null, options = {}) => {
  if (!command || command === 'help') return USAGE
  const here = root ?? workspaceOf()
  switch (command) {
    case 'start':
      return start(here, rest[0], options)
    case 'run':
      return run(here, options)
    case 'answer':
      return answer(here, options)
    case 'approve':
      return approve(here, options)
    case 'resume':
      return resume(here, options)
    case 'wait':
      return wait(here, rest[0] ?? 30, options)
    case 'status':
      return status(here, options)
    case 'stop':
      return stop(here, options)
    case 'demo':
      return demo(here, options)
    case 'state':
      return JSON.stringify(state(here, options))
    default:
      return USAGE
  }
}

const runsAsCli = (url) => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url))
  } catch {
    return false
  }
}

if (runsAsCli(import.meta.url)) {
  try {
    console.log(main(process.argv.slice(2)))
  } catch (error) {
    console.error(`codespace: ${error.message}`)
    process.exitCode = 1
  }
}

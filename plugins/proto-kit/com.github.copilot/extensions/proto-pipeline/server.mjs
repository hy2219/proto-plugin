import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { codespaceIn, ghCommand, listArgs, loginEnvironment, repoOf, sshArgs } from '../../../bin/gh.mjs'

export const PHASES = ['request', 'analyse', 'spec', 'interview', 'plan', 'approval', 'build', 'review', 'merged']

export const repositoryRoot = (start) => {
  let dir = resolve(start)
  while (true) {
    if (existsSync(join(dir, '.git'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

export const isProto = (root) => {
  try {
    return JSON.parse(readFileSync(join(root, '.devcontainer', 'devcontainer.json'), 'utf8')).name === 'proto'
  } catch {
    return false
  }
}

export const rootOf = (ctx, cwd = process.cwd()) => {
  const candidates = [ctx?.input?.repo, ctx?.workingDirectory, ctx?.cwd, ctx?.session?.workingDirectory, cwd]
  for (const candidate of candidates.filter((value) => typeof value === 'string' && value.trim() && existsSync(value.trim()))) {
    const root = repositoryRoot(candidate.trim())
    if (root) return root
  }
  return null
}

export const runner = (run = execFile, gh = ghCommand, environment = loginEnvironment) => {
  let resolved
  return (args, options, done) => {
    resolved ??= { command: gh(), env: environment() }
    if (!resolved.command) return done(new Error('no gh'), '')
    run(resolved.command, args, { ...options, env: resolved.env }, done)
  }
}

const prCache = new Map()
const remoteCache = new Map()
export const STALE_AFTER_MS = 30_000

const refreshPrs = (root, repo, gh) => {
  const cached = prCache.get(root)
  if (cached?.loading || (cached && Date.now() - cached.at < 30_000)) return
  prCache.set(root, { ...(cached ?? { list: [] }), loading: true })
  gh(['pr', 'list', '-R', repo, '--state', 'all', '--limit', '10', '--json', 'number,title,state,headRefName,url'], { timeout: 20_000 }, (error, stdout) => {
    let list = cached?.list ?? []
    if (!error) {
      try {
        list = JSON.parse(stdout).map((pr) => ({ number: pr.number, title: pr.title, state: pr.state, branch: pr.headRefName, url: pr.url }))
      } catch {}
    }
    prCache.set(root, { list, at: Date.now(), loading: false })
  })
}

const refreshRemote = (root, repo, gh) => {
  const cached = remoteCache.get(root)
  if (cached?.loading || (cached && Date.now() - cached.at < 5_000)) return
  remoteCache.set(root, { ...(cached ?? {}), loading: true })
  gh(listArgs(repo), { timeout: 20_000 }, (error, stdout) => {
    let found = cached?.codespace ?? null
    if (!error) {
      try {
        found = codespaceIn(JSON.parse(stdout))
      } catch {}
    }
    if (!found || found.state !== 'Available') {
      return remoteCache.set(root, { ...(cached ?? {}), codespace: found, reachable: false, at: Date.now(), loading: false })
    }
    gh(sshArgs(found.name, ['state']), { timeout: 30_000, maxBuffer: 4_000_000 }, (sshError, out) => {
      let state = cached?.state ?? null
      let reachable = !sshError
      try {
        if (!sshError) state = JSON.parse(String(out).trim().split('\n').at(-1))
      } catch {
        reachable = false
      }
      const at = Date.now()
      remoteCache.set(root, { codespace: found, state, reachable, at, receivedAt: reachable ? at : cached?.receivedAt, loading: false })
    })
  })
}

export const finalPhase = (phase, branch, prs) => {
  if (phase !== 'built') return phase
  const pr = prs.find((item) => item.branch === branch)
  if (pr?.state === 'MERGED') return 'merged'
  if (pr?.state === 'OPEN') return 'review'
  return 'build'
}

export const compose = (seen, prs, now = Date.now()) => {
  const state = seen?.state ?? null
  const codespace = seen?.codespace
    ? {
        name: seen.codespace.name,
        state: seen.codespace.state,
        reachable: Boolean(seen.reachable),
        stale: Boolean(state) && (!seen.reachable || !seen.receivedAt || now - seen.receivedAt > STALE_AFTER_MS),
      }
    : null
  if (!state) return { phase: 'request', phases: PHASES, going: false, question: null, spec: null, commits: [], prs, codespace }
  return { ...state, phases: PHASES, phase: finalPhase(state.phase, state.branch, prs), prs, codespace }
}

const defaultRunner = runner()

export const stateOf = async (root, gh = defaultRunner) => {
  const repo = repoOf(root)
  if (!repo) return compose(null, [])
  refreshPrs(root, repo, gh)
  refreshRemote(root, repo, gh)
  return compose(remoteCache.get(root), prCache.get(root)?.list ?? [])
}

const send = (res, status, type, body) => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(body)
}

export const startServer = async (root, state = stateOf) => {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    try {
      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, 'text/html; charset=utf-8', PAGE)
      if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(await state(root)))
      send(res, 404, 'application/json', '{"error":"not found"}')
    } catch (error) {
      send(res, 500, 'application/json', JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
    }
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { server, root, url: `http://127.0.0.1:${server.address().port}/` }
}

export const PAGE = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Proto progress</title>
<style>
:root { --bg:#fff; --fg:#1f2328; --muted:#656d76; --line:#d0d7de; --card:#fff; --accent:#0969da; --accent-soft:#ddf4ff; --ok:#1a7f37; --ok-soft:#dafbe1; --warn:#9a6700; --warn-soft:#fff8c5; --todo:#eaeef2; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1117; --fg:#e6edf3; --muted:#8d96a0; --line:#30363d; --card:#161b22; --accent:#4493f8; --accent-soft:#0d2a4d; --ok:#3fb950; --ok-soft:#12261a; --warn:#d29922; --warn-soft:#2e2507; --todo:#21262d; } }
* { box-sizing:border-box; }
body { margin:0; padding:16px; background:var(--bg); color:var(--fg); font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
header { display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap; }
h1 { font-size:17px; margin:0; }
h2 { font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); margin:18px 0 8px; }
.muted { color:var(--muted); font-size:12px; }
.stale { color:var(--warn); border:1px solid var(--warn); border-radius:6px; padding:6px 10px; margin:10px 0 0; }
.flow { display:flex; margin:14px 0 6px; }
.phase { flex:1; position:relative; padding:8px 4px 8px 16px; background:var(--todo); color:var(--muted); font-weight:600; font-size:12px; text-align:center; clip-path:polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%); margin-right:-6px; transition:background .4s, color .4s; }
.phase:first-child { clip-path:polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%); padding-left:8px; }
.phase.past { background:var(--ok-soft); color:var(--ok); }
.phase.now { background:var(--accent); color:#fff; }
.phase.wait { background:var(--warn); color:#fff; }
.phase.now::after { content:''; position:absolute; inset:0; background:linear-gradient(90deg, transparent, rgba(255,255,255,.25), transparent); animation:sheen 2.2s infinite; }
@keyframes sheen { from { transform:translateX(-100%) } to { transform:translateX(100%) } }
@media (max-width:640px) { .flow { flex-wrap:wrap; gap:4px; } .phase { flex:1 1 30%; clip-path:none; margin:0; border-radius:6px; padding:6px; } }
.panel { border:1px dashed var(--line); border-radius:10px; padding:20px; text-align:center; margin-top:14px; }
.panel.wait { border:1px solid var(--warn); background:var(--warn-soft); }
.panel b { font-size:15px; display:block; margin-bottom:6px; }
.panel .q { margin-top:10px; font-weight:600; }
.panel code { font:12px ui-monospace,SFMono-Regular,Menlo,monospace; background:var(--card); border:1px solid var(--line); border-radius:6px; padding:6px 10px; display:inline-block; margin-top:10px; user-select:all; }
.spinner { width:18px; height:18px; border:2px solid var(--todo); border-top-color:var(--accent); border-radius:50%; display:inline-block; animation:spin 1s linear infinite; margin-bottom:8px; }
@keyframes spin { to { transform:rotate(360deg) } }
.docs { display:flex; gap:6px; justify-content:center; flex-wrap:wrap; margin-top:12px; }
.badge { font-size:11px; padding:2px 8px; border-radius:9px; border:1px solid var(--line); color:var(--muted); }
.badge.ok { color:var(--ok); border-color:var(--ok); }
ul { list-style:none; margin:0; padding:0; }
li { padding:4px 0; border-bottom:1px solid var(--line); font-size:12px; display:flex; gap:8px; align-items:baseline; }
li:last-child { border-bottom:0; }
li code { font:11px ui-monospace,SFMono-Regular,Menlo,monospace; color:var(--muted); }
a { color:var(--accent); text-decoration:none; }
.cols { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
@media (max-width:700px) { .cols { grid-template-columns:1fr; } }
</style>
</head>
<body>
<header><h1 id="title"></h1><span class="muted" id="meta"></span></header>
<p class="stale" id="stale" hidden></p>
<div class="flow" id="flow"></div>
<div id="main"></div>
<div class="cols"><div><h2 id="prsTitle"></h2><ul id="prs"></ul></div><div><h2 id="commitsTitle"></h2><ul id="commits"></ul></div></div>
<script>
const T = {
  ko: { title:'만드는 과정', prs:'풀 리퀘스트', commits:'최근 기록', ago:'전', updated:'Codespace',
    phases:{ request:'요청', analyse:'요건 분석', spec:'사양 정리', interview:'인터뷰', plan:'계획', approval:'승인', build:'만드는 중', review:'PR 검토', merged:'완료' },
    text:{ request:'채팅에 만들 것을 요청하면 시작합니다.', analyse:'요건과 데이터를 읽고 있습니다.', spec:'무엇을 만들지 사양으로 정리하고 있습니다.', interview:'정할 것을 질문으로 묶었습니다.', plan:'화면, 데이터, 작업 순서를 계획하고 있습니다.', approval:'계획을 보고 승인하거나 고칠 점을 알려 주세요.', build:'승인된 계획대로 만들고 실행해 보는 중입니다.', review:'다 만들었습니다. 채팅의 주소로 열어 보고 PR을 검토하세요.', merged:'병합됐습니다. 다음 요청을 보내면 새로 시작합니다.' },
    wait:'채팅에서 답을 기다립니다', prompt:'<무엇>을 만들어 줘. 요건은 이 문장에, 함께 줄 파일은 .scratch/domain/에.', state:{ OPEN:'열림', MERGED:'병합됨', CLOSED:'닫힘' },
    docs:{ spec:'사양', plan:'계획', tasks:'작업 목록' }, inbox:'요건 파일', none:'아직 없음', asleep:'멈춤', stale:'최신 아님: Codespace가 응답하지 않아 이 화면이 늦을 수 있습니다', quiet:'마지막 활동' },
  en: { title:'Build progress', prs:'Pull requests', commits:'Recent commits', ago:'ago', updated:'Codespace',
    phases:{ request:'Request', analyse:'Analyse', spec:'Spec', interview:'Interview', plan:'Plan', approval:'Approval', build:'Building', review:'PR review', merged:'Done' },
    text:{ request:'Ask in the chat for what to build to start.', analyse:'Reading the requirements and data.', spec:'Writing what to build as a spec.', interview:'The open points are gathered into one question.', plan:'Planning screens, data and tasks.', approval:'Read the plan, then approve it or say what to change.', build:'Building the approved plan and running it.', review:'Built. Open it from the address in the chat and review the pull request.', merged:'Merged. Send the next request to start again.' },
    wait:'Waiting for your answer in the chat', prompt:'Build <what>. The requirements go in this message; files that come with them go in .scratch/domain/.', state:{ OPEN:'open', MERGED:'merged', CLOSED:'closed' },
    docs:{ spec:'spec', plan:'plan', tasks:'tasks' }, inbox:'requirement files', none:'none yet', asleep:'stopped', stale:'Not current: the Codespace has not answered, so this view may be behind', quiet:'last activity' },
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]))
const since = (iso, t) => { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? '' : m < 60 ? m + 'm ' + t.ago : Math.round(m / 60) + 'h ' + t.ago }
function render(d) {
  const t = (navigator.language || '').toLowerCase().startsWith('en') ? T.en : T.ko
  document.getElementById('title').textContent = t.title
  const cs = d.codespace
  document.getElementById('meta').textContent = [d.branch, cs ? t.updated + ' ' + cs.name + (cs.state !== 'Available' ? ' (' + t.asleep + ')' : '') : '', d.going && d.quietSeconds ? t.quiet + ' ' + Math.round(d.quietSeconds) + 's' : ''].filter(Boolean).join(' · ')
  const stale = document.getElementById('stale'); stale.textContent = cs && cs.stale ? t.stale : ''; stale.hidden = !(cs && cs.stale)
  const waiting = !d.going && (d.phase === 'interview' || d.phase === 'approval')
  const at = d.phases.indexOf(d.phase)
  document.getElementById('flow').innerHTML = d.phases.map((p, i) => '<div class="phase ' + (i < at ? 'past' : i === at ? (waiting ? 'wait' : d.phase === 'merged' ? 'past' : 'now') : '') + '">' + esc(t.phases[p]) + '</div>').join('')
  const docs = d.spec && d.spec.id ? '<div class="docs">' + ['spec', 'plan', 'tasks'].map((k) => '<span class="badge ' + (d.spec[k] ? 'ok' : '') + '">' + (d.spec[k] ? '✓ ' : '') + esc(t.docs[k]) + '</span>').join('') + (d.inbox ? '<span class="badge">' + esc(t.inbox) + ' ' + d.inbox + '</span>' : '') + '</div>' : ''
  const busy = d.going || d.phase === 'build'
  document.getElementById('main').innerHTML = '<div class="panel' + (waiting ? ' wait' : '') + '">' + (busy && !waiting ? '<span class="spinner"></span>' : '') +
    '<b>' + esc(t.phases[d.phase]) + '</b><span class="muted">' + esc(t.text[d.phase] || '') + '</span>' +
    (waiting ? '<div class="q">' + esc(t.wait) + (d.questionTitle ? ': ' + esc(d.questionTitle) : '') + '</div>' : '') +
    (d.phase === 'request' ? '<br><code>' + esc(t.prompt) + '</code>' : '') + docs + '</div>'
  document.getElementById('prsTitle').textContent = d.prs.length ? t.prs : ''
  document.getElementById('prs').innerHTML = d.prs.slice(0, 5).map((p) => '<li><a href="' + esc(p.url) + '" target="_blank">#' + p.number + '</a><span style="flex:1">' + esc(p.title) + '</span><span class="badge ' + (p.state === 'MERGED' ? 'ok' : '') + '">' + esc(t.state[p.state] || p.state) + '</span></li>').join('')
  document.getElementById('commitsTitle').textContent = d.commits.length ? t.commits : ''
  document.getElementById('commits').innerHTML = d.commits.map((c) => '<li><code>' + esc(c.hash) + '</code><span style="flex:1">' + esc(c.subject) + '</span><span class="muted">' + since(c.at, t) + '</span></li>').join('')
}
let last = ''
async function tick() {
  try { const res = await fetch('/api/state', { cache:'no-store' }); if (res.ok) { const text = await res.text(); if (text !== last) { last = text; render(JSON.parse(text)) } } } catch {}
  setTimeout(tick, 3000)
}
tick()
</script>
</body>
</html>`

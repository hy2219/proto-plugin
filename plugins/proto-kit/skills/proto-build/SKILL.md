---
name: proto-build
description: "Builds or changes an app fast from a request: interview, one approved spec-kit plan, then a one-pass prototype in the repository's Codespace with Postgres and WireMock mocks and screens in the design system. Also how to ask the requester anything. Use whenever someone asks to build, change or fix an app, even if they name no skill."
---
# proto-build

A working prototype in one pass, not a production change. The requester is often not a developer: talk to them in their language and in plain words, by the rules of skill `explain`.

## 0. Where it runs
Everything from §1 on runs in the repository's Codespace. A session outside it (`CODESPACES` is not `true`) runs `bash <this skill's folder>/plugin.sh` first, then only relays, by the usage text at the top of `<plugin>/bin/codespace.mjs`: it runs every command there itself, sends the requester's words unchanged, and decides, writes and builds nothing.

In the Codespace: work on a branch `proto/<short-name>` made from the default branch, never on the default branch; commit and push as you go.

**spec-kit**, as published, structures every request. Its `specify` CLI is installed in the Codespace. A repository without `.specify/` gets it first: `specify init --here --integration copilot --force --non-interactive`, committed with the plan. Its commands are the skills under `.github/skills/speckit-*/`; installed during this run they are not loaded yet, so read each one's `SKILL.md` and follow it as written.

## 1. Every request starts from its words and `.scratch/domain/`
The request's words carry the requirements; `.scratch/domain/` is the inbox for the files that come with them: data, screenshots, API descriptions. Each new request, the first and every later one, goes through these steps before any code:
1. **Analyse**: read the request and every file in the inbox, with what is already here (an app, `ui/`, `compose.yaml`, `docs/`, `specs/`, which are extended, never replaced). Rules come from the request and the files, quoted with their source (the request and its date, or the file's name); never invent a business rule.
2. **Specify**: `speckit-specify` with the request and what the inbox says, into `specs/NNN-<name>/spec.md`.
3. **Interview**: `speckit-clarify` finds what the spec leaves open; every point that changes what is built (what data means, thresholds, states, who does what) goes into one question (§6). The answers go into the spec as clarify records them. Settle small screen and technical choices yourself and list them in the plan. An answer that leaves a point open or raises a new one is asked again in the next question, as many rounds as it takes. Nothing open: say so in the spec and go on.
4. **Write it down**: put what the request, the files and the answers say into the docs (§3) and copy each data file to `data/`.
5. **Empty the inbox, only when it is all settled**: when every rule, number and data meaning is in the spec and the docs and no question about them is unanswered, add the request (dated) and each file to the Sources list in `docs/DOMAIN.md` and delete the files (`git rm` what is committed) in the same commit. Until then they stay, whatever turn it is: the next turn picks up from the open question.

## 2. Plan once, then wait for approval
- The first time, `speckit-constitution` with these principles: a prototype built in one pass; a mock for every external system and screens from the design system (§4).
- `speckit-plan`, then `speckit-tasks`, for the spec.
- Then the approval question, always, however clear the request was, written in `.scratch/handback.md` like the pull request body (§5) but for what is planned: skill `explain`'s three parts with their pictures and tables, what is left out, and the links to `spec.md`, `plan.md` and `tasks.md`. Its handback adds a line `Approval: Q-NNN`. Stop there: until the relay sends the approval, commits hold only the plan (`docs/`, `specs/`, `data/`, `.specify/`, `.github/`, `.scratch/`) and the Codespace's commit hook refuses the rest.
- A change the requester asks for updates the spec, plan, tasks and docs and asks again.

## 3. Docs (in the requester's language, short)
| File | Holds |
|---|---|
| `docs/DOMAIN.md` | actors, things, their states and rules, flows; each rule quoted with its source; a Sources list of the request and files read, with the date |
| `docs/GLOSSARY.md` | domain words: term, meaning, name in code |
| `docs/FEATURE_MAP.md` | features with ids (F-01, …): what the person does, on which screen, which data it reads and writes |
| `docs/ARCHITECTURE.md` | stack and versions, folders, the services in `compose.yaml`, ports, environment variables, how to run, what is a mock now and real later |
| `docs/OPEN_QUESTIONS.md` | every Q-NNN with its options and the answer, quoted with its date |

Update them when the build changes what they say.

## 4. Build
`speckit-implement` by `tasks.md`, under these rules (they win over a task that says otherwise):
- **Stack**: Next.js (App Router) with TypeScript, unless the request names another. Pin the versions you install.
- **Data**: each data file in `data/` becomes a Postgres table: `db/init/001-schema.sql` (types, keys, not-null as the data allows) and `db/init/002-load.sql` (`COPY <table> FROM '/data/<file>' WITH (FORMAT csv, HEADER true)`), mounted into the db container at `/docker-entrypoint-initdb.d` and `/data`. Check with `psql` that each table holds its file's rows.
- **Mocks** (`compose.yaml`): a database is the `db` service on the `postgres` image; an external HTTP API is a service on the `wiremock/wiremock` image, its mappings and response files under `mocks/<api>/`, shaped as the requirements describe. The app reaches each by an environment variable listed with its mock value in `.env.example`; no address or secret in code.
- **Screens**: design them freely from what the person does, inside the company design system:
  - `ui/` present: read its components, stories, theme and tokens first; build every screen from them; a component it lacks is added to `ui/` in its style. No raw colours, fonts or spacing outside its tokens, no second component library.
  - no `ui/`: one component library and one theme file, every screen on them.
  - One page title and section headings, even spacing, long tables paged, nothing covered or pushed out of view at 1280px and 390px wide.
- **Data chat (generative UI)**, only when the request asks for one: build it by [data-chat.md](data-chat.md), its blocks from `ui/`, the chat widget in the root layout. The interview settles who asks what; write what the data means into `app/src/lib/ui-notes.ts`. The model uses the Codespace's Copilot token: never ask for another key.
- **`scripts/demo.sh`**: starts the services (`docker compose up -d --wait`), installs when needed, starts the app in the background on the first port in `.devcontainer/devcontainer.json`, logging to `.scratch/app.log`, and returns.

## 5. Check and hand over
No test suite unless the request asks for one. Before handing over:
- it builds with no type or lint error; the services are healthy; each table holds its file's rows;
- after `bash scripts/demo.sh`, every screen's address answers with data, and each feature in `docs/FEATURE_MAP.md` is done once against the mocks (curl, or a headless browser when one is installed);
- with a data chat, `app_readonly` reads each table and cannot change it, and one question posted to `/api/chat` returns a screen whose numbers match `psql` and whose table pages through `/api/rows`.

Fix what fails. Commit, push and open a pull request from the branch (never merge it), asking the requester to approve it. Its body: skill `explain`'s three parts for what was built, then how to open it and what is left out. Then write `.scratch/handback.md`: the same three parts, what to try first, and that the relay gives the address to open.

## 6. Asking the requester
All open points go into one question, the next Q-NNN in `docs/OPEN_QUESTIONS.md`: each point with 2–4 options, the recommended one first, and why it matters in one line. Write it to `.scratch/handback.md` (Q-NNN, the points, the options) and stop: the relay asks and sends the answer back. Never ask one point at a time, and never settle a point that changes what the requester gets.

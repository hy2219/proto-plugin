# proto-kit

A GitHub Copilot plugin (Agent Plugins 1.0) for building a working prototype fast. You give a request and the files it needs; the agent writes the spec with spec-kit as published (specify, clarify as one batched interview, plan, tasks), shows one plan for your approval, then builds the app in one pass (spec-kit implement) in the repository's Codespace and checks it by running it. Nothing but the plan can be committed before you approve (a commit hook in the Codespace). There is no test suite and no slice pipeline: for test-first, reviewed changes use harness-kit instead, and enable only one of the two at a time (both start on any build request).

## What it builds
- **Stack**: Next.js (App Router) with TypeScript, unless the request names another.
- **Docs**: `docs/DOMAIN.md`, `GLOSSARY.md`, `FEATURE_MAP.md`, `ARCHITECTURE.md`, `OPEN_QUESTIONS.md`, from the request and the files in `.scratch/domain/`.
- **Data**: each CSV or JSON file becomes a Postgres table, loaded with `COPY` at container start.
- **Mocks** (`compose.yaml`): Postgres for databases, WireMock for external HTTP APIs.
- **Screens**: generated from what the person does, built from `ui/` (the design system) when the repository has it.
- **`scripts/demo.sh`**: starts the services and the app; the relay gives the address to open.

## Explaining it
Skill `explain` tells a non-developer, in plain words and two pictures, what the app does, what comes in and goes out, and where each setting and key is kept and why. Ask for it any time ("explain the spec"); the plan and the pull request carry it too.

## Progress canvas
Canvas **Proto progress** (`proto-pipeline`) shows the step the build is on (request, analyse, spec, interview, plan, approval, building, PR review, done), whether it waits for an answer, the spec-kit documents written, recent commits and pull requests. It reads the Codespace through `codespace.mjs state` every few seconds and opens by itself in a repository whose `.devcontainer/devcontainer.json` is named `proto`.

## Where it runs
Requests go to a Copilot session (cloud or local). That session only relays: it signs in with `gh`, sets up the repository (`bin/setup.mjs` writes `.devcontainer/` on first use), creates the repository's Codespace and runs Copilot there with this plugin. Questions come back to the session; the answer is sent on.

The Codespace needs a `COPILOT_GITHUB_TOKEN` Codespaces secret (a token with the Copilot Requests permission) for the repository; the relay offers to give it access.

## Request and context
Write what you want in the request itself, including the external systems the app talks to (each becomes a mock). `.scratch/domain/` (committed) holds the context that comes with it: data files, screenshots, API descriptions, existing documents.

## Install
```
copilot plugin marketplace add hy2219/proto-plugin
copilot plugin install proto-kit@proto-plugin
```

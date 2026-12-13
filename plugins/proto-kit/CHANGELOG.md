# Changelog

## 0.0.1
- Skill `proto-build`: a request (its words carry the requirements; files that come with it in `.scratch/domain/`) goes through spec-kit as published: specify, one batched interview with clarify, plan and tasks, then one approval question; the inbox is emptied only once everything is settled. After approval, a one-pass build in the repository's Codespace: Next.js, Postgres tables from the data with a read-only role, WireMock and Postgres mocks, screens from `ui/`, a data chat whose answers are generated screens when the request asks for one, checked by running it, then a pull request.
- Skill `explain`: the app explained plainly in three parts (what it does, what comes in and goes out, settings and keys), with pictures; used at approval and in the pull request.
- Relay from outside the Codespace (`bin/codespace.mjs`, `plugin.sh`): GitHub sign-in, Codespace creation with the Copilot token, run, answer, approve, status, open; a commit hook keeps code out until the plan is approved.
- Canvas `proto-pipeline` (Proto progress): the step from request to merged, read from the Codespace's files.

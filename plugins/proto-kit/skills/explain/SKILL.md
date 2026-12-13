---
name: explain
description: "Explains the app as it is now, plainly enough for a five-year-old, to people who are not developers, in three parts: what it does (with a picture), what comes in and goes out (with a picture), and where each important setting and key is kept and why. Use when someone asks to explain the spec, the plan, the app, the code or how it works."
---
# explain

## Rules for every explanation
- The requester's language, short sentences, everyday words. A technical word appears only when they will meet it on a screen or in a file, explained once in brackets with an everyday comparison.
- Only what is there: `docs/`, the code, `compose.yaml`, `.env.example` files, `db/init/`, `mocks/`, `.devcontainer/`. Never guess. Say which parts are built and which are only planned.
- Pictures are Mermaid `flowchart LR` blocks, at most about ten boxes, labelled in plain words; a code name only when it is also on screen.
- Reading only. In the Codespace read the checkout. Anywhere else read the work branch (`git fetch origin <branch>`, then `git show origin/<branch>:<path>`); build and run nothing.

## The three parts
All three unless one is asked for.

**1. What it does.** Three to six lines: who uses it, for what, and what changes for them. Then picture A, the person's steps screen by screen (person → screen → what they do → what they see). Then one line per feature from `docs/FEATURE_MAP.md`: its id, what the person does, built or planned.

**2. What comes in and goes out.** Picture B: where things come from on the left (data files, external systems and their mocks, what the person types), the app in the middle, where things go on the right (database tables, screens, calls out). Every arrow says what moves along it. Then a table:

| What | Comes in from | Goes out to | Mock now or real |
|---|---|---|---|

**3. Settings and keys.** A table of every setting that changes how the app behaves or what it connects to: environment variables (`.env.example`), thresholds and other values in config files, ports, mock credentials in `compose.yaml`, the Codespaces secrets the setup needs.

| Name | Kept in | What it is | Why it is there | What changes if you change it |
|---|---|---|---|---|

Never show the value of a secret; mock credentials are named as practice values. A secret written in code is reported first, as a problem to fix.

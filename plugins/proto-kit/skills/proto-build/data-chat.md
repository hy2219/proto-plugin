# Data chat

A round button at the bottom right opens a chat. Each answer is a screen the model builds from a catalog of design-system blocks, with numbers it read from the database through a read-only role. Who asks what, and what the data means, come from the interview.

## Parts
| Part | Where | What |
|---|---|---|
| Read-only role | `db/init/000-readonly-role.sql`, `READONLY_DATABASE_URL` | `CREATE ROLE app_readonly LOGIN PASSWORD 'app_readonly'`; `GRANT CONNECT` on the database and `USAGE` on `public`; `ALTER DEFAULT PRIVILEGES FOR ROLE app IN SCHEMA public GRANT SELECT ON TABLES` (and sequences); `ALTER ROLE app_readonly SET default_transaction_read_only = on` and `statement_timeout = '10s'`. Runs first, so it covers the tables made after it. |
| Catalog | `ui/src/components/generative-catalog/` | `defineCatalog(schema, { components })` from `@json-render/core` with `schema` from `@json-render/react/schema`: Stack, Card, Metric, Badge, Text, and `DataTable { query }`, each props a zod object (optional props `.nullable()`). |
| View | `ui/src/components/generative-view/` (`'use client'`) | `defineRegistry(catalog, { components })` maps each block to a `ui/` component; render with `<JSONUIProvider registry initialState={spec.state ?? {}}><Renderer spec registry /></JSONUIProvider>` (without the provider: "useVisibility must be used within a VisibilityProvider"). `DataTable` fetches `/api/rows?id=&page=` and shows previous/next with the total. |
| Chat widget | `ui/src/components/chat-widget/` | fixed round button bottom right, a panel with the question bubbles and each answer's view, the last six questions sent as history. An effect that scrolls uses a braced body (`scrollIntoView` can return a Promise). |
| Read pages | `app/src/lib/readonly-db.ts` | a `pg` Pool on `READONLY_DATABASE_URL`; accept one `SELECT`/`WITH` only; in `BEGIN READ ONLY`: `count(*)` of the query, then `SELECT * FROM (query) q LIMIT 20 OFFSET page*20`; the schema text from `information_schema.columns` for the prompt. |
| Saved queries | `app/src/lib/saved-queries.ts` | a `DataTable`'s SQL saved under a short sha256 id, so the browser sends only the id. |
| Meaning | `app/src/lib/ui-notes.ts` | `export const uiNotes: string[]`, one line each from `docs/DOMAIN.md`: codes, units, which value is risky. |
| Answer | `app/src/lib/generate-ui.ts` | `@github/copilot-sdk`: one `new CopilotClient({ gitHubToken })` (token `COPILOT_GITHUB_TOKEN` or `GITHUB_TOKEN`, from the Codespace), `client.start()`; per question `createSession({ model, onPermissionRequest: approveAll, tools: [defineTool('query_database', …)], availableTools: ['query_database'], systemMessage: { mode: 'replace', content } })`, `sendAndWait(…, 90_000)`, `disconnect()`. Content: `catalog.prompt({ system, customRules })`, the schema, the notes. The reply is SpecStream JSONL: `compileSpecStream`, reject types outside the catalog, `validateSpec`, then swap each `DataTable` query for its saved id. |
| Routes | `app/src/app/api/chat`, `app/src/app/api/rows` | `POST { question, history }` → the screen; `GET ?id&page` → one page, 404 "expired, ask again" for an unknown id. `runtime = 'nodejs'`. |
| Config | `next.config.mjs`, `app/src/config/env.ts`, `.env.example` | `serverExternalPackages: ['@github/copilot-sdk']`; `READONLY_DATABASE_URL`, `GENERATIVE_UI_MODEL` (a model the token lists, e.g. `claude-haiku-5.5`). |

Pin `@json-render/core`, `@json-render/react` and `@github/copilot-sdk` to the versions you install.

## Rules for the model
Only catalog blocks; every number from `query_database`, never invented; a list is a `DataTable` with no `LIMIT` (the server pages it); columns named for people in the question's language (`AS "…"`), decimals rounded to two places; a follow-up keeps the earlier conditions; labels in the question's language.

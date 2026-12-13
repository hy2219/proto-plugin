import { CanvasError, createCanvas, joinSession } from '@github/copilot-sdk/extension'
import { isProto, rootOf, startServer, stateOf } from './server.mjs'

const servers = new Map()

const repositoryOf = (ctx) => {
  const root = rootOf(ctx)
  if (root) return root
  throw new CanvasError('no_repository', 'Open the canvas with repo set to the absolute path of the repository being built.')
}

const session = await joinSession({
  canvases: [
    createCanvas({
      id: 'proto-pipeline',
      displayName: 'Proto progress',
      description:
        "Live view of a proto-kit build in the repository's Codespace: the step it is on (request, analyse, spec, interview, plan, approval, building, PR review, done), whether it waits for an answer, the spec-kit documents written, recent commits and pull requests. Open it for the repository being built.",
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Absolute path of the repository (or a folder inside it). Defaults to the session working directory.' },
        },
        additionalProperties: false,
      },
      actions: [
        {
          name: 'get_progress',
          description: 'Return the progress the canvas shows: step, open question, spec-kit documents, commits and pull requests.',
          handler: async (ctx) => stateOf(servers.get(ctx.instanceId)?.root ?? repositoryOf(ctx)),
        },
      ],
      open: async (ctx) => {
        const root = repositoryOf(ctx)
        let entry = servers.get(ctx.instanceId)
        if (!entry || entry.root !== root) {
          if (entry) await new Promise((done) => entry.server.close(() => done()))
          entry = await startServer(root)
          servers.set(ctx.instanceId, entry)
        }
        const state = await stateOf(root)
        return { title: 'Proto progress', status: state.phase, url: entry.url }
      },
      onClose: async (ctx) => {
        const entry = servers.get(ctx.instanceId)
        if (!entry) return
        servers.delete(ctx.instanceId)
        await new Promise((done) => entry.server.close(() => done()))
      },
    }),
  ],
})

const autoOpen = async () => {
  const root = rootOf({})
  if (!root || !isProto(root)) return
  try {
    const open = session.openCanvases ?? (await session.rpc.canvas.listOpen()).openCanvases ?? []
    if (open.some((instance) => instance.canvasId === 'proto-pipeline')) return
    await session.rpc.canvas.open({ canvasId: 'proto-pipeline', instanceId: 'proto-pipeline', input: { repo: root } })
  } catch (error) {
    console.error(`proto-pipeline: auto-open failed: ${error?.message ?? error}`)
  }
}

autoOpen()

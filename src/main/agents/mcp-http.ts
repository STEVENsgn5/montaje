// Servidor MCP local: Claude Code o Claude Desktop pueden editar el proyecto abierto.
// Solo escucha en 127.0.0.1 y rechaza peticiones de otros orígenes.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createServer, type Server } from 'node:http'
import { log } from '../log'
import { getActiveProjectId } from '../store'
import { runTool, TOOLS, type ToolContext } from './tools'

let httpServer: Server | null = null

const context = (): ToolContext => ({
  projectId: () => {
    const id = getActiveProjectId()
    if (!id) throw new Error('No hay ningún proyecto abierto en RawCut. Abre uno e intenta de nuevo.')
    return id
  },
  author: () => 'Claude externo'
})

function buildServer(): McpServer {
  const server = new McpServer({ name: 'rawcut', version: '0.1.0' })
  for (const def of TOOLS) {
    server.registerTool(def.name, { description: def.description, inputSchema: def.shape, annotations: { readOnlyHint: !!def.readOnly } }, (async (args: any) => runTool(def, args, context())) as any)
  }
  return server
}

export function startMcpServer(port: number) {
  stopMcpServer()
  httpServer = createServer(async (req, res) => {
    const host = (req.headers.host ?? '').split(':')[0]
    const origin = req.headers.origin
    if (!['127.0.0.1', 'localhost'].includes(host) || (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin))) {
      res.writeHead(403).end()
      return
    }
    if (req.url !== '/mcp') { res.writeHead(404).end(); return }
    try {
      const server = buildServer()
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on('close', () => { void transport.close(); void server.close() })
      await server.connect(transport)
      await transport.handleRequest(req, res)
    } catch (err: any) {
      if (!res.headersSent) res.writeHead(500).end(String(err?.message ?? err))
    }
  })
  httpServer.on('error', (err) => { console.error('Servidor MCP:', err.message); log('ERROR', 'Servidor MCP', err) })
  httpServer.listen(port, '127.0.0.1')
}

export function stopMcpServer() {
  httpServer?.close()
  httpServer = null
}

// Cliente mínimo de RPC por depuración remota. PUERTO=9444 por defecto en las pruebas.
const port = process.env.RC_PORT || 9444
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const page = list.find((t) => t.type === 'page' && !/engine|mini|host/i.test(t.url)) ?? list[0]
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let n = 0
const wait = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); wait.get(m.id)?.(m) }
export const rpc = (method, ...args) => new Promise((res, rej) => {
  const id = ++n
  wait.set(id, (m) => { const r = m.result; r?.exceptionDetails ? rej(new Error(r.exceptionDetails.exception?.description)) : res(r?.result?.value) })
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `window.montaje.rpc(${JSON.stringify(method)}, ...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true } }))
})
export const done = () => ws.close()

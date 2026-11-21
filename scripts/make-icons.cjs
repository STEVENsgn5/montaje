// Genera los íconos de RawCut a partir del logo de .RAW: el punto azul partido por el cabezal de la línea de tiempo.
// Uso: npx electron scripts/make-icons.cjs
const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const BLUE = '#0052FF'

const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c1c20"/><stop offset="1" stop-color="#0b0b0c"/></linearGradient>
  <linearGradient id="dot" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b7bff"/><stop offset=".55" stop-color="${BLUE}"/><stop offset="1" stop-color="#003bc2"/></linearGradient>
  <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="14" stdDeviation="20" flood-opacity=".4"/></filter>
  <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="28"/></filter>
  <clipPath id="left"><rect x="0" y="0" width="488" height="1024"/></clipPath>
  <clipPath id="right"><rect x="536" y="0" width="488" height="1024"/></clipPath>
</defs>
<rect x="100" y="100" width="824" height="824" rx="186" fill="url(#bg)" filter="url(#shadow)"/>
<rect x="100.5" y="100.5" width="823" height="823" rx="185.5" fill="none" stroke="#fff" stroke-opacity=".07"/>
<circle cx="512" cy="478" r="190" fill="${BLUE}" opacity=".35" filter="url(#glow)"/>
<g clip-path="url(#left)"><circle cx="512" cy="504" r="176" fill="url(#dot)"/></g>
<g clip-path="url(#right)"><circle cx="512" cy="452" r="176" fill="url(#dot)"/></g>
<rect x="268" y="752" width="196" height="30" rx="9" fill="#2b2b31"/>
<rect x="476" y="752" width="140" height="30" rx="9" fill="${BLUE}" opacity=".9"/>
<rect x="628" y="752" width="128" height="30" rx="9" fill="#2b2b31"/>
<rect x="506" y="262" width="12" height="560" rx="6" fill="#fff"/>
<path d="M480 226h64a10 10 0 0 1 10 10v30a10 10 0 0 1-3.6 7.7l-32 27a10 10 0 0 1-12.8 0l-32-27a10 10 0 0 1-3.6-7.7v-30a10 10 0 0 1 10-10z" fill="#fff"/>
</svg>`

const tray = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 44 44">
<defs><clipPath id="l"><rect x="0" y="0" width="19" height="44"/></clipPath><clipPath id="r"><rect x="25" y="0" width="19" height="44"/></clipPath></defs>
<g clip-path="url(#l)"><circle cx="22" cy="26" r="14" fill="#000"/></g>
<g clip-path="url(#r)"><circle cx="22" cy="20" r="14" fill="#000"/></g>
<rect x="21" y="5" width="2.4" height="36" rx="1.2" fill="#000"/>
<path d="M18 2h8v4l-4 3.5-4-3.5z" fill="#000"/>
</svg>`

async function render(svg, size, out) {
  const win = new BrowserWindow({ width: size, height: size, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,' + encodeURIComponent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`))
  await new Promise((r) => setTimeout(r, 400))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  writeFileSync(out, image.resize({ width: size, height: size }).toPNG())
  win.destroy()
}

app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  await render(icon, 1024, join(__dirname, '../resources/icon.png'))
  await render(tray(44), 44, join(__dirname, '../resources/trayTemplate@2x.png'))
  await render(tray(22), 22, join(__dirname, '../resources/trayTemplate.png'))
  writeFileSync(join(__dirname, '../resources/icon.svg'), icon)
  app.quit()
})

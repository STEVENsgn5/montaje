// Genera resources/icon.png y resources/trayTemplate.png. Uso: npx electron scripts/make-icons.cjs
const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#64D2FF"/><stop offset=".55" stop-color="#0A84FF"/><stop offset="1" stop-color="#BF5AF2"/></linearGradient>
<filter id="s" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="14" stdDeviation="20" flood-opacity=".35"/></filter></defs>
<rect x="100" y="100" width="824" height="824" rx="186" fill="url(#g)" filter="url(#s)"/>
<rect x="100" y="100" width="824" height="412" rx="186" fill="#fff" opacity=".07"/>
<path d="M286 720V304l226 212 226-212v416" fill="none" stroke="#fff" stroke-width="84" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const tray = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44"><path d="M9 34V10l13 12 13-12v24" fill="none" stroke="#000" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`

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
  await render(tray, 44, join(__dirname, '../resources/trayTemplate@2x.png'))
  await render(tray.replace('width="44" height="44"', 'width="22" height="22"'), 22, join(__dirname, '../resources/trayTemplate.png'))
  app.quit()
})

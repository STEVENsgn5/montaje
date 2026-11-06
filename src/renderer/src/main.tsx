import { createRoot } from 'react-dom/client'
import './styles.css'
import { startEngineHost } from './engine/host'
import { App } from './views/App'
import { Mini } from './views/Mini'
import { bindEvents } from './store'

const route = window.location.hash.slice(1)

if (route === 'engine') {
  startEngineHost()
} else if (route === 'mini') {
  document.documentElement.classList.add('is-mini')
  createRoot(document.getElementById('root')!).render(<Mini />)
} else {
  bindEvents()
  createRoot(document.getElementById('root')!).render(<App />)
}

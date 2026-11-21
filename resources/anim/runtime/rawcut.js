/*
 * Entorno de las escenas animadas de RawCut.
 * El tiempo nunca corre solo: RawCut dibuja cada fotograma llamando a RawCut.seek(t),
 * así el video sale idéntico cada vez. Toda animación debe vivir en una línea de tiempo
 * registrada con RawCut.timeline() o en una función registrada con RawCut.onFrame().
 */
(() => {
  const query = new URLSearchParams(location.search)
  const W = Number(query.get('w')) || 1080
  const H = Number(query.get('h')) || 1920
  const FPS = Number(query.get('fps')) || 30
  const timelines = []
  const frameFns = []
  const waits = []
  let fixedDuration = 0
  let seed = 20261109

  const root = document.documentElement
  root.style.setProperty('--w', `${W}px`)
  root.style.setProperty('--h', `${H}px`)
  // 1u = 1 % del lado corto: la misma escena se ve bien en 9:16, 16:9 y 1:1.
  root.style.setProperty('--u', `${Math.min(W, H) / 100}px`)
  root.dataset.aspect = W > H * 1.15 ? 'wide' : H > W * 1.15 ? 'tall' : 'square'

  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const errors = []
  window.addEventListener('error', (e) => errors.push(`${e.message} (línea ${e.lineno})`))
  window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)))

  const RawCut = {
    width: W,
    height: H,
    fps: FPS,
    aspect: root.dataset.aspect,
    errors,
    get duration() {
      const own = fixedDuration || Math.max(0, ...timelines.map((tl) => tl.duration()))
      return Math.max(own, Number(query.get('minDuration')) || 0)
    },
    /** Duración de la escena en segundos. Si no se fija, se usa la de la línea de tiempo más larga. */
    setDuration(seconds) { fixedDuration = seconds },
    /** Registra una línea de tiempo de GSAP. Queda en pausa: RawCut la mueve. */
    timeline(tl) {
      tl.pause(0)
      timelines.push(tl)
      return tl
    },
    /** Registra una función que dibuja el instante t (en segundos). Útil para Three.js o canvas. */
    onFrame(fn) {
      frameFns.push(fn)
      return fn
    },
    /** Espera algo antes de grabar, por ejemplo una imagen o una textura. */
    wait(promise) {
      waits.push(promise)
      return promise
    },
    /** Aleatorio con semilla: el mismo resultado en cada render. Nunca uses Math.random(). */
    random() {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    },
    render(t) {
      for (const tl of timelines) tl.seek(Math.min(t, tl.duration()), false)
      for (const fn of frameFns) fn(t)
    },
    async seek(t) {
      RawCut.render(t)
      await nextFrame()
    },
    async ready() {
      await document.fonts.ready
      await Promise.all(waits)
      RawCut.render(0)
      await nextFrame()
      return { duration: RawCut.duration, width: W, height: H, errors }
    }
  }
  window.RawCut = RawCut

  // Vista previa en vivo (?preview): la escena corre en bucle en tiempo real.
  if (query.has('preview')) {
    window.addEventListener('load', async () => {
      await RawCut.ready()
      const start = performance.now()
      const loop = () => {
        const length = Math.max(0.1, RawCut.duration)
        RawCut.render(((performance.now() - start) / 1000) % length)
        requestAnimationFrame(loop)
      }
      loop()
    })
  }
})()

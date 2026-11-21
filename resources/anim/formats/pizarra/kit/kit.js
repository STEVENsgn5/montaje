// Ayudas del formato Pizarra. Se dibuja en un <svg class="board"> con coordenadas de 1000 de ancho.
window.Kit = {
  /** Ancho y alto del tablero en coordenadas SVG. */
  get W() { return 1000 },
  get H() { return Math.round((1000 * RawCut.height) / RawCut.width) },
  /** Prepara el SVG: fija el viewBox según la proporción del video. */
  board(svg = document.querySelector('svg.board')) {
    svg.setAttribute('viewBox', `0 0 ${Kit.W} ${Kit.H}`)
    return svg
  },
  /** Crea un trazo con aspecto de mano (pequeñas irregularidades con semilla). */
  path(svg, d, cls = 'ink') {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    el.setAttribute('d', d)
    el.setAttribute('class', cls)
    svg.appendChild(el)
    return el
  },
  /** Línea temblorosa entre dos puntos. */
  line(x1, y1, x2, y2, wobble = 4) {
    const mx = (x1 + x2) / 2 + (RawCut.random() - 0.5) * wobble * 2
    const my = (y1 + y2) / 2 + (RawCut.random() - 0.5) * wobble * 2
    return `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}`
  },
  /** Rectángulo dibujado a mano. */
  rect(x, y, w, h, wobble = 5) {
    const j = () => (RawCut.random() - 0.5) * wobble
    return `M${x + j()} ${y + j()} L${x + w + j()} ${y + j()} L${x + w + j()} ${y + h + j()} L${x + j()} ${y + h + j()} Z`
  },
  /** Círculo o elipse a mano: no cierra perfecto, como un marcador real. */
  circle(cx, cy, rx, ry = rx) {
    const points = []
    for (let i = 0; i <= 26; i++) {
      const a = (i / 24) * Math.PI * 2 - 0.4
      const r = 1 + (RawCut.random() - 0.5) * 0.06
      points.push(`${(cx + Math.cos(a) * rx * r).toFixed(1)} ${(cy + Math.sin(a) * ry * r).toFixed(1)}`)
    }
    return `M${points.join(' L')}`
  },
  /** Flecha a mano de un punto a otro. */
  arrow(x1, y1, x2, y2) {
    const angle = Math.atan2(y2 - y1, x2 - x1)
    const head = 26
    const a1 = angle + Math.PI * 0.82
    const a2 = angle - Math.PI * 0.82
    return `${Kit.line(x1, y1, x2, y2)} M${x2 + Math.cos(a1) * head} ${y2 + Math.sin(a1) * head} L${x2} ${y2} L${x2 + Math.cos(a2) * head} ${y2 + Math.sin(a2) * head}`
  },
  /** Visto bueno a mano. */
  check(x, y, size = 40) {
    return `M${x} ${y} L${x + size * 0.38} ${y + size * 0.4} L${x + size} ${y - size * 0.55}`
  },
  /** Texto en el SVG. Devuelve el elemento. */
  text(svg, str, x, y, cls = 'hand label', anchor = 'middle') {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    el.setAttribute('x', x)
    el.setAttribute('y', y)
    el.setAttribute('class', cls)
    el.setAttribute('text-anchor', anchor)
    el.textContent = str
    svg.appendChild(el)
    return el
  },
  /** Dibuja trazos como si un marcador los recorriera. */
  draw(tl, paths, at, duration = 0.7, stagger = 0.15) {
    const list = Array.isArray(paths) ? paths : [paths]
    list.forEach((p, i) => {
      const length = p.getTotalLength()
      gsap.set(p, { strokeDasharray: length, strokeDashoffset: length, opacity: 0 })
      tl.set(p, { opacity: 1 }, at + i * stagger)
      tl.to(p, { strokeDashoffset: 0, duration, ease: 'power1.inOut' }, at + i * stagger)
    })
    return tl
  },
  /** Escribe un texto de izquierda a derecha, como si alguien lo estuviera escribiendo. */
  write(tl, textEl, at, duration) {
    const box = textEl.getBBox()
    const id = `clip${Math.round(RawCut.random() * 1e9)}`
    const svg = textEl.ownerSVGElement
    const clip = document.createElementNS('http://www.w3.org/2000/svg', 'clipPath')
    clip.id = id
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('x', box.x - 10)
    rect.setAttribute('y', box.y - 20)
    rect.setAttribute('height', box.height + 40)
    rect.setAttribute('width', 0)
    clip.appendChild(rect)
    svg.appendChild(clip)
    textEl.setAttribute('clip-path', `url(#${id})`)
    return tl.to(rect, { attr: { width: box.width + 20 }, duration: duration ?? Math.max(0.4, textEl.textContent.length * 0.06), ease: 'none' }, at)
  },
  /** Borra todo con un barrido del borrador. */
  erase(tl, targets, at) {
    return tl.to(targets, { opacity: 0, duration: 0.35, ease: 'power1.in', stagger: 0.02 }, at)
  }
}

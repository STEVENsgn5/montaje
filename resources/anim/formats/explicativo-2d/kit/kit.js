// Ayudas del formato Explicativo 2D. Todas reciben la línea de tiempo y el segundo en que empiezan.

/** Reduce la letra de un elemento hasta que quepa a lo ancho (ratio del ancho del lienzo). */
function fitText(el, ratio) {
  // Se mide una copia sin animaciones: las escalas iniciales de GSAP no deben contar.
  const max = RawCut.width * ratio
  const probe = el.cloneNode(true)
  for (const node of [probe, ...probe.querySelectorAll('*')]) Object.assign(node.style, { transform: 'none', scale: '1', rotate: '0deg', translate: 'none', filter: 'none' })
  Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', left: '0', top: '0', width: 'max-content', whiteSpace: 'nowrap' })
  el.parentNode.appendChild(probe)
  let size = parseFloat(getComputedStyle(el).fontSize)
  for (let i = 0; i < 40 && probe.scrollWidth > max && size > 8; i++) {
    size *= 0.95
    probe.style.fontSize = `${size}px`
  }
  probe.remove()
  el.style.fontSize = `${size}px`
}
// Los textos grandes se ajustan solos antes de grabar: nunca se salen de la pantalla.
RawCut.wait(new Promise((resolve) => {
  const run = () => document.fonts.ready.then(() => {
    document.querySelectorAll('.title, .stat').forEach((el) => fitText(el, 0.86))
    resolve()
  })
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run)
  else run()
}))

window.Kit = {
  /** Aparece creciendo con rebote. */
  pop(tl, targets, at, opts = {}) {
    return tl.from(targets, { scale: 0, opacity: 0, duration: 0.6, ease: 'back.out(2.2)', stagger: 0.12, ...opts }, at)
  },
  /** Sube desde abajo mientras aparece. */
  rise(tl, targets, at, opts = {}) {
    return tl.from(targets, { y: 70, opacity: 0, duration: 0.7, ease: 'power3.out', stagger: 0.08, ...opts }, at)
  },
  /** Sale hacia arriba. */
  out(tl, targets, at, opts = {}) {
    return tl.to(targets, { y: -50, opacity: 0, duration: 0.45, ease: 'power2.in', stagger: 0.05, ...opts }, at)
  },
  /** Dibuja un trazo SVG de principio a fin. */
  draw(tl, path, at, duration = 0.8) {
    const length = path.getTotalLength()
    gsap.set(path, { strokeDasharray: length, strokeDashoffset: length, opacity: 0 })
    tl.set(path, { opacity: 1 }, at)
    return tl.to(path, { strokeDashoffset: 0, duration, ease: 'power2.inOut' }, at)
  },
  /** Parte un texto en palabras animables (.w). Devuelve los elementos. */
  words(el) {
    // Respeta saltos de línea y resaltados: solo parte los textos sueltos.
    const out = []
    const walk = (node) => {
      for (const child of [...node.childNodes]) {
        if (child.nodeType === Node.TEXT_NODE) {
          const frag = document.createDocumentFragment()
          for (const part of child.textContent.split(/(\s+)/).filter(Boolean)) {
            if (!part.trim()) { frag.appendChild(document.createTextNode(part)); continue }
            const span = document.createElement('span')
            span.className = 'w'
            span.textContent = part
            frag.appendChild(span)
            out.push(span)
          }
          child.replaceWith(frag)
        } else if (child.nodeType === Node.ELEMENT_NODE && child.tagName !== 'BR') walk(child)
      }
    }
    walk(el)
    return out
  },
  /** Cuenta hasta un número. */
  count(tl, el, to, at, duration = 1.2, format = (n) => Math.round(n).toLocaleString('es-CO')) {
    const state = { value: 0 }
    el.textContent = format(0)
    return tl.to(state, { value: to, duration, ease: 'power2.out', onUpdate: () => { el.textContent = format(state.value) } }, at)
  },
  /** Formas de fondo que flotan sin parar. Usa un contenedor .shapes. */
  shapes(container, count = 12) {
    const colors = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)']
    const items = Array.from({ length: count }, (_, i) => {
      const el = document.createElement('i')
      el.className = 'shape'
      const size = 2 + RawCut.random() * 5
      Object.assign(el.style, {
        width: `calc(var(--u) * ${size})`, height: `calc(var(--u) * ${size})`,
        left: `${RawCut.random() * 100}%`, top: `${RawCut.random() * 100}%`, background: colors[i % colors.length]
      })
      container.appendChild(el)
      return { el, phase: RawCut.random() * 6.28, speed: 0.4 + RawCut.random() * 0.6 }
    })
    RawCut.onFrame((t) => {
      for (const s of items) s.el.style.transform = `translate(${Math.sin(t * s.speed + s.phase) * 18}px, ${Math.cos(t * s.speed * 0.8 + s.phase) * 24}px)`
    })
    return items
  },
  /** Movimiento suave continuo. No lo uses en un elemento que también anima GSAP: envuélvelo. */
  float(el, amplitude = 12, speed = 1, phase = 0) {
    RawCut.onFrame((t) => { el.style.transform = `translateY(${Math.sin(t * speed * 2 + phase) * amplitude}px)` })
  }
}

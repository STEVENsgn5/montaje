// Ayudas del formato Tipografía cinética. Todas reciben la línea de tiempo y el segundo en que empiezan.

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
    document.querySelectorAll('.big, .mid').forEach((el) => fitText(el, 0.88))
    resolve()
  })
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run)
  else run()
}))

window.Kit = {
  /** Entra de golpe: crece desde grande, con desenfoque y un pequeño giro. */
  slam(tl, targets, at, opts = {}) {
    return tl.from(targets, { scale: 2.6, opacity: 0, filter: 'blur(18px)', rotation: -6, duration: 0.42, ease: 'expo.out', stagger: 0.14, ...opts }, at)
  },
  /** Aparece desde abajo, palabra por palabra. */
  rise(tl, targets, at, opts = {}) {
    return tl.from(targets, { yPercent: 110, opacity: 0, duration: 0.45, ease: 'power4.out', stagger: 0.07, ...opts }, at)
  },
  /** Escribe el texto letra por letra (cps: caracteres por segundo). */
  type(tl, el, at, cps = 22) {
    const full = el.textContent
    const state = { n: 0 }
    el.textContent = ''
    return tl.to(state, { n: full.length, duration: full.length / cps, ease: 'none', onUpdate: () => { el.textContent = full.slice(0, Math.round(state.n)) } }, at)
  },
  /** Sacude todo el escenario. */
  shake(tl, at, strength = 14, el = '.stage') {
    return tl.to(el, { keyframes: [{ x: strength, y: -strength * 0.6 }, { x: -strength * 0.8, y: strength * 0.5 }, { x: strength * 0.5, y: 0 }, { x: 0, y: 0 }], duration: 0.28, ease: 'none' }, at)
  },
  /** Destello de color de pantalla completa (usa un .flash). */
  flash(tl, at, el = '.flash') {
    return tl.fromTo(el, { opacity: 0.85 }, { opacity: 0, duration: 0.35, ease: 'power2.out', immediateRender: false }, at)
  },
  /** Ajusta la letra para que el texto quepa a lo ancho. Los .big y .mid ya se ajustan solos. */
  fit(targets, ratio = 0.88) {
    document.querySelectorAll(typeof targets === 'string' ? targets : '').forEach((el) => fitText(el, ratio))
  },
  /** Barra de resaltado detrás de un .mark (debe contener un .bar). */
  mark(tl, el, at) {
    return tl.from(el.querySelector('.bar'), { scaleX: 0, duration: 0.35, ease: 'power3.inOut' }, at)
  },
  /** Tachado de un .strike (debe contener un .line). */
  strike(tl, el, at) {
    return tl.from(el.querySelector('.line'), { scaleX: 0, duration: 0.3, ease: 'power2.out' }, at)
  },
  /** Sale encogiéndose. */
  out(tl, targets, at, opts = {}) {
    return tl.to(targets, { scale: 0.6, opacity: 0, duration: 0.25, ease: 'power2.in', ...opts }, at)
  },
  /** Parte un texto en palabras animables (.w). */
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
  /** Zoom lento continuo de la cámara: da vida entre golpes. */
  drift(el = '.stage', from = 1, to = 1.06) {
    const node = typeof el === 'string' ? document.querySelector(el) : el
    RawCut.onFrame((t) => { node.style.scale = String(from + (to - from) * Math.min(1, t / Math.max(1, RawCut.duration))) })
  }
}

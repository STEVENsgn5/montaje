// Ayudas del formato Explicativo 3D (Three.js). Es un módulo: impórtalo desde un <script type="module">.
//   import { THREE, setup, network, pin, ease } from 'anim://kit/explicativo-3d/kit.js'
// La escena necesita este importmap antes del módulo:
//   <script type="importmap">{ "imports": { "three": "anim://runtime/three/three.module.js" } }</script>
import * as THREE from 'three'

export { THREE }

export const ease = {
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  /** Avance de 0 a 1 entre los segundos a y b. */
  between: (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)))
}

/**
 * Crea el mundo 3D: escena, cámara, luces y render. world.update(fn) registra animaciones;
 * RawCut las llama en cada fotograma con t (segundos) y después dibuja.
 */
export function setup({ fov = 38, camera = [0, 0, 14], background = null } = {}) {
  const canvas = document.createElement('canvas')
  canvas.className = 'three'
  document.body.prepend(canvas)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(1)
  renderer.setSize(RawCut.width, RawCut.height, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  const scene = new THREE.Scene()
  if (background) scene.background = new THREE.Color(background)
  const cam = new THREE.PerspectiveCamera(fov, RawCut.width / RawCut.height, 0.1, 200)
  cam.position.set(...camera)
  // En vertical la cámara se aleja para que la escena quepa a lo ancho.
  if (RawCut.aspect === 'tall') cam.position.multiplyScalar(1.45)
  scene.add(new THREE.HemisphereLight('#bcd2ff', '#0b0f22', 1.4))
  const key = new THREE.DirectionalLight('#ffffff', 2.2)
  key.position.set(5, 8, 10)
  scene.add(key)
  const rim = new THREE.DirectionalLight('#8b5cff', 1.6)
  rim.position.set(-8, -4, -6)
  scene.add(rim)
  const updates = []
  const world = {
    THREE, scene, camera: cam, renderer,
    update(fn) { updates.push(fn); return fn },
    render: () => renderer.render(scene, cam)
  }
  RawCut.onFrame((t) => {
    for (const fn of updates) fn(t)
    renderer.render(scene, cam)
  })
  return world
}

const nodeMaterial = (color) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.35, metalness: 0.1 })

/**
 * Red neuronal en capas. Devuelve { group, layers: [[mesh]], edges: [{ mesh, from, to }] }.
 * Cada nodo tiene userData.layer; cada conexión, userData.weight entre 0 y 1.
 * En vertical (9:16) las capas se apilan de arriba hacia abajo; en horizontal van de izquierda a derecha.
 */
export function network(world, sizes = [3, 5, 5, 2], { spacing = 3, gap = 1.25, radius = 0.36, colors = ['#4d86ff', '#8b5cff', '#8b5cff', '#2ee6d6'] } = {}) {
  const group = new THREE.Group()
  const sphere = new THREE.SphereGeometry(radius, 32, 24)
  const layers = sizes.map((n, li) => Array.from({ length: n }, (_, i) => {
    const mesh = new THREE.Mesh(sphere, nodeMaterial(colors[li % colors.length]))
    if (RawCut.aspect === 'tall') mesh.position.set((i - (n - 1) / 2) * gap, ((sizes.length - 1) / 2 - li) * spacing, 0)
    else mesh.position.set((li - (sizes.length - 1) / 2) * spacing, ((n - 1) / 2 - i) * gap, 0)
    mesh.userData.layer = li
    group.add(mesh)
    return mesh
  }))
  const edges = []
  const up = new THREE.Vector3(0, 1, 0)
  for (let li = 0; li < layers.length - 1; li++) {
    for (const a of layers[li]) for (const b of layers[li + 1]) {
      const dir = new THREE.Vector3().subVectors(b.position, a.position)
      const length = dir.length()
      const weight = RawCut.random()
      const mat = new THREE.MeshBasicMaterial({ color: '#9fb7ff', transparent: true, opacity: 0.12 + weight * 0.3 })
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.018 + weight * 0.02, 0.018 + weight * 0.02, length, 6), mat)
      mesh.position.copy(a.position).addScaledVector(dir, 0.5)
      mesh.quaternion.setFromUnitVectors(up, dir.clone().normalize())
      mesh.userData = { weight, layer: li }
      group.add(mesh)
      edges.push({ mesh, from: a, to: b })
    }
  }
  world.scene.add(group)
  return { group, layers, edges }
}

/** Esferas de luz que viajan por las conexiones de una capa. Llama a pulse.at(t, progreso) desde world.update. */
export function pulses(world, edges, { color = '#ffe08a', size = 0.11 } = {}) {
  const geo = new THREE.SphereGeometry(size, 16, 12)
  const mat = new THREE.MeshBasicMaterial({ color })
  const dots = edges.map((e) => {
    const m = new THREE.Mesh(geo, mat)
    m.visible = false
    world.scene.add(m)
    return { m, e }
  })
  return {
    /** progreso 0..1 a lo largo de la conexión; fuera de ese rango se ocultan. */
    at(progress) {
      for (const d of dots) {
        d.m.visible = progress > 0 && progress < 1
        if (d.m.visible) d.m.position.lerpVectors(d.e.from.getWorldPosition(new THREE.Vector3()), d.e.to.getWorldPosition(new THREE.Vector3()), progress)
      }
    }
  }
}

/** Etiqueta HTML que sigue a un objeto 3D en pantalla. Devuelve el elemento (anímalo con GSAP). */
export function pin(world, object, text, offset = [0, 0.9, 0]) {
  const el = document.createElement('div')
  el.className = 'pin'
  el.textContent = text
  document.body.appendChild(el)
  const v = new THREE.Vector3()
  world.update(() => {
    object.getWorldPosition(v)
    v.add(new THREE.Vector3(...offset)).project(world.camera)
    el.style.left = `${((v.x + 1) / 2) * RawCut.width}px`
    el.style.top = `${((1 - v.y) / 2) * RawCut.height}px`
  })
  return el
}

/** Parte un texto en palabras animables (.w). */
export function words(el) {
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
  }

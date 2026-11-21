Objetos 3D con luz, profundidad y cámara en movimiento (Three.js), con títulos HTML encima.

## Cuándo sirve
Conceptos espaciales o técnicos: redes, sistemas, átomos, planetas, capas, arquitecturas, flujos.

## Cómo se construye
- El HTML lleva un importmap que apunta "three" a anim://runtime/three/three.module.js y un `<script type="module">` que importa de anim://kit/explicativo-3d/kit.js.
- `const world = setup()` crea escena, cámara y luces. Toda animación 3D va en `world.update((t) => { ... })`.
- Objetos: `network(world, [3,5,5,2])` para redes. Para otros objetos usa THREE directamente, por ejemplo `new THREE.Mesh(new THREE.BoxGeometry(...), new THREE.MeshStandardMaterial({ color }))`, y agrégalos con `world.scene.add(...)`.
- Etiquetas que siguen un objeto: pin(world, objeto, 'Texto', [x, y, z]). Anímalas con GSAP como cualquier elemento.
- Títulos en `.overlay`, con `.title`, `.kicker` y `.text`, animados con `RawCut.timeline(gsap.timeline())`.

## Movimiento
- La cámara siempre se mueve un poco: giro lento del grupo, acercamiento suave o recorrido.
- Usa ease.between(t, a, b) y ease.inOut para movimientos que empiezan y terminan suaves.
- En vertical (RawCut.aspect 'tall') la cámara ya se aleja más. Prueba que todo quepa con look_at_scene.

## Reglas
- Nada de texturas ni modelos externos: geometrías de Three.js y materiales estándar.
- Paleta: azul #4d86ff, violeta #8b5cff, turquesa #2ee6d6 y ámbar #ffb703 para énfasis.
- Máximo unos 300 objetos por escena, para que el render sea rápido.

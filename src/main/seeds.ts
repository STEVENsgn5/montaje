// Estilos y marcas iniciales. Después de la primera ejecución son archivos editables del usuario.
import type { Brand, Style } from '@shared/types'

const base = { favorite: false, builtin: true, updatedAt: 0 }

export const SEED_STYLES: Style[] = [
  {
    ...base,
    id: 'reel-dinamico', name: 'Reel dinámico', collection: 'Redes', accent: '#FF9F0A', favorite: true,
    description: 'Persona hablando a cámara con ritmo alto, gancho inmediato y subtítulos grandes.',
    formats: ['reel', 'tiktok', 'short'],
    params: {
      pace: { targetShot: 3.5, removeSilences: true, silenceMin: 0.35, padding: 0.06, removeFillers: true },
      captions: 'impacto', zooms: { enabled: true, every: 4, amount: 1.12 },
      broll: { enabled: true, every: 10, prompt: 'Imagen vertical concreta que ilustre lo que se dice en ese momento, sin texto' },
      transition: 'cut', music: { enabled: true, mood: 'moderna y energética, sin voz', level: 0.12 },
      durationTarget: { min: 25, max: 60 }
    },
    skill: `# Reel dinámico

Editas para que nadie deslice en los primeros tres segundos.

## Estructura
- Empieza por la frase más fuerte del material, aunque no sea la primera. Si hace falta, llévala al inicio como gancho.
- Una sola idea por video. Corta lo que no la sostenga.
- Termina con una frase de cierre clara, no con un fundido largo.

## Ritmo
- Sin silencios ni muletillas. Conserva las pausas que dan énfasis.
- No debe haber más de 4 segundos sin un cambio visual: zoom, imagen insertada o texto.
- Alterna acercamientos suaves y de golpe. El de golpe solo en palabras importantes.

## Encuadre
- La cara siempre visible y dentro de la zona segura.
- Los subtítulos no tapan la boca ni la zona inferior que ocupa la interfaz de la red.

## Evita
- Transiciones decorativas.
- Más de un efecto a la vez.
- Títulos que repitan lo que ya dicen los subtítulos.`
  },
  {
    ...base,
    id: 'clip-podcast', name: 'Clip de podcast', collection: 'Redes', accent: '#BF5AF2',
    description: 'El mejor momento de una conversación larga, con contexto rápido y subtítulos legibles.',
    formats: ['reel', 'short', 'square'],
    params: {
      pace: { targetShot: 6, removeSilences: true, silenceMin: 0.5, padding: 0.1, removeFillers: true },
      captions: 'karaoke', zooms: { enabled: true, every: 8, amount: 1.08 },
      broll: { enabled: false, every: 0, prompt: '' }, transition: 'cut',
      music: { enabled: false, mood: '', level: 0 }, durationTarget: { min: 30, max: 75 }
    },
    skill: `# Clip de podcast

Tu trabajo es encontrar el momento que funciona solo, sin haber escuchado el episodio.

## Selección
- Busca una opinión fuerte, una historia completa o una frase que dé ganas de responder.
- El clip debe tener inicio, desarrollo y remate. No lo termines en mitad de una idea.
- Si necesita contexto, ponlo en un título corto en la parte superior durante los primeros 3 segundos.

## Edición
- Quita tartamudeos y arranques en falso, pero conserva la forma de hablar de cada persona.
- Mantén las reacciones de quien escucha cuando sumen.
- Encuadra siempre a quien habla.

## Evita
- Música de fondo sobre la conversación.
- Efectos que distraigan de lo que se dice.`
  },
  {
    ...base,
    id: 'educativo-youtube', name: 'Educativo para YouTube', collection: 'YouTube', accent: '#0A84FF',
    description: 'Video largo y claro, con capítulos, rótulos y ritmo que deja respirar.',
    formats: ['youtube', 'youtube4k'],
    params: {
      pace: { targetShot: 8, removeSilences: true, silenceMin: 0.6, padding: 0.15, removeFillers: true },
      captions: 'limpio', zooms: { enabled: true, every: 20, amount: 1.06 },
      broll: { enabled: true, every: 25, prompt: 'Diagrama o imagen simple que explique el concepto, fondo limpio, horizontal' },
      transition: 'cut', music: { enabled: true, mood: 'suave e instrumental', level: 0.06 }
    },
    skill: `# Educativo para YouTube

La prioridad es que se entienda. El ritmo sirve a la explicación.

## Estructura
- En los primeros 30 segundos, di qué va a aprender quien ve y por qué le importa.
- Marca cada sección con un título corto.
- Cierra con un resumen breve y un siguiente paso.

## Edición
- Quita silencios largos, pero deja pausas después de ideas importantes.
- Usa una imagen o rótulo solo cuando ayude a entender.
- Los términos clave aparecen en pantalla la primera vez que se mencionan.

## Evita
- Cortes tan seguidos que cansen.
- Subtítulos gigantes o animados.`
  },
  {
    ...base,
    id: 'cinematografico', name: 'Cinematográfico', collection: 'Producción', accent: '#AC8E68',
    description: 'Planos que respiran, color cuidado y música como guía del montaje.',
    formats: ['cinema', 'youtube', 'reel'],
    params: {
      pace: { targetShot: 4.5, removeSilences: false, silenceMin: 1.5, padding: 0.3, removeFillers: false },
      captions: 'cine', zooms: { enabled: false, every: 0, amount: 1 }, broll: { enabled: false, every: 0, prompt: '' },
      color: { contrast: 1.08, saturation: 0.92, temperature: 0.08, vignette: 0.25 },
      transition: 'fade', music: { enabled: true, mood: 'orquestal o atmosférica', level: 0.5 }
    },
    skill: `# Cinematográfico

Cada plano debe estar en pantalla el tiempo que necesita, ni más ni menos.

## Montaje
- Revisa los fotogramas antes de elegir: busca composición, luz y movimiento.
- Corta en movimiento o en cambios de mirada. Evita cortes en planos estáticos sin motivo.
- Construye una curva: apertura tranquila, crecimiento y cierre.

## Imagen
- Color consistente en todos los planos: contraste suave y saturación contenida.
- Títulos pequeños y con mucho espacio alrededor.
- Fundidos solo en cambios de lugar o de tiempo.

## Sonido
- La música guía el ritmo. Si hay voz, baja la música con suavidad.

## Evita
- Zooms digitales rápidos.
- Texto grande o subtítulos llamativos.`
  },
  {
    ...base,
    id: 'anuncio-directo', name: 'Anuncio directo', collection: 'Ventas', accent: '#FF375F',
    description: 'Video corto de respuesta directa: problema, solución, prueba y llamado a la acción.',
    formats: ['reel', 'tiktok', 'feed45', 'square'],
    params: {
      pace: { targetShot: 2.5, removeSilences: true, silenceMin: 0.25, padding: 0.04, removeFillers: true },
      captions: 'caja', zooms: { enabled: true, every: 3, amount: 1.15 },
      broll: { enabled: true, every: 6, prompt: 'Producto o beneficio mostrado de forma concreta, sin texto, luz comercial' },
      transition: 'cut', music: { enabled: true, mood: 'animada, comercial, sin voz', level: 0.1 },
      durationTarget: { min: 15, max: 30 }
    },
    skill: `# Anuncio directo

El video tiene un solo trabajo: que la persona haga algo.

## Estructura obligatoria
1. **Gancho (0-3 s):** el problema o el resultado, dicho sin rodeos.
2. **Solución:** qué es y por qué funciona, en una frase.
3. **Prueba:** resultado, demostración o testimonio.
4. **Llamado a la acción:** qué hacer ahora, en texto grande durante al menos 2 segundos.

## Edición
- Cada frase debe ganarse su lugar. Si no vende, se va.
- El producto debe verse en los primeros 5 segundos si hay material.
- Respeta las reglas de la marca sobre lo que se puede y no se puede afirmar.

## Evita
- Promesas que el material no respalde.
- Inventar datos, precios u ofertas. Si falta el dato, pregunta o déjalo por fuera.`
  }
]

const brand = { favorite: false, updatedAt: 0, fonts: [] as string[] }

export const SEED_BRANDS: Brand[] = [
  {
    ...brand, id: 'steven-sanguino', name: 'Steven Sanguino', description: 'Marca personal: marketing e IA.', colors: [], favorite: true,
    rules: '- Español de Colombia, directo y sin relleno.\n- En miniaturas, la cara no se altera.\n- YouTube Shorts: miniatura en 9:16.'
  },
  {
    ...brand, id: 'raw', name: '.RAW', description: 'Producción audiovisual.', colors: ['#000000', '#0A84FF'],
    rules: '- Marca .rawbga. Eslogan: "We make it easy for you."\n- Logo negro con azul.\n- Estética limpia, sin saturar la pantalla.'
  },
  {
    ...brand, id: 'proalfit', name: 'ProAlFit', description: 'Colágeno Proal-fit.', colors: [],
    rules: '- Lenguaje INVIMA: usa "apoya". Nunca digas que cura, trata o previene enfermedades.\n- No inventes resultados, cifras ni testimonios.\n- Si el guion o la voz incumplen esta regla, avisa antes de exportar.'
  },
  {
    ...brand, id: 'mendz', name: 'MENDZ', description: 'DJ.', colors: ['#FFFFFF', '#000000'],
    rules: '- El logo siempre va en blanco sólido.\n- Nada de texto con contorno.'
  },
  {
    ...brand, id: 'blue-marketing', name: 'Blue Marketing', description: 'Agencia de marketing digital con IA. Cartagena y Bucaramanga.', colors: [],
    rules: '- Casos de clientes solo de forma anónima, salvo autorización escrita.'
  },
  {
    ...brand, id: 'publidigital', name: 'PubliDigital', description: 'Agencia de marketing (publibga.com).', colors: [],
    rules: '- Casos de clientes solo de forma anónima, salvo autorización escrita.'
  },
  {
    ...brand, id: 'synapse', name: 'Synapse', description: 'Software a medida, automatizaciones y chatbots con IA.', colors: [],
    rules: '- Casos de clientes solo de forma anónima, salvo autorización escrita.'
  }
]

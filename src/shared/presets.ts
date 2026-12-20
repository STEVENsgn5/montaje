import type { CaptionStyle, ColorGrade, ExportPreset, Format, TextStyle, Transform } from './types'

const reelSafe = { top: 0.14, bottom: 0.22, left: 0.05, right: 0.12 }

export const FORMATS: Format[] = [
  { id: 'reel', name: 'Reel', platform: 'Instagram', width: 1080, height: 1920, fps: 30, safeArea: reelSafe },
  { id: 'tiktok', name: 'TikTok', platform: 'TikTok', width: 1080, height: 1920, fps: 30, safeArea: { top: 0.1, bottom: 0.25, left: 0.05, right: 0.14 } },
  { id: 'short', name: 'Short', platform: 'YouTube', width: 1080, height: 1920, fps: 30, safeArea: { top: 0.1, bottom: 0.18, left: 0.05, right: 0.1 } },
  { id: 'story', name: 'Historia', platform: 'Instagram', width: 1080, height: 1920, fps: 30, safeArea: { top: 0.14, bottom: 0.2, left: 0.05, right: 0.05 } },
  { id: 'feed45', name: 'Feed 4:5', platform: 'Instagram', width: 1080, height: 1350, fps: 30 },
  { id: 'square', name: 'Cuadrado', platform: 'Redes', width: 1080, height: 1080, fps: 30 },
  { id: 'youtube', name: 'YouTube', platform: 'YouTube', width: 1920, height: 1080, fps: 30 },
  { id: 'youtube4k', name: 'YouTube 4K', platform: 'YouTube', width: 3840, height: 2160, fps: 30 },
  { id: 'cinema', name: 'Cine 2.39:1', platform: 'Cine', width: 1920, height: 804, fps: 24 }
]

export const findFormat = (id: string): Format => FORMATS.find((f) => f.id === id) ?? FORMATS[0]

export const DEFAULT_TRANSFORM: Transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: 'cover' }
export const NEUTRAL_COLOR: ColorGrade = { brightness: 1, contrast: 1, saturation: 1, temperature: 0, vignette: 0, exposure: 0, highlights: 0, shadows: 0 }

export const FONTS = ['system-ui', 'Helvetica Neue', 'Avenir Next', 'Futura', 'DIN Alternate', 'Arial Black', 'Impact', 'Georgia', 'Didot', 'Menlo']

export const CAPTION_PRESETS: Record<string, CaptionStyle> = {
  impacto: { preset: 'impacto', font: 'system-ui', weight: 900, size: 0.042, color: '#FFFFFF', highlight: '#FFD60A', shadow: true, uppercase: true, y: 0.68, maxWords: 3, maxChars: 22, animation: 'pop' },
  limpio: { preset: 'limpio', font: 'system-ui', weight: 600, size: 0.03, color: '#FFFFFF', highlight: '#FFFFFF', shadow: true, uppercase: false, y: 0.8, maxWords: 8, maxChars: 44, animation: 'fade' },
  karaoke: { preset: 'karaoke', font: 'Avenir Next', weight: 800, size: 0.038, color: 'rgba(255,255,255,0.6)', highlight: '#FFFFFF', background: 'rgba(0,0,0,0.5)', shadow: false, uppercase: false, y: 0.7, maxWords: 5, maxChars: 28, animation: 'karaoke' },
  caja: { preset: 'caja', font: 'system-ui', weight: 700, size: 0.032, color: '#FFFFFF', highlight: '#64D2FF', background: 'rgba(0,0,0,0.72)', shadow: false, uppercase: false, y: 0.72, maxWords: 5, maxChars: 30, animation: 'pop' },
  cine: { preset: 'cine', font: 'Georgia', weight: 400, size: 0.034, color: '#F5F5F0', highlight: '#F5F5F0', shadow: true, uppercase: false, y: 0.88, maxWords: 10, maxChars: 56, animation: 'fade' }
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  font: 'system-ui', weight: 800, size: 0.05, color: '#FFFFFF', align: 'center', x: 0.5, y: 0.5, maxWidth: 0.86,
  padding: 0.3, radius: 0.25, shadow: true, uppercase: false, letterSpacing: 0, animationIn: 'pop', animationOut: 'fade'
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'social', name: 'Para redes', detail: 'H.264, calidad alta, tamaño del lienzo', scale: 1, bitrate: 14_000_000, audioBitrate: '192k' },
  { id: 'master', name: 'Máxima calidad', detail: 'H.264 con alta tasa de bits, para archivar', scale: 1, bitrate: 40_000_000, audioBitrate: '320k' },
  { id: 'draft', name: 'Borrador', detail: 'Rápido y liviano, para revisar', scale: 0.5, bitrate: 3_000_000, audioBitrate: '128k' }
]

export const FILLERS_ES = ['eh', 'ehh', 'em', 'emm', 'mmm', 'mm', 'este', 'o sea', 'digamos', 'pues', 'bueno', 'como que', 'ajá', 'ah']

export const learnStylePrompt = (assetId?: string) => `Este material es una referencia, no algo para editar. Analiza su ritmo con las escenas y la transcripción, mira sus fotogramas y guarda con save_style un estilo nuevo que reproduzca cómo está editado: estructura, duración de planos, subtítulos, movimiento y color. Incluye en referenceAssetIds ${assetId ? `el medio ${assetId}` : 'los medios que usaste como referencia'}, para que quede como ejemplo del estilo. No cambies el timeline.`

export const AGENT_ROLES: Record<string, { name: string; summary: string; color: string }> = {
  director: { name: 'Director', summary: 'Interpreta tu pedido, planea y coordina', color: '#0A84FF' },
  analista: { name: 'Analista', summary: 'Entiende el material', color: '#64D2FF' },
  cortador: { name: 'Cortador', summary: 'Ritmo, gancho y cortes', color: '#FF9F0A' },
  encuadre: { name: 'Encuadre', summary: 'Formato, zooms y máscaras', color: '#BF5AF2' },
  subtitulos: { name: 'Subtítulos', summary: 'Subtítulos palabra por palabra', color: '#FFD60A' },
  graficos: { name: 'Gráficos', summary: 'Títulos e imágenes generadas', color: '#FF375F' },
  sonido: { name: 'Sonido', summary: 'Volumen y música', color: '#30D158' },
  animador: { name: 'Animador', summary: 'Programa y graba escenas animadas', color: '#5E5CE6' },
  calidad: { name: 'Calidad', summary: 'Revisa el resultado', color: '#AC8E68' }
}

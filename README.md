# RawCut

**Editor de video para macOS en el que Claude edita contigo, con un equipo de agentes, sobre un timeline real que puedes inspeccionar, corregir y revertir.**

Hecho por [.RAW](https://github.com/STEVENsgn5), producción audiovisual. El plan completo y la investigación están en [docs/PLAN.md](docs/PLAN.md).

## Qué hace

- **Edición con agentes:** pides el resultado y Claude corta, ordena, sube el ritmo y añade textos sobre el timeline. Cada cambio queda en el historial y se puede deshacer.
- **Editor manual al estilo CapCut:** pistas, fotogramas clave, transiciones, inspector y atajos de teclado.
- **Análisis local:** transcripción, recorte de personas y seguimiento de caras con un binario nativo en Swift.
- **Color:** brillo, contraste, exposición en pasos (estops), altas luces y sombras, también animados por fotogramas clave.
- **Exportación en cola:** varias exportaciones se encadenan una tras otra; si el motor se queda detenido, se reinicia y reintenta.
- **Videos animados:** escenas HTML (GSAP en 2D, Three.js en 3D) grabadas cuadro a cuadro.
- **Control desde Claude Code:** servidor MCP local.

## Requisitos

- Mac con Apple Silicon y macOS 26 o superior (la transcripción usa `SpeechAnalyzer`).
- Node.js y Xcode Command Line Tools, para compilar el binario nativo.
- Claude Code con sesión iniciada, o una clave de Anthropic guardada en Ajustes.

## Instalación

```bash
git clone https://github.com/STEVENsgn5/rawcut.git
cd rawcut
npm install
npm run dev
```

Para generar la app e instalarla en `/Applications` (cierra RawCut antes):

```bash
npm run dist
npm run install-app
```

La app queda en `dist/mac-arm64/RawCut.app`.

## Errores y salida

El proceso principal deja su registro en `~/Library/Logs/RawCut/main.log` (con `MONTAJE_DATA`, en `<datos>/logs/`). El RPC de la interfaz (`window.montaje.rpc`) falla a los 30 s si nadie responde, salvo en las operaciones largas (`src/shared/rpc.ts`).

Si hay exportaciones, análisis o agentes en curso, salir pregunta primero. Mientras el aviso está abierto, otro `quit` por AppleScript responde `-128`; `system.snapshot` dice qué trabajos quedan.

## Videos animados

Además de editar material grabado, RawCut crea videos animados desde cero:
- **Cómo funciona:** cada escena es una página HTML animada (GSAP para 2D, Three.js para 3D) que RawCut graba cuadro a cuadro en tu Mac.
- **Formatos:** viven en `resources/anim/formats/<id>/`. Cada uno trae `format.json`, `SKILL.md` (guía para Claude), `kit/` (estilos y ayudas), `template/` (escenas de ejemplo) y su video `example.mp4`.
- **Videos de ejemplo:** se regeneran con `node scripts/make-anim-examples.mjs <carpeta>`.
- **Escenas de cada proyecto:** quedan en `~/Library/Application Support/RawCut/projects/<id>/animations/`.

## Atajos de teclado

Siguen la distribución de CapCut para escritorio. En la app, ⌘/ muestra la lista completa; están definidos en `src/renderer/src/editor/shortcuts.ts`.

## Conexión con Claude Code

Con la app abierta y un proyecto en pantalla:

```bash
claude mcp add --transport http rawcut http://127.0.0.1:3950/mcp
```

## Dónde está cada cosa

| Carpeta | Contenido |
|---|---|
| `src/shared` | Modelo del proyecto y operaciones de edición, compartidas por interfaz y agentes |
| `src/main` | Proyectos, análisis, exportación, ventanas |
| `src/main/agents` | Herramientas, instrucciones del equipo y corrida con el Agent SDK |
| `src/renderer/src/engine` | Compositor, vista previa y motor de exportación |
| `src/renderer/src/editor` | Timeline, visor, inspector, panel de Claude |
| `native` | Binario Swift: transcripción, recorte de personas y seguimiento de caras |

Los datos viven en `~/Library/Application Support/RawCut`. Cada estilo es una carpeta en `library/styles/` con un `SKILL.md` y un `style.json`.

## Pruebas

```bash
npm test
```

Los demos de los estilos están en `resources/style-demos` y se regeneran con `node scripts/make-style-demos.mjs <carpeta-de-trabajo>`, sin Claude y sin gastar tokens. Usan material propio de .RAW y voz sintética; no uses material de clientes, porque van en el repositorio.

Las pruebas de extremo a extremo están en `scripts/e2e-*.mjs` (`e2e-quit.mjs` cubre la salida con trabajos en curso). Reciben un video como argumento y cada una indica su uso en la primera línea. `e2e-agents.mjs` hace una corrida real con Claude y gasta tokens.

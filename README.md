# Montaje

Editor de video para macOS donde Claude edita con un equipo de agentes, sobre un timeline real que puedes inspeccionar, corregir y revertir. El plan completo y la investigación están en [docs/PLAN.md](docs/PLAN.md).

## Uso

```bash
npm install
npm run dev
```

Para generar la app:

```bash
npm run dist
```

Queda en `dist/mac-arm64/Montaje.app`.

**Requisitos:** Mac con Apple Silicon y macOS 26 o superior (transcripción con `SpeechAnalyzer`), Xcode Command Line Tools para compilar el binario nativo y Claude Code con sesión iniciada, o una clave de Anthropic en Ajustes.

## Conexión con Claude Code

Con la app abierta y un proyecto en pantalla:

```bash
claude mcp add --transport http montaje http://127.0.0.1:3950/mcp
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

Los datos viven en `~/Library/Application Support/Montaje`. Cada estilo es una carpeta en `library/styles/` con un `SKILL.md` y un `style.json`.

## Pruebas

```bash
npm test
```

Los demos de los estilos están en `resources/style-demos` y se regeneran con `node scripts/make-style-demos.mjs <carpeta-de-trabajo>`, sin Claude y sin gastar tokens. Usan material propio de .RAW y voz sintética; no uses material de clientes, porque van en el repositorio.

Las pruebas de extremo a extremo están en `scripts/e2e-*.mjs`. Reciben un video como argumento y cada una indica su uso en la primera línea. `e2e-agents.mjs` hace una corrida real con Claude y gasta tokens.

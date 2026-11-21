# RawCut: plan de producto y arquitectura

Editor de video de .RAW para macOS donde Claude edita con un equipo de agentes, sobre un timeline real que tú puedes inspeccionar, corregir y revertir.

## 1. Qué dice la investigación

| Hallazgo | Qué implica para RawCut |
|---|---|
| La edición consume cerca del 80 % del esfuerzo de producción, y ya existen las tres capas necesarias: entender video, planear y ejecutar con herramientas ([a16z](https://a16z.com/its-time-for-agentic-video-editing/)). | El concepto funciona. La arquitectura se organiza en esas tres capas. |
| Descript Underlord funciona como un editor junior: acelera mucho el primer corte, pero a veces borra una repetición intencional. Se recomienda revisar lo que cortó ([reseña](https://chasejarvis.com/blog/descript-underlord-ai/), [foro de Descript](https://feedback.descript.com/feature-requests/p/problems-with-new-underlord-ai-features)). | Todo corte queda en el timeline y es reversible. Nada se borra del original. |
| Su crítica de fondo: es un agente sobre la transcripción y reorganiza lo que se dice, no lo que muestra la cámara. | Además de transcripción, los agentes ven escenas y hojas de fotogramas, y revisan su propio resultado. |
| Reelful separa las fases: analizar, proponer un plan que el usuario aprueba y luego ejecutar. Guarda el criterio editorial en skills y añade una capa de verificación ([AI Engineer 2026](https://ai.engineer/talks/building-an-agentic-video-editor-for-mass-consumer)). | Flujo plan → aprobación → ejecución → control de calidad. Tus estilos son skills. |
| Remotion tiene condiciones de licencia para uso comercial (misma charla). | El motor de render es propio; Remotion queda como opción futura para motion graphics. |
| Hay servidores MCP que envuelven FFmpeg ([mcp-video](https://pypi.org/project/mcp-video/)) y servicios cerrados con plantillas de marca ([OpusClip MCP](https://www.opus.pro/blog/claude-video-editing-mcp)), pero no encontré un editor abierto con timeline multipista e interfaz para agentes. | Ese es el hueco que ocupa RawCut: timeline visual + agentes + estilos propios. |
| Final Cut, Premiere y Resolve ya tienen máscaras con IA; Larry Jordan encontró que el cabello y las sombras siguen fallando ([comparativa](https://larryjordan.com/articles/compare-ai-assisted-masking-in-final-cut-premiere-resolve/)). | Empezar con Apple Vision (local y gratis) y aceptar sus límites; SAM 2 queda como mejora para objetos específicos. |
| A los agentes de video les cuesta el motion graphics ([AutoAE](https://autoae.online/blog/ai-video-agents-motion-graphics-problem-2026), fuente de un proveedor). | Animaciones como datos (presets y keyframes) y control de calidad visual. |

Advertencia: buena parte de las fuentes son proveedores o reseñas afiliadas. Son indicios, no pruebas independientes.

**Marca:**
- **Logotipo:** el de .RAW (punto azul #0052FF, RAW en Montserrat ExtraBold) con CUT donde va BGA.
- **Ícono:** el punto azul de .RAW partido por el cabezal de la línea de tiempo, sobre negro.
- **Archivos:** `scripts/make-icons.cjs` genera el ícono; la fuente Montserrat va incluida con su licencia OFL.

## 2. Principios

1. **El timeline es la única verdad.** Claude no genera un video opaco: edita un documento que tú ves y tocas.
2. **Nada es destructivo.** Cada acción queda en el historial con su autor; una corrida completa se revierte con un clic.
3. **Claude lee datos, no píxeles.** Transcripción, silencios, escenas y hojas de fotogramas: pocos tokens y más precisión.
4. **Primero lo local.** Transcripción, máscaras, seguimiento de caras y render corren en el Mac, sin costo por uso. La nube se usa solo donde aporta: generar imágenes y razonar con Claude.
5. **Tú diriges.** Claude propone un plan; tú decides. El modo directo es opcional.
6. **Cada corrida muestra su costo y tiene tope.**
7. **Sigue trabajando aunque no la mires.** Mini ventana, menú de barra y notificaciones.

## 3. Arquitectura

```
Interfaz (React)  ── mismo compositor ──  Motor oculto (render y exportación)
       │                                          │
       └───────────── IPC ───────┬────────────────┘
                                 ▼
   Proceso principal: Proyecto + operaciones + historial (fuente de verdad)
       │                 │                     │
   Análisis         Equipo de agentes      Servidor MCP local
 (FFmpeg + Swift)   (Agent SDK + subagentes)  (para Claude Code o Desktop)
```

| Decisión | Elección | Por qué |
|---|---|---|
| Aplicación | Electron + React + TypeScript | Node es necesario para el Agent SDK; permite iterar la interfaz rápido y usar transparencias nativas de macOS. |
| Compositor | Canvas propio | El mismo código dibuja la vista previa y la exportación, así lo que ves es lo que sale. |
| Exportación | WebCodecs + Mediabunny (aceleración por hardware) y FFmpeg para mezclar audio | Mucho más rápido que renderizar capturas de un navegador. |
| Visión y voz | Binario Swift con Vision y SpeechAnalyzer | Local, gratis, optimizado para Apple Silicon y sin descargar modelos aparte. |
| Agentes | Claude Agent SDK con herramientas MCP en proceso | Subagentes, sesiones, tope de gasto y paralelismo ya resueltos. |
| Generación | Gemini (Nano Banana), modelo configurable | Es lo que ya usas. La clave se guarda cifrada en el llavero de macOS. |

**Herramientas compartidas.** Interfaz, agentes y servidor MCP usan las mismas operaciones, así que lo que hace Claude también lo puedes hacer a mano y viceversa.

## 4. Catálogo de herramientas

Fases: **1** = esta versión, **2** = siguiente, **3** = después.

### Entender el material
| Herramienta | Qué hace | Fase |
|---|---|---|
| `analyze_media` | Metadatos, forma de onda, silencios, escenas, transcripción por palabra | 1 |
| `get_transcript`, `find_in_transcript` | Leer y buscar frases, en el original o en el corte actual | 1 |
| `find_retakes` | Detecta frases repetidas como candidatas a tomas repetidas | 1 |
| `look_at_media` | Hoja de fotogramas con tiempos para que Claude vea sin gastar en video | 1 |
| `look_at_timeline` | Renderiza fotogramas del corte actual para que Claude revise su trabajo | 1 |
| Búsqueda semántica en todo el material, detección de ritmo musical | Encontrar "la toma donde sonríe" o cortar al ritmo | 2 |

### Cortes inteligentes
| Herramienta | Qué hace | Fase |
|---|---|---|
| `assemble_sequence` | Arma un corte desde una lista de rangos (edición en papel) | 1 |
| `remove_ranges` | Corte con arrastre en todas las pistas, ajustado a palabras | 1 |
| `remove_silences` | Quita silencios con umbral y margen configurables | 1 |
| `remove_filler_words` | Quita muletillas ("eh", "este", "o sea"...) | 1 |
| `split_clip`, `trim_clip`, `move_clip`, `delete_clips`, `add_clip`, `set_speed` | Edición básica | 1 |
| Cortes al ritmo, multicámara por hablante | Automatizar podcast y videoclip | 2 |

### Encuadre y máscaras
| Herramienta | Qué hace | Fase |
|---|---|---|
| `set_format` | Cambia el lienzo (Reel, Short, 16:9...) | 1 |
| `smart_reframe` | Sigue la cara y recorta con movimiento suave | 1 |
| `set_transform`, `add_zoom` | Posición, escala, keyframes y acercamientos | 1 |
| `set_shape_mask` | Máscara rectangular o elíptica con difuminado | 1 |
| `generate_matte` | Recorta persona o sujeto cuadro a cuadro con Apple Vision | 1 |
| `apply_matte_effect` | Recorte, fondo desenfocado, fondo oscurecido | 1 |
| `text_behind_subject` | Texto detrás de la persona | 1 |
| SAM 2 por indicación ("la taza"), borrar objetos | Máscaras de cualquier objeto | 3 |

### Color, texto y movimiento
| Herramienta | Qué hace | Fase |
|---|---|---|
| `set_color` | Brillo, contraste, saturación, temperatura, viñeta | 1 |
| `add_text`, `edit_text` | Títulos y rótulos con animaciones | 1 |
| `generate_captions`, `set_caption_style` | Subtítulos palabra por palabra con presets | 1 |
| `add_transition` | Disolución, deslizamiento, zoom, cortinilla | 1 |
| LUT, plantillas animadas escritas por Claude | Color y gráficos avanzados | 2 |

### Generación
| Herramienta | Qué hace | Fase |
|---|---|---|
| `generate_image`, `insert_image` | Crea imágenes, las inserta como B-roll con movimiento | 1 |
| Video generado, voz en off y música (ElevenLabs) | Rellenar y sonorizar | 2 |
| Doblaje y traducción | Llevar un video a otro idioma | 3 |

### Audio
| Herramienta | Qué hace | Fase |
|---|---|---|
| `set_audio` | Volumen y fundidos por clip | 1 |
| `add_music` con atenuación automática | Música que baja cuando hay voz | 1 |
| `normalize_audio` | Nivela al objetivo de cada red (-14 LUFS) | 1 |
| Reducción de ruido, realce de voz | Limpiar audio | 2 |

### Flujo de trabajo
| Herramienta | Qué hace | Fase |
|---|---|---|
| `propose_plan` | Muestra el plan y espera tu aprobación | 1 |
| `batch_edit` | Muchas operaciones en una sola llamada: rápido y barato | 1 |
| `checkpoint`, `undo`, historial | Puntos de control y reversión | 1 |
| `list_styles`, `read_style`, `save_style` | Consultar y crear estilos | 1 |
| `look_at_style_examples` | Claude mira los videos de ejemplo de un estilo | 1 |
| `export_video` | Exporta en segundo plano | 1 |
| Publicación programada, variantes A/B | Distribución | 3 |

### Videos animados
| Herramienta | Qué hace | Fase |
|---|---|---|
| `start_animation`, `read_format_guide` | Elegir formato y leer su guía, su kit y una escena de ejemplo | 1 |
| `write_scene`, `edit_scene`, `update_scene` | Escribir o ajustar escenas en HTML con GSAP o Three.js | 1 |
| `render_scenes` | Grabar cuadro a cuadro, con voz de borrador; devuelve los errores de JavaScript | 1 |
| `look_at_scene`, `reorder_scenes`, `delete_scene` | Revisar, ordenar y quitar escenas | 1 |
| Voz real (ElevenLabs), música generada, personajes | Terminar el video sin pasos manuales | 2 |

Formatos incluidos: Explicativo 2D, Tipografía cinética, Pizarra y Explicativo 3D. Cada uno trae su video de ejemplo, hecho con su propia plantilla.

## 5. Equipo de agentes

| Agente | Se encarga de | Modelo por defecto |
|---|---|---|
| Director | Interpreta el pedido, propone el plan, delega y entrega | Opus |
| Analista | Analiza el material y resume lo aprovechable | Haiku |
| Cortador | Estructura, gancho, silencios, muletillas, tomas repetidas | Sonnet |
| Encuadre | Formato, seguimiento, zooms, máscaras | Sonnet |
| Subtítulos | Subtítulos, corrección y estilo | Haiku |
| Gráficos | Títulos, rótulos, transiciones, imágenes generadas | Sonnet |
| Sonido | Volumen, música, atenuación | Haiku |
| Animador | Programa y graba escenas animadas en el formato elegido | Sonnet |
| Calidad | Revisa fotogramas contra el estilo y la marca; no edita | Sonnet |

**Orden de trabajo.** Analizar → (plan aprobado) → cortar → encuadre, subtítulos, gráficos y sonido en paralelo → calidad → entrega. El corte va primero porque cambia los tiempos de todo lo demás. Modelos y tope de gasto se pueden cambiar en Ajustes.

## 6. Estilos, formatos, marcas y recetas

Cada pedido se compone de cuatro piezas independientes:

**Formato** (dónde se publica) + **Estilo** (cómo se edita) + **Marca** (reglas de identidad) + **Indicación** (qué quieres hoy).

- **Estilo.** Carpeta con `SKILL.md` (criterio editorial en lenguaje natural, formato de skill de Claude) y `style.json` (ritmo, subtítulos, zooms, color). Se puede organizar, marcar favorito, duplicar, editar y crear con Claude, incluso a partir de un video de referencia.
- **Videos de ejemplo.** Cada estilo guarda videos para elegirlo viéndolo: se reproducen al pasar el cursor por la tarjeta y en los selectores. Hay dos clases y la app las distingue siempre:
  - **Demo:** generado por RawCut con el estilo. Los 5 estilos iniciales traen uno, con material de .RAW y voz sintética. Esos estilos no salieron de ningún video.
  - **Referencia:** un video real tuyo. Al aprender un estilo de un video, ese video queda guardado como su origen, y Claude lo mira antes de editar.
- **Marca.** Colores, tipografías, logo y reglas que Claude no puede romper. Ejemplos: MENDZ con logo blanco sólido y sin texto con contorno; ProAlFit con lenguaje INVIMA ("apoya", nunca "cura").
- **Formato.** Dimensiones, fps y zonas seguras por red.
- **Receta.** Una combinación guardada, lista para usar con un clic.

## 7. Experiencia de uso

- **Inicio.** Proyectos, biblioteca y ajustes en una barra lateral translúcida.
- **Editor, organizado como CapCut** para que sea familiar:
  - Biblioteca a la izquierda por categorías: Medios, Audio, Texto, Subtítulos, Transiciones, Filtros e IA. Las funciones de IA corren en el Mac sin gastar tokens.
  - Reproductor al centro.
  - Propiedades a la derecha, con pestañas Video, Audio, Velocidad, Animación y Ajustes. Comparten panel con Claude y el historial.
  - Línea de tiempo abajo, con su barra de herramientas y alto ajustable.
- **Atajos de CapCut para escritorio:** ⌘B, Q, W, A/B, J/K/L, ⌘D, V, P, N, ⇧Z y más. La guía completa se abre con ⌘/. Se tomaron los que coinciden en al menos dos listas publicadas; algunos vienen de una sola fuente. Si tu CapCut usa otros, se ajustan en `src/renderer/src/editor/shortcuts.ts`.
- **Panel de Claude.** Cada agente con su estado en vivo, el plan por aprobar, costo y botón para revertir la corrida.
- **Edición por transcripción.** Seleccionas palabras y las borras; el video se corta.
- **Segundo plano.** Mini ventana flotante, icono en la barra de menús, contador en el Dock y notificación cuando termina o necesita tu aprobación.
- **Conexión externa.** Servidor MCP local para pedirle a Claude Code o Claude Desktop que edite en la app abierta.

## 8. Riesgos

| Riesgo | Mitigación |
|---|---|
| Calidad estética irregular | Estilos detallados, control de calidad visual y revisión humana |
| Gasto de tokens | Datos compactos, Haiku y Sonnet para tareas simples, tope por corrida y costo visible |
| Autenticación | La sesión local de Claude Code sirve para uso propio. Para vender la app, cada usuario debe usar API key: Anthropic no permite a terceros ofrecer el login de claude.ai sin aprobación ([docs](https://code.claude.com/docs/en/agent-sdk/overview)). |
| Máscaras imperfectas en cabello y sombras | Difuminado ajustable; SAM 2 en fase 3 |
| Códecs raros en vista previa | Convertir a H.264 de trabajo (fase 2) |
| Videos muy largos | Análisis en segundo plano y datos en disco |

## 9. Estado de la versión 0.1 (6 de noviembre de 2026)

Toda la fase 1 está construida.

| Comprobado de extremo a extremo | Resultado |
|---|---|
| Transcripción local con marcas por palabra | 0.6 s para 11 s de audio |
| Exportación 1080×1920 con audio a -14 LUFS | 20 s de video en 2 a 5 s |
| Corrida con el Director solo | 11 cambios, 94 s, US$0.75 |
| Corrida con el equipo | 8 intervenciones de especialistas, 187 s, US$0.66 |
| Máscaras, texto detrás de la persona, música con atenuación | Funcionan |
| Edición manual con mouse y teclado, app empaquetada con sesión real | Funcionan |

Las pruebas de los videos de ejemplo (`scripts/e2e-styles.mjs`) pasaron 18 de 18, tres veces seguidas.

**Videos animados (10 de noviembre de 2026):**

| Prueba | Resultado |
|---|---|
| Plantillas de los 4 formatos | 3 escenas cada una en 7 a 15 s, también en la app empaquetada |
| Claude, formato 2D | 4 escenas propias con voz y subtítulos en 124 s, US$0.35 |
| Claude, formato 3D | 4 escenas propias en 227 s, US$0.56; revisó y corrigió dos fallas que encontró |

**Sin probar:**
- `generate_image` con una clave real de Gemini. Solo se comprobó el aviso cuando falta la clave.
- El aspecto de la transparencia nativa de macOS en la barra lateral y la mini ventana.
- Video de iPhone con rotación y HDR, y videos de más de 30 s.
- Arrastrar archivos desde Finder y el diálogo de guardado al exportar.

**Limitaciones conocidas:**
- La vista previa no supera el volumen original: un clip con volumen mayor a 100 % solo se oye más fuerte al exportar.
- No hay generación de música ni voz: la música debe importarse.
- Las tipografías de marca deben estar instaladas en el Mac.
- Remotion no se usa; los títulos animados son presets del compositor propio.

# RawCut: arreglos (rama `fix/color-export-estabilidad`)

Base: `fix/salida-rpc-y-pistas`. Build lista: `~/Proyectos/montaje-arreglos/dist/mac-arm64/RawCut.app` (sin instalar).

## 1. Color: exposición, altas luces, sombras, keyframes
`set_color` (RPC `projects.apply`, herramienta MCP `set_color`, `batch_edit`) acepta, además de lo de antes:
- `exposure` (estops, -4..4, 0 = neutro; se aplica como brillo × 2^estops).
- `highlights` (-1..1; negativo recupera cielos quemados).
- `shadows` (-1..1; positivo sube las sombras).
- `contrast` ya existía (0..3, 1 = neutro). `brightness` 0..4, `saturation` 0..3, `temperature` -1..1, `vignette` 0..1. Fuera de rango o no numérico: error claro.
- `keyframes: [{ t, exposure?, highlights?, shadows?, brightness?, contrast?, saturation?, temperature?, vignette?, ease? }]`: `t` en segundos desde el inicio del clip; cada propiedad se interpola por separado (como los de transform). `keyframes: []` los borra. Se guardan en `clip.colorKeyframes`.
- Altas luces y sombras son un desplazamiento por luminancia (conserva el tono; sin filtros de estilo). Se aplica en vista previa y exportación (`applyTone` en `compositor.ts`).
- Inspector: nuevos deslizadores Exposición, Altas luces y Sombras en Ajustes.
Ejemplo: `rpc('projects.apply', id, [{op:'set_color', args:{clipId, highlights:-0.6, shadows:0.5}}], 'recuperar cielo')`.

## 2. export.to fiable
- Cola: las exportaciones se encadenan (una a la vez); si llegan varias, esperan con el estado «En cola». `system.snapshot` devuelve `exportQueue`.
- Vigilante por falta de avance (120 s, `RAWCUT_EXPORT_STALL_MS` para cambiarlo): reinicia el motor de render, cierra archivos abiertos y reintenta una vez. Si falla: error «La exportación falló tras 2 intentos: …».
- Si el motor muere o se cierra, las peticiones pendientes se rechazan (antes quedaban colgadas para siempre: causa probable del «unsettled top-level await»).
- Escritura del video en segundo plano (antes `writeSync` bloqueaba el proceso principal).

## 3. /json/list con HeadersTimeout (mitigación; la causa exacta no se pudo reproducir)
Hipótesis: el hilo principal bloqueado. Se quitó lo que lo bloqueaba: (a) cada edición serializaba `history.json` con hasta 80 copias completas del proyecto cada 300 ms: ahora se guarda cada 3 s, solo los últimos 25 pasos y en segundo plano; `project.json` también va asíncrono y ordenado; (b) escrituras síncronas de la exportación. Nuevo `src/main/health.ts`: registra en `main.log` cualquier bloqueo > 400 ms y expone `rpc('system.health')` (rss, heap, retraso máximo del bucle de eventos, ventanas, procesos). Si vuelve a pasar, revisar `~/Library/Logs/RawCut/main.log` por «bloqueado».

## 4. Otros
- Transiciones al beat: `add_transition` acepta `anchor: 'start'|'center'|'end'` (por defecto `start`, igual que antes). `center` centra el fundido en el corte; `end` termina en el corte. Valida tipo y duración.
- Audio: fundido cruzado automático acorde a la transición (entrante con fade-in, saliente con cola y fade-out), y fundido de 8 ms en cada borde de clip sin fundido propio (sin chasquidos). `set_audio` valida volumen (0..4) y fundidos (<= duración del clip).
- Validación: `add_clip` rechaza `start`/`in` negativos y duración <= 0; `set_transform` rechaza keyframes nulos o con `t` inválido.
- Seguridad: `save_style`/`delete_style` rechazan ids con `../`; ids de escena y de proyecto solo aceptan `[A-Za-z0-9_-]` (cierra `read_scene`/`edit_scene` fuera del proyecto).
- No tocado (de la lista del 19-12): borrar en la pista principal, velocidad/recorte sin desplazar vecinos, pista bloqueada, token del MCP, formatos AVI/HEIC, cancelar exportación.

## Verificación
- `npx vitest run`: 37 pruebas (11 nuevas en `tests/arreglos.test.ts`).
- `scripts/verify.mjs` contra una instancia aislada (puerto 9444, datos en /tmp): cielo 240→157 con highlights -0.7, sombras 20→68, exposición -1 estop 240→120, keyframes animan, 3 exportaciones simultáneas se encadenan, errores claros. Con `RAWCUT_EXPORT_STALL_MS=1` el vigilante rechaza con mensaje claro y sin colgarse.
- Estrés: 100 ediciones sobre 60 clips, retraso máximo del hilo principal 2 ms.

## Instalar (no lo hice)
Cerrar RawCut sin trabajos en curso (`rpc('system.snapshot').jobs`), luego:
`cd ~/Proyectos/montaje-arreglos && npm run install-app` (copia la build a /Applications/RawCut.app) y abrir con `open -a RawCut --args --remote-debugging-port=9333`.

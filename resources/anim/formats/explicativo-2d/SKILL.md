Infografía animada con íconos, flechas y colores planos sobre fondo azul oscuro.

## Cuándo sirve
Procesos, pasos, comparaciones, causas y efectos, datos sencillos.

## Estructura de cada escena
- Una idea por escena, de 4 a 8 s.
- Arriba un título corto (máximo 6 palabras) en `.title`. Resalta la palabra clave con `<span class="hl">`.
- Al centro, lo visual: un `.bubble` con un emoji grande, una fila `.row.flow` de `.node` con flechas `.arrow`, una `.card` con `.stat` o un `.meter`.
- Abajo, si hace falta, una frase de apoyo en `.text`.

## Ritmo
- Algo nuevo aparece cada 0,5 a 1 s y sigue el orden en que lo dice la narración.
- Usa Kit.pop para íconos, Kit.rise para textos y Kit.draw para flechas.
- Cierra con Kit.out en RawCut.duration - 0.6, salvo en la última escena.

## Estilo
- Colores: --c1 azul, --c2 amarillo, --c3 rosado, --c4 verde. Un color por concepto y que se repita en todo el video.
- Fondo siempre con `.grid` y `.shapes` (Kit.shapes).
- Emojis como íconos: uno por concepto, claros y grandes.
- Máximo 3 nodos por fila. Si hay más pasos, usa otra escena.

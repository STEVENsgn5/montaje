Dibujos y textos a mano que se trazan en vivo sobre papel claro, con marcador negro, azul y rojo.

## Cuándo sirve
Enseñar, diagramas, mapas mentales, listas, comparaciones de "antes y después".

## Cómo se construye
- Todo vive en `<svg class="board">`. Llama a Kit.board() y usa Kit.W (1000) y Kit.H (alto según la proporción) para ubicar.
- Si RawCut.aspect es 'tall', apila en columna; si no, en fila.
- Trazos: Kit.path(svg, Kit.rect / Kit.circle / Kit.line / Kit.arrow / Kit.check(...), 'ink' | 'ink blue' | 'ink red' | 'ink green').
- Rellenos suaves: 'fill-blue' o 'fill-yellow', que aparecen con un fade, no con Kit.draw.
- Textos: Kit.text(svg, texto, x, y, 'hand title' | 'hand label' | 'hand note', 'middle' | 'start').

## Ritmo
- Primero se dibuja la forma con Kit.draw (0,4 a 1 s), luego se escribe su texto con Kit.write.
- Cada elemento empieza cuando la narración lo menciona.
- Dibujos simples: de 3 a 8 trazos por objeto. Lo importante es que se entienda, no que sea realista.

## Reglas
- Escribe el código de la escena dentro de un bloque `{ ... }`: nombres como top o name chocan con el navegador.
- Tinta azul para lo principal y roja para flechas y énfasis. Nada de colores fuera de la paleta.
- Textos cortos: de 1 a 4 palabras por etiqueta.

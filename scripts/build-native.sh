#!/usr/bin/env bash
# Compila el binario Swift de visión y voz. Solo recompila si cambió la fuente.
set -euo pipefail
cd "$(dirname "$0")/.."
src="native/montaje-native.swift"
out="resources/bin/montaje-native"
mkdir -p resources/bin
if [[ -f "$out" && "$out" -nt "$src" ]]; then exit 0; fi
if ! command -v swiftc >/dev/null; then
  echo "Aviso: swiftc no está instalado; máscaras, caras y transcripción local no estarán disponibles." >&2
  exit 0
fi
swiftc -O -parse-as-library -target arm64-apple-macos26.0 "$src" -o "$out"
echo "Binario nativo listo: $out"

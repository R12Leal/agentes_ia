# agentes_ia

Mis primeros agentes de IA, de lo más simple a lo más completo. Todos siguen el mismo bucle: el modelo decide qué herramienta usar, el código la ejecuta, le devuelve el resultado y se repite hasta terminar.

La guía que explica el código línea a línea está en el blog: [Aprende JavaScript construyendo un agente de IA](https://r12leal-web.leal-ramses.workers.dev/aprende-javascript-agente-ia/).

## Proyectos

| Carpeta | Lenguaje | Qué hace |
| --- | --- | --- |
| [`agente-archivos-py`](agente-archivos-py/) | Python | Responde preguntas sobre los archivos de una carpeta. El primer agente: el bucle y dos herramientas |
| [`extractor-py`](extractor-py/) | Python | Convierte un TXT o PDF en JSON, con validación y autocorrección |
| [`extractor-js`](extractor-js/) | JavaScript (Node) | El mismo extractor en JavaScript moderno, para terminal |
| [`extractor-web`](extractor-web/) | JavaScript (Node + Hono) | El extractor como aplicación web: subes el archivo en el navegador y ves el JSON |

## Configurar la clave de API

Todos los proyectos necesitan una clave de API de Anthropic (https://console.anthropic.com).

1. Copia `.env.example` como `.env` en esta carpeta raíz.
2. Escribe tu clave en `.env`.

Los proyectos de JavaScript leen `.env` solos. En los de Python, exporta la variable antes de ejecutarlos:

```bash
export ANTHROPIC_API_KEY="tu_clave"        # macOS / Linux
$env:ANTHROPIC_API_KEY="tu_clave"          # Windows PowerShell
```

`.env` está en `.gitignore`: **nunca subas tu clave a GitHub.**

## Cómo ejecutar cada uno

```bash
# Python (necesita Python 3.10+)
pip install anthropic pypdf
python agente-archivos-py/agente.py ./una-carpeta "¿Qué archivos hablan de facturas?"
python extractor-py/extractor.py extractor-py/factura_ejemplo.txt

# JavaScript (necesita Node.js 22+)
cd extractor-js && npm install && npm run ejemplo
cd extractor-web && npm install && npm start      # abre http://localhost:3000
```

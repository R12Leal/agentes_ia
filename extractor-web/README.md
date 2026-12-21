# Extractor web: documento → JSON con un agente de IA

## Cómo arrancarlo
1. Instala Node.js 22 o superior.
2. En esta carpeta: `npm install`
3. Arranca el servidor con tu clave de API:
   - Lo más cómodo: copia `.env.example` (en la raíz del repositorio) como `.env`, pon tu clave y ejecuta `npm start`.
   - O pásala al arrancar en macOS / Linux: `ANTHROPIC_API_KEY=tu_clave npm start`
   - Windows (PowerShell): `$env:ANTHROPIC_API_KEY="tu_clave"; npm start`
4. Abre http://localhost:3000 y sube `factura_ejemplo.txt`.

Usa `npm run dev` mientras programas: reinicia el servidor solo cada vez que guardas un archivo.

## Estructura
- `agente.js`: el agente (herramientas + bucle). No sabe nada de la web.
- `server.js`: servidor Hono. Recibe el archivo en `POST /api/extraer` y llama al agente.
- `public/`: la página que ve el usuario (HTML, CSS y el JS del navegador).

La clave de API solo existe en el servidor. El navegador nunca la ve.

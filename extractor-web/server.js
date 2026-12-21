/**
 * Servidor web del extractor.
 *
 * Usamos Hono: un framework web pequeño y moderno, parecido a Express,
 * que además funciona sin cambios en Cloudflare Workers, Deno o Bun.
 * Así, cuando quieras publicarlo, casi todo este código te servirá.
 *
 *   npm install
 *   ANTHROPIC_API_KEY=tu_clave npm start      -> abre http://localhost:3000
 */
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { bodyLimit } from "hono/body-limit";
import { Documento, ErrorDocumento, ejecutarAgente } from "./agente.js";

const PUERTO = Number(process.env.PORT) || 3000;
const TAMANO_MAXIMO = 5 * 1024 * 1024; // 5 MB

const app = new Hono();

// --- API ---
// El navegador envía el archivo aquí. La clave de API solo existe en el servidor.
app.post(
  "/api/extraer",
  // Middleware: se ejecuta antes que la ruta y corta los archivos demasiado grandes.
  bodyLimit({
    maxSize: TAMANO_MAXIMO,
    onError: (c) => c.json({ error: "El archivo supera los 5 MB." }, 413),
  }),
  async (c) => {
    // parseBody lee formularios multipart (los que llevan archivos).
    const cuerpo = await c.req.parseBody();
    const archivo = cuerpo.archivo;

    if (!(archivo instanceof File)) {
      return c.json({ error: "No se ha recibido ningún archivo." }, 400);
    }

    const campos = String(cuerpo.campos ?? "") // ?? = "si es null o undefined, usa esto otro"
      .split(",")
      .map((campo) => campo.trim())
      .filter(Boolean);

    try {
      const bytes = new Uint8Array(await archivo.arrayBuffer());
      const doc = await new Documento(archivo.name, campos).cargar(bytes);
      const { datos, pasos } = await ejecutarAgente(doc);

      if (!datos) {
        return c.json({ error: "El agente terminó sin un JSON válido.", pasos }, 422);
      }
      return c.json({ datos, pasos });
    } catch (error) {
      if (error instanceof ErrorDocumento) {
        return c.json({ error: error.message }, 400);
      }
      // Errores de la API de Anthropic u otros fallos internos.
      // Al navegador le damos un mensaje genérico; el detalle queda en la consola del servidor.
      console.error(error);
      const sinClave = /api[_ ]?key|authentication/i.test(String(error?.message));
      return c.json({
        error: sinClave
          ? "El servidor no tiene una clave de API válida (ANTHROPIC_API_KEY)."
          : "Ha ocurrido un error al procesar el documento.",
      }, 500);
    }
  },
);

// --- Archivos de la web (HTML, CSS, JS del navegador) ---
app.use("/*", serveStatic({ root: "./public" }));

serve({ fetch: app.fetch, port: PUERTO }, (info) => {
  console.log(`Extractor listo en http://localhost:${info.port}`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("Aviso: falta la variable ANTHROPIC_API_KEY; las extracciones fallarán.");
  }
});

/**
 * El agente extractor, separado del servidor para poder reutilizarlo
 * (en Express, Hono, Cloudflare Workers, un script...).
 *
 * Diferencia con extractor.js: aquí todo pasa en memoria.
 * El archivo llega como bytes desde el formulario y el JSON se devuelve,
 * no se escribe en disco.
 */
import Anthropic from "@anthropic-ai/sdk";
import { getDocumentProxy, extractText } from "unpdf";

const MODELO = "claude-sonnet-5-5";
const MAX_PASOS = 15;
const TAM_FRAGMENTO = 4000;

const SISTEMA = `Eres un agente que convierte documentos en JSON estructurado.

Cómo trabajar:
1. Llama a info_documento para saber cuántos fragmentos tiene.
2. Lee TODOS los fragmentos con leer_fragmento antes de construir el JSON.
3. Identifica a qué campo pertenece cada dato y construye un objeto JSON.
4. Guárdalo con guardar_json. Si te devuelve errores, corrígelos y vuelve a guardar.

Reglas del JSON:
- Claves en español, en snake_case (ej.: "numero_factura", "fecha_emision").
- Agrupa lo relacionado en objetos (ej.: "emisor": {"nombre": ..., "nif": ...}).
- Los elementos repetidos van en listas (ej.: las líneas de una factura).
- Fechas en formato AAAA-MM-DD. Importes y cantidades como números, no como texto.
- Si un dato no aparece en el documento, usa null. NUNCA inventes datos.
- Copia nombres, códigos e identificadores exactamente como aparecen.`;

const HERRAMIENTAS = [
  {
    name: "info_documento",
    description: "Devuelve el nombre, el tipo y el número de fragmentos (páginas en un PDF) del documento.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "leer_fragmento",
    description: "Devuelve el texto de un fragmento del documento. Los fragmentos se numeran desde 1.",
    input_schema: {
      type: "object",
      properties: { numero: { type: "integer", description: "Número de fragmento, empezando en 1." } },
      required: ["numero"],
    },
  },
  {
    name: "guardar_json",
    description: "Valida y guarda el resultado final. Devuelve OK o la lista de errores que debes corregir.",
    input_schema: {
      type: "object",
      properties: { datos: { type: "object", description: "El objeto JSON con toda la información extraída." } },
      required: ["datos"],
    },
  },
];

// Un error "del usuario" (archivo mal, PDF escaneado...) para distinguirlo
// de los fallos internos y devolver un mensaje claro en la web.
export class ErrorDocumento extends Error {}

export class Documento {
  #fragmentos = [];

  constructor(nombre, campos = []) {
    this.nombre = nombre;
    this.campos = campos;
    this.resultado = null; // aquí quedará el JSON validado
  }

  /** bytes: Uint8Array con el contenido del archivo subido. */
  async cargar(bytes) {
    const extension = this.nombre.split(".").pop().toLowerCase();

    if (extension === "pdf") {
      let texto;
      try {
        const pdf = await getDocumentProxy(bytes);
        ({ text: texto } = await extractText(pdf, { mergePages: false }));
      } catch {
        throw new ErrorDocumento("No se ha podido leer el PDF. ¿Está dañado o protegido?");
      }
      if (!texto.some((pagina) => pagina.trim())) {
        throw new ErrorDocumento("El PDF no tiene texto (¿es un escaneo?). Haría falta OCR.");
      }
      this.#fragmentos = texto;
    } else if (extension === "txt") {
      const texto = new TextDecoder("utf-8").decode(bytes);
      if (!texto.trim()) throw new ErrorDocumento("El archivo de texto está vacío.");
      for (let i = 0; i < texto.length; i += TAM_FRAGMENTO) {
        this.#fragmentos.push(texto.slice(i, i + TAM_FRAGMENTO));
      }
    } else {
      throw new ErrorDocumento("Solo se admiten archivos .txt y .pdf");
    }
    return this;
  }

  // --- Herramientas ---

  infoDocumento() {
    const info = {
      nombre: this.nombre,
      tipo: this.nombre.split(".").pop().toLowerCase(),
      fragmentos: this.#fragmentos.length,
      caracteres: this.#fragmentos.reduce((total, f) => total + f.length, 0),
    };
    if (this.campos.length) info.campos_obligatorios = this.campos;
    return JSON.stringify(info);
  }

  leerFragmento(numero) {
    if (!Number.isInteger(numero) || numero < 1 || numero > this.#fragmentos.length) {
      return `Error: el número debe estar entre 1 y ${this.#fragmentos.length}.`;
    }
    return this.#fragmentos[numero - 1];
  }

  guardarJson(datos) {
    if (typeof datos !== "object" || datos === null || Array.isArray(datos) || !Object.keys(datos).length) {
      return "Error: 'datos' debe ser un objeto JSON con al menos un campo.";
    }
    const faltan = this.campos.filter((campo) => !(campo in datos));
    if (faltan.length) {
      return `Error: faltan campos obligatorios en el nivel principal: ${faltan.join(", ")}. ` +
        "Añádelos (con null si no aparecen en el documento) y vuelve a guardar.";
    }
    this.resultado = datos;
    return "OK: JSON guardado. Ya has terminado.";
  }

  ejecutar(nombre, entrada) {
    switch (nombre) {
      case "info_documento":
        return this.infoDocumento();
      case "leer_fragmento":
        return this.leerFragmento(entrada.numero);
      case "guardar_json":
        return this.guardarJson(entrada.datos);
      default:
        return `Error: herramienta desconocida ${nombre}.`;
    }
  }
}

/**
 * Ejecuta el bucle del agente y devuelve { datos, pasos }.
 * "cliente" se puede pasar desde fuera: así es fácil hacer pruebas
 * con un cliente simulado, sin gastar llamadas reales a la API.
 */
export async function ejecutarAgente(doc, cliente = new Anthropic()) {
  let peticion = `Convierte el documento '${doc.nombre}' en JSON.`;
  if (doc.campos.length) {
    peticion += ` Debe incluir como mínimo estos campos: ${doc.campos.join(", ")}.`;
  }
  const mensajes = [{ role: "user", content: peticion }];
  const pasos = []; // registro que mostraremos en la web

  for (let paso = 1; paso <= MAX_PASOS; paso++) {
    const respuesta = await cliente.messages.create({
      model: MODELO,
      max_tokens: 8000,
      system: SISTEMA,
      tools: HERRAMIENTAS,
      messages: mensajes,
    });
    mensajes.push({ role: "assistant", content: respuesta.content });

    if (respuesta.stop_reason !== "tool_use") break;

    const resultados = [];
    for (const bloque of respuesta.content) {
      if (bloque.type !== "tool_use") continue;
      const salida = doc.ejecutar(bloque.name, bloque.input);
      const detalle = bloque.name === "leer_fragmento" ? ` ${bloque.input.numero}` : "";
      pasos.push(`${bloque.name}${detalle} → ${salida.split("\n")[0].slice(0, 90)}`);
      resultados.push({ type: "tool_result", tool_use_id: bloque.id, content: salida });
    }
    mensajes.push({ role: "user", content: resultados });

    if (doc.resultado) break; // ya hay un JSON válido: no hace falta otra vuelta
  }

  return { datos: doc.resultado, pasos };
}

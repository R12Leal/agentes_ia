/**
 * Agente extractor: lee un archivo TXT o PDF y guarda su información en JSON,
 * identificando a qué campo pertenece cada dato.
 *
 * Requisitos: Node.js 20 o superior.
 *   npm install
 *   export ANTHROPIC_API_KEY="tu_clave"      (en Windows: set ANTHROPIC_API_KEY=tu_clave)
 *
 * Uso:
 *   node extractor.js factura.txt
 *   node extractor.js factura.pdf --campos "numero_factura,fecha,cliente,total"
 */

// JS moderno usa "import" (módulos ES) en lugar del antiguo require().
// Funciona porque package.json tiene "type": "module".
// El prefijo "node:" indica que son módulos que vienen con Node, sin instalar nada.
import { readFile, writeFile } from "node:fs/promises"; // versión con promesas (async/await)
import path from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { getDocumentProxy, extractText } from "unpdf";

// "const" para valores que no cambian, "let" para los que sí. "var" ya no se usa.
const MODELO = "claude-sonnet-5-5";
const MAX_PASOS = 15;
const TAM_FRAGMENTO = 4000;

// Las comillas invertidas (template literals) permiten texto de varias líneas
// e insertar variables con ${variable}.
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

// Las clases de JS moderno se parecen mucho a las de otros lenguajes.
// Los campos con "#" son privados de verdad: no se pueden leer desde fuera.
export class Documento {
  #fragmentos = [];

  constructor(ruta, campos = []) {
    this.ruta = ruta;
    this.campos = campos;
    this.salida = ruta.replace(/\.[^.]+$/, ".json");
    this.guardado = false;
  }

  // Un constructor no puede ser async, así que la carga va en un método aparte.
  // "async" permite usar "await" dentro: espera a que termine la operación
  // sin bloquear el programa y sin encadenar .then().
  async cargar() {
    const extension = path.extname(this.ruta).toLowerCase();

    if (extension === ".pdf") {
      const buffer = await readFile(this.ruta);
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await extractText(pdf, { mergePages: false }); // desestructuración: saca "text" del objeto
      this.#fragmentos = text;
      if (!text.some((pagina) => pagina.trim())) {
        throw new Error("El PDF no tiene texto (¿es un escaneo?). Haría falta OCR.");
      }
    } else if (extension === ".txt") {
      const texto = await readFile(this.ruta, "utf-8");
      for (let i = 0; i < texto.length; i += TAM_FRAGMENTO) {
        this.#fragmentos.push(texto.slice(i, i + TAM_FRAGMENTO));
      }
      if (this.#fragmentos.length === 0) this.#fragmentos.push("");
    } else {
      throw new Error("Solo se admiten archivos .txt y .pdf");
    }
    return this; // permite escribir: const doc = await new Documento(...).cargar()
  }

  // --- Herramientas ---

  infoDocumento() {
    const info = {
      nombre: path.basename(this.ruta),
      tipo: path.extname(this.ruta).slice(1).toLowerCase(),
      fragmentos: this.#fragmentos.length,
      // Las funciones flecha (a, b) => a + b son la forma corta de escribir funciones.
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

  async guardarJson(datos) {
    // La validación es lo que convierte un "prompt" en un agente fiable:
    // si algo falla, el modelo recibe el error y lo corrige solo.
    if (typeof datos !== "object" || datos === null || Array.isArray(datos) || !Object.keys(datos).length) {
      return "Error: 'datos' debe ser un objeto JSON con al menos un campo.";
    }
    const faltan = this.campos.filter((campo) => !(campo in datos));
    if (faltan.length) {
      return `Error: faltan campos obligatorios en el nivel principal: ${faltan.join(", ")}. ` +
        "Añádelos (con null si no aparecen en el documento) y vuelve a guardar.";
    }
    await writeFile(this.salida, JSON.stringify(datos, null, 2), "utf-8");
    this.guardado = true;
    return `OK: guardado en ${path.basename(this.salida)}. Ya has terminado.`;
  }

  async ejecutar(nombre, entrada) {
    // switch sirve igual que en otros lenguajes; con "return" no hace falta "break".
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

// El bucle del agente: pensar -> usar herramienta -> ver resultado -> repetir.
async function ejecutarAgente(doc) {
  const cliente = new Anthropic(); // lee ANTHROPIC_API_KEY del entorno
  let peticion = `Convierte el documento '${path.basename(doc.ruta)}' en JSON.`;
  if (doc.campos.length) {
    peticion += ` Debe incluir como mínimo estos campos: ${doc.campos.join(", ")}.`;
  }
  const mensajes = [{ role: "user", content: peticion }];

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
    for (const bloque of respuesta.content) { // "for...of" recorre los elementos de un array
      if (bloque.type !== "tool_use") continue;
      const salida = await doc.ejecutar(bloque.name, bloque.input);
      // Operador ternario: condición ? valor_si_true : valor_si_false
      const detalle = bloque.name === "guardar_json" ? "" : JSON.stringify(bloque.input);
      console.log(`[paso ${paso}] ${bloque.name} ${detalle} -> ${salida.split("\n")[0].slice(0, 80)}`);
      resultados.push({ type: "tool_result", tool_use_id: bloque.id, content: salida });
    }
    mensajes.push({ role: "user", content: resultados });
  }

  console.log(doc.guardado
    ? `\nListo. Resultado en: ${doc.salida}`
    : "\nEl agente terminó sin guardar un JSON válido.");
}

async function main() {
  // parseArgs (incluido en Node) lee los argumentos de la línea de comandos.
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { campos: { type: "string", default: "" } },
  });
  if (positionals.length !== 1) {
    console.error('Uso: node extractor.js <archivo.txt|archivo.pdf> [--campos "a,b,c"]');
    process.exit(1);
  }

  const campos = values.campos.split(",").map((c) => c.trim()).filter(Boolean);

  // try/catch atrapa los errores lanzados con "throw", también los de funciones async.
  try {
    const doc = await new Documento(path.resolve(positionals[0]), campos).cargar();
    await ejecutarAgente(doc);
  } catch (error) {
    console.error(error.code === "ENOENT" ? `No encuentro el archivo ${positionals[0]}` : error.message);
    process.exit(1);
  }
}

// Solo ejecuta main() si lanzas este archivo directamente (no si otro archivo lo importa).
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

// Código del NAVEGADOR. Aquí nunca va la clave de API: solo hablamos con nuestro servidor.

// Atajo para no escribir document.querySelector cada vez.
const $ = (selector) => document.querySelector(selector);

const formulario = $("#formulario");
const inputArchivo = $("#archivo");
const zona = $("#zona");
const boton = $("#boton");
const estado = $("#estado");

let ultimoResultado = null;
let nombreArchivo = "resultado";

// --- Elegir archivo (clic o arrastrar) ---

function elegirArchivo(archivo) {
  if (!archivo) return;
  // DataTransfer permite meter en el <input> un archivo que viene de arrastrar.
  const transferencia = new DataTransfer();
  transferencia.items.add(archivo);
  inputArchivo.files = transferencia.files;

  $("#zona-texto").textContent = `${archivo.name} (${(archivo.size / 1024).toFixed(1)} KB)`;
  zona.classList.add("con-archivo");
  boton.disabled = false;
  nombreArchivo = archivo.name.replace(/\.[^.]+$/, "");
}

inputArchivo.addEventListener("change", () => elegirArchivo(inputArchivo.files[0]));

// Sin preventDefault, el navegador abriría el archivo en vez de dejarlo caer en la zona.
for (const evento of ["dragenter", "dragover"]) {
  zona.addEventListener(evento, (e) => { e.preventDefault(); zona.classList.add("encima"); });
}
for (const evento of ["dragleave", "drop"]) {
  zona.addEventListener(evento, (e) => { e.preventDefault(); zona.classList.remove("encima"); });
}
zona.addEventListener("drop", (e) => elegirArchivo(e.dataTransfer.files[0]));

// --- Enviar al servidor ---

formulario.addEventListener("submit", async (e) => {
  e.preventDefault(); // evita que la página se recargue al enviar el formulario

  mostrarEstado("El agente está leyendo el documento… puede tardar unos segundos.", "cargando");
  boton.disabled = true;
  $("#resultado").hidden = true;

  try {
    // FormData empaqueta el formulario (con el archivo) tal como lo espera el servidor.
    const respuesta = await fetch("/api/extraer", { method: "POST", body: new FormData(formulario) });
    const cuerpo = await respuesta.json();

    if (!respuesta.ok) throw new Error(cuerpo.error ?? `Error ${respuesta.status}`);

    ultimoResultado = cuerpo.datos;
    pintarResultado(cuerpo.datos, cuerpo.pasos);
    mostrarEstado("");
  } catch (error) {
    // Si fetch falla (servidor apagado) o el servidor devuelve un error, acabamos aquí.
    mostrarEstado(error instanceof TypeError ? "No se puede conectar con el servidor." : error.message, "error");
  } finally {
    boton.disabled = !inputArchivo.files.length; // "finally" se ejecuta siempre, haya error o no
  }
});

// --- Mostrar resultados ---

function mostrarEstado(texto, tipo = "") {
  estado.textContent = texto;
  estado.className = `estado ${tipo}`;
  estado.hidden = !texto;
}

function pintarResultado(datos, pasos = []) {
  $("#json").innerHTML = colorearJson(JSON.stringify(datos, null, 2));
  // replaceChildren + map: crea un <li> por cada paso de una sola vez.
  $("#pasos").replaceChildren(...pasos.map((paso) => {
    const li = document.createElement("li");
    li.textContent = paso; // textContent (no innerHTML) para no interpretar HTML del documento
    return li;
  }));
  $("#resultado").hidden = false;
}

// Colorea el JSON con una expresión regular. Primero escapamos < > & para
// que nada del documento pueda colarse como HTML en la página.
function colorearJson(json) {
  const seguro = json.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return seguro.replace(
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (coincidencia, cadena, dosPuntos, literal) => {
      if (cadena) return dosPuntos
        ? `<span class="clave">${cadena}</span>${dosPuntos}`
        : `<span class="texto">${cadena}</span>`;
      if (literal) return `<span class="literal">${literal}</span>`;
      return `<span class="numero">${coincidencia}</span>`;
    },
  );
}

// --- Copiar y descargar ---

$("#copiar").addEventListener("click", async () => {
  await navigator.clipboard.writeText(JSON.stringify(ultimoResultado, null, 2));
  $("#copiar").textContent = "¡Copiado!";
  setTimeout(() => ($("#copiar").textContent = "Copiar"), 1500);
});

$("#descargar").addEventListener("click", () => {
  // Blob crea un "archivo" en memoria y un <a download> temporal lo descarga.
  const blob = new Blob([JSON.stringify(ultimoResultado, null, 2)], { type: "application/json" });
  const enlace = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob),
    download: `${nombreArchivo}.json`,
  });
  enlace.click();
  URL.revokeObjectURL(enlace.href);
});

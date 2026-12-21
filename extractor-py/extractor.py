"""
Agente extractor: lee un archivo TXT o PDF y guarda su información en JSON,
identificando a qué campo pertenece cada dato.

Requisitos:
    pip install anthropic pypdf
    export ANTHROPIC_API_KEY="tu_clave"      (en Windows: set ANTHROPIC_API_KEY=tu_clave)

Uso:
    python extractor.py factura.txt
        -> el agente decide qué campos tiene el documento

    python extractor.py factura.pdf --campos "numero_factura,fecha,cliente,total"
        -> el agente tiene que rellenar obligatoriamente esos campos

El resultado se guarda junto al original con extensión .json (factura.json).
"""
import argparse
import json
import sys
from pathlib import Path

import anthropic

MODELO = "claude-sonnet-5-5"
MAX_PASOS = 15
TAM_FRAGMENTO = 4000  # caracteres por fragmento en los TXT largos

SISTEMA = """Eres un agente que convierte documentos en JSON estructurado.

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
- Copia nombres, códigos e identificadores exactamente como aparecen.
"""

HERRAMIENTAS = [
    {
        "name": "info_documento",
        "description": "Devuelve el nombre, el tipo y el número de fragmentos (páginas en un PDF) del documento.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "leer_fragmento",
        "description": "Devuelve el texto de un fragmento del documento. Los fragmentos se numeran desde 1.",
        "input_schema": {
            "type": "object",
            "properties": {"numero": {"type": "integer", "description": "Número de fragmento, empezando en 1."}},
            "required": ["numero"],
        },
    },
    {
        "name": "guardar_json",
        "description": "Valida y guarda el resultado final. Devuelve OK o la lista de errores que debes corregir.",
        "input_schema": {
            "type": "object",
            "properties": {"datos": {"type": "object", "description": "El objeto JSON con toda la información extraída."}},
            "required": ["datos"],
        },
    },
]


class Documento:
    """Guarda el documento cargado y el estado del trabajo del agente."""

    def __init__(self, ruta: Path, campos: list[str]):
        self.ruta = ruta
        self.campos = campos
        self.fragmentos = self._cargar(ruta)
        self.salida = ruta.with_suffix(".json")
        self.guardado = False

    @staticmethod
    def _cargar(ruta: Path) -> list[str]:
        extension = ruta.suffix.lower()
        if extension == ".pdf":
            from pypdf import PdfReader
            fragmentos = [pagina.extract_text() or "" for pagina in PdfReader(ruta).pages]
            if not any(f.strip() for f in fragmentos):
                raise ValueError("El PDF no tiene texto (¿es un escaneo?). Haría falta OCR.")
            return fragmentos
        if extension == ".txt":
            texto = ruta.read_text(encoding="utf-8", errors="replace")
            return [texto[i:i + TAM_FRAGMENTO] for i in range(0, len(texto), TAM_FRAGMENTO)] or [""]
        raise ValueError("Solo se admiten archivos .txt y .pdf")

    # --- Herramientas ---

    def info_documento(self) -> str:
        info = {
            "nombre": self.ruta.name,
            "tipo": self.ruta.suffix.lower().lstrip("."),
            "fragmentos": len(self.fragmentos),
            "caracteres": sum(len(f) for f in self.fragmentos),
        }
        if self.campos:
            info["campos_obligatorios"] = self.campos
        return json.dumps(info, ensure_ascii=False)

    def leer_fragmento(self, numero) -> str:
        if not isinstance(numero, int) or not 1 <= numero <= len(self.fragmentos):
            return f"Error: el número debe estar entre 1 y {len(self.fragmentos)}."
        return self.fragmentos[numero - 1]

    def guardar_json(self, datos) -> str:
        # La validación es lo que convierte un "prompt" en un agente fiable:
        # si algo falla, el modelo recibe el error y lo corrige solo.
        if not isinstance(datos, dict) or not datos:
            return "Error: 'datos' debe ser un objeto JSON con al menos un campo."
        faltan = [c for c in self.campos if c not in datos]
        if faltan:
            return (f"Error: faltan campos obligatorios en el nivel principal: {', '.join(faltan)}. "
                    "Añádelos (con null si no aparecen en el documento) y vuelve a guardar.")
        self.salida.write_text(json.dumps(datos, ensure_ascii=False, indent=2), encoding="utf-8")
        self.guardado = True
        return f"OK: guardado en {self.salida.name}. Ya has terminado."

    def ejecutar(self, nombre: str, entrada: dict) -> str:
        if nombre == "info_documento":
            return self.info_documento()
        if nombre == "leer_fragmento":
            return self.leer_fragmento(entrada.get("numero"))
        if nombre == "guardar_json":
            return self.guardar_json(entrada.get("datos"))
        return f"Error: herramienta desconocida {nombre}."


def ejecutar_agente(doc: Documento) -> None:
    cliente = anthropic.Anthropic()
    peticion = f"Convierte el documento '{doc.ruta.name}' en JSON."
    if doc.campos:
        peticion += f" Debe incluir como mínimo estos campos: {', '.join(doc.campos)}."
    mensajes = [{"role": "user", "content": peticion}]

    for paso in range(1, MAX_PASOS + 1):
        respuesta = cliente.messages.create(
            model=MODELO,
            max_tokens=8000,
            system=SISTEMA,
            tools=HERRAMIENTAS,
            messages=mensajes,
        )
        mensajes.append({"role": "assistant", "content": respuesta.content})

        if respuesta.stop_reason != "tool_use":
            break

        resultados = []
        for bloque in respuesta.content:
            if bloque.type == "tool_use":
                detalle = "" if bloque.name == "guardar_json" else json.dumps(bloque.input, ensure_ascii=False)
                salida = doc.ejecutar(bloque.name, bloque.input)
                print(f"[paso {paso}] {bloque.name} {detalle} -> {salida.splitlines()[0][:80]}")
                resultados.append({"type": "tool_result", "tool_use_id": bloque.id, "content": salida})
        mensajes.append({"role": "user", "content": resultados})

    if doc.guardado:
        print(f"\nListo. Resultado en: {doc.salida}")
    else:
        print("\nEl agente terminó sin guardar un JSON válido.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Convierte un TXT o PDF en JSON con un agente.")
    parser.add_argument("archivo", help="Ruta al archivo .txt o .pdf")
    parser.add_argument("--campos", default="", help="Campos obligatorios separados por comas (opcional)")
    args = parser.parse_args()

    ruta = Path(args.archivo).resolve()
    if not ruta.is_file():
        sys.exit(f"No encuentro el archivo {ruta}")
    campos = [c.strip() for c in args.campos.split(",") if c.strip()]

    try:
        documento = Documento(ruta, campos)
    except ValueError as e:
        sys.exit(str(e))
    ejecutar_agente(documento)

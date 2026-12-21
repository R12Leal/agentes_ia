"""
Mi primer agente: responde preguntas sobre los archivos de una carpeta.

Requisitos:
    pip install anthropic
    export ANTHROPIC_API_KEY="tu_clave"      (en Windows: set ANTHROPIC_API_KEY=tu_clave)

Uso:
    python agente.py ./mi_carpeta "¿Qué archivos hablan de facturas?"
"""
import json
import sys
from pathlib import Path

import anthropic

MODELO = "claude-sonnet-5-5"
MAX_PASOS = 10          # límite para que el agente no entre en un bucle infinito
MAX_CARACTERES = 5000   # para no mandar archivos enormes al modelo

SISTEMA = (
    "Eres un asistente que responde preguntas sobre los archivos de una carpeta. "
    "Usa las herramientas para explorar y leer los archivos que necesites. "
    "No inventes contenido: si no encuentras la respuesta, dilo. "
    "Responde en español y cita los archivos en los que te basas."
)

# 1. Las HERRAMIENTAS: el modelo decide cuál usar leyendo su descripción.
HERRAMIENTAS = [
    {
        "name": "listar_archivos",
        "description": "Devuelve la lista de archivos de la carpeta (rutas relativas) con su tamaño en bytes.",
        "input_schema": {"type": "object", "properties": {}},
    },
    {
        "name": "leer_archivo",
        "description": "Devuelve el contenido de texto de un archivo de la carpeta.",
        "input_schema": {
            "type": "object",
            "properties": {
                "ruta": {"type": "string", "description": "Ruta relativa, tal como la da listar_archivos."}
            },
            "required": ["ruta"],
        },
    },
]


# 2. El CÓDIGO que ejecuta cada herramienta (lo escribes tú, el modelo solo lo pide).
def listar_archivos(carpeta: Path) -> str:
    archivos = [
        f"{p.relative_to(carpeta)} ({p.stat().st_size} bytes)"
        for p in sorted(carpeta.rglob("*"))
        if p.is_file()
    ]
    return "\n".join(archivos) or "La carpeta está vacía."


def leer_archivo(carpeta: Path, ruta: str) -> str:
    destino = (carpeta / ruta).resolve()
    if not destino.is_relative_to(carpeta):  # seguridad: no salir de la carpeta
        return "Error: esa ruta está fuera de la carpeta permitida."
    if not destino.is_file():
        return f"Error: no existe el archivo {ruta}."
    try:
        texto = destino.read_text(encoding="utf-8", errors="replace")
    except OSError as e:
        return f"Error al leer el archivo: {e}"
    if len(texto) > MAX_CARACTERES:
        texto = texto[:MAX_CARACTERES] + "\n[...archivo recortado...]"
    return texto


def ejecutar_herramienta(carpeta: Path, nombre: str, entrada: dict) -> str:
    if nombre == "listar_archivos":
        return listar_archivos(carpeta)
    if nombre == "leer_archivo":
        return leer_archivo(carpeta, entrada.get("ruta", ""))
    return f"Error: herramienta desconocida {nombre}."


# 3. El BUCLE del agente: pensar -> usar herramienta -> ver resultado -> repetir.
def ejecutar_agente(carpeta: Path, pregunta: str) -> None:
    cliente = anthropic.Anthropic()  # lee ANTHROPIC_API_KEY del entorno
    mensajes = [{"role": "user", "content": pregunta}]

    for paso in range(1, MAX_PASOS + 1):
        respuesta = cliente.messages.create(
            model=MODELO,
            max_tokens=2000,
            system=SISTEMA,
            tools=HERRAMIENTAS,
            messages=mensajes,
        )
        # Guardamos lo que dijo el modelo para que tenga memoria de la conversación.
        mensajes.append({"role": "assistant", "content": respuesta.content})

        # Si no pide herramientas, ha terminado: mostramos su respuesta final.
        if respuesta.stop_reason != "tool_use":
            for bloque in respuesta.content:
                if bloque.type == "text":
                    print("\n" + bloque.text)
            return

        # Si pide herramientas, las ejecutamos y le devolvemos los resultados.
        resultados = []
        for bloque in respuesta.content:
            if bloque.type == "tool_use":
                print(f"[paso {paso}] {bloque.name} {json.dumps(bloque.input, ensure_ascii=False)}")
                salida = ejecutar_herramienta(carpeta, bloque.name, bloque.input)
                resultados.append(
                    {"type": "tool_result", "tool_use_id": bloque.id, "content": salida}
                )
        mensajes.append({"role": "user", "content": resultados})

    print(f"\nSe alcanzó el límite de {MAX_PASOS} pasos sin una respuesta final.")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print('Uso: python agente.py <carpeta> "<pregunta>"')
        sys.exit(1)
    carpeta = Path(sys.argv[1]).resolve()
    if not carpeta.is_dir():
        print(f"No encuentro la carpeta {carpeta}")
        sys.exit(1)
    ejecutar_agente(carpeta, sys.argv[2])

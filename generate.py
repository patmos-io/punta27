#!/usr/bin/env python3
"""Genera site/events.json a partir de datos-publicos.json (solo stdlib)."""

import json
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
INPUT = ROOT / "datos-publicos.json"
OUTPUT = ROOT / "site" / "events.json"

CAMPOS = [
    "id",
    "numero",
    "nombre",
    "organizador",
    "fecha",
    "fecha_fin",
    "hora_inicio",
    "hora_fin",
    "lugar",
    "zona",
    "latitud",
    "longitud",
    "costo",
    "acceso",
    "url_inscripcion",
    "url_fuente",
    "descripcion",
    "image",
]
OBLIGATORIOS = ("id", "numero", "nombre", "fecha")
BANDERAS_PRIVADAS = (
    "privado_o_restringido",
    "requiere_ok_para_publicar",
    "solo_con_invitacion",
)
CAMPOS_URL = ("url_inscripcion", "url_fuente")
CAMPOS_TEXTO = (
    "nombre",
    "organizador",
    "lugar",
    "zona",
    "costo",
    "acceso",
    "descripcion",
)
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
HORA_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def falla(mensaje):
    sys.exit(f"Error: {mensaje}")


def validar_fecha(valor, campo, ident):
    if not isinstance(valor, str):
        falla(f"{ident}: {campo} debe ser texto YYYY-MM-DD")
    try:
        date.fromisoformat(valor)
    except ValueError:
        falla(f"{ident}: {campo} inválida ({valor!r})")
    if len(valor) != 10:
        falla(f"{ident}: {campo} debe tener formato YYYY-MM-DD")


def validar_url(valor, campo, ident):
    if valor is None:
        return
    if not isinstance(valor, str) or not valor.strip():
        falla(f"{ident}: {campo} debe ser una URL http(s) o null")
    partes = urlparse(valor)
    if partes.scheme not in ("http", "https") or not partes.netloc:
        falla(f"{ident}: {campo} no es una URL http(s) válida ({valor!r})")


def limpiar_texto(valor):
    if not isinstance(valor, str):
        return valor
    return EMAIL_RE.sub("", valor).strip()


def leer_eventos():
    try:
        with INPUT.open(encoding="utf-8") as fh:
            datos = json.load(fh)
    except FileNotFoundError:
        falla(f"no existe {INPUT}")
    except json.JSONDecodeError as exc:
        falla(f"{INPUT} no es JSON válido: {exc}")
    if not isinstance(datos, list):
        falla(f"{INPUT} debe contener un array de eventos")
    return datos


def normalizar(datos):
    eventos = []
    ids = set()
    numeros = set()
    for indice, raw in enumerate(datos):
        if not isinstance(raw, dict):
            falla(f"evento #{indice + 1}: debe ser un objeto")

        if any(raw.get(bandera) for bandera in BANDERAS_PRIVADAS):
            continue

        ident = raw.get("id", f"evento #{indice + 1}")
        desconocidos = set(raw) - set(CAMPOS) - set(BANDERAS_PRIVADAS)
        if desconocidos:
            falla(f"{ident}: campos desconocidos: {', '.join(sorted(desconocidos))}")

        for campo in OBLIGATORIOS:
            if campo not in raw or raw[campo] is None:
                falla(f"{ident}: falta el campo obligatorio {campo}")

        ident = raw["id"]
        if not isinstance(ident, str) or not ident.strip():
            falla(f"{ident!r}: id debe ser texto no vacío")
        if ident in ids:
            falla(f"id duplicado: {ident}")
        ids.add(ident)

        numero = raw["numero"]
        if isinstance(numero, bool) or not isinstance(numero, int):
            falla(f"{ident}: numero debe ser un entero")
        if numero in numeros:
            falla(f"numero duplicado: {numero}")
        numeros.add(numero)

        if not isinstance(raw["nombre"], str) or not raw["nombre"].strip():
            falla(f"{ident}: nombre debe ser texto no vacío")
        validar_fecha(raw["fecha"], "fecha", ident)
        if raw.get("fecha_fin") is not None:
            validar_fecha(raw["fecha_fin"], "fecha_fin", ident)

        for campo in ("hora_inicio", "hora_fin"):
            valor = raw.get(campo)
            if valor is not None and (
                not isinstance(valor, str) or not HORA_RE.match(valor)
            ):
                falla(f"{ident}: {campo} debe ser HH:MM o null")

        for campo in CAMPOS_URL:
            validar_url(raw.get(campo), campo, ident)

        imagen = raw.get("image")
        if not (isinstance(imagen, str) and re.fullmatch(r"covers/[A-Za-z0-9_-]+\.(webp|png|jpg)", imagen)):
            validar_url(imagen, "image", ident)

        for campo in ("latitud", "longitud"):
            valor = raw.get(campo)
            if valor is not None and (
                isinstance(valor, bool) or not isinstance(valor, (int, float))
            ):
                falla(f"{ident}: {campo} debe ser número o null")

        evento = {}
        for campo in CAMPOS:
            valor = raw.get(campo)
            if campo in CAMPOS_TEXTO:
                valor = limpiar_texto(valor)
            evento[campo] = valor
        eventos.append(evento)

    eventos.sort(key=lambda e: (e["fecha"], e["hora_inicio"] or "", e["numero"]))
    return eventos


def main():
    eventos = normalizar(leer_eventos())
    salida = {"total": len(eventos), "eventos": eventos}
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open("w", encoding="utf-8") as fh:
        json.dump(salida, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    print(f"{OUTPUT.relative_to(ROOT)}: {len(eventos)} eventos")


if __name__ == "__main__":
    main()

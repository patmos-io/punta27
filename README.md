# Punta Tech Week 2027 en un mapa

Mapa interactivo comunitario **no oficial** de los eventos públicos de Punta Tech Week 2027 (7–12 de enero, Punta del Este y La Barra).

Sitio: https://punta27.patmos.io

## Cómo agregar o corregir un evento

1. Editá `datos-publicos.json` (un array de eventos).
2. Agregá o corregí el evento usando los 17 campos de la tabla. Si un dato no lo conocés, usá `null`.
3. Generá el JSON del sitio y verificá localmente:

```bash
python3 generate.py
python3 -m http.server 8000 --directory site
```

4. Abrí http://localhost:8000 para probar el sitio.
5. Hacé el cambio en una rama y abrí un PR en https://github.com/patmos-io/punta27 (incluí `site/events.json` actualizado).

Solo se publican eventos públicos con un link público de Luma o de inscripción. No agregues eventos privados, restringidos ni solo por invitación, ni datos personales.

## Campos

| Campo | Descripción |
| --- | --- |
| `id` | Identificador único, ej. `pt27-nombre-evento` |
| `numero` | Entero único; usá el siguiente al mayor |
| `nombre` | Nombre del evento |
| `organizador` | Organizador(es) |
| `fecha` | Fecha de inicio, `YYYY-MM-DD` |
| `fecha_fin` | Fecha de fin, `YYYY-MM-DD` |
| `hora_inicio` | Hora de inicio `HH:MM` (hora de Uruguay) |
| `hora_fin` | Hora de fin `HH:MM` (hora de Uruguay) |
| `lugar` | Lugar del evento |
| `zona` | Zona (ej. Península, La Barra) |
| `latitud` | Latitud en números, o `null` |
| `longitud` | Longitud en números, o `null` |
| `costo` | Costo o condición de pago |
| `acceso` | Tipo de acceso (abierto, con inscripción, etc.) |
| `url_inscripcion` | URL `http(s)` de inscripción o Luma, o `null` |
| `url_fuente` | URL `http(s)` de la fuente, o `null` |
| `descripcion` | Descripción del evento |
| `image` | URL https de la portada del evento, o null. Solo se muestra en el detalle |

## Casas

`site/houses.json` contiene las casas anunciadas públicamente durante Punta Tech Week. Usá solo la zona o el barrio, nunca direcciones privadas. Los logos van en `site/houses/`, optimizados a unos 96 px.

`image` también admite una ruta local como `covers/evento.webp`. Para reducir el peso de una portada de Luma, insertá `/cdn-cgi/image/format=webp,fit=scale-down,quality=75,width=600` después de `https://images.lumacdn.com`.

## Compilar los archivos del sitio

El sitio sirve `site/app.min.js` y `site/styles.min.css`. Si editás `site/app.js` o `site/styles.css`, regeneralos e incluilos en el PR:

```bash
npm install --no-save esbuild
node scripts/build.cjs
```

El script reutiliza las fuentes y el mapa ya compilados. `node scripts/build.cjs --all` también regenera las fuentes (requiere fontTools y Brotli para Python) y MapLibre.

## Licencia

MIT.

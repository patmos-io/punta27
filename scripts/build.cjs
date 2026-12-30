#!/usr/bin/env node
'use strict';

// Build portable para el repo público (scripts/build.cjs -> ../site).
// Por defecto solo regenera app.min.js, styles.min.css y los ?v= de index.html,
// reutilizando las fuentes ya construidas y los vendor minificados existentes.
// Con --all también reconstruye fuentes (requiere python3 + fontTools) y vendor.
//
// Uso:
//   node scripts/build.cjs
//   node scripts/build.cjs --all
//   ESBUILD_PATH=/ruta/a/node_modules/esbuild node scripts/build.cjs

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SITE = path.resolve(__dirname, '../site');
const REBUILD_ALL = process.argv.includes('--all');

const MAPLIBRE_LICENSE = `/**
 * MapLibre GL JS
 * @license 3-Clause BSD. Full text of license: https://github.com/maplibre/maplibre-gl-js/blob/v4.7.1/LICENSE.txt
 */`;

function loadEsbuild() {
  const candidates = [process.env.ESBUILD_PATH, 'esbuild'].filter(Boolean);
  let lastErr = null;
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    'No se pudo cargar esbuild. Instalá esbuild (npm i -D esbuild) o definí ESBUILD_PATH.\n' +
    (lastErr ? lastErr.message : '')
  );
}

const esbuild = loadEsbuild();

function read(name) {
  return fs.readFileSync(path.join(SITE, name), 'utf8');
}

function write(name, content) {
  fs.writeFileSync(path.join(SITE, name), content);
  return content;
}

function exists(name) {
  return fs.existsSync(path.join(SITE, name));
}

function hashOf(content) {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 10);
}

function hashOfFile(name) {
  return hashOf(fs.readFileSync(path.join(SITE, name)));
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    env: Object.assign({}, process.env, { PYTHONHASHSEED: '0' })
  });
  if (res.status !== 0) {
    process.stderr.write(res.stdout || '');
    process.stderr.write(res.stderr || '');
    throw new Error(`${cmd} failed with exit code ${res.status}`);
  }
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
}

// 1. Fuentes: subset Latin (ASCII + Latin-1 + puntuación + flechas) y WOFF2.
function buildFonts() {
  const py = `
import os, sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.subset import Subsetter, Options

site = sys.argv[1]
fonts = os.path.join(site, 'fonts')

LATIN = (list(range(0x20, 0x7F)) + list(range(0xA0, 0x100)) +
         list(range(0x2000, 0x2070)) + [0x20AC] + list(range(0x2190, 0x21A0)))

def subset(src, dst, unicodes, instance=None):
    f = TTFont(os.path.join(fonts, src), recalcTimestamp=False)
    if instance:
        f = instantiateVariableFont(f, instance, inplace=True, optimize=True)
    opt = Options()
    opt.layout_features = ['*']
    opt.name_IDs = ['*']
    opt.name_legacy = True
    opt.name_languages = ['*']
    opt.notdef_outline = True
    opt.recalc_bounds = True
    sub = Subsetter(options=opt)
    sub.populate(unicodes=unicodes)
    sub.subset(f)
    f.flavor = 'woff2'
    f.save(os.path.join(fonts, dst))
    print('font', dst, os.path.getsize(os.path.join(fonts, dst)), 'bytes')

subset('Geist-VariableFont_wght.ttf', 'Geist-latin.woff2', LATIN)
subset('GeistMono-var.woff2', 'GeistMono-latin.woff2', LATIN)
subset('Archivo-var.woff2', 'Archivo-latin.woff2', LATIN)
# .topbar-title usa Archivo Header con font-stretch 100% y font-weight 800.
subset('Archivo-header.woff2', 'Archivo-header-title.woff2',
       sorted(set(map(ord, 'Punta Tech Week'))), instance={'wght': 800, 'wdth': 100})
`;
  run('python3', ['-c', py, SITE]);
}

// 2. Vendor: minificar JS y CSS preservando el banner de licencia.
function buildVendor() {
  const jsSrc = read('vendor/maplibre-gl.js');
  const jsOut = esbuild.transformSync(jsSrc, {
    loader: 'js',
    minify: true,
    target: 'es2020',
    legalComments: 'none',
    banner: MAPLIBRE_LICENSE
  }).code;
  write('vendor/maplibre-gl.min.js', jsOut);

  const cssSrc = read('vendor/maplibre-gl.css');
  const cssBanner = (cssSrc.match(/^\s*\/\*[\s\S]*?\*\//) || [''])[0];
  const cssOut = (cssBanner ? cssBanner + '\n' : '') + esbuild.transformSync(cssSrc, {
    loader: 'css',
    minify: true,
    legalComments: 'none'
  }).code;
  write('vendor/maplibre-gl.min.css', cssOut);

  console.log('vendor js', jsSrc.length, '->', jsOut.length, 'bytes');
  console.log('vendor css', cssSrc.length, '->', cssOut.length, 'bytes');
}

// 3. First-party: styles.css -> styles.min.css con URLs de fuentes versionadas.
function buildStyles(fontHashes) {
  let css = read('styles.css');
  css = css.replace(/url\((['"]?)(fonts\/[^'")\s?]+)(?:\?v=[A-Za-z0-9]+)?\1\)/g, (m, q, rel) => {
    const file = rel.replace(/^fonts\//, '');
    const h = fontHashes[file];
    if (!h) throw new Error('Missing font hash for ' + rel + ' (¿falta --all?)');
    return `url(${q}${rel}?v=${h}${q})`;
  });
  const out = esbuild.transformSync(css, {
    loader: 'css',
    minify: true,
    target: 'es2018',
    legalComments: 'none'
  }).code;
  write('styles.min.css', out);
  console.log('styles', css.length, '->', out.length, 'bytes');
}

// 4. app.js -> app.min.js con URLs versionadas de mapa, eventos y casas.
function buildApp(mapJsHash, mapCssHash, eventsHash, housesHash) {
  let js = read('app.js');
  js = js.replace(/'vendor\/maplibre-gl\.min\.js'/g, `'vendor/maplibre-gl.min.js?v=${mapJsHash}'`);
  js = js.replace(/'vendor\/maplibre-gl\.min\.css'/g, `'vendor/maplibre-gl.min.css?v=${mapCssHash}'`);
  js = js.replace(/'events\.json'/g, `'events.json?v=${eventsHash}'`);
  js = js.replace(/'houses\.json'/g, `'houses.json?v=${housesHash}'`);
  const out = esbuild.transformSync(js, {
    loader: 'js',
    minify: true,
    target: 'es2018',
    legalComments: 'none'
  }).code;
  write('app.min.js', out);
  console.log('app', js.length, '->', out.length, 'bytes');
}

// 5. index.html: actualizar versiones de assets referenciados.
function versionRef(html, ref, hash) {
  if (!hash) return html;
  const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escaped + '(?:\\?v=[A-Za-z0-9]+)?', 'g');
  return html.replace(re, `${ref}?v=${hash}`);
}

function buildHtml(hashes) {
  let html = read('index.html');
  html = versionRef(html, 'styles.min.css', hashes.styles);
  html = versionRef(html, 'app.min.js', hashes.app);
  html = versionRef(html, 'events.json', hashes.events);
  html = versionRef(html, 'fonts/Geist-latin.woff2', hashes.fonts['Geist-latin.woff2']);
  html = versionRef(html, 'patmos-logo.svg', hashes.logo);
  write('index.html', html);
}

function requireFile(name, hint) {
  if (!exists(name)) throw new Error(`Falta ${name} en ${SITE}. ${hint}`);
}

(function main() {
  if (REBUILD_ALL) {
    buildFonts();
    buildVendor();
  } else {
    requireFile('vendor/maplibre-gl.min.js', 'Corré con --all para reconstruir vendor.');
    requireFile('vendor/maplibre-gl.min.css', 'Corré con --all para reconstruir vendor.');
  }

  const fontHashes = {
    'Geist-latin.woff2': hashOfFile('fonts/Geist-latin.woff2'),
    'GeistMono-latin.woff2': hashOfFile('fonts/GeistMono-latin.woff2'),
    'Archivo-latin.woff2': hashOfFile('fonts/Archivo-latin.woff2'),
    'Archivo-header-title.woff2': hashOfFile('fonts/Archivo-header-title.woff2')
  };
  buildStyles(fontHashes);

  const hashes = {
    mapJs: hashOfFile('vendor/maplibre-gl.min.js'),
    mapCss: hashOfFile('vendor/maplibre-gl.min.css'),
    events: hashOfFile('events.json'),
    houses: exists('houses.json') ? hashOfFile('houses.json') : '',
    styles: hashOfFile('styles.min.css'),
    logo: exists('patmos-logo.svg') ? hashOfFile('patmos-logo.svg') : '',
    fonts: fontHashes
  };
  buildApp(hashes.mapJs, hashes.mapCss, hashes.events, hashes.houses);
  hashes.app = hashOfFile('app.min.js');
  buildHtml(hashes);
  console.log('built', JSON.stringify(hashes, null, 2));
})();

(function () {
  'use strict';

  // Rutas de assets; el build reemplaza estos literales por versiones con hash.
  var MAP_JS_URL = 'vendor/maplibre-gl.min.js';
  var MAP_CSS_URL = 'vendor/maplibre-gl.min.css';
  var EVENTS_URL = 'events.json';
  var HOUSES_URL = 'houses.json';

  // Arrancamos el fetch de eventos apenas se ejecuta el script (defer),
  // sin esperar a fuentes ni a que se inicialice el mapa.
  var eventsPromise = null;
  try { eventsPromise = fetch(EVENTS_URL, { cache: 'no-cache' }); } catch (err) { eventsPromise = null; }

  var DAYS = [
    { fecha: '2027-01-07', short: 'Jue 7', long: 'Jueves 7 de enero' },
    { fecha: '2027-01-08', short: 'Vie 8', long: 'Viernes 8 de enero' },
    { fecha: '2027-01-09', short: 'Sáb 9', long: 'Sábado 9 de enero' },
    { fecha: '2027-01-10', short: 'Dom 10', long: 'Domingo 10 de enero' },
    { fecha: '2027-01-11', short: 'Lun 11', long: 'Lunes 11 de enero' },
    { fecha: '2027-01-12', short: 'Mar 12', long: 'Martes 12 de enero' },
    { fecha: '2027-01-13', short: 'Mié 13', long: 'Miércoles 13 de enero' }
  ];
  var DAY_BY_DATE = new Map(DAYS.map(function (d) { return [d.fecha, d]; }));
  var CLUSTER_PX = 44;
  var LS_KEY = 'pt27-agenda-v1';
  var TZ_OFFSET_MS = 3 * 60 * 60 * 1000; // Uruguay, UTC-3 todo el año
  var UY_NOTE = 'Hora de Uruguay (UTC-3)';

  // Iconos estáticos (nunca contienen datos de eventos).
  var ICON_PLUS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
  var ICON_CHECK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.4 8.4 2.9 2.9 6.3-6.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var ICON_MINUS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8h9.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 3.5 9 9m0-9-9 9" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
  var ICON_ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12 12 4M6 4h6v6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // La Mano (Los Dedos) en Playa Brava, dibujo de línea 1.5px tinta, 24px, sin relleno.
  var MANO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3.5 21c1.8-2.1 4-3 8.5-3s6.7.9 8.5 3"/>' +
    '<path d="M6.4 18V7.6a1.2 1.2 0 0 1 2.4 0V15"/>' +
    '<path d="M8.8 15V5.2a1.2 1.2 0 0 1 2.4 0V14"/>' +
    '<path d="M11.2 14V5.8a1.2 1.2 0 0 1 2.4 0V15"/>' +
    '<path d="M13.6 15V7.2a1.2 1.2 0 0 1 2.4 0V16.5"/>' +
    '<path d="M16 16.5v-4.2a1.2 1.2 0 0 1 2.4 0V18"/>' +
    '</svg>';

  var state = {
    events: [],
    byId: new Map(),
    day: 'all',
    tab: 'schedule',
    agenda: [],
    shared: null,
    detail: null,
    selectedId: null,
    sheet: 'peek',
    map: null,
    mapW: 0,
    mapH: 0,
    markers: [],
    clusters: [],
    markerByEvent: new Map(),
    markerByKey: new Map(),
    markerByHouse: new Map(),
    houses: [],
    housesLoaded: false,
    housesFailed: false,
    housesPromise: null,
    toastTimer: null
  };
  var lastMobile = null;
  var sheetTouched = false;
  var mapLoadStarted = false;
  var mapLoadPromise = null;
  var resizeQueued = false;
  var lastLayoutKey = '';

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // ---------- Utilidades DOM ----------

  function h(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  // ---------- Fechas y horas (hora local de Uruguay, UTC-3) ----------

  function parseDateParts(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
    if (!m) return null;
    return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  }

  function addDaysISO(dateStr, n) {
    var p = parseDateParts(dateStr);
    if (!p) return dateStr;
    var dt = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  function dayDiff(a, b) {
    var pa = parseDateParts(a);
    var pb = parseDateParts(b);
    if (!pa || !pb) return 0;
    return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
  }

  function weekdayLong(dateStr) {
    var p = parseDateParts(dateStr);
    if (!p) return dateStr || 'Fecha a confirmar';
    var dt = new Date(Date.UTC(p.y, p.m - 1, p.d));
    var names = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    var months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    return names[dt.getUTCDay()] + ' ' + p.d + ' de ' + months[p.m - 1];
  }

  function weekdayLower(dateStr) {
    var long = weekdayLong(dateStr);
    return long.split(' ')[0].toLowerCase();
  }

  function dayNumber(dateStr) {
    var p = parseDateParts(dateStr);
    return p ? p.d : '';
  }

  function dayInfo(dateStr) {
    return DAY_BY_DATE.get(dateStr) || {
      fecha: dateStr,
      short: dateStr || '—',
      long: weekdayLong(dateStr)
    };
  }

  // Convierte una fecha/hora local de Uruguay (UTC-3) al instante UTC en milisegundos.
  function timeToMs(dateStr, timeStr) {
    var p = parseDateParts(dateStr);
    var m = /^(\d{1,2}):(\d{2})$/.exec(timeStr || '');
    if (!p || !m) return null;
    return Date.UTC(p.y, p.m - 1, p.d, Number(m[1]), Number(m[2])) + TZ_OFFSET_MS;
  }

  function effectiveEndDate(e) {
    if (!e.fecha) return e.fecha;
    if (e.fecha_fin && e.fecha_fin > e.fecha) return e.fecha_fin;
    if (e.hora_inicio && e.hora_fin && e.hora_fin <= e.hora_inicio) return addDaysISO(e.fecha, 1);
    return e.fecha;
  }

  function eventStartEnd(e) {
    var start = timeToMs(e.fecha, e.hora_inicio);
    if (start === null) return null;
    if (!e.hora_fin) return { start: start, end: null };
    var endDate = effectiveEndDate(e);
    var end = timeToMs(endDate, e.hora_fin);
    if (end === null) return { start: start, end: null };
    if (end <= start) end = timeToMs(addDaysISO(endDate, 1), e.hora_fin);
    if (end === null || end <= start) return { start: start, end: null };
    return { start: start, end: end };
  }

  function fmtRange(e) {
    var s = e.hora_inicio;
    var f = e.hora_fin;
    if (s && f) {
      var ed = effectiveEndDate(e);
      var diff = ed && e.fecha ? dayDiff(e.fecha, ed) : 0;
      return s + '–' + f + (diff > 0 ? ' (+' + diff + ')' : '');
    }
    if (s) return s + ' a confirmar';
    if (f) return 'hasta ' + f;
    return 'Horario a confirmar';
  }

  function fmtWhenLong(e) {
    var base = e.fecha ? weekdayLong(e.fecha) : 'Fecha a confirmar';
    if (e.hora_inicio && e.hora_fin) {
      var ed = effectiveEndDate(e);
      var diff = ed && e.fecha ? dayDiff(e.fecha, ed) : 0;
      if (diff > 0) return base + ' · ' + e.hora_inicio + ' a ' + e.hora_fin + ' (termina el ' + weekdayLong(ed).toLowerCase() + ')';
      return base + ' · ' + e.hora_inicio + ' a ' + e.hora_fin;
    }
    if (e.hora_inicio) return base + ' · desde las ' + e.hora_inicio + ' (hora de fin a confirmar)';
    return base + ' · horario a confirmar';
  }

  // ---------- Acceso, URLs, coordenadas ----------

  function classifyAccess(e) {
    var a = (e.acceso || '').toLowerCase().trim();
    var c = (e.costo || '').toLowerCase().trim();
    if (!a) return { tone: 'desconocido', label: 'Acceso a confirmar', detail: null };
    if (/agotado|lista de espera|waitlist|sold\s*out/.test(a)) {
      return { tone: 'espera', label: 'Lista de espera', detail: e.acceso };
    }
    if (/sin confirmar|a confirmar|por confirmar/.test(a) && !/aprobaci|compra|pago|abiert/.test(a)) {
      return { tone: 'desconocido', label: 'Acceso a confirmar', detail: e.acceso };
    }
    var paidByText = /compra de entrada|preventa|ticket|arancel|\bpago\b/.test(a);
    var paidByCost = !/^gratis/.test(c) && /^(usd|ars|uyu|\$)/.test(c);
    if (paidByText || paidByCost) return { tone: 'pago', label: 'Pago', detail: e.acceso };
    if (/aprobaci|invitaci|revisi|selecci/.test(a)) {
      return { tone: 'aprobacion', label: 'Requiere aprobación', detail: e.acceso };
    }
    if (/abiert|libre|inscripci|rsvp|cupo/.test(a)) {
      return { tone: 'libre', label: /^gratis/.test(c) ? 'Gratis / libre' : 'Acceso libre', detail: e.acceso };
    }
    return { tone: 'desconocido', label: 'Acceso a confirmar', detail: e.acceso };
  }

  function safeUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      var u = new URL(value.trim());
      return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : null;
    } catch (err) {
      return null;
    }
  }

  function safeImageSrc(value) {
    if (typeof value !== 'string') return null;
    var v = value.trim();
    if (!v) return null;
    if (/^https:\/\//i.test(v)) {
      var u = safeUrl(v);
      return u && /^https:/i.test(u) ? u : null;
    }
    // Ruta local relativa (p. ej. covers/pt27-02.webp): sin esquema, sin absolutas ni "..".
    if (/^(?:\.\/)?[A-Za-z0-9_-][A-Za-z0-9._\/-]*$/.test(v) && v.indexOf('..') === -1 && v.indexOf('//') === -1) return v;
    return null;
  }

  function hasCoords(e) {
    return typeof e.latitud === 'number' && typeof e.longitud === 'number' &&
      isFinite(e.latitud) && isFinite(e.longitud);
  }

  function byChrono(a, b) {
    var fa = a.fecha || '9999-99-99';
    var fb = b.fecha || '9999-99-99';
    if (fa !== fb) return fa < fb ? -1 : 1;
    var ta = a.hora_inicio || '99:99';
    var tb = b.hora_inicio || '99:99';
    if (ta !== tb) return ta < tb ? -1 : 1;
    return (a.numero || 0) - (b.numero || 0);
  }

  function filteredEvents() {
    if (state.day === 'houses') return [];
    if (state.day === 'all') return state.events.slice();
    return state.events.filter(function (e) { return e.fecha === state.day; });
  }

  // ---------- Casas (carga diferida, después de crear el mapa) ----------

  function loadHouses() {
    if (state.housesPromise) return state.housesPromise;
    var req;
    try { req = fetch(HOUSES_URL, { cache: 'no-cache' }); } catch (err) { req = null; }
    if (!req) {
      state.housesFailed = true;
      state.housesLoaded = true;
      afterHousesChange();
      return Promise.resolve();
    }
    state.housesPromise = Promise.resolve(req).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (data) {
      var raw = Array.isArray(data) ? data : [];
      state.houses = raw.filter(function (c) {
        return c && typeof c.id === 'string' && typeof c.nombre === 'string' && hasCoords(c);
      }).map(function (c) {
        return {
          id: c.id,
          nombre: c.nombre,
          empresa: typeof c.empresa === 'string' ? c.empresa : '',
          x: typeof c.x === 'string' ? c.x : '',
          zona: typeof c.zona === 'string' ? c.zona : '',
          latitud: c.latitud,
          longitud: c.longitud,
          fechas: typeof c.fechas === 'string' ? c.fechas : '',
          acceso: typeof c.acceso === 'string' ? c.acceso : '',
          logo: safeImageSrc(c.logo),
          url_x: safeUrl(c.url_x),
          url_inscripcion: safeUrl(c.url_inscripcion)
        };
      });
      state.housesLoaded = true;
      afterHousesChange();
    }).catch(function () {
      state.houses = [];
      state.housesFailed = true;
      state.housesLoaded = true;
      afterHousesChange();
    });
    return state.housesPromise;
  }

  function afterHousesChange() {
    if (state.day === 'houses') {
      renderChips();
      renderSchedule();
      updateSummary();
      renderMarkers();
      fitToHouses(true);
    } else {
      renderMarkers();
    }
  }

  function dayCount(date) {
    return state.events.filter(function (e) { return e.fecha === date; }).length;
  }

  // ---------- Agenda (localStorage + link compartido) ----------

  function currentAgenda() {
    return state.shared !== null ? state.shared : state.agenda;
  }

  function isInAgenda(id) {
    return currentAgenda().indexOf(id) !== -1;
  }

  function loadLocalAgenda() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      var out = [];
      arr.forEach(function (id) {
        if (typeof id === 'string' && state.byId.has(id) && out.indexOf(id) === -1) out.push(id);
      });
      return out;
    } catch (err) {
      return [];
    }
  }

  function saveLocalAgenda() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state.agenda));
    } catch (err) { /* almacenamiento no disponible */ }
  }

  function readSharedParam() {
    try {
      var u = new URL(window.location.href);
      if (!u.searchParams.has('agenda')) return null;
      var raw = u.searchParams.get('agenda') || '';
      var out = [];
      raw.split(',').forEach(function (s) {
        var id = s.trim();
        if (id && state.byId.has(id) && out.indexOf(id) === -1) out.push(id);
      });
      return out;
    } catch (err) {
      return null;
    }
  }

  function stripAgendaParam() {
    try {
      var u = new URL(window.location.href);
      if (u.searchParams.has('agenda')) {
        u.searchParams.delete('agenda');
        window.history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
      }
    } catch (err) { /* sin History API */ }
  }

  function toggleAgenda(id) {
    if (!state.byId.has(id)) return;
    if (isInAgenda(id)) removeFromAgenda(id);
    else addToAgenda(id);
  }

  function addToAgenda(id) {
    var list = currentAgenda();
    if (list.indexOf(id) !== -1) return;
    list.push(id);
    if (state.shared === null) saveLocalAgenda();
    syncAgendaUI();
    toast('Sumado a tu agenda');
  }

  function removeFromAgenda(id) {
    var list = currentAgenda();
    var i = list.indexOf(id);
    if (i === -1) return;
    list.splice(i, 1);
    if (state.shared === null) saveLocalAgenda();
    syncAgendaUI();
    toast('Quitado de tu agenda');
  }

  function syncAddBtn(b) {
    var id = b.dataset.addId;
    var e = state.byId.get(id);
    var added = isInAgenda(id);
    b.classList.toggle('is-added', added);
    b.setAttribute('aria-pressed', added ? 'true' : 'false');
    b.setAttribute('aria-label', (added ? 'Quitar ' : 'Agregar ') + (e ? e.nombre : 'evento') + (added ? ' de mi agenda' : ' a mi agenda'));
    b.innerHTML = added ? ICON_CHECK : ICON_PLUS; // SVG estático
  }

  function makeAddBtn(e, mode) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'add-btn' + (mode === 'remove' ? ' is-added' : '');
    if (mode === 'remove') {
      b.dataset.removeId = e.id;
      b.innerHTML = ICON_MINUS; // SVG estático
      b.setAttribute('aria-label', 'Quitar ' + e.nombre + ' de mi agenda');
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        removeFromAgenda(e.id);
      });
    } else {
      b.dataset.addId = e.id;
      syncAddBtn(b);
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        toggleAgenda(e.id);
      });
    }
    return b;
  }

  function syncAgendaUI() {
    var n = currentAgenda().length;
    var count = document.getElementById('agendaCount');
    if (count) count.textContent = String(n);
    var buttons = document.querySelectorAll('.add-btn[data-add-id]');
    Array.prototype.forEach.call(buttons, syncAddBtn);
    var label = document.getElementById('detailAgendaLabel');
    if (label && state.detail && state.detail.type === 'event') {
      label.textContent = isInAgenda(state.detail.id) ? 'Quitar de mi agenda' : 'Agregar a mi agenda';
    }
    updateSummary();
    if (state.tab === 'agenda') renderAgenda();
  }

  function sortedAgendaEvents() {
    return currentAgenda()
      .map(function (id) { return state.byId.get(id); })
      .filter(Boolean)
      .sort(byChrono);
  }

  function computeConflicts(list) {
    var items = list.map(function (e) { return { e: e, se: eventStartEnd(e) }; })
      .filter(function (x) { return x.se && x.se.end !== null; });
    var conflicts = [];
    for (var i = 0; i < items.length; i++) {
      for (var j = i + 1; j < items.length; j++) {
        var A = items[i].se;
        var B = items[j].se;
        // Extremo igual (uno termina cuando arranca el otro) NO es conflicto.
        if (A.start < B.end && B.start < A.end) conflicts.push([items[i].e, items[j].e]);
      }
    }
    return conflicts;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) { /* probamos el fallback */ }
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  async function shareAgenda() {
    var ids = currentAgenda();
    if (!ids.length) {
      toast('Sumá eventos a tu agenda para compartirla');
      return;
    }
    var url;
    try {
      var u = new URL(window.location.href);
      u.search = 'agenda=' + ids.map(encodeURIComponent).join(',');
      u.hash = '';
      url = u.toString();
    } catch (err) {
      toast('No se pudo armar el link');
      return;
    }
    var ok = await copyText(url);
    if (ok) {
      toast('Link de tu agenda copiado');
      return;
    }
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Punta Tech Week 2027 · Mi agenda', url: url });
        return;
      }
    } catch (err) { /* cancelado o sin share */ }
    toast('No se pudo copiar el link');
  }

  // ---------- .ics ----------

  function icsEscape(value) {
    return String(value || '')
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,');
  }

  function icsFold(line) {
    var out = '';
    var s = String(line);
    var bytes = 0;
    var chunk = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      var len = ch.charCodeAt(0) > 127 ? 2 : 1;
      if (bytes + len > 73) {
        out += chunk + '\r\n ';
        bytes = 1;
        chunk = '';
      }
      chunk += ch;
      bytes += len;
    }
    return out + chunk;
  }

  function icsDateUtc(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) +
      'T' + pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + pad2(d.getUTCSeconds()) + 'Z';
  }

  function buildIcs(events) {
    var stamp = icsDateUtc(Date.now());
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Patmos//Punta Tech Week 2027//ES',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Punta Tech Week 2027 · Mi agenda',
      'X-WR-TIMEZONE:America/Montevideo'
    ];
    events.forEach(function (e) {
      var se = eventStartEnd(e);
      if (!se) return;
      var reg = safeUrl(e.url_inscripcion);
      var info = safeUrl(e.url_fuente);
      var link = reg || info || '';
      var acc = classifyAccess(e);
      var accText = acc.label + (acc.detail && acc.detail.toLowerCase().trim() !== acc.label.toLowerCase() ? ' · ' + acc.detail : '');
      var desc = [
        'Horario: ' + fmtWhenLong(e) + ' (hora de Uruguay, UTC-3)'
      ];
      if (e.zona) desc.push('Zona: ' + e.zona);
      desc.push('Organiza: ' + (e.organizador || 'a confirmar'));
      desc.push('Acceso: ' + accText);
      desc.push('Costo: ' + (e.costo || 'Precio a confirmar'));
      if (reg) desc.push('Inscripción: ' + reg);
      if (info && info !== reg) desc.push('Más información: ' + info);
      if (e.descripcion) {
        desc.push('');
        desc.push(e.descripcion);
      }
      var location = [e.lugar, e.zona].filter(Boolean).join(', ');

      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + e.id + '@punta27.patmos.io');
      lines.push('DTSTAMP:' + stamp);
      lines.push('DTSTART:' + icsDateUtc(se.start));
      if (se.end) lines.push('DTEND:' + icsDateUtc(se.end));
      lines.push('SUMMARY:' + icsEscape(e.nombre));
      if (location) lines.push('LOCATION:' + icsEscape(location));
      if (link) lines.push('URL:' + link.replace(/[\r\n]/g, ''));
      lines.push('DESCRIPTION:' + icsEscape(desc.join('\n')));
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }

  function exportIcs() {
    var list = sortedAgendaEvents();
    if (!list.length) {
      toast('Sumá eventos a tu agenda para exportarla');
      return;
    }
    var ics = buildIcs(list);
    try {
      var blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'punta-tech-week-2027-agenda.ics';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      toast('Calendario .ics descargado');
    } catch (err) {
      toast('No se pudo generar el archivo .ics');
    }
  }

  // ---------- Toast ----------

  function toast(message) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = message;
    t.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { t.classList.remove('is-visible'); }, 2400);
  }

  // ---------- Layout: mobile bottom sheet / desktop sidebar ----------

  function isMobile() {
    return window.matchMedia('(max-width: 899px)').matches;
  }

  function topChromeHeight() {
    if (!isMobile()) return 0;
    var t = document.getElementById('topbar');
    var c = document.getElementById('chipsBar');
    return Math.ceil((t ? t.getBoundingClientRect().height : 0) + (c ? c.getBoundingClientRect().height : 0));
  }

  function panelWidth() {
    var p = document.getElementById('panel');
    return p ? Math.round(p.getBoundingClientRect().width) : 400;
  }

  function peekHeight() {
    if (!isMobile()) return 0;
    var head = document.getElementById('sheetHead');
    return head ? Math.ceil(head.offsetHeight) : 112;
  }

  function collapsedOffset() {
    var panel = document.getElementById('panel');
    if (!panel) return 0;
    return Math.max(0, panel.offsetHeight - peekHeight());
  }

  function applySheetTransform() {
    var panel = document.getElementById('panel');
    if (!panel || !isMobile()) return;
    var y = state.sheet === 'peek' ? collapsedOffset() : 0;
    panel.style.setProperty('--sheet-y', y + 'px');
  }

  function layoutSheet() {
    var root = document.documentElement;
    var panel = document.getElementById('panel');
    if (!panel) return;
    if (isMobile()) {
      var chrome = topChromeHeight();
      var fullH = Math.max(280, window.innerHeight - chrome - 6);
      panel.style.setProperty('--sheet-h', fullH + 'px');
      root.style.setProperty('--peek-h', peekHeight() + 'px');
      root.style.setProperty('--top-h', chrome + 'px');
      applySheetTransform();
    } else {
      root.style.setProperty('--peek-h', '0px');
      root.style.setProperty('--top-h', '100px');
      panel.style.removeProperty('--sheet-h');
      panel.style.setProperty('--sheet-y', '0px');
    }
    document.body.dataset.sheet = state.sheet;
    updateHandle();
  }

  function setSheet(next) {
    state.sheet = next === 'expanded' ? 'expanded' : 'peek';
    document.body.dataset.sheet = state.sheet;
    var panel = document.getElementById('panel');
    if (panel) {
      panel.classList.remove('is-dragging');
      if (isMobile()) {
        var y = state.sheet === 'peek' ? collapsedOffset() : 0;
        panel.style.setProperty('--sheet-y', y + 'px');
      }
    }
    updateHandle();
  }

  function updateHandle() {
    var handle = document.getElementById('sheetHandle');
    if (!handle) return;
    handle.setAttribute('aria-expanded', state.sheet === 'expanded' ? 'true' : 'false');
  }

  function updateSummary() {
    var summary = document.getElementById('summaryText');
    if (summary) {
      if (state.tab === 'agenda') {
        var n = currentAgenda().length;
        summary.textContent = n + (n === 1 ? ' evento en tu agenda' : ' eventos en tu agenda');
      } else if (state.day === 'houses') {
        if (!state.housesLoaded) summary.textContent = 'Casas · cargando…';
        else if (state.housesFailed) summary.textContent = 'Casas no disponibles';
        else summary.textContent = state.houses.length + (state.houses.length === 1 ? ' casa' : ' casas') + ' · Casas';
      } else {
        var m = filteredEvents().length;
        var dayLabel = state.day === 'all' ? 'Todos' : dayInfo(state.day).short;
        summary.textContent = m + (m === 1 ? ' evento' : ' eventos') + ' · ' + dayLabel;
      }
    }
    var btn = document.getElementById('agendaBtn');
    if (btn) {
      if (state.tab === 'agenda') {
        btn.textContent = 'Volver al cronograma';
      } else {
        var c = currentAgenda().length;
        btn.innerHTML = 'Armá tu agenda (<span id="agendaCount">' + c + '</span>)';
      }
    }
  }

  function bindSheet() {
    var handle = document.getElementById('sheetHandle');
    if (!handle) return;
    var drag = null;

    handle.addEventListener('pointerdown', function (ev) {
      if (!isMobile()) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      sheetTouched = true;
      var panel = document.getElementById('panel');
      var max = collapsedOffset();
      var startOffset = state.sheet === 'expanded' ? 0 : max;
      drag = {
        pointerId: ev.pointerId,
        startY: ev.clientY,
        startOffset: startOffset,
        max: max,
        moved: 0,
        offset: startOffset,
        lastY: ev.clientY,
        lastT: performance.now(),
        vel: 0,
        panel: panel
      };
      panel.classList.add('is-dragging');
      try { handle.setPointerCapture(ev.pointerId); } catch (err) { /* sin captura */ }
      ev.preventDefault();
    });

    handle.addEventListener('pointermove', function (ev) {
      if (!drag || ev.pointerId !== drag.pointerId) return;
      var dy = ev.clientY - drag.startY;
      drag.moved = Math.max(drag.moved, Math.abs(dy));
      var offset = Math.min(drag.max, Math.max(0, drag.startOffset + dy));
      drag.offset = offset;
      var now = performance.now();
      var dt = now - drag.lastT;
      if (dt > 0) {
        drag.vel = (ev.clientY - drag.lastY) / dt;
        drag.lastY = ev.clientY;
        drag.lastT = now;
      }
      drag.panel.style.setProperty('--sheet-y', offset + 'px');
      ev.preventDefault();
    });

    function endDrag(ev) {
      if (!drag) return;
      if (ev && ev.pointerId !== undefined && ev.pointerId !== drag.pointerId) return;
      var panel = drag.panel;
      var max = drag.max;
      var wasTap = drag.moved < 7;
      var vel = drag.vel;
      var offset = drag.offset;
      var next;
      if (wasTap) {
        next = state.sheet === 'expanded' ? 'peek' : 'expanded';
      } else if (vel < -0.45) {
        next = 'expanded';
      } else if (vel > 0.45) {
        next = 'peek';
      } else {
        next = offset < max * 0.5 ? 'expanded' : 'peek';
      }
      drag = null;
      panel.classList.remove('is-dragging');
      setSheet(next);
      if (ev && ev.cancelable) ev.preventDefault();
    }

    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
    handle.addEventListener('lostpointercapture', function (ev) { if (drag) endDrag(ev); });
    handle.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        sheetTouched = true;
        setSheet(state.sheet === 'expanded' ? 'peek' : 'expanded');
      }
    });
  }

  function bindAgendaBtn() {
    var btn = document.getElementById('agendaBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      setTab(state.tab === 'agenda' ? 'schedule' : 'agenda');
    });
  }

  function setTab(tab) {
    var next = tab === 'agenda' ? 'agenda' : 'schedule';
    var changed = state.tab !== next;
    state.tab = next;
    document.body.dataset.view = next;
    var vs = document.getElementById('viewSchedule');
    var va = document.getElementById('viewAgenda');
    if (vs) vs.hidden = next !== 'schedule';
    if (va) va.hidden = next !== 'agenda';
    if (next === 'agenda') {
      renderAgenda();
      if (isMobile()) setSheet('expanded');
    }
    updateSummary();
    if (changed) {
      var scroller = document.getElementById('panelBody');
      if (scroller) scroller.scrollTop = 0;
    }
    updateHandle();
  }

  // ---------- Chips de día ----------

  function bindChips() {
    var box = document.getElementById('chips');
    if (!box) return;
    box.addEventListener('click', function (ev) {
      var chip = ev.target.closest ? ev.target.closest('[data-day]') : null;
      if (chip) setDay(chip.dataset.day);
    });
  }

  function renderChips() {
    var box = document.getElementById('chips');
    if (!box) return;
    var scrollLeft = box.scrollLeft;
    box.textContent = '';
    function addChip(day, label, aria) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (state.day === day ? ' is-active' : '');
      b.dataset.day = day;
      var span = document.createElement('span');
      span.textContent = label;
      b.appendChild(span);
      b.setAttribute('aria-pressed', state.day === day ? 'true' : 'false');
      b.setAttribute('aria-label', aria);
      box.appendChild(b);
    }
    addChip('all', 'Todos · ' + state.events.length, 'Mostrar todos los días');
    addChip('houses', 'Casas', 'Mostrar solo las casas');
    DAYS.forEach(function (d) {
      addChip(d.fecha, d.short + ' · ' + dayCount(d.fecha), d.long + ': filtrar el mapa');
    });
    box.scrollLeft = scrollLeft;
  }

  function setDay(day) {
    if (day !== 'all' && day !== 'houses' && !DAY_BY_DATE.has(day)) return;
    if (state.day === day) return;
    state.day = day;
    closeDetail();
    renderChips();
    renderSchedule();
    renderMarkers();
    updateSummary();
    if (day === 'houses') {
      loadHouses();
      fitToHouses(true);
    } else {
      var visible = filteredEvents();
      if (visible.some(hasCoords)) fitToEvents(visible, true);
      else fitToEvents(state.events, true);
    }
    var scroller = document.getElementById('panelBody');
    if (scroller) scroller.scrollTop = 0;
  }

  // ---------- Mapa (MapLibre vectorial, sin relieve, paleta de la marca) ----------

  var MAP_STYLE = {
    version: 8,
    sources: {
      openmaptiles: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors &copy; <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a>'
      }
    },
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#F6EFE3' } },
      {
        id: 'landuse-residential', type: 'fill', source: 'openmaptiles', 'source-layer': 'landuse',
        filter: ['==', ['get', 'class'], 'residential'],
        paint: { 'fill-color': '#EFE6D6', 'fill-opacity': 0.7 }
      },
      {
        id: 'park', type: 'fill', source: 'openmaptiles', 'source-layer': 'park',
        filter: ['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false],
        paint: { 'fill-color': '#E3E8C8', 'fill-opacity': 0.9 }
      },
      {
        id: 'landcover-wood', type: 'fill', source: 'openmaptiles', 'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'wood'],
        paint: { 'fill-color': '#E3E8C8', 'fill-opacity': 0.8 }
      },
      {
        id: 'landcover-grass', type: 'fill', source: 'openmaptiles', 'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'grass'],
        paint: { 'fill-color': '#E3E8C8', 'fill-opacity': 0.6 }
      },
      {
        id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water',
        filter: ['!=', ['get', 'brunnel'], 'tunnel'],
        paint: { 'fill-color': '#A9D8DF' }
      },
      {
        id: 'waterway', type: 'line', source: 'openmaptiles', 'source-layer': 'waterway',
        filter: ['!=', ['get', 'brunnel'], 'tunnel'],
        paint: { 'line-color': '#A9D8DF', 'line-width': ['interpolate', ['exponential', 1.2], ['zoom'], 11, 0.6, 16, 3] }
      },
      {
        id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building',
        minzoom: 13,
        paint: { 'fill-color': '#EDE3D2', 'fill-opacity': 0.55 }
      },
      {
        id: 'road-minor', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation',
        filter: ['match', ['get', 'class'], ['minor', 'service', 'track', 'path', 'street', 'street_limited'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': ['interpolate', ['exponential', 1.2], ['zoom'], 11, 0.5, 13.5, 1.2, 16, 4, 20, 16]
        }
      },
      {
        id: 'road-major', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation',
        filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': ['interpolate', ['exponential', 1.2], ['zoom'], 9, 0.8, 12, 1.6, 15, 4, 20, 18]
        }
      },
      {
        id: 'place-labels', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place',
        filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'suburb', 'neighbourhood', 'quarter'], true, false],
        layout: {
          'text-field': ['coalesce', ['get', 'name'], ['get', 'name:en']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 12, 13, 15, 15],
          'text-max-width': 8
        },
        paint: {
          'text-color': '#5E6B73',
          'text-halo-color': '#F6EFE3',
          'text-halo-width': 1.2
        }
      }
    ]
  };

  function showMapError() {
    var status = document.getElementById('mapStatus');
    if (!status) return;
    status.classList.remove('is-hidden');
    status.textContent = 'No se pudo cargar el mapa';
  }

  function loadMapCss() {
    return new Promise(function (resolve, reject) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = MAP_CSS_URL;
      link.onload = function () { resolve(link); };
      link.onerror = function () { reject(new Error('map css')); };
      // El CSS del mapa debe quedar antes de styles.min.css para respetar la cascada.
      var styles = document.querySelector('link[rel="stylesheet"][href*="styles.min.css"], link[rel="stylesheet"][href*="styles.css"]');
      if (styles && styles.parentNode) styles.parentNode.insertBefore(link, styles);
      else (document.head || document.documentElement).appendChild(link);
    });
  }

  function loadMapJs() {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = MAP_JS_URL;
      script.async = true;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('map js')); };
      (document.head || document.documentElement).appendChild(script);
    });
  }

  function ensureMapLoaded() {
    if (mapLoadPromise) return mapLoadPromise;
    mapLoadPromise = Promise.all([loadMapCss(), loadMapJs()]).then(function () {
      if (!window.maplibregl) throw new Error('maplibregl missing');
      setupMap();
    }).catch(function () {
      showMapError();
    });
    return mapLoadPromise;
  }

  function scheduleMapLoad() {
    if (mapLoadStarted) return;
    mapLoadStarted = true;
    var started = false;
    function start() {
      if (started) return;
      started = true;
      ensureMapLoaded();
    }
    // Después del primer paint; el timeout garantiza la carga en pestañas en segundo plano.
    if (window.requestAnimationFrame) {
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(start);
      });
    } else {
      setTimeout(start, 0);
    }
    setTimeout(start, 900);
  }

  function resizeMapIfNeeded() {
    if (!state.map) return;
    var el = state.map.getContainer();
    var w = el.clientWidth;
    var h = el.clientHeight;
    if (w === state.mapW && h === state.mapH) return;
    state.mapW = w;
    state.mapH = h;
    state.map.resize();
  }

  function setupMap() {
    var opts = {
      container: 'map',
      style: MAP_STYLE,
      center: [-54.945, -34.945],
      zoom: 11,
      minZoom: 9,
      maxZoom: 18,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      refreshExpiredTiles: false
    };
    if (isMobile()) opts.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    var map = new maplibregl.Map(opts);
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false, showZoom: true }), 'bottom-right');
    map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-right');

    state.map = map;
    state.mapW = map.getContainer().clientWidth;
    state.mapH = map.getContainer().clientHeight;
    state.markers = [];
    // Las casas se piden recién cuando el mapa existe (o antes si el usuario elige Casas).
    loadHouses();

    var status = document.getElementById('mapStatus');
    map.on('load', function () {
      if (status) status.classList.add('is-hidden');
      resizeMapIfNeeded();
      renderMarkers();
      var selected = state.selectedId ? state.byId.get(state.selectedId) : null;
      if (state.day === 'houses') {
        if (state.houses.length) fitToHouses(false);
      } else if (selected && hasCoords(selected)) {
        map.jumpTo({
          center: [selected.longitud, selected.latitud],
          zoom: Math.max(map.getZoom(), 13),
          padding: flyPaddingForEvent()
        });
      } else if (state.events.length) {
        fitToEvents(filteredEvents(), false);
      }
    });
    map.on('error', function () {
      if (!map.loaded() && status) status.textContent = 'No se pudo cargar el mapa';
    });
    setTimeout(function () {
      if (status && status.textContent === 'Cargando mapa…') status.classList.add('is-hidden');
    }, 5000);

    // La Mano (Los Dedos) en Playa Brava.
    var manoEl = document.createElement('div');
    manoEl.className = 'mano-wrap';
    manoEl.innerHTML = '<div class="mano" aria-hidden="true">' + MANO_SVG + '</div>';
    new maplibregl.Marker({ element: manoEl, anchor: 'center' })
      .setLngLat([-54.9378, -34.9586])
      .addTo(map);

    map.on('click', function () {
      if (state.detail) closeDetail();
    });

    map.on('zoomend', function () {
      if (!state.events.length && !state.houses.length) return;
      renderMarkers();
      if (state.detail && state.detail.type === 'group') {
        var stillExists = state.clusters.some(function (c) { return c.key === state.detail.key; });
        if (!stillExists) closeDetail();
      }
    });
  }

  function buildClusters(events) {
    var clusters = [];
    events.forEach(function (e) {
      if (!hasCoords(e)) return;
      var p = state.map.project([e.longitud, e.latitud]);
      var found = null;
      for (var i = 0; i < clusters.length && !found; i++) {
        var c = clusters[i];
        for (var j = 0; j < c.points.length; j++) {
          if (c.points[j].dist(p) <= CLUSTER_PX) {
            found = c;
            break;
          }
        }
      }
      if (!found) {
        found = { key: '', label: '', lat: e.latitud, lon: e.longitud, events: [], points: [] };
        clusters.push(found);
      }
      found.events.push(e);
      found.points.push(p);
    });
    clusters.forEach(function (c) {
      c.events.sort(function (a, b) { return a.numero - b.numero; });
      c.key = 'c-' + c.events.map(function (e) { return e.id; }).join('+');
      var lat = 0;
      var lon = 0;
      c.events.forEach(function (e) { lat += e.latitud; lon += e.longitud; });
      c.lat = lat / c.events.length;
      c.lon = lon / c.events.length;
      c.label = clusterLabel(c);
    });
    return clusters;
  }

  function clusterLabel(cluster) {
    var counts = {};
    cluster.events.forEach(function (e) {
      var z = e.zona || 'Punta del Este';
      counts[z] = (counts[z] || 0) + 1;
    });
    var best = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0] || 'Eventos';
    return best + ' · ' + cluster.events.length;
  }

  // Solo números y texto de zona escapado: nunca datos crudos sin escapar.
  function markerHtml(cluster) {
    if (cluster.events.length === 1) {
      return '<div class="pin pin-single">' + Number(cluster.events[0].numero) + '</div>';
    }
    return '<div class="pin-cluster">' + esc(cluster.label) + '</div>';
  }

  function renderMarkers() {
    if (!state.map) return;
    state.markers.forEach(function (m) { m.remove(); });
    state.markers = [];
    state.markerByEvent = new Map();
    state.markerByKey = new Map();
    state.markerByHouse = new Map();
    state.clusters = state.day === 'houses' ? [] : buildClusters(filteredEvents());
    state.clusters.forEach(function (c) {
      var el = document.createElement('div');
      el.className = 'pin-wrap';
      el.innerHTML = markerHtml(c);
      var marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([c.lon, c.lat])
        .addTo(state.map);
      var hit = el.querySelector('.pin, .pin-cluster');
      if (hit) {
        hit.addEventListener('click', function (ev) {
          ev.stopPropagation();
          openCluster(c);
        });
      }
      state.markers.push(marker);
      state.markerByKey.set(c.key, marker);
      c.events.forEach(function (e) { state.markerByEvent.set(e.id, marker); });
    });
    renderHouseMarkers();
    highlightActiveMarker();
  }

  // Separa casas que comparten coordenadas con offsets fijos en píxeles de pantalla.
  function houseBaseOffset(list, i) {
    var cols = Math.min(list.length, 4);
    var rows = Math.ceil(list.length / cols);
    var col = i % cols;
    var row = Math.floor(i / cols);
    return [
      (col - (cols - 1) / 2) * 40,
      (row - (rows - 1) / 2) * 40 - (list.length === 1 ? 10 : 0)
    ];
  }

  // Ubica cada grupo de casas cerca de su zona, evitando tapar otros marcadores.
  function houseGroupShift(list, offsets, obstacles) {
    if (!state.map || !state.mapW || !state.mapH) return [0, 0];
    var origin = state.map.project([list[0].longitud, list[0].latitud]);
    if (!origin || origin.x < 0 || origin.y < 0 || origin.x > state.mapW || origin.y > state.mapH) return [0, 0];
    var pad = fitPadding();
    var left = 8, right = state.mapW - (isMobile() ? 8 : panelWidth() + 8);
    var top = topChromeHeight() + 4;
    var bottom = state.mapH - (isMobile() ? pad.bottom - 20 : 8);
    var candidates = [[0, -38], [0, 38], [0, -76], [-50, -38], [50, -38], [0, 0], [-70, 0], [70, 0], [-50, 38], [50, 38], [0, 76], [-90, -38], [90, -38], [0, -110], [-90, 38], [90, 38]];
    var best = null, bestScore = Infinity;
    candidates.forEach(function (c, index) {
      var score = Math.hypot(c[0], c[1]) * 0.15 + index * 0.1;
      offsets.forEach(function (o) {
        var x1 = origin.x + o[0] + c[0] - 18, y1 = origin.y + o[1] + c[1] - 18;
        var x2 = x1 + 36, y2 = y1 + 36;
        score += (Math.max(0, left - x1) + Math.max(0, x2 - right) + Math.max(0, top - y1) + Math.max(0, y2 - bottom)) * 10;
        obstacles.forEach(function (r) {
          var w = Math.min(x2, r[2]) - Math.max(x1, r[0]);
          var hgt = Math.min(y2, r[3]) - Math.max(y1, r[1]);
          if (w > 0 && hgt > 0) score += 100 + w * hgt * 0.1;
        });
      });
      if (score < bestScore) { bestScore = score; best = c; }
    });
    offsets.forEach(function (o) {
      var cx = origin.x + o[0] + best[0], cy = origin.y + o[1] + best[1];
      obstacles.push([cx - 18, cy - 18, cx + 18, cy + 18]);
    });
    return best;
  }

  function houseLogoFallback(el, house) {
    el.classList.add('is-no-logo');
    el.textContent = (house.nombre || '?').replace(/^Casa\s+/i, '').slice(0, 1).toUpperCase();
  }

  function renderHouseMarkers() {
    var container = state.map.getContainer().getBoundingClientRect();
    var obstacles = [];
    state.markerByKey.forEach(function (m) {
      var el = m.getElement().querySelector('.pin, .pin-cluster');
      if (!el) return;
      var r = el.getBoundingClientRect();
      if (r.width && r.height) obstacles.push([r.left - container.left, r.top - container.top, r.right - container.left, r.bottom - container.top]);
    });
    var groups = new Map();
    state.houses.forEach(function (house) {
      var key = house.latitud + ',' + house.longitud;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(house);
    });
    groups.forEach(function (list) {
      var offsets = list.map(function (house, i) { return houseBaseOffset(list, i); });
      var shift = houseGroupShift(list, offsets, obstacles);
      list.forEach(function (house, i) {
        var el = h('button', 'house-marker');
        el.type = 'button';
        if (house.logo) {
          var img = h('img', 'house-logo');
          img.src = house.logo;
          img.alt = '';
          img.width = 32;
          img.height = 32;
          img.loading = 'lazy';
          img.decoding = 'async';
          img.draggable = false;
          img.addEventListener('error', function () {
            if (img.parentNode) img.parentNode.removeChild(img);
            houseLogoFallback(el, house);
          });
          el.appendChild(img);
        } else {
          houseLogoFallback(el, house);
        }
        el.addEventListener('click', function (ev) {
          ev.stopPropagation();
          openHouse(house, { from: 'map' });
        });
        var marker = new maplibregl.Marker({
          element: el,
          anchor: 'center',
          offset: [offsets[i][0] + shift[0], offsets[i][1] + shift[1]]
        })
          .setLngLat([house.longitud, house.latitud])
          .addTo(state.map);
        // MapLibre escribe su propio aria-label ("Map marker"): lo reemplazamos después.
        el.setAttribute('aria-label', house.nombre + (house.zona ? ', ' + house.zona : '') + ': ver detalle');
        state.markers.push(marker);
        state.markerByHouse.set(house.id, marker);
      });
    });
  }

  function highlightActiveMarker() {
    var markers = new Set();
    state.markerByEvent.forEach(function (m) { markers.add(m); });
    state.markerByKey.forEach(function (m) { markers.add(m); });
    state.markerByHouse.forEach(function (m) { markers.add(m); });
    var active = null;
    if (state.detail && state.detail.type === 'group') {
      active = state.markerByKey.get(state.detail.key) || null;
    } else if (state.detail && state.detail.type === 'house') {
      active = state.markerByHouse.get(state.detail.id) || null;
    } else if (state.selectedId) {
      active = state.markerByEvent.get(state.selectedId) || null;
    }
    markers.forEach(function (m) {
      var el = m.getElement ? m.getElement() : null;
      if (el) {
        var pin = el.querySelector('.pin, .pin-cluster');
        if (pin) pin.classList.toggle('is-active', m === active);
        else if (el.classList.contains('house-marker')) el.classList.toggle('is-active', m === active);
        if (el.classList.contains('house-marker')) el.style.zIndex = m === active ? '1000' : '';
        else el.style.zIndex = m === active ? '1000' : '1';
      }
    });
  }

  function markerExtent() {
    var maxW = 32, maxH = 32;
    var pins = document.querySelectorAll('.pin, .pin-cluster, .house-marker');
    for (var i = 0; i < pins.length; i++) {
      if (pins[i].offsetWidth > maxW) maxW = pins[i].offsetWidth;
      if (pins[i].offsetHeight > maxH) maxH = pins[i].offsetHeight;
    }
    return { w: maxW / 2, h: maxH / 2 };
  }

  function fitPadding() {
    var ext = markerExtent();
    if (isMobile()) {
      var side = Math.max(16, Math.ceil(ext.w) + 14);
      return { top: topChromeHeight() + 18 + ext.h, right: side, bottom: peekHeight() + 18 + ext.h, left: side };
    }
    return {
      top: Math.max(120, 100 + ext.h + 18),
      right: panelWidth() + Math.ceil(ext.w) + 24,
      bottom: Math.max(40, ext.h + 28),
      left: 32
    };
  }

  function flyPaddingForEvent() {
    if (isMobile()) {
      return { top: topChromeHeight() + 34, right: 16, bottom: peekHeight() + 330, left: 16 };
    }
    return { top: 130, right: panelWidth() + 400, bottom: 60, left: 32 };
  }

  function clusterPadding() {
    if (isMobile()) {
      return { top: topChromeHeight() + 28, right: 16, bottom: peekHeight() + 40, left: 16 };
    }
    return { top: 128, right: panelWidth() + 32, bottom: 40, left: 32 };
  }

  function fitToEvents(events, animate) {
    if (!state.map) return;
    var evs = events.filter(hasCoords);
    if (!evs.length) return;
    var minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    evs.forEach(function (e) {
      minLat = Math.min(minLat, e.latitud);
      maxLat = Math.max(maxLat, e.latitud);
      minLon = Math.min(minLon, e.longitud);
      maxLon = Math.max(maxLon, e.longitud);
    });
    var bounds = [[minLon, minLat], [maxLon, maxLat]];
    var animateOk = animate && !prefersReducedMotion();
    state.map.fitBounds(bounds, {
      padding: fitPadding(),
      maxZoom: 13,
      duration: animateOk ? 600 : 0,
      essential: true
    });
  }

  function fitToHouses(animate) {
    if (!state.map) return;
    var hs = state.houses.filter(hasCoords);
    if (!hs.length) return;
    var minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    hs.forEach(function (c) {
      minLat = Math.min(minLat, c.latitud);
      maxLat = Math.max(maxLat, c.latitud);
      minLon = Math.min(minLon, c.longitud);
      maxLon = Math.max(maxLon, c.longitud);
    });
    var animateOk = animate && !prefersReducedMotion();
    var housePadding = fitPadding();
    housePadding.left += 40;
    housePadding.right += 40;
    housePadding.bottom += 20;
    state.map.fitBounds([[minLon, minLat], [maxLon, maxLat]], {
      padding: housePadding,
      maxZoom: 13,
      duration: animateOk ? 600 : 0,
      essential: true
    });
  }

  function flyToEvent(e) {
    if (!state.map) return;
    if (!hasCoords(e)) {
      if (!isMobile()) toast('Este evento no tiene ubicación confirmada en el mapa');
      return;
    }
    var zoom = Math.max(state.map.getZoom(), 13);
    state.map.flyTo({
      center: [e.longitud, e.latitud],
      zoom: zoom,
      padding: flyPaddingForEvent(),
      duration: prefersReducedMotion() ? 0 : 650,
      essential: true
    });
  }

  function zoomToCluster(c) {
    if (!state.map) return;
    var zoom = state.map.getZoom();
    if (zoom >= 15) {
      if (isMobile()) setSheet('peek');
      state.detail = { type: 'group', key: c.key };
      state.selectedId = null;
      renderDetail();
      highlightActiveMarker();
      syncSelectedRows(false);
      return;
    }
    var minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    c.events.forEach(function (e) {
      if (!hasCoords(e)) return;
      minLon = Math.min(minLon, e.longitud);
      maxLon = Math.max(maxLon, e.longitud);
      minLat = Math.min(minLat, e.latitud);
      maxLat = Math.max(maxLat, e.latitud);
    });
    if (!isFinite(minLon)) return;
    var span = Math.max(maxLon - minLon, maxLat - minLat);
    var duration = prefersReducedMotion() ? 0 : 550;
    if (span < 0.0004) {
      state.map.flyTo({
        center: [c.lon, c.lat],
        zoom: 15,
        padding: clusterPadding(),
        duration: duration,
        essential: true
      });
    } else {
      state.map.fitBounds([[minLon, minLat], [maxLon, maxLat]], {
        padding: clusterPadding(),
        maxZoom: 15,
        duration: duration,
        essential: true
      });
    }
  }

  function openCluster(cluster) {
    if (cluster.events.length === 1) {
      selectEvent(cluster.events[0].id, { from: 'map' });
      return;
    }
    zoomToCluster(cluster);
  }

  // ---------- Selección y detalle ----------

  function selectEvent(id, opts) {
    opts = opts || {};
    var e = state.byId.get(id);
    if (!e) return;
    state.detail = { type: 'event', id: id };
    state.selectedId = id;
    if (opts.fly) flyToEvent(e);
    if (isMobile() && opts.collapseSheet !== false) setSheet('peek');
    renderDetail();
    highlightActiveMarker();
    syncSelectedRows(opts.scrollRow === true);
  }

  function openHouse(house, opts) {
    opts = opts || {};
    state.detail = { type: 'house', id: house.id };
    state.selectedId = null;
    if (opts.fly && state.map && hasCoords(house)) {
      state.map.flyTo({
        center: [house.longitud, house.latitud],
        zoom: Math.max(state.map.getZoom(), 13),
        padding: flyPaddingForEvent(),
        duration: prefersReducedMotion() ? 0 : 650,
        essential: true
      });
    }
    if (isMobile() && opts.collapseSheet !== false) setSheet('peek');
    renderDetail();
    highlightActiveMarker();
    syncSelectedRows(opts.scrollRow === true);
  }

  function closeDetail() {
    if (!state.detail && !state.selectedId) return;
    state.detail = null;
    state.selectedId = null;
    renderDetail();
    highlightActiveMarker();
    syncSelectedRows(false);
  }

  function syncSelectedRows(scroll) {
    var rows = document.querySelectorAll('.row[data-event-id]');
    Array.prototype.forEach.call(rows, function (row) {
      var sel = row.dataset.eventId === state.selectedId;
      row.classList.toggle('is-selected', sel);
      row.setAttribute('aria-current', sel ? 'true' : 'false');
      if (sel && scroll) {
        try { row.scrollIntoView({ block: 'nearest' }); } catch (err) { /* sin scrollIntoView */ }
      }
    });
    var houseRows = document.querySelectorAll('.row[data-house-id]');
    Array.prototype.forEach.call(houseRows, function (row) {
      var sel = !!(state.detail && state.detail.type === 'house' && row.dataset.houseId === state.detail.id);
      row.classList.toggle('is-selected', sel);
      row.setAttribute('aria-current', sel ? 'true' : 'false');
    });
  }

  function fact(label, value, unknown) {
    var row = h('div', 'fact');
    row.appendChild(h('span', 'fact-label', label));
    row.appendChild(h('span', 'fact-value' + (unknown ? ' is-unknown' : ''), value));
    return row;
  }

  function makeCloseBtn() {
    var b = h('button', 'detail-close');
    b.type = 'button';
    b.setAttribute('aria-label', 'Cerrar detalle');
    b.innerHTML = ICON_CLOSE; // SVG estático
    b.addEventListener('click', function () { closeDetail(); });
    return b;
  }

  function renderDetail() {
    var box = document.getElementById('detail');
    if (!box) return;
    if (!state.detail) {
      box.hidden = true;
      box.textContent = '';
      return;
    }
    box.hidden = false;
    box.textContent = '';
    box.scrollTop = 0;
    box.appendChild(makeCloseBtn());
    if (state.detail.type === 'group') {
      var cluster = null;
      for (var i = 0; i < state.clusters.length; i++) {
        if (state.clusters[i].key === state.detail.key) { cluster = state.clusters[i]; break; }
      }
      if (!cluster) {
        state.detail = null;
        box.hidden = true;
        box.textContent = '';
        return;
      }
      fillGroupDetail(box, cluster);
    } else if (state.detail.type === 'house') {
      var house = null;
      for (var k = 0; k < state.houses.length; k++) {
        if (state.houses[k].id === state.detail.id) { house = state.houses[k]; break; }
      }
      if (!house) {
        state.detail = null;
        box.hidden = true;
        box.textContent = '';
        return;
      }
      fillHouseDetail(box, house);
    } else {
      var e = state.byId.get(state.detail.id);
      if (!e) {
        state.detail = null;
        box.hidden = true;
        box.textContent = '';
        return;
      }
      fillEventDetail(box, e);
    }
  }

  function fillEventDetail(box, e) {
    var d = dayInfo(e.fecha);

    // Portada opcional (solo si existe y es una URL https o ruta local segura).
    var coverSrc = safeImageSrc(e.image);
    if (coverSrc) {
      var cover = h('div', 'detail-cover');
      var coverImg = h('img', 'detail-cover-img');
      coverImg.src = coverSrc;
      coverImg.alt = 'Portada de ' + e.nombre;
      coverImg.width = 600;
      coverImg.height = 338;
      coverImg.loading = 'lazy';
      coverImg.decoding = 'async';
      coverImg.referrerPolicy = 'no-referrer';
      coverImg.addEventListener('error', function () {
        if (cover.parentNode) cover.parentNode.removeChild(cover);
      });
      cover.appendChild(coverImg);
      box.appendChild(cover);
    }

    var top = h('div', 'detail-top');
    top.appendChild(h('span', 'daychip', d.short));
    top.appendChild(h('span', 'detail-num', String(e.numero)));
    if (e.zona) top.appendChild(h('span', 'detail-zona', e.zona));
    box.appendChild(top);

    box.appendChild(h('h2', 'detail-title', e.nombre));

    var when = h('div', 'detail-when');
    when.appendChild(h('div', 'detail-when-main', fmtWhenLong(e)));
    when.appendChild(h('div', 'detail-when-note', UY_NOTE));
    box.appendChild(when);

    var facts = h('div', 'detail-facts');
    facts.appendChild(fact('Lugar', e.lugar || (e.zona ? 'A confirmar · ' + e.zona : 'Ubicación a confirmar'), !e.lugar));
    facts.appendChild(fact('Organiza', e.organizador || 'a confirmar', !e.organizador));
    facts.appendChild(fact('Costo', e.costo || 'Precio a confirmar', !e.costo));

    var acc = classifyAccess(e);
    var accRow = h('div', 'fact');
    accRow.appendChild(h('span', 'fact-label', 'Acceso'));
    var accVal = h('span', 'fact-value');
    accVal.appendChild(h('span', 'badge badge-' + acc.tone, acc.label));
    if (acc.detail && acc.detail.trim().toLowerCase() !== acc.label.trim().toLowerCase()) {
      accVal.appendChild(h('span', 'access-detail', acc.detail));
    }
    accRow.appendChild(accVal);
    facts.appendChild(accRow);
    box.appendChild(facts);

    if (!hasCoords(e)) {
      box.appendChild(h('p', 'detail-no-loc', 'Sin pin en el mapa: este evento figura en el cronograma pero todavía no tiene coordenadas confirmadas.'));
    }

    var reg = safeUrl(e.url_inscripcion);
    var info = safeUrl(e.url_fuente);
    var actions = h('div', 'detail-actions');

    if (reg) {
      var a = h('a', 'btn btn-primary');
      a.href = reg;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.appendChild(document.createTextNode('Inscribirme'));
      var ic = h('span');
      ic.innerHTML = ICON_ARROW; // SVG estático
      a.appendChild(ic);
      actions.appendChild(a);
    }

    var agBtn = h('button', 'btn btn-ghost');
    agBtn.type = 'button';
    agBtn.dataset.addId = e.id;
    var agLabel = h('span', '', isInAgenda(e.id) ? 'Quitar de mi agenda' : 'Agregar a mi agenda');
    agLabel.id = 'detailAgendaLabel';
    agBtn.appendChild(agLabel);
    agBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      toggleAgenda(e.id);
    });
    actions.appendChild(agBtn);

    if (!reg && info) {
      var ai = h('a', 'btn btn-secondary');
      ai.href = info;
      ai.target = '_blank';
      ai.rel = 'noopener noreferrer';
      ai.appendChild(document.createTextNode('Ver información'));
      var ic2 = h('span');
      ic2.innerHTML = ICON_ARROW; // SVG estático
      ai.appendChild(ic2);
      actions.appendChild(ai);
    }

    box.appendChild(actions);

    if (reg && info && info !== reg) {
      var link = h('a', 'info-link');
      link.href = info;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.appendChild(document.createTextNode('Ver información'));
      var ic3 = h('span');
      ic3.innerHTML = ICON_ARROW; // SVG estático
      link.appendChild(ic3);
      box.appendChild(link);
    }

    if (e.descripcion) {
      box.appendChild(h('p', 'detail-desc', e.descripcion));
    }
  }

  function fillHouseDetail(box, c) {
    var top = h('div', 'detail-top');
    top.appendChild(h('span', 'daychip', 'Casa'));
    if (c.zona) top.appendChild(h('span', 'detail-zona', c.zona));
    box.appendChild(top);

    box.appendChild(h('h2', 'detail-title', c.nombre));
    if (c.empresa) box.appendChild(h('p', 'detail-house-sub', c.empresa));

    var facts = h('div', 'detail-facts');
    if (c.x) facts.appendChild(fact('En X', '@' + c.x.replace(/^@+/, '')));
    if (c.zona) facts.appendChild(fact('Zona', c.zona));
    if (c.fechas) facts.appendChild(fact('Fechas', c.fechas));
    if (c.acceso) facts.appendChild(fact('Acceso', c.acceso));
    box.appendChild(facts);

    box.appendChild(h('p', 'detail-no-loc', 'Ubicación aproximada: el punto señala el centro de la zona, no una dirección exacta.'));

    var reg = safeUrl(c.url_inscripcion);
    var xUrl = safeUrl(c.url_x);
    var actions = h('div', 'detail-actions');

    if (reg) {
      var a = h('a', 'btn btn-primary');
      a.href = reg;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.appendChild(document.createTextNode('Ver inscripción'));
      actions.appendChild(a);
    }

    if (xUrl) {
      var ax = h('a', 'btn btn-secondary');
      ax.href = xUrl;
      ax.target = '_blank';
      ax.rel = 'noopener noreferrer';
      ax.appendChild(document.createTextNode('Ver publicación en X'));
      actions.appendChild(ax);
    }

    if (actions.childNodes.length) box.appendChild(actions);
  }

  function fillGroupDetail(box, cluster) {
    var evs = cluster.events;
    var first = evs[0];
    var samePlace = evs.every(function (e) { return (e.lugar || '') === (first.lugar || ''); });
    var sameZona = evs.every(function (e) { return (e.zona || '') === (first.zona || ''); });
    var n = evs.length;

    var top = h('div', 'detail-top');
    top.appendChild(h('span', 'daychip', n + ' eventos'));
    if (sameZona && first.zona) top.appendChild(h('span', 'detail-zona', first.zona));
    box.appendChild(top);

    var title = 'Eventos en esta zona';
    if (samePlace && first.lugar) title = first.lugar;
    else if (samePlace && first.zona) title = first.zona;
    box.appendChild(h('h2', 'detail-title', title));
    box.appendChild(h('p', 'detail-group-sub', (samePlace ? n + (n === 1 ? ' evento en este lugar.' : ' eventos en este lugar.') : n + ' eventos cerca en el mapa.') + ' Tocá uno para ver el detalle y cómo inscribirte.'));

    evs.forEach(function (e) {
      var d = dayInfo(e.fecha);
      var row = h('button', 'group-row');
      row.type = 'button';
      var num = h('span', 'num', String(e.numero));
      var main = h('span', 'row-main');
      main.appendChild(h('span', 'row-name', e.nombre));
      var place = samePlace ? e.zona : (e.lugar || e.zona);
      main.appendChild(h('span', 'row-note', d.short + ' · ' + fmtRange(e) + (place ? ' · ' + place : '')));
      row.appendChild(num);
      row.appendChild(main);
      row.appendChild(makeAddBtn(e, 'add'));
      row.addEventListener('click', function () {
        selectEvent(e.id, { fly: false, collapseSheet: false });
      });
      box.appendChild(row);
    });
  }

  // ---------- Cronograma ----------

  function timeParts(e) {
    return {
      start: e.hora_inicio || (e.hora_fin ? '' : '—'),
      end: e.hora_fin || ''
    };
  }

  function scheduleRow(e) {
    var row = h('div', 'row');
    row.dataset.eventId = e.id;
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.classList.toggle('is-selected', state.selectedId === e.id);
    row.setAttribute('aria-current', state.selectedId === e.id ? 'true' : 'false');

    var tp = timeParts(e);
    var time = h('span', 'row-time');
    if (tp.start) time.appendChild(h('span', 't-start', tp.start));
    if (tp.end) time.appendChild(h('span', 't-end', tp.end));

    var main = h('span', 'row-main');
    main.appendChild(h('span', 'row-name', e.nombre));
    main.appendChild(h('span', 'row-place', e.lugar || e.zona || 'Lugar a confirmar'));

    row.appendChild(time);
    row.appendChild(main);
    row.appendChild(makeAddBtn(e, 'add'));

    function open() { selectEvent(e.id, { fly: true }); }
    row.addEventListener('click', open);
    row.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        open();
      }
    });
    return row;
  }

  function emptyDayMessage(date) {
    var idx = DAYS.findIndex(function (d) { return d.fecha === date; });
    var next = null;
    if (idx !== -1) {
      for (var k = 1; k <= DAYS.length; k++) {
        var cand = DAYS[(idx + k) % DAYS.length];
        if (cand.fecha !== date && dayCount(cand.fecha) > 0) { next = cand; break; }
      }
    }
    var base = 'No hay eventos el ' + weekdayLower(date) + ' ' + dayNumber(date) + '.';
    if (next) base += ' Mirá el ' + weekdayLower(next.fecha) + '.';
    return base;
  }

  function houseRow(c) {
    var row = h('div', 'row row-house');
    row.dataset.houseId = c.id;
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    var isSel = !!(state.detail && state.detail.type === 'house' && state.detail.id === c.id);
    row.classList.toggle('is-selected', isSel);
    row.setAttribute('aria-current', isSel ? 'true' : 'false');

    var avatar = h('span', 'row-time house-avatar');
    if (c.logo) {
      var img = h('img', 'house-logo');
      img.src = c.logo;
      img.alt = '';
      img.width = 32;
      img.height = 32;
      img.loading = 'lazy';
      img.decoding = 'async';
      avatar.appendChild(img);
    } else {
      avatar.appendChild(h('span', 'house-initial', (c.nombre || '?').replace(/^Casa\s+/i, '').slice(0, 1).toUpperCase()));
    }

    var main = h('span', 'row-main');
    main.appendChild(h('span', 'row-name', c.nombre));
    var meta = [];
    if (c.x) meta.push('@' + c.x.replace(/^@+/, ''));
    if (c.zona) meta.push(c.zona);
    main.appendChild(h('span', 'row-place', meta.join(' · ')));

    row.appendChild(avatar);
    row.appendChild(main);

    function open() { openHouse(c, { fly: true }); }
    row.addEventListener('click', open);
    row.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        open();
      }
    });
    return row;
  }

  function renderHousesSchedule(root) {
    if (!state.housesLoaded) {
      root.appendChild(h('p', 'list-loading', 'Cargando casas…'));
      return;
    }
    if (state.housesFailed) {
      root.appendChild(h('p', 'list-empty', 'No se pudieron cargar las casas. Recargá la página o probá de nuevo en unos segundos.'));
      return;
    }
    if (!state.houses.length) {
      root.appendChild(h('p', 'list-empty', 'No hay casas publicadas por ahora.'));
      return;
    }
    var block = h('section', 'dayblock');
    var head = h('div', 'dayhead');
    head.appendChild(h('span', 'dayname', 'Casas'));
    head.appendChild(h('span', 'daycount', state.houses.length + (state.houses.length === 1 ? ' casa' : ' casas')));
    block.appendChild(head);
    var rows = h('div', 'rows');
    state.houses.forEach(function (c) { rows.appendChild(houseRow(c)); });
    block.appendChild(rows);
    root.appendChild(block);
  }

  function renderSchedule() {
    var root = document.getElementById('viewSchedule');
    if (!root) return;
    root.textContent = '';
    if (state.day === 'houses') {
      renderHousesSchedule(root);
      return;
    }
    var evs = filteredEvents();
    var byDay = new Map();
    evs.forEach(function (e) {
      if (!byDay.has(e.fecha)) byDay.set(e.fecha, []);
      byDay.get(e.fecha).push(e);
    });
    var dates = Array.from(byDay.keys()).sort();
    if (!dates.length) {
      var msg = state.day !== 'all' ? emptyDayMessage(state.day) : 'No hay eventos publicados por ahora.';
      root.appendChild(h('p', 'list-empty', msg));
      return;
    }
    dates.forEach(function (date) {
      var list = byDay.get(date).sort(byChrono);
      var d = dayInfo(date);
      var block = h('section', 'dayblock');
      block.dataset.date = date;

      var head = h('div', 'dayhead');
      head.appendChild(h('span', 'dayname', d.long));
      head.appendChild(h('span', 'daycount', list.length + (list.length === 1 ? ' evento' : ' eventos')));
      block.appendChild(head);

      var rows = h('div', 'rows');
      list.forEach(function (e) { rows.appendChild(scheduleRow(e)); });
      block.appendChild(rows);
      root.appendChild(block);
    });
    if (state.day !== 'all' && evs.length > 0 && !evs.some(hasCoords)) {
      root.appendChild(h('p', 'list-empty', 'Los eventos de este día todavía no tienen ubicación confirmada, por eso no aparecen pines en el mapa.'));
    }
  }

  // ---------- Vista "Armá tu agenda" ----------

  function openAgendaEvent(id) {
    var e = state.byId.get(id);
    if (!e) return;
    if (state.tab !== 'schedule') setTab('schedule');
    if (state.day !== 'all' && state.day !== e.fecha) setDay(e.fecha);
    selectEvent(id, { fly: true, scrollRow: true });
  }

  function renderAgenda() {
    var root = document.getElementById('viewAgenda');
    if (!root) return;
    root.textContent = '';
    var list = sortedAgendaEvents();
    var n = list.length;

    var head = h('div', 'agenda-head');
    head.appendChild(h('h2', '', 'Armá tu agenda'));
    head.appendChild(h('p', '', 'Elegí eventos desde el cronograma o el mapa. Acá quedan ordenados por día y horario, listos para compartir o exportar.'));
    root.appendChild(head);

    if (state.shared !== null) {
      var banner = h('div', 'shared-banner');
      banner.appendChild(h('p', '', 'Estás viendo una agenda compartida (' + n + (n === 1 ? ' evento' : ' eventos') + '). Tu agenda guardada en este dispositivo no se modificó.'));
      var srow = h('div', 'shared-actions');

      var save = h('button', 'btn btn-primary btn-sm', n ? 'Guardar como mi agenda' : 'La agenda compartida está vacía');
      save.type = 'button';
      save.disabled = !n;
      save.addEventListener('click', function () {
        if (!state.shared || !state.shared.length) return;
        state.agenda = state.shared.slice().filter(function (id) { return state.byId.has(id); });
        state.shared = null;
        saveLocalAgenda();
        stripAgendaParam();
        syncAgendaUI();
        toast('Guardada como tu agenda');
      });
      srow.appendChild(save);

      var dismiss = h('button', 'btn btn-secondary btn-sm', state.agenda.length ? 'Ver mi agenda' : 'Descartar');
      dismiss.type = 'button';
      dismiss.addEventListener('click', function () {
        state.shared = null;
        stripAgendaParam();
        syncAgendaUI();
        toast('Ahora ves tu agenda guardada');
      });
      srow.appendChild(dismiss);
      banner.appendChild(srow);
      root.appendChild(banner);
    }

    var actions = h('div', 'agenda-actions');
    var share = h('button', 'btn btn-primary btn-sm', 'Compartir agenda');
    share.type = 'button';
    share.id = 'shareBtn';
    share.disabled = !n;
    share.addEventListener('click', shareAgenda);
    var ics = h('button', 'btn btn-secondary btn-sm', 'Exportar .ics');
    ics.type = 'button';
    ics.id = 'icsBtn';
    ics.disabled = !n;
    ics.addEventListener('click', exportIcs);
    actions.appendChild(share);
    actions.appendChild(ics);
    root.appendChild(actions);

    if (!n) {
      var empty = h('div', 'agenda-empty');
      var p = h('p');
      p.appendChild(document.createTextNode('Todavía no sumaste eventos. Tocá el '));
      p.appendChild(h('b', '', '+'));
      p.appendChild(document.createTextNode(' en cualquier evento del cronograma o abrí un pin del mapa para agregarlo a tu agenda.'));
      empty.appendChild(p);
      root.appendChild(empty);
      return;
    }

    var conflicts = computeConflicts(list);
    var conflictMap = new Map();
    conflicts.forEach(function (pair) {
      var a = pair[0];
      var b = pair[1];
      if (!conflictMap.has(a.id)) conflictMap.set(a.id, new Set());
      if (!conflictMap.has(b.id)) conflictMap.set(b.id, new Set());
      conflictMap.get(a.id).add(b.numero);
      conflictMap.get(b.id).add(a.numero);
    });

    if (conflicts.length) {
      var warn = h('div', 'warn-box');
      warn.appendChild(h('strong', '', 'Hay horarios superpuestos'));
      var ul = h('ul');
      conflicts.forEach(function (pair) {
        var a = pair[0];
        var b = pair[1];
        ul.appendChild(h('li', '', '#' + a.numero + ' ' + a.nombre + ' (' + dayInfo(a.fecha).short + ', ' + fmtRange(a) + ') se superpone con #' + b.numero + ' ' + b.nombre + ' (' + dayInfo(b.fecha).short + ', ' + fmtRange(b) + ').'));
      });
      warn.appendChild(ul);
      root.appendChild(warn);
    }

    root.appendChild(h('p', 'agenda-summary', n + (n === 1 ? ' evento en tu agenda' : ' eventos en tu agenda')));

    list.forEach(function (e) {
      var row = h('div', 'row');
      row.dataset.agendaId = e.id;
      row.tabIndex = 0;
      row.setAttribute('role', 'button');

      var tp = timeParts(e);
      var time = h('span', 'row-time');
      if (tp.start) time.appendChild(h('span', 't-start', tp.start));
      if (tp.end) time.appendChild(h('span', 't-end', tp.end));

      var main = h('span', 'row-main');
      main.appendChild(h('span', 'row-name', e.nombre));
      main.appendChild(h('span', 'row-note', weekdayLong(e.fecha) + ' · ' + fmtRange(e) + (e.zona ? ' · ' + e.zona : '')));
      if (conflictMap.has(e.id)) {
        var others = Array.from(conflictMap.get(e.id)).map(function (x) { return '#' + x; }).join(', ');
        main.appendChild(h('span', 'conflict-note', 'Se superpone con ' + others));
      }

      row.appendChild(time);
      row.appendChild(main);
      row.appendChild(makeAddBtn(e, 'remove'));

      row.addEventListener('click', function (ev) {
        if (ev.target.closest && ev.target.closest('[data-remove-id]')) return;
        openAgendaEvent(e.id);
      });
      row.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openAgendaEvent(e.id);
        }
      });
      root.appendChild(row);
    });
  }

  // ---------- Resize e init ----------

  function layoutKey() {
    var vv = window.visualViewport;
    return window.innerWidth + 'x' + window.innerHeight + 'x' +
      (vv ? Math.round(vv.height) : 0) + 'x' + (isMobile() ? 'm' : 'd');
  }

  function onResize() {
    if (resizeQueued) return;
    resizeQueued = true;
    window.requestAnimationFrame(function () {
      resizeQueued = false;
      var m = isMobile();
      var mobileChanged = lastMobile !== null && lastMobile !== m;
      var key = layoutKey();
      if (key === lastLayoutKey && !mobileChanged) return;
      lastLayoutKey = key;
      layoutSheet();
      resizeMapIfNeeded();
      if (mobileChanged) {
        lastMobile = m;
        if (state.map) {
          if (state.day === 'houses') fitToHouses(false);
          else fitToEvents(filteredEvents(), false);
        }
      }
    });
  }

  function bindViewport() {
    window.addEventListener('resize', onResize, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onResize, { passive: true });
    }
    if (window.matchMedia) {
      var mq = window.matchMedia('(max-width: 899px)');
      if (mq.addEventListener) mq.addEventListener('change', onResize, { passive: true });
      else if (mq.addListener) mq.addListener(onResize);
    }
  }

  function recalcAfterFonts() {
    layoutSheet();
    resizeMapIfNeeded();
  }

  async function init() {
    bindChips();
    bindSheet();
    bindAgendaBtn();
    layoutSheet();
    lastMobile = isMobile();
    lastLayoutKey = layoutKey();
    bindViewport();

    var scheduleRoot = document.getElementById('viewSchedule');
    if (scheduleRoot) scheduleRoot.appendChild(h('p', 'list-loading', 'Cargando eventos…'));
    renderChips();

    var data;
    try {
      var res = await (eventsPromise || fetch(EVENTS_URL, { cache: 'no-cache' }));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json();
    } catch (err) {
      if (scheduleRoot) {
        scheduleRoot.textContent = '';
        scheduleRoot.appendChild(h('p', 'list-empty', 'No se pudieron cargar los eventos. Recargá la página o probá de nuevo en unos segundos.'));
      }
      scheduleMapLoad();
      return;
    }

    var raw = Array.isArray(data) ? data : (data && Array.isArray(data.eventos) ? data.eventos : []);
    state.events = raw.filter(function (e) {
      return e && typeof e.id === 'string' && typeof e.nombre === 'string';
    });
    state.byId = new Map(state.events.map(function (e) { return [e.id, e]; }));

    state.agenda = loadLocalAgenda();
    var shared = readSharedParam();
    if (shared !== null) state.shared = shared;

    renderChips();
    renderSchedule();
    renderAgenda();
    renderMarkers();

    if (state.shared !== null) {
      setTab('agenda');
    } else {
      state.tab = 'schedule';
      document.body.dataset.view = 'schedule';
      var vs = document.getElementById('viewSchedule');
      var va = document.getElementById('viewAgenda');
      if (vs) vs.hidden = false;
      if (va) va.hidden = true;
      updateSummary();
      if (!sheetTouched) {
        state.sheet = 'peek';
        layoutSheet();
        if (isMobile()) setSheet('peek');
      } else {
        layoutSheet();
      }
    }
    updateSummary();
    lastLayoutKey = layoutKey();

    // El mapa se carga después de pintar el cronograma (y del primer paint).
    scheduleMapLoad();

    try {
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(recalcAfterFonts, function () { /* seguimos igual */ });
      }
    } catch (err) { /* seguimos igual */ }
  }

  init();
})();

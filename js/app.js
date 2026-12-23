/* MetsiWatch by Root 7: demo, v3 (map first). Plain JavaScript, no build step.
   Satellite wet spots: real (Copernicus Sentinel-2), served from Supabase, with a local copy as fallback.
   Supply zones, zone water figures and sample crew results: made up for the demo (Root 7 test data). */
(function () {
  'use strict';
  var SUPABASE_URL = 'https://qevclchmziypuxbswxwi.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_78HeBUuWAA19xjHtM3dHpQ_DUpXjdWB';   // publishable key: read-only, row level security on
  var BASE = (document.currentScript && document.currentScript.dataset.base) || '';
  var AREA = (/[?&]area=([A-Z0-9]{2,8})/.exec(location.search) || [])[1] || 'SES';
  var QP = new URLSearchParams(location.search);
  var PLACE = (QP.get('p') || '').slice(0, 80);   // the town or suburb someone picked in search
  var NONE = !QP.get('area') && QP.get('place') && /^-?[0-9.]+,-?[0-9.]+$/.test(QP.get('at') || '') ? { name: QP.get('place').slice(0, 80), lat: +QP.get('at').split(',')[0], lon: +QP.get('at').split(',')[1] } : null;
  var DEMO = AREA === 'SES';   // only Seshego has the sample supply zones and water balance
  var DATA = DEMO ? BASE + 'data/' : BASE + 'data/areas/' + AREA + '/';
  var IMG = { w: 1392, h: 1020 };
  // Sample supply zones for the demo. A municipality's own zone boundaries replace these.
  var SPLIT = { lon: 29.40, lat: -23.855 };
  var ZONE_OF = function (s) { if (!DEMO) return null; return (s.lat >= SPLIT.lat ? (s.lon < SPLIT.lon ? 'Zone A' : 'Zone B') : (s.lon < SPLIT.lon ? 'Zone C' : 'Zone D')); };
  var OUT = {
    leak: { t: 'Leak found', c: '#7C3AED' },
    none: { t: 'No leak', c: '#3f6f5f' },
    other: { t: 'Something else', c: '#F2B45A', sub: 'garden, drain, sewer' },
    shut: { t: 'Could not get in', c: '#5b6670' }
  };
  var TARIFF = 23.55, STORE = DEMO ? 'metsiwatch-v3' : 'metsiwatch-v3-' + AREA, STREETS = DEMO ? 'metsiwatch-streets-v3' : 'metsiwatch-streets-v3-' + AREA;

  var S = { run: null, spots: [], bal: null, source: '', map: null, layers: {}, dots: {}, sel: null, tab: 'map', crewMode: false, sample: false, streets: {} };
  var $ = function (q, el) { return (el || document).querySelector(q); };
  var $$ = function (q, el) { return Array.prototype.slice.call((el || document).querySelectorAll(q)); };
  var fmt = function (n, d) {
    if (n == null || isNaN(n)) return '–';
    var f = Math.abs(n).toFixed(d || 0).split('.'), i = f[0].replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
    return (n < 0 ? '-' : '') + i + (f[1] ? '.' + f[1] : '');
  };
  var pct = function (x) { return x == null ? '–' : fmt(x * 100) + '%'; };
  var rand = function (r) { return r >= 1e6 ? 'R' + fmt(r / 1e6, 1) + ' m' : r >= 1e4 ? 'R' + fmt(r / 1e3) + ' k' : 'R' + fmt(r); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var icon = function (id) { return '<svg aria-hidden="true"><use href="#' + id + '"/></svg>'; };
  var line = function (b, key) { for (var i = 0; i < b.lines.length; i++) if (b.lines[i].key === key) return b.lines[i]; return null; };
  var dirs = function (s) { return 'https://www.google.com/maps/dir/?api=1&destination=' + s.lat + ',' + s.lon; };
  var byCode = function (c) { return S.by[c]; };

  /* ---------- saved state (this browser only) ---------- */
  var D = (function () { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { return null; } })() || {};
  D.jobs = D.jobs || null; D.visits = D.visits || {}; D.tariff = D.tariff || TARIFF; D.leakKl = D.leakKl || 5;
  function save() { try { localStorage.setItem(STORE, JSON.stringify(D)); } catch (e) { /* private mode: keep in memory */ } }

  /* ---------- data ---------- */
  function sb(path) {
    return fetch(SUPABASE_URL + '/rest/v1/' + path, { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }
  function load() {
    var local = fetch(DATA + 'hotspots.json').then(function (r) { if (!r.ok) throw new Error('This area is not on the list'); return r.json(); });
    var bal = DEMO ? fetch(BASE + 'data/balance-sample.json').then(function (r) { return r.json(); }) : Promise.resolve(null);
    var img = new Promise(function (ok) { var i = new Image(); i.onload = function () { IMG = { w: i.naturalWidth, h: i.naturalHeight }; ok(); }; i.onerror = ok; i.src = DATA + 'truecolour.jpg'; });
    var areas = fetch(BASE + 'data/areas/index.json').then(function (r) { return r.json(); }).then(function (a) { S.areas = a; areaList(); }).catch(function () { S.areas = []; });
    var live = !DEMO ? Promise.reject(new Error('static')) : Promise.all([sb('ls_areas?code=eq.' + AREA), sb('ls_spots?area_code=eq.' + AREA + '&order=rank.asc')])
      .then(function (r) {
        if (!r[0].length || (DEMO && !r[1].length)) throw new Error('empty');
        var a = r[0][0];
        return { source: 'Root 7 database (live)', run: { area: a.name, bbox_lonlat: a.bbox_lonlat, current_scenes: a.current_scenes, baseline_scene_count: a.baseline_scene_count, current_year: a.current_year, baseline_years: a.baseline_years, generated: a.generated_at, excluded: a.excluded, tile: a.tile, season: a.season, reliability: a.reliability, note: a.note },
          spots: r[1].map(function (s) { return { code: s.code, rank: s.rank, score: +s.score, lat: s.lat, lon: s.lon, area_m2: s.area_m2, contrast: +s.moisture_contrast, change: +s.moisture_change, persistence: +s.persistence, ndvi_now: +s.ndvi_now, ndvi_base: +s.ndvi_baseline, confidence: s.confidence || null, flags: s.flags || [] }; }) };
      });
    return Promise.all([live.catch(function () { return local.then(function (d) { return { source: DEMO ? 'copy saved with this page' : 'Root 7 screening of ' + d.run.area, run: d.run, spots: d.spots }; }); }), bal, img, areas])
      .then(function (r) { S.run = r[0].run; S.spots = r[0].spots; S.source = r[0].source; S.bal = r[1]; prep(); });
  }
  function prep() {
    var maxReal = 0;
    S.zones = !S.bal ? [] : Object.keys(S.bal.zones).sort().map(function (z) {
      var b = S.bal.zones[z], o = { name: z, b: b, siv: line(b, 'siv').volume, nrw: line(b, 'nrw'), real: line(b, 'real'), apparent: line(b, 'apparent'), billed: line(b, 'billedAuth'), unbilled: line(b, 'unbilledAuth') };
      maxReal = Math.max(maxReal, o.real.share); return o;
    });
    S.zoneBy = {}; S.zones.forEach(function (z) { S.zoneBy[z.name] = z; });
    S.n = S.run.current_scenes.length; S.by = {};
    S.spots.forEach(function (s) {
      s.zone = ZONE_OF(s); s.passes = Math.round(s.persistence * S.n);
      s.priority = s.zone ? s.score * (0.5 + 0.5 * S.zoneBy[s.zone].real.share / maxReal) : s.score;
      S.by[s.code] = s;
    });
    S.order = S.spots.slice().sort(function (a, b) { return b.priority - a.priority; });
    S.order.forEach(function (s, i) { s.crewRank = i + 1; s.tier = i < 15 ? 1 : i < 40 ? 2 : 3; });
    S.zones.forEach(function (z) { z.spots = S.spots.filter(function (s) { return s.zone === z.name; }); z.strong = z.spots.filter(function (s) { return s.tier === 1; }).length; });
    var m = /#crew=([A-Z0-9,-]+)/.exec(location.hash);
    if (m) { S.crewMode = true; S.jobs = m[1].split(',').filter(byCode); }
    else { if (!D.jobs) { D.jobs = S.order.slice(0, 5).map(function (s) { return s.code; }); save(); } S.jobs = D.jobs; }
    try { S.streets = JSON.parse(localStorage.getItem(STREETS) || '{}'); } catch (e) { S.streets = {}; }
  }
  function zl(s) { return s.zone || (s.confidence ? s.confidence + ' confidence' : ''); }
  function name(s) { return S.streets[s.code] || 'Wet spot ' + s.code.replace(/^[A-Z]+-/, ''); }
  function visit(code) { return D.visits[code] || (S.sample ? sampleVisits()[code] : null); }

  /* street names: OpenStreetMap names from OpenFreeMap's vector tiles (the same source GridTrace uses), cached in this browser */
  function loadStreets() {
    if (S.streets._v === 3) return;
    var Z = 14, N = Math.pow(2, Z);
    var tx = function (lon) { return Math.floor((lon + 180) / 360 * N); };
    var ty = function (lat) { var r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * N); };
    var keys = {}; S.spots.forEach(function (s) { keys[tx(s.lon) + '_' + ty(s.lat)] = 1; });
    var pts = [], places = [];
    Promise.all([import('https://cdn.jsdelivr.net/npm/@mapbox/vector-tile@2.0.3/+esm'), import('https://cdn.jsdelivr.net/npm/pbf@4.0.1/+esm'),
      fetch('https://tiles.openfreemap.org/planet').then(function (r) { return r.json(); })])
      .then(function (m) {
        var VT = m[0].VectorTile, Pbf = m[1].default, tpl = m[2].tiles[0];
        return Promise.all(Object.keys(keys).map(function (k) {
          var x = +k.split('_')[0], y = +k.split('_')[1];
          return fetch(tpl.replace('{z}', Z).replace('{x}', x).replace('{y}', y)).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
            var L = new VT(new Pbf(new Uint8Array(buf))).layers;
            var ll = function (ext, p) { var X = (x + p.x / ext) / N, Y = (y + p.y / ext) / N; return [Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180 / Math.PI, X * 360 - 180]; };
            if (L.transportation_name) for (var i = 0; i < L.transportation_name.length; i++) {
              var f = L.transportation_name.feature(i), nm = f.properties.name; if (!nm) continue;
              f.loadGeometry().forEach(function (line) {
                for (var j = 0; j < line.length; j++) {
                  pts.push(ll(f.extent, line[j]).concat(nm));
                  if (j) { var a = line[j - 1], c = line[j], st = Math.ceil(Math.hypot(c.x - a.x, c.y - a.y) / 30); for (var t = 1; t < st; t++) pts.push(ll(f.extent, { x: a.x + (c.x - a.x) * t / st, y: a.y + (c.y - a.y) * t / st }).concat(nm)); }
                }
              });
            }
            if (L.place) for (var q = 0; q < L.place.length; q++) {
              var g = L.place.feature(q), pn = g.properties['name:en'] || g.properties.name, cls = g.properties['class'];
              if (pn && /suburb|neighbourhood|quarter|village|town/.test(cls)) places.push(ll(g.extent, g.loadGeometry()[0][0]).concat(pn));
            }
          });
        }));
      })
      .then(function () {
        S.spots.forEach(function (s) {
          var k = Math.cos(s.lat * Math.PI / 180), best = {}, near = null, nd = Infinity;
          pts.forEach(function (p) { var dx = (p[1] - s.lon) * k, dy = p[0] - s.lat, d = dx * dx + dy * dy; if (!(p[2] in best) || d < best[p[2]]) best[p[2]] = d; });
          places.forEach(function (p) { var dx = (p[1] - s.lon) * k, dy = p[0] - s.lat, d = dx * dx + dy * dy; if (d < nd) { nd = d; near = p[2]; } });
          var lim = Math.pow(150 / 111320, 2);
          var names = Object.keys(best).filter(function (n) { return best[n] < lim; }).sort(function (a, b) { return best[a] - best[b]; }).slice(0, 2);
          var road = Object.keys(best).sort(function (a, b) { return best[a] - best[b]; })[0];
          if (names.length) S.streets[s.code] = names.join(' and ');
          else if (road && best[road] < Math.pow(500 / 111320, 2)) S.streets[s.code] = 'Near ' + road;
          else if (near && nd < Math.pow(8000 / 111320, 2)) S.streets[s.code] = 'Open ground near ' + near;
        });
        S.streets._v = 3;
        try { localStorage.setItem(STREETS, JSON.stringify(S.streets)); } catch (e) { /* ignore */ }
        refresh();
      })
      .catch(function () { /* keep spot numbers */ });
  }

  /* ---------- headline numbers ---------- */
  function kpis() {
    var lostR = S.bal ? line(S.bal.all, 'nrw').volume * D.tariff : 0, done = 0, leaks = 0;
    S.jobs.forEach(function (c) { if (visit(c)) done++; });
    S.spots.forEach(function (s) { var v = visit(s.code); if (v && v.o === 'leak') leaks++; });
    var tiles = [
      S.bal ? ['hot', 'g-rand', rand(lostR), 'water not paid for a year (sample)', 'zones'] : ['hot', 'g-rand', 'Add', 'billing totals to see water lost', 'zones'],
      ['', 'g-drop', fmt(S.spots.length), 'wet spots found by satellite', 'map'],
      ['ok', 'g-list', done + ' of ' + S.jobs.length, 'crew stops checked', 'crew'],
      ['ok', 'g-wrench', fmt(leaks), 'leaks found', 'results']
    ];
    $('#kpis').innerHTML = tiles.map(function (t) { return '<li class="' + t[0] + '"><button type="button" data-goto="' + t[4] + '">' + icon(t[1]) + '<span><b>' + t[2] + '</b><span>' + t[3] + '</span></span></button></li>'; }).join('');
    $('#tab-crew-n').textContent = S.jobs.length || '';
  }

  /* ---------- tabs ---------- */
  function tab(t, keepHash) {
    S.tab = t;
    $$('#tabs button').forEach(function (b) { if (b.dataset.tab === t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    ['map', 'crew', 'results', 'zones'].forEach(function (k) { $('#t-' + k).hidden = k !== t; });
    if (t === 'map') { initMap(); setTimeout(function () { S.map.invalidateSize(); }, 40); }
    if (t === 'crew') crewList();
    if (t === 'results') results();
    if (t === 'zones') zones();
    if (!keepHash && !S.crewMode) history.replaceState(null, '', '#' + t);
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab],[data-goto]'); if (!b) return;
    tab(b.dataset.tab || b.dataset.goto);
    if (b.dataset.goto) $('#tabs').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  /* ---------- map ---------- */
  function initMap() {
    if (S.map) return;
    var bb = S.run.bbox_lonlat, bounds = L.latLngBounds([bb[1], bb[0]], [bb[3], bb[2]]);
    S.bounds = bounds;
    if (!S.areas) S.areas = [];
    S.map = L.map('map', { zoomSnap: 0.25, minZoom: 6, maxZoom: 18, scrollWheelZoom: true, zoomControl: true });
    S.map.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(S.map);
    S.layers.photo = L.imageOverlay(DATA + 'truecolour.jpg', bounds, { attribution: 'Contains modified Copernicus Sentinel data ' + S.run.current_year }).addTo(S.map);
    S.layers.wet = L.imageOverlay(DATA + 'moisture.png', bounds, { opacity: 0.95 }).addTo(S.map);
    L.rectangle(bounds, { color: '#8ED8C2', weight: 2, dashArray: '8 6', fill: false, interactive: false }).addTo(S.map);
    (S.areas || []).forEach(function (a) {
      if (a.code === AREA || !a.bbox_lonlat) return; var b = a.bbox_lonlat;
      L.rectangle([[b[1], b[0]], [b[3], b[2]]], { color: '#8ED8C2', weight: 1.2, dashArray: '3 5', fillColor: '#8ED8C2', fillOpacity: 0.06 })
        .bindTooltip(esc(a.name) + ' · open', { sticky: true }).on('click', function (e) { L.DomEvent.stopPropagation(e); goArea(a.code); }).addTo(S.map);
    });
    S.layers.zones = L.layerGroup();
    if (DEMO) S.layers.zones.addTo(S.map); else { var tz = $('#tool-zones'); if (tz) tz.hidden = true; }
    if (DEMO) { var maxNrw = Math.max.apply(null, S.zones.map(function (z) { return z.nrw.share; }));
    [['Zone A', [SPLIT.lat, bb[0]], [bb[3], SPLIT.lon]], ['Zone B', [SPLIT.lat, SPLIT.lon], [bb[3], bb[2]]], ['Zone C', [bb[1], bb[0]], [SPLIT.lat, SPLIT.lon]], ['Zone D', [bb[1], SPLIT.lon], [SPLIT.lat, bb[2]]]].forEach(function (z) {
      var zo = S.zoneBy[z[0]], hot = zo.nrw.share / maxNrw;
      zo.rect = [z[1], z[2]];
      S.layers.zones.addLayer(L.rectangle([z[1], z[2]], { color: '#EDEAE3', weight: 1.2, dashArray: '4 5', fillColor: '#e8603c', fillOpacity: 0.05 + 0.13 * hot }).on('click', function (e) { L.DomEvent.stopPropagation(e); zoneCard(zo.name); }));
      S.layers.zones.addLayer(L.marker([z[2][0], z[1][1]], { interactive: true, keyboard: false, icon: L.divIcon({ className: 'mw-zlabel', html: '<b>' + z[0] + '</b> ' + pct(zo.nrw.share) + ' lost', iconSize: null, iconAnchor: [-6, -6] }) }).on('click', function () { zoneCard(zo.name); }));
    }); }
    S.layers.spots = L.layerGroup().addTo(S.map);
    S.spots.forEach(function (s) {
      var m = L.circleMarker([s.lat, s.lon], dotStyle(s)).on('click', function (e) { L.DomEvent.stopPropagation(e); select(s.code, false); });
      m.bindTooltip(name(s), { direction: 'top', offset: [0, -6] });
      S.dots[s.code] = m; S.layers.spots.addLayer(m);
    });
    var at = /[?&]at=(-?[0-9.]+),(-?[0-9.]+)/.exec(location.search);
    if (at && !NONE) { S.map.setView([+at[1], +at[2]], PLACE ? 14 : 15); if (PLACE) pin([+at[1], +at[2]], PLACE); } else if (NONE) S.map.setView([NONE.lat, NONE.lon], 13); else S.map.fitBounds(bounds, { padding: [10, 10] });
    S.map.on('moveend', list);
    S.map.on('click', function () { if (!$('#card').hidden) closeCard(); });
    $('#tool-wet').onclick = function () { toggle(this, 'wet'); };
    $('#tool-zones').onclick = function () { toggle(this, 'zones'); };
    $('#tool-key').onclick = function () { var o = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', o); $('#legend').hidden = !o; };
    list();
  }
  function toggle(btn, k) { var on = !btn.classList.contains('on'); btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', on); if (on) S.layers[k].addTo(S.map); else S.map.removeLayer(S.layers[k]); }
  function dotStyle(s) {
    var v = visit(s.code), sel = S.sel === s.code;
    var fill = v ? OUT[v.o].c : s.tier === 1 ? '#FF9C85' : s.tier === 2 ? '#F2B45A' : '#C9CED3';
    return { radius: sel ? 11 : s.tier === 1 ? 8 : 6, color: sel ? '#fff' : '#0C1016', weight: sel ? 3 : 1.5, fillColor: fill, fillOpacity: 1 };
  }
  function paint() { S.spots.forEach(function (s) { var m = S.dots[s.code]; if (m) { m.setStyle(dotStyle(s)); m.setTooltipContent(name(s)); } }); }
  function passDots(s, big) {
    var h = ''; for (var i = 0; i < S.n; i++) h += '<i class="' + (i < s.passes ? 'w' : '') + '"></i>';
    return '<span class="mw-dots' + (big ? ' big' : '') + '" role="img" aria-label="Wet in ' + s.passes + ' of ' + S.n + ' passes">' + h + '</span>';
  }
  function list() {
    if (!S.map) return;
    if (S.none) return noneList();
    var vb = S.map.getBounds(), inView = S.order.filter(function (s) { return vb.contains([s.lat, s.lon]); });
    var msg = $('#map-msg');
    if (!vb.intersects(S.bounds)) { msg.textContent = 'Outside the screened area. Root 7 screens a town on request.'; msg.className = 'gt-mapmsg bad'; msg.hidden = false; }
    else if (S.map.getZoom() < 12) { msg.textContent = 'Zoom in to see the wet spots'; msg.className = 'gt-mapmsg'; msg.hidden = false; }
    else msg.hidden = true;
    $('#list-title').textContent = inView.length === S.spots.length ? 'All wet spots' : 'Wet spots on screen';
    $('#list-sub').textContent = inView.length + ' of ' + S.spots.length + ' · ' + S.run.area;
    $('#spot-list').innerHTML = inView.length ? inView.map(function (s) {
      var v = visit(s.code);
      return '<li><button type="button" data-spot="' + s.code + '" aria-pressed="' + (S.sel === s.code) + '"><span class="gt-n t' + s.tier + '">' + s.crewRank + '</span>' +
        '<span class="gt-t">' + esc(name(s)) + '<small>' + zl(s) + ' ' + passDots(s) + (v ? ' <span class="gt-chk">' + OUT[v.o].t + '</span>' : '') + '</small></span>' +
        '<span class="mw-sc">' + fmt(s.score) + '<small>signal</small></span></button></li>';
    }).join('') : '<li class="gt-none">' + (S.spots.length ? (vb.intersects(S.bounds) ? 'No wet spots stood out right here. <button type="button" class="mw-linkbtn" id="show-all">Show all ' + S.spots.length + ' in ' + esc(S.run.area) + '</button>' : 'No wet spots here. Move the map to the dashed outline.') : 'No wet spots stood out in ' + esc(S.run.area) + ' this dry season. That can mean few leaks, or ground too green or too wet for the satellite to tell.') + '</li>';
  }
  $('#spot-list').addEventListener('click', function (e) { if (e.target.closest('#show-all')) { S.map.fitBounds(S.bounds, { padding: [10, 10] }); return; } var b = e.target.closest('[data-spot]'); if (b) select(b.dataset.spot, true); });

  /* ---------- the card beside the map (a sheet on phones) ---------- */
  // Bring the map and card fully into view under the sticky section bar, so nothing on the card needs scrolling to reach.
  function showStage() {
    var phone = window.matchMedia && matchMedia('(max-width:1000px)').matches;
    var el = phone ? $('#t-map .gt-map') : $('#t-map .gt-stage'); if (!el) return;
    var hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 72;
    var r = el.getBoundingClientRect(), top = r.top + scrollY - hh - $('#tabs').offsetHeight - 12;
    if (phone ? Math.abs(scrollY - top) > 40 : !(r.top >= 0 && r.bottom <= innerHeight)) scrollTo({ top: top, behavior: 'smooth' });
  }

  function openCard(html) {
    var c = $('#card'); c.innerHTML = html; c.hidden = false; c.scrollTop = 0;
    c.focus({ preventScroll: true });
    showStage();
  }
  function closeCard() {
    var prev = S.sel; S.sel = null; $('#card').hidden = true;
    if (prev && S.dots[prev]) S.dots[prev].setStyle(dotStyle(byCode(prev)));
    list();
  }
  function cardBar(label, cls) { return '<div class="gt-cardbar"><button type="button" class="gt-back" data-close>&larr; All wet spots</button><span class="gt-badge ' + (cls || '') + '">' + label + '</span><button type="button" class="gt-x" data-close aria-label="Close">' + icon('g-x') + '</button></div>'; }
  function select(code, fly) {
    var s = byCode(code); if (!s) return;
    if (S.tab !== 'map') tab('map');
    var prev = S.sel; S.sel = code;
    if (prev && S.dots[prev]) S.dots[prev].setStyle(dotStyle(byCode(prev)));
    if (S.dots[code]) { S.dots[code].setStyle(dotStyle(s)); S.dots[code].bringToFront(); }
    if (fly !== false) S.map.flyTo([s.lat, s.lon], Math.max(S.map.getZoom(), 16), { duration: 0.6 });
    var v = visit(code), z = S.zoneBy[s.zone], inJobs = S.jobs.indexOf(code) >= 0;
    var strength = s.score >= 75 ? 'strong' : s.score >= 60 ? 'medium' : 'weak';
    var badge = v ? [OUT[v.o].t, v.o === 'leak' ? 'chk' : 'none'] : [s.tier === 1 ? 'Check first' : s.tier === 2 ? 'Check next' : 'Weaker signal', s.tier === 1 ? '' : 'none'];
    var by = S.run.baseline_years;
    openCard(cardBar(badge[0], badge[1]) +
      '<h2>' + esc(name(s)) + '</h2><p class="gt-sub">Spot ' + s.code + (s.zone ? ' · ' + s.zone + ' (sample zone)' : '') + ' · number ' + s.crewRank + ' on the list</p>' +
      '<div class="mw-cardgrid"><div class="mw-chip" id="chip" role="img" aria-label="Close-up satellite view, wet ground in blue"></div>' +
      '<div class="mw-sig"><b>' + fmt(s.score) + '</b><span>of 100<br>' + strength + ' signal</span></div></div>' +
      '<p class="gt-cap">Wet in <b>' + s.passes + ' of ' + S.n + '</b> dry-season passes, ' + S.run.current_year + '</p>' + passDots(s, true) +
      '<div class="gt-icons mw-why">' +
        '<span>' + icon('g-ring') + 'Wetter than <b>nearby ground</b></span>' +
        '<span>' + icon('g-new') + (s.change > 0 ? 'Wetter than in <b>' + by[0] + '–' + String(by[by.length - 1]).slice(2) + '</b>' : 'Also wet in <b>past years</b>') + '</span>' +
        '<span>' + icon('g-area') + '<b>' + fmt(s.area_m2) + ' m²</b> wet patch</span>' +
      '</div>' +
      (s.confidence ? '<div class="mw-conf c-' + s.confidence.toLowerCase() + '"><b>' + esc(s.confidence) + ' confidence</b>' +
        (s.flags && s.flags.length ? '<ul>' + s.flags.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>' : '<span>No roof, paving or garden signs found</span>') + '</div>' : '') +
      (z ? '<div class="mw-zline"><span>' + s.zone + ' loses</span><span class="gt-gapbar"><i class="b" style="width:' + (100 - z.nrw.share * 100) + '%"></i><i class="u" style="width:' + (z.nrw.share * 100) + '%"></i></span><b>' + pct(z.nrw.share) + '</b></div>' : '') +
      (v ? '<ul class="gt-vhere"><li><span class="gt-vtag ' + (v.o === 'leak' ? 'bad' : 'ok') + '">' + OUT[v.o].t + '</span> ' + esc(new Date(v.t).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })) + (v.note ? ' · ' + esc(v.note) : '') + (v.sample ? ' · sample' : '') + '</li></ul>' : '') +
      '<div class="gt-acts3">' +
        '<a class="gt-act main" target="_blank" rel="noopener" href="' + dirs(s) + '">' + icon('g-dir') + 'Directions</a>' +
        (inJobs ? '<span class="gt-act done">' + icon('g-check') + 'On crew list</span>' : '<button type="button" class="gt-act" data-add="' + code + '">' + icon('g-plus') + 'Add to crew list</button>') +
        '<button type="button" class="gt-act" data-record="' + code + '">' + icon('g-cam') + 'Record visit</button>' +
      '</div><div data-vslot="' + code + '"></div>' +
      '<details class="gt-more"><summary>Satellite readings</summary>' +
        '<p><b>Moisture above nearby ground:</b> +' + fmt(s.contrast, 2) + ' NDMI</p><p><b>Change from earlier years:</b> ' + (s.change >= 0 ? '+' : '') + fmt(s.change, 2) + ' NDMI</p>' +
        '<p><b>Greenness now, before:</b> ' + fmt(s.ndvi_now, 2) + ', ' + fmt(s.ndvi_base, 2) + ' NDVI</p><p><b>GPS:</b> ' + s.lat.toFixed(5) + ', ' + s.lon.toFixed(5) + '</p></details>');
    chip(s);
    $$('#spot-list [data-spot]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.spot === code); });
  }
  function zoneCard(zn) {
    var z = S.zoneBy[zn]; if (!z) return;
    if (S.tab !== 'map') tab('map');
    if (S.sel && S.dots[S.sel]) { var p = S.sel; S.sel = null; S.dots[p].setStyle(dotStyle(byCode(p))); }
    S.sel = null;
    var lostR = z.nrw.volume * D.tariff;
    openCard(cardBar('Supply zone', 'none') +
      '<h2>' + z.name + '</h2><p class="gt-sub">Sample figures, 12 months</p>' +
      '<div class="gt-loss"><b>' + pct(z.nrw.share) + '</b><span>of its water is lost</span></div>' + bar100(z) +
      '<div class="gt-icons"><span>' + icon('g-rand') + '<b>' + rand(lostR) + '</b> a year not paid for</span><span>' + icon('g-drop') + '<b>' + z.spots.length + '</b> wet spots, ' + z.strong + ' to check first</span></div>' +
      '<div class="gt-acts3 mw-acts2"><button type="button" class="gt-act main" data-zoomzone="' + z.name + '">' + icon('g-map') + 'Show its spots</button><button type="button" class="gt-act" data-goto="zones">' + icon('g-chart') + 'All zones</button></div>');
  }
  function bar100(z) {
    var parts = [['billed', z.billed.volume, '#8ED8C2', 'Billed'], ['ok', z.unbilled.volume, '#4E9C88', 'Used, not billed'], ['paper', z.apparent.volume, '#A3ACB6', 'Meter and billing gaps'], ['leak', z.real.volume, '#e8603c', 'Leaks']];
    return '<div class="mw-bar100" role="img" aria-label="' + parts.map(function (p) { return p[3] + ' ' + pct(p[1] / z.siv); }).join(', ') + '">' +
      parts.map(function (p) { return '<i class="' + p[0] + '" style="flex:' + p[1] + ';background:' + p[2] + '"><span>' + fmt(p[1] / z.siv * 100) + '</span></i>'; }).join('') + '</div>';
  }
  function px(s) {
    var bb = S.run.bbox_lonlat, m = function (lat) { return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)); };
    return { x: (s.lon - bb[0]) / (bb[2] - bb[0]) * IMG.w, y: (m(bb[3]) - m(s.lat)) / (m(bb[3]) - m(bb[1])) * IMG.h };
  }
  function chip(s) {
    var el = $('#chip'); if (!el) return;
    var w = el.clientWidth || 160, h = el.clientHeight || 110, z = 4, p = px(s);
    el.style.backgroundImage = 'url(' + DATA + 'moisture.png), url(' + DATA + 'truecolour.jpg)';
    el.style.backgroundSize = (IMG.w * z) + 'px ' + (IMG.h * z) + 'px';
    el.style.backgroundPosition = [0, 1].map(function () { return (w / 2 - p.x * z) + 'px ' + (h / 2 - p.y * z) + 'px'; }).join(',');
  }
  $('#card').addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) { closeCard(); return; }
    var a = e.target.closest('[data-add]'); if (a) { addJob(a.dataset.add); select(a.dataset.add, false); return; }
    var z = e.target.closest('[data-zoomzone]'); if (z) { var zo = S.zoneBy[z.dataset.zoomzone]; closeCard(); S.map.fitBounds(zo.rect, { padding: [10, 10] }); }
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#card').hidden) closeCard(); });

  /* ---------- recording a visit (card and crew list) ---------- */
  document.addEventListener('click', function (e) {
    var r = e.target.closest('[data-record]'); if (!r) return;
    var code = r.dataset.record, slot = $('[data-vslot="' + code + '"]', r.closest('.gt-card,.gt-job') || document);
    if (!slot) return;
    if (slot.innerHTML) { slot.innerHTML = ''; return; }
    var v = D.visits[code] || {};
    slot.innerHTML = '<form class="gt-vform" data-vform="' + code + '"><h3>What did the crew find?</h3><div class="gt-vopts">' +
      Object.keys(OUT).map(function (k) { return '<label><input type="radio" name="o" value="' + k + '"' + (v.o === k ? ' checked' : '') + ' required>' + OUT[k].t + (OUT[k].sub ? '<small>&nbsp;(' + OUT[k].sub + ')</small>' : '') + '</label>'; }).join('') +
      '</div><div class="pd-field"><label for="vn-' + code + '">Note (optional)</label><input class="pd-input" id="vn-' + code + '" name="note" maxlength="140" value="' + esc(v.note || '') + '" placeholder="Burst 50 mm main, reported for repair"></div>' +
      '<div class="pd-btns"><button class="btn btn-primary" type="submit">Save</button>' + (D.visits[code] ? '<button class="btn btn-ghost" type="button" data-unvisit="' + code + '">Clear</button>' : '') + '</div>' +
      '<small class="gt-hint">Saved in this browser for the demo.</small></form>';
    slot.querySelector('input').focus({ preventScroll: true });
    slot.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  document.addEventListener('submit', function (e) {
    var f = e.target.closest('[data-vform]'); if (!f) return; e.preventDefault();
    var code = f.dataset.vform, o = f.querySelector('input[name=o]:checked'); if (!o) return;
    D.visits[code] = { o: o.value, note: f.querySelector('[name=note]').value.trim(), t: new Date().toISOString() }; save();
    toast('Saved: ' + OUT[o.value].t + ' at ' + name(byCode(code)));
    refresh(code);
  });
  document.addEventListener('click', function (e) { var u = e.target.closest('[data-unvisit]'); if (u) { delete D.visits[u.dataset.unvisit]; save(); refresh(u.dataset.unvisit); } });

  /* ---------- crew list ---------- */
  function addJob(code) { if (S.jobs.indexOf(code) < 0) { S.jobs.push(code); if (!S.crewMode) { D.jobs = S.jobs; save(); } toast(name(byCode(code)) + ' added to the crew list'); kpis(); } }
  function crewList() {
    var jobs = S.jobs.map(byCode).sort(function (a, b) { return a.crewRank - b.crewRank; }), done = jobs.filter(function (s) { return visit(s.code); }).length;
    $('#job-count').textContent = jobs.length ? jobs.length + ' stops · ' + done + ' checked · strongest first' : 'No stops yet';
    $('#job-list').innerHTML = jobs.length ? jobs.map(function (s, i) {
      var v = visit(s.code);
      return '<li class="gt-job"><div class="gt-jobtop"><span class="gt-n">' + (i + 1) + '</span><span><b>' + esc(name(s)) + '</b><small>Spot ' + s.code + ' · ' + zl(s) + ' · ' + fmt(s.area_m2) + ' m² wet</small></span></div>' +
        '<div class="gt-jobstat">' + (v ? '<span class="gt-vtag ' + (v.o === 'leak' ? 'bad' : 'ok') + '">' + OUT[v.o].t + '</span>' + (v.note ? ' ' + esc(v.note) : '') : '<span class="gt-vtag none">Not visited</span>') + '</div>' +
        '<div class="gt-jobacts"><a class="pd-btn" target="_blank" rel="noopener" href="' + dirs(s) + '">' + icon('g-dir') + 'Directions</a><button class="pd-btn" type="button" data-show="' + s.code + '">' + icon('g-map') + 'Map</button><button class="pd-btn" type="button" data-record="' + s.code + '">' + icon('g-cam') + 'Record visit</button>' +
        (S.crewMode ? '' : '<button class="pd-btn quiet" type="button" data-drop="' + s.code + '">Remove</button>') + '</div><div class="gt-vcell" data-vslot="' + s.code + '"></div></li>';
    }).join('') : '<li class="gt-empty2">Add spots from the map, or add the next 5 below.</li>';
    var sugg = S.order.filter(function (s) { return S.jobs.indexOf(s.code) < 0; }).slice(0, 5);
    $('#sugg-wrap').hidden = S.crewMode || !sugg.length;
    $('#sugg-list').innerHTML = sugg.map(function (s) {
      return '<li class="gt-job"><div class="gt-jobtop"><span class="gt-n">' + s.crewRank + '</span><span><b>' + esc(name(s)) + '</b><small>' + zl(s) + ' · signal ' + fmt(s.score) + '</small></span></div><div class="gt-jobacts"><button class="pd-btn" type="button" data-addjob="' + s.code + '">' + icon('g-plus') + 'Add</button><button class="pd-btn quiet" type="button" data-show="' + s.code + '">Map</button></div></li>';
    }).join('');
  }
  document.addEventListener('click', function (e) {
    var b;
    if ((b = e.target.closest('[data-show]'))) { tab('map'); setTimeout(function () { select(b.dataset.show, true); }, 60); return; }
    if ((b = e.target.closest('[data-addjob]'))) { addJob(b.dataset.addjob); crewList(); return; }
    if ((b = e.target.closest('[data-drop]'))) { S.jobs.splice(S.jobs.indexOf(b.dataset.drop), 1); D.jobs = S.jobs; save(); kpis(); crewList(); }
  });
  $('#add-top').onclick = function () { S.order.filter(function (s) { return S.jobs.indexOf(s.code) < 0; }).slice(0, 5).forEach(function (s) { S.jobs.push(s.code); }); D.jobs = S.jobs; save(); kpis(); crewList(); };
  $('#send-crew').onclick = function () {
    var url = location.href.split('#')[0] + '#crew=' + S.jobs.join(',');
    if (navigator.share && matchMedia('(max-width:1000px)').matches) { navigator.share({ title: 'MetsiWatch crew list', url: url }).catch(function () {}); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { toast('Crew link copied. Paste it into WhatsApp or email.'); }, function () { window.prompt('Copy this crew link', url); });
  };
  $('#export-jobs').onclick = function () {
    var rows = [['Order', 'Place', 'Spot', DEMO ? 'Zone (sample)' : 'Area', 'Signal (of 100)', 'Wet passes', 'Wet patch m2', 'Latitude', 'Longitude', 'Directions', 'Crew found', 'Note']]
      .concat(S.jobs.map(byCode).sort(function (a, b) { return a.crewRank - b.crewRank; }).map(function (s, i) { var v = visit(s.code) || {}; return [i + 1, name(s), s.code, s.zone || S.run.area, s.score, s.passes + ' of ' + S.n, s.area_m2, s.lat, s.lon, dirs(s), v.o ? OUT[v.o].t : '', v.note || '']; }));
    var blob = new Blob(['\ufeff' + rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n')], { type: 'text/csv' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'metsiwatch-crew-list-' + AREA.toLowerCase() + '.csv'; document.body.appendChild(a); a.click(); a.remove();
  };
  $('#print-jobs').onclick = function () { window.print(); };

  /* ---------- results ---------- */
  var SAMPLE_OUT = ['leak', 'leak', 'other', 'leak', 'none', 'leak', 'shut', 'leak', 'other', 'leak', 'none', 'leak'];
  function sampleVisits() {
    if (S._sv) return S._sv;
    var o = {}, d0 = Date.parse('2026-10-05T09:00:00Z');
    S.order.slice(0, SAMPLE_OUT.length).forEach(function (s, i) { o[s.code] = { o: SAMPLE_OUT[i], t: new Date(d0 + i * 86400000 * 1.5).toISOString(), note: SAMPLE_OUT[i] === 'other' ? 'Garden tap left open' : '', sample: true }; });
    return (S._sv = o);
  }
  function results() {
    var all = {}; Object.keys(D.visits).forEach(function (k) { all[k] = D.visits[k]; });
    if (S.sample) { var sv = sampleVisits(); Object.keys(sv).forEach(function (k) { if (!all[k]) all[k] = sv[k]; }); }
    var codes = Object.keys(all).filter(byCode), n = codes.length, count = {};
    Object.keys(OUT).forEach(function (k) { count[k] = 0; });
    codes.forEach(function (c) { count[all[c].o]++; });
    var kl = count.leak * D.leakKl * 30;
    $('#saved-kl').textContent = fmt(kl) + ' kl';
    $('#saved-r').textContent = count.leak ? 'About ' + rand(kl * D.tariff) + ' a month at R' + fmt(D.tariff, 2) + ' per kl, once the ' + count.leak + ' leak' + (count.leak === 1 ? ' is' : 's are') + ' repaired' : 'Grows with each leak found';
    $('#visit-sub').textContent = n ? n + ' spots visited' + (S.sample ? ', including sample results' : '') : 'No visits recorded yet. Record one from the map or the crew list.';
    $('#outcome-bar').innerHTML = n ? Object.keys(OUT).map(function (k) { return count[k] ? '<i style="flex:' + count[k] + ';background:' + OUT[k].c + '" title="' + OUT[k].t + ' ' + count[k] + '"></i>' : ''; }).join('') : '';
    $('#outcome-key').innerHTML = Object.keys(OUT).map(function (k) { return '<li><i style="background:' + OUT[k].c + '"></i>' + OUT[k].t + ' <b>' + count[k] + '</b></li>'; }).join('');
    var tried = n - count.shut;
    $('#hit').innerHTML = tried ? '<b>' + pct(count.leak / tried) + '</b> of spots checked had a leak' : '';
    $('#visit-list').innerHTML = codes.sort(function (a, b) { return all[b].t < all[a].t ? -1 : 1; }).map(function (c) {
      var v = all[c], s = byCode(c);
      return '<li><div class="gt-vmain"><span class="gt-vtag ' + (v.o === 'leak' ? 'bad' : 'ok') + '">' + OUT[v.o].t + '</span>' + (v.sample ? '<span class="pd-tag">sample</span>' : '') +
        '<b>' + esc(name(s)) + '</b><small>' + zl(s) + ' · ' + new Date(v.t).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) + '</small>' + (v.note ? '<p>' + esc(v.note) + '</p>' : '') + '</div>' +
        '<div class="gt-vacts"><button class="pd-btn quiet" type="button" data-show="' + c + '">See on map</button></div></li>';
    }).join('');
    $('#toggle-sample').textContent = S.sample ? 'Hide sample results' : 'Show sample results';
    $('#leak-kl').value = D.leakKl; $('#leak-kl-o').textContent = D.leakKl;
  }
  $('#toggle-sample').onclick = function () { S.sample = !S.sample; refresh(); };
  if (!DEMO) $('#toggle-sample').hidden = true;
  $('#leak-kl').oninput = function () { D.leakKl = +this.value; save(); results(); };

  /* ---------- water lost by zone ---------- */
  var FIX = {
    unmetered: ['g-meter', 'homes with no meter, on a flat rate', 'Meter team: fit meters'],
    stuck: ['g-meter', 'meters stuck on zero for 3+ months', 'Meter readers: replace'],
    estimates: ['g-bill', 'accounts on estimates for 3+ months', 'Meter readers: read them'],
    unbilled: ['g-bill', 'accounts using water, not billed', 'Revenue: fix the account'],
    litres: ['g-bill', 'reading about 1,000 times too high', 'Billing: correct the bill'],
    'bulk-gap': ['g-meter', 'bulk meter reading missing', 'Bulk meters: repair'],
    'bulk-estimated': ['g-meter', 'bulk meter readings estimated', 'Bulk meters: read or repair']
  };
  function zones() {
    var empty = $('#zones-empty');
    if (!S.bal) {
      if (!empty) $('#zone-cards').insertAdjacentHTML('beforebegin', '<div class="gt-note mw-empty" id="zones-empty">' + icon('g-bill') + '<p><b>See where the water goes in ' + esc(S.run.area) + '.</b> Add the bulk meter readings and billing totals for each supply zone, and MetsiWatch works out how much water each zone loses and what it costs. Root 7 sets this up with your water and revenue teams.</p></div>');
      [$('#t-zones .gt-panehead .gt-pill'), $('#zone-cards'), $('#zone-key'), $('#fixes'), $('#fixes').previousElementSibling].forEach(function (el) { if (el) el.hidden = true; });
      $('#t-zones .gt-sethint').textContent = 'Set your own tariff. Until you do, MetsiWatch uses R23.55, Polokwane\'s 2026/27 rate, to value water saved.';
      $('#set-tariff').value = D.tariff;
      return;
    }
    var zs = S.zones.slice().sort(function (a, b) { return b.nrw.share - a.nrw.share; });
    $('#zone-cards').innerHTML = zs.map(function (z, i) {
      return '<article class="mw-zone' + (i === 0 ? ' top' : '') + '"><div class="mw-zhead"><h3>' + z.name + '</h3>' + (i === 0 ? '<span class="gt-badge">Most lost</span>' : '') + '</div>' +
        '<div class="mw-zbig"><b>' + pct(z.nrw.share) + '</b><span>lost</span></div>' + bar100(z) +
        '<div class="mw-znums"><span>' + icon('g-rand') + '<b>' + rand(z.nrw.volume * D.tariff) + '</b> a year</span><span>' + icon('g-drop') + '<b>' + z.spots.length + '</b> wet spots</span></div>' +
        '<button class="pd-btn" type="button" data-zonemap="' + z.name + '">' + icon('g-map') + 'Show on map</button></article>';
    }).join('');
    $('#zone-key').innerHTML = [['#8ED8C2', 'Billed'], ['#4E9C88', 'Used, not billed'], ['#A3ACB6', 'Meter and billing gaps'], ['#e8603c', 'Leaks']].map(function (k) { return '<span><i style="background:' + k[0] + '"></i>' + k[1] + '</span>'; }).join('');
    $('#fixes').innerHTML = S.bal.findings.filter(function (f) { return FIX[f.kind]; }).map(function (f) {
      var x = FIX[f.kind];
      return '<li>' + icon(x[0]) + '<span><b>' + fmt(f.count) + '</b> ' + x[1] + '<small>' + x[2] + (f.rand ? ' · about ' + rand(f.rand) + ' a year' : '') + '</small></span></li>';
    }).join('');
    $('#set-tariff').value = D.tariff;
  }
  document.addEventListener('click', function (e) { var b = e.target.closest('[data-zonemap]'); if (b) { tab('map'); var zo = S.zoneBy[b.dataset.zonemap]; setTimeout(function () { S.map.fitBounds(zo.rect, { padding: [10, 10] }); zoneCard(zo.name); }, 80); } });
  $('#set-tariff').onchange = function () { var v = +this.value; if (v > 0) { D.tariff = v; save(); kpis(); zones(); } };

  /* ---------- area panel, toast, refresh ---------- */
  $('#area-btn').onclick = function () { var o = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded', o); $('#area-panel').hidden = !o; if (o) setTimeout(function () { $('#q').focus(); }, 30); };
  function goArea(code, at, nm) { location.href = location.pathname + '?area=' + code + (at ? '&at=' + at[0].toFixed(5) + ',' + at[1].toFixed(5) : '') + (nm ? '&p=' + encodeURIComponent(nm) : ''); }
  function areaList(filter) {
    var f = (filter || '').toLowerCase(), a = (S.areas || []).filter(function (x) { return !f || x.name.toLowerCase().indexOf(f) >= 0; });
    $('#area-more').hidden = !!f || (S.areas || []).length <= 12; $('#area-list').classList.toggle('open', !!f || S.areaOpen || (S.areas || []).length <= 12);
    $('#area-count').textContent = f ? '(' + a.length + ' of ' + (S.areas || []).length + ')' : a.length ? '(' + a.length + ')' : '';
    $('#area-more').textContent = S.areaOpen ? 'Show fewer' : 'Show all ' + a.length + ' screened places';
    $('#area-list').innerHTML = a.map(function (x) {
      return '<li><button type="button" data-area="' + esc(x.code) + '"' + (x.code === AREA ? ' aria-current="true"' : '') + '>' + esc(x.name) + (x.reliability === 'low' ? '<small>less reliable</small>' : '') + '</button></li>';
    }).join('') || '<li class="mw-noarea">No screened place matches. Pick a result above to see it on the map.</li>';
  }
  $('#area-more').onclick = function () { S.areaOpen = !S.areaOpen; areaList($('#q').value.trim()); };
  $('#area-list').addEventListener('click', function (e) { var b = e.target.closest('[data-area]'); if (b && b.dataset.area !== AREA) goArea(b.dataset.area); });
  function rpc(fn, body) {
    return fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.message || r.status); return j; }); });
  }
  var KIND = { city: 'City', town: 'Town', village: 'Village', suburb: 'Suburb', neighbourhood: 'Neighbourhood', quarter: 'Area', hamlet: 'Settlement', locality: 'Place', township: 'Township' };
  var sq = 0, st;
  $('#q').addEventListener('input', function () { var v = this.value.trim(); clearTimeout(st); areaList(v.length >= 2 ? v : ''); if (v.length < 2) { $('#q-results').hidden = true; return; } st = setTimeout(function () { searchPlaces(v); }, 220); });
  $('#search').addEventListener('submit', function (e) { e.preventDefault(); var v = $('#q').value.trim(); if (v.length >= 2) searchPlaces(v); });
  $('#q').addEventListener('keydown', function (e) {
    var opts = $$('li[role="option"]', $('#q-results')); if (!opts.length || $('#q-results').hidden) return;
    var cur = -1; opts.forEach(function (o, i) { if (o.getAttribute('aria-selected') === 'true') cur = i; });
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); var n = (cur + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; opts.forEach(function (o, i) { o.setAttribute('aria-selected', String(i === n)); }); }
    else if (e.key === 'Enter' && cur >= 0) { e.preventDefault(); opts[cur].click(); }
    else if (e.key === 'Escape') $('#q-results').hidden = true;
  });
  function searchPlaces(v) {
    var seq = ++sq, list = $('#q-results');
    list.hidden = false; list.innerHTML = '<li class="ml-none">Searching…</li>'; $('#q').setAttribute('aria-expanded', 'true');
    rpc('gt_search_places', { q: v, n: 8 }).then(function (d) {
      if (seq !== sq) return;
      var items = (d || []).map(function (p) { return { name: p.name, sub: [KIND[p.kind] || p.kind, p.parent].filter(Boolean).join(' · '), lat: +p.lat, lon: +p.lon }; });
      list.innerHTML = items.length ? items.map(function (it, i) { return '<li role="option" data-i="' + i + '" tabindex="-1">' + esc(it.name) + '<span>' + esc(it.sub) + '</span></li>'; }).join('') : '<li class="ml-none">No town or suburb by that name. Try a nearby town.</li>';
      $$('li[data-i]', list).forEach(function (li) { li.addEventListener('click', function () { var it = items[+li.dataset.i]; list.hidden = true; $('#q').setAttribute('aria-expanded', 'false'); $('#q').value = it.name; place(it); }); });
    }).catch(function () { if (seq === sq) list.innerHTML = '<li class="ml-none">Search is not working right now. Please try again.</li>'; });
  }
  function place(it) {
    var box = $('#area-result');
    box.innerHTML = '<p class="pd-msg">Looking for ' + esc(it.name) + '…</p>';
    Promise.resolve((S.areas || []).filter(function (a) { var b = a.bbox_lonlat; return it.lon >= b[0] && it.lon <= b[2] && it.lat >= b[1] && it.lat <= b[3]; })).then(function (a) {
      if (a && a.length) {
        if (a[0].code === AREA && !S.none) { box.innerHTML = ''; $('#area-btn').click(); tab('map'); S.map.setView([it.lat, it.lon], 14); pin([it.lat, it.lon], it.name); PLACE = it.name; history.replaceState(null, '', location.pathname + '?area=' + AREA + '&at=' + it.lat.toFixed(5) + ',' + it.lon.toFixed(5) + '&p=' + encodeURIComponent(it.name)); facts(true); return; }
        goArea(a[0].code, [it.lat, it.lon], it.name); return;
      }
      if (true) { box.innerHTML = ''; $('#area-btn').setAttribute('aria-expanded', 'false'); $('#area-panel').hidden = true; noScreen(it); return;
      }
      box.innerHTML = '<div class="mw-ask">' + icon('g-sat') + '<div><b>' + esc(it.name) + ' is not screened yet.</b><p>Root 7 screens places in the order they are asked for, from the same satellite passes. Ask for it and it joins the list.</p>' +
        '<button type="button" class="btn btn-primary" id="ask-screen">Ask for ' + esc(it.name) + ' to be screened</button></div></div>';
      $('#ask-screen').onclick = function () {
        var b = this; b.disabled = true; b.textContent = 'Sending…';
        rpc('ls_request_area', { p_place: it.name, p_lat: it.lat, p_lon: it.lon }).then(function (r) {
          var q = r && r[0] || {}, n = q.queue_position;
          b.outerHTML = '<p class="mw-asked">' + icon('g-check') + '<span><b>Asked.</b> ' + (q.status === 'screening' ? 'It is being screened now.' : n > 1 ? 'It is number ' + n + ' on the list.' : 'It is next on the list.') + ' Search for it again in a day or two.</span></p>';
        }).catch(function (e) { b.disabled = false; b.textContent = 'Try again'; toast(String(e.message || 'That did not send. Please try again.')); });
      };
    }).catch(function () { box.innerHTML = '<p class="pd-msg">That did not work. Please try again.</p>'; });
  }
  document.addEventListener('click', function (e) { if (!e.target.closest('.mw-search')) $('#q-results').hidden = true; });


  /* ---------- a picked town or suburb: its pin, and the not-screened view ---------- */
  function pin(ll, nm) {
    if (S.pin) S.map.removeLayer(S.pin);
    S.pin = L.marker(ll, { keyboard: false, icon: L.divIcon({ className: 'mw-pin', html: '<span>' + esc(nm) + '</span>', iconSize: null, iconAnchor: [0, 0] }) }).addTo(S.map);
  }
  var KM = function (a, b) { var dy = (a.lat - b.lat) * 111, dx = (a.lon - b.lon) * 111 * Math.cos(a.lat * Math.PI / 180); return Math.sqrt(dx * dx + dy * dy); };
  function nearest(it) {
    var best = null;
    (S.areas || []).forEach(function (a) { var b = a.bbox_lonlat, c = { lat: (b[1] + b[3]) / 2, lon: (b[0] + b[2]) / 2 }, d = KM(it, c); if (!best || d < best.d) best = { a: a, d: d }; });
    return best;
  }
  function noScreen(it) {
    S.none = it; S.sel = null; closeCard();
    history.replaceState(null, '', location.pathname + '?place=' + encodeURIComponent(it.name) + '&at=' + it.lat.toFixed(5) + ',' + it.lon.toFixed(5));
    document.body.classList.add('mw-none');
    $('#area-name').textContent = it.name;
    $('#area-when').textContent = 'Not screened yet';
    document.title = 'MetsiWatch · ' + it.name + ' (not screened yet)';
    tab('map');
    var DX = 0.035, DY = 0.025;
    if (S.noneBox) S.map.removeLayer(S.noneBox);
    S.noneBox = L.rectangle([[it.lat - DY, it.lon - DX], [it.lat + DY, it.lon + DX]], { color: '#F2B45A', weight: 2, dashArray: '8 6', fillColor: '#F2B45A', fillOpacity: 0.07, interactive: false }).addTo(S.map);
    pin([it.lat, it.lon], it.name);
    S.map.setView([it.lat, it.lon], 13);
    noneList();
  }
  function noneList() {
    var it = S.none, n = nearest(it), msg = $('#map-msg');
    msg.textContent = it.name + ' is not screened yet, so no wet spots are shown here.'; msg.className = 'gt-mapmsg bad'; msg.hidden = false;
    $('#list-title').textContent = 'Not screened yet';
    $('#list-sub').textContent = it.name;
    $('#spot-list').innerHTML = '<li class="mw-nonecard"><div class="mw-ask">' + icon('g-sat') + '<div><b>' + esc(it.name) + ' has not been screened yet.</b>' +
      '<p>The map shows where it is, but no satellite check has been run here, so it does not mean there are no leaks. Ask for it and Root 7 screens it from the same satellite passes, usually within a day or two.</p>' +
      '<button type="button" class="btn btn-primary" id="ask-screen">Ask for ' + esc(it.name) + ' to be screened</button></div></div></li>' +
      (n ? '<li class="mw-nearest"><button type="button" data-area="' + esc(n.a.code) + '">' + icon('g-pin') + '<span>Nearest screened place<b>' + esc(n.a.name) + '</b><small>About ' + fmt(n.d) + ' km away</small></span></button></li>' : '');
    var nb = $('.mw-nearest [data-area]'); if (nb) nb.onclick = function () { goArea(this.dataset.area); };
    $('#ask-screen').onclick = function () {
      var b = this; b.disabled = true; b.textContent = 'Sending…';
      rpc('ls_request_area', { p_place: it.name, p_lat: it.lat, p_lon: it.lon }).then(function (r) {
        var q = r && r[0] || {}, k = q.queue_position;
        b.outerHTML = '<p class="mw-asked">' + icon('g-check') + '<span><b>Asked.</b> ' + (q.status === 'screening' ? 'It is being screened now.' : k > 1 ? 'It is number ' + k + ' on the list.' : 'It is next on the list.') + ' Search for it again in a day or two.</span></p>';
      }).catch(function (e) { b.disabled = false; b.textContent = 'Try again'; toast(String(e.message || 'That did not send. Please try again.')); });
    };
  }

  var tt; function toast(t) { var el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(tt); tt = setTimeout(function () { el.classList.remove('on'); }, 2600); }
  function refresh(code) {
    kpis(); if (S.map) { paint(); list(); }
    if (S.tab === 'crew') crewList();
    if (S.tab === 'results') results();
    if (S.tab === 'zones') zones();
    if (code && S.sel === code) select(code, false);
  }
  function facts(again) {
    var r = S.run;
    if (S.none) return;
    $('#run-line').textContent = S.n + ' clear Sentinel-2 passes from ' + r.current_scenes[0] + ' to ' + r.current_scenes[S.n - 1] + ', compared with ' + r.baseline_scene_count + ' passes from the same months of ' + r.baseline_years.join(', ') + '. Served from the ' + S.source + '.';
    $('#run-year').textContent = r.current_year;
    $('#area-name').textContent = PLACE ? PLACE : r.area;
    var winter = r.season === 'winter-rain';
    $('#area-when').textContent = (PLACE && PLACE !== r.area ? 'Part of ' + r.area + ' · screened ' : 'Screened by satellite, ') + (winter ? 'December to March ' + r.current_year : 'June to September ' + r.current_year);
    if (again) return;
    document.title = 'MetsiWatch · ' + (PLACE ? PLACE + ', ' : '') + r.area;
    if (r.note) $('#kpis').insertAdjacentHTML('beforebegin', '<p class="gt-note mw-areanote' + (r.reliability === 'low' ? ' low' : '') + '">' + icon('g-drop') + esc(r.note) + '</p>');
  }

  load().then(function () {
    facts(); kpis();
    if (S.crewMode) {
      document.body.classList.add('gt-crewmode', 'mw-crewmode');
      $('#crew-banner').hidden = false; tab('crew', true);
    } else {
      var h = (location.hash || '').replace('#', ''), t = ['map', 'crew', 'results', 'zones'].indexOf(h) >= 0 ? h : 'map';
      tab(t, true);
    }
    loadStreets();
    if (NONE) { if (!S.map) tab('map'); noScreen(NONE); }
  }).catch(function (e) {
    $('#kpis').insertAdjacentHTML('beforebegin', '<p class="gt-note">The demo data could not load. Please refresh the page. (' + esc(e.message) + ')</p>');
  });
})();

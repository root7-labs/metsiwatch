/* Root 7 water loss screen: demo app. Plain JavaScript, no build step.
   Satellite spots: real (Copernicus Sentinel-2), served from Supabase, with a local copy as fallback.
   Water balance and zones: sample (Root 7 WaterBalance test data, precomputed). */
(function () {
  'use strict';
  var BRAND = 'Water Loss Screen';                 // working name: swap here when the product name is chosen
  var SUPABASE_URL = 'https://qevclchmziypuxbswxwi.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_78HeBUuWAA19xjHtM3dHpQ_DUpXjdWB';   // publishable key: read-only, row level security on
  var AREA = 'SES';
  var IMG = { w: 1392, h: 1020 };
  // Sample supply zones for the demo. A municipality's own zone boundaries replace these.
  var SPLIT = { lon: 29.40, lat: -23.855 };
  var ZONE_OF = function (s) { return (s.lat >= SPLIT.lat ? (s.lon < SPLIT.lon ? 'Zone A' : 'Zone B') : (s.lon < SPLIT.lon ? 'Zone C' : 'Zone D')); };
  var MARKS = { '': 'Not visited', found: 'Leak found', none: 'No leak', other: 'Other cause' };
  var STORE = 'r7-leak-marks-v1';

  var S = { run: null, spots: [], bal: null, source: '', zone: 'Zone D', sel: null, minScore: 50, map: null, layers: {}, markers: {} };
  var $ = function (q, el) { return (el || document).querySelector(q); };
  var fmt = function (n, d) { return n == null ? '–' : Number(n).toLocaleString('en-ZA', { maximumFractionDigits: d || 0, minimumFractionDigits: d || 0 }); };
  var pct = function (x, d) { return x == null ? '–' : fmt(x * 100, d == null ? 1 : d) + '%'; };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var marks = function () { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } };
  var setMark = function (code, v) { var m = marks(); if (v) m[code] = v; else delete m[code]; localStorage.setItem(STORE, JSON.stringify(m)); };

  document.querySelectorAll('[data-brand]').forEach(function (el) { el.textContent = BRAND; });
  document.title = BRAND + ' · Root 7';

  /* ---------- data ---------- */
  function sb(path) {
    return fetch(SUPABASE_URL + '/rest/v1/' + path, { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }
  function load() {
    var local = fetch('data/hotspots.json').then(function (r) { return r.json(); });
    var bal = fetch('data/balance-sample.json').then(function (r) { return r.json(); });
    var live = Promise.all([sb('ls_areas?code=eq.' + AREA), sb('ls_spots?area_code=eq.' + AREA + '&order=rank.asc')])
      .then(function (r) {
        if (!r[0].length || !r[1].length) throw new Error('empty');
        var a = r[0][0];
        return { source: 'Live from Root 7 database', run: { area: a.name, bbox_lonlat: a.bbox_lonlat, current_scenes: a.current_scenes, baseline_scene_count: a.baseline_scene_count, current_year: a.current_year, baseline_years: a.baseline_years, attribution: a.attribution, generated: a.generated_at, params: a.params, excluded: a.excluded, tile: a.tile },
          spots: r[1].map(function (s) { return { code: s.code, rank: s.rank, score: +s.score, lat: s.lat, lon: s.lon, area_m2: s.area_m2, contrast: +s.moisture_contrast, change: +s.moisture_change, persistence: +s.persistence, ndvi_now: +s.ndvi_now, ndvi_base: +s.ndvi_baseline }; }) };
      });
    return Promise.all([live.catch(function () { return local.then(function (d) { return { source: 'Local copy (database not reached)', run: d.run, spots: d.spots }; }); }), bal])
      .then(function (r) { S.run = r[0].run; S.spots = r[0].spots; S.source = r[0].source; S.bal = r[1]; prep(); });
  }
  function prep() {
    var real = {}, max = 0;
    Object.keys(S.bal.zones).forEach(function (z) { var l = line(S.bal.zones[z], 'real'); real[z] = l.share; max = Math.max(max, l.share); });
    S.spots.forEach(function (s) {
      s.zone = ZONE_OF(s);
      s.passes = Math.round(s.persistence * S.run.current_scenes.length);
      s.priority = Math.round(s.score * (0.5 + 0.5 * real[s.zone] / max) * 10) / 10;
    });
    S.crew = S.spots.slice().sort(function (a, b) { return b.priority - a.priority; });
    S.crew.forEach(function (s, i) { s.crewRank = i + 1; });
  }
  var line = function (b, key) { for (var i = 0; i < b.lines.length; i++) if (b.lines[i].key === key) return b.lines[i]; return null; };

  /* ---------- routing ---------- */
  function route() {
    var t = (location.hash || '#overview').slice(1).split('/')[0];
    if (!document.getElementById('v-' + t)) t = 'overview';
    document.querySelectorAll('.view').forEach(function (v) { v.classList.toggle('on', v.id === 'v-' + t); });
    document.querySelectorAll('[data-tab]').forEach(function (a) { a.classList.toggle('on', a.dataset.tab === t); });
    if (t === 'map') { initMap(); setTimeout(function () { S.map.invalidateSize(); }, 50); var c = location.hash.split('/')[1]; if (c) select(c, true); }
    window.scrollTo(0, 0);
  }

  /* ---------- overview ---------- */
  function overview() {
    var r = S.run, top = S.spots.filter(function (s) { return s.score >= 70; }).length;
    var all = S.bal.all, nrw = line(all, 'nrw'), real = line(all, 'real');
    var bb = r.bbox_lonlat, km2 = Math.abs((bb[2] - bb[0]) * 111.32 * Math.cos((bb[1] + bb[3]) / 2 * Math.PI / 180) * (bb[3] - bb[1]) * 110.57);
    $('#kpis').innerHTML = [
      ['' + S.spots.length, 'candidate wet spots in ' + fmt(km2) + ' km²', 'real'],
      ['' + top, 'spots scoring 70 or more, to check first', 'real'],
      [r.current_scenes.length + ' + ' + r.baseline_scene_count, 'clear satellite passes used (2026, and 2023 to 2025)', 'real'],
      [pct(nrw.share), 'non-revenue water across 4 zones', 'sample'],
      [fmt(real.volume / 1000, 0) + ' Ml', 'estimated real (physical) losses in 12 months', 'sample']
    ].map(function (k) { return '<div class="kpi"><div class="v">' + k[0] + '</div><div class="l">' + k[1] + '</div><div class="t"><span class="pill ' + k[2] + '">' + k[2] + '</span></div></div>'; }).join('');
    var zones = Object.keys(S.bal.zones), maxShare = Math.max.apply(null, zones.map(function (z) { return line(S.bal.zones[z], 'nrw').share; }));
    var rows = zones.map(function (z) {
      var b = S.bal.zones[z], n = line(b, 'nrw'), rl = line(b, 'real'), sp = S.spots.filter(function (s) { return s.zone === z; });
      var strong = sp.filter(function (s) { return s.score >= 70; }).length;
      return '<tr class="click" data-zone="' + z + '"><td>' + z + ' <span class="sub">(sample)</span></td><td class="num">' + pct(n.share) + '</td><td><div class="bar"><i style="width:' + (n.share / maxShare * 100) + '%"></i></div></td><td class="num">' + fmt(rl.volume) + ' kl</td><td class="num">' + sp.length + '</td><td class="num">' + strong + '</td><td>' + verdict(n.share, strong) + '</td></tr>';
    }).join('');
    $('#zone-table').innerHTML = '<table class="tbl"><thead><tr><th>Zone</th><th class="num">Non-revenue water</th><th></th><th class="num">Real losses, 12 months</th><th class="num">Satellite spots</th><th class="num">Score 70+</th><th>Read</th></tr></thead><tbody>' + rows + '</tbody></table>';
    $('#zone-table').onclick = function (e) { var tr = e.target.closest('tr[data-zone]'); if (tr) { S.zone = tr.dataset.zone; location.hash = '#balance'; } };
  }
  function verdict(share, strong) {
    if (share >= 0.35 && strong >= 3) return '<b style="color:var(--error)">Both signals high: send crews first</b>';
    if (share >= 0.35) return 'High losses, few surface signs: check billing and meters first';
    if (strong >= 3) return 'Surface signs in a low-loss zone: check spots, then bulk meters';
    return '<span class="sub">Lower priority</span>';
  }

  /* ---------- map ---------- */
  function initMap() {
    if (S.map) return;
    var bb = S.run.bbox_lonlat, bounds = L.latLngBounds([bb[1], bb[0]], [bb[3], bb[2]]);
    S.map = L.map('map', { zoomSnap: 0.25, maxBounds: bounds.pad(0.15), minZoom: 13, attributionControl: true });
    S.map.attributionControl.setPrefix(false);
    L.imageOverlay('data/truecolour.jpg', bounds, { attribution: 'Contains modified Copernicus Sentinel data 2026' }).addTo(S.map);
    S.layers.moist = L.imageOverlay('data/moisture.png', bounds, { opacity: 0.95 }).addTo(S.map);
    S.layers.zones = L.layerGroup().addTo(S.map);
    [['Zone A', [SPLIT.lat, bb[0]], [bb[3], SPLIT.lon]], ['Zone B', [SPLIT.lat, SPLIT.lon], [bb[3], bb[2]]], ['Zone C', [bb[1], bb[0]], [SPLIT.lat, SPLIT.lon]], ['Zone D', [bb[1], SPLIT.lon], [SPLIT.lat, bb[2]]]].forEach(function (z) {
      var r = L.rectangle([z[1], z[2]], { color: '#F2C46D', weight: 1.5, dashArray: '6 6', fill: false, interactive: false });
      S.layers.zones.addLayer(r);
      S.layers.zones.addLayer(L.marker([z[2][0] - 0.0025, z[1][1] + 0.004], { interactive: false, icon: L.divIcon({ className: 'zone-label', html: z[0] + ' <span>sample</span>', iconSize: null }) }));
    });
    S.layers.spots = L.layerGroup().addTo(S.map);
    S.map.fitBounds(bounds);
    $('#map-src').textContent = S.source + ' · ' + S.spots.length + ' spots · passes ' + S.run.current_scenes[0] + ' to ' + S.run.current_scenes[S.run.current_scenes.length - 1];
    $('#t-moist').onchange = function () { this.checked ? S.layers.moist.addTo(S.map) : S.map.removeLayer(S.layers.moist); };
    $('#t-zones').onchange = function () { this.checked ? S.layers.zones.addTo(S.map) : S.map.removeLayer(S.layers.zones); };
    $('#t-min').oninput = function () { S.minScore = +this.value; $('#t-min-o').textContent = this.value; drawSpots(); };
    drawSpots();
  }
  function drawSpots() {
    S.layers.spots.clearLayers(); S.markers = {};
    var list = S.spots.filter(function (s) { return s.score >= S.minScore; });
    list.forEach(function (s) {
      var m = L.marker([s.lat, s.lon], { icon: dot(s), title: s.code + ' · score ' + s.score, riseOnHover: true }).on('click', function () { select(s.code); });
      S.markers[s.code] = m; S.layers.spots.addLayer(m);
    });
    $('#spot-list').innerHTML = list.map(function (s) {
      return '<li data-code="' + s.code + '"' + (S.sel === s.code ? ' class="sel"' : '') + '><span class="rk">' + s.rank + '</span><span><b>' + s.code + '</b><br><span class="sub">' + s.zone + ' · ' + fmt(s.area_m2) + ' m² · wet in ' + s.passes + ' of ' + S.run.current_scenes.length + ' passes</span></span><span class="sc">' + fmt(s.score, 0) + '</span></li>';
    }).join('');
    $('#spot-list').onclick = function (e) { var li = e.target.closest('li[data-code]'); if (li) select(li.dataset.code); };
  }
  function dot(s) { return L.divIcon({ className: '', html: '<div class="spot-dot' + (s.score >= 75 ? ' hi' : '') + (S.sel === s.code ? ' sel' : '') + '"></div>', iconSize: s.score >= 75 ? [18, 18] : [14, 14] }); }
  function select(code, fly) {
    var s = S.spots.find(function (x) { return x.code === code; }); if (!s) return;
    var prev = S.sel; S.sel = code;
    if (prev && S.markers[prev]) S.markers[prev].setIcon(dot(S.spots.find(function (x) { return x.code === prev; })));
    if (S.markers[code]) S.markers[code].setIcon(dot(s));
    document.querySelectorAll('#spot-list li').forEach(function (li) { li.classList.toggle('sel', li.dataset.code === code); });
    var li = document.querySelector('#spot-list li[data-code="' + code + '"]'); if (li) li.scrollIntoView({ block: 'nearest' });
    S.map.flyTo([s.lat, s.lon], fly === false ? S.map.getZoom() : 16.5, { duration: 0.8 });
    var d = $('#spot-detail'); d.hidden = false;
    var mk = marks()[code] || '';
    d.innerHTML = '<div class="panel-head"><h3>' + s.code + ' <span class="sub">rank ' + s.rank + ' · ' + s.zone + ' (sample zone)</span></h3><span class="sc" style="font-size:1.3rem">' + fmt(s.score, 0) + '</span></div>' +
      '<div class="chip-img" id="chip"></div>' +
      '<dl class="facts">' +
      '<dt>Wetter than surroundings</dt><dd>' + s.passes + ' of ' + S.run.current_scenes.length + ' clear passes, June to September ' + S.run.current_year + '</dd>' +
      '<dt>Moisture above nearby ground</dt><dd>+' + fmt(s.contrast, 2) + ' NDMI</dd>' +
      '<dt>Change from 2023 to 2025</dt><dd>+' + fmt(s.change, 2) + ' NDMI wetter than before</dd>' +
      '<dt>Greenness now / before</dt><dd>' + fmt(s.ndvi_now, 2) + ' / ' + fmt(s.ndvi_base, 2) + ' NDVI</dd>' +
      '<dt>Size of wet patch</dt><dd>about ' + fmt(s.area_m2) + ' m²</dd>' +
      '<dt>Location</dt><dd>' + s.lat.toFixed(5) + ', ' + s.lon.toFixed(5) + ' · <a class="linkish" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lon + '">directions</a></dd>' +
      '<dt>Field check</dt><dd>' + markSelect(code, mk) + '</dd></dl>';
    chip(s);
    d.querySelector('select').onchange = onMark;
  }
  function px(s) {
    var bb = S.run.bbox_lonlat, m = function (lat) { return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)); };
    return { x: (s.lon - bb[0]) / (bb[2] - bb[0]) * IMG.w, y: (m(bb[3]) - m(s.lat)) / (m(bb[3]) - m(bb[1])) * IMG.h };
  }
  function chip(s) {
    var el = $('#chip'), w = el.clientWidth, h = el.clientHeight, z = 4, p = px(s);
    el.style.backgroundImage = 'url(data/moisture.png), url(data/truecolour.jpg)';
    el.style.backgroundSize = (IMG.w * z) + 'px ' + (IMG.h * z) + 'px';
    el.style.backgroundPosition = Array(2).fill((w / 2 - p.x * z) + 'px ' + (h / 2 - p.y * z) + 'px').join(',');
    el.style.imageRendering = 'pixelated';
  }
  function markSelect(code, v) {
    return '<select class="mark-sel ' + v + '" data-code="' + code + '">' + Object.keys(MARKS).map(function (k) { return '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + MARKS[k] + '</option>'; }).join('') + '</select>';
  }
  function onMark(e) { var el = e.target; setMark(el.dataset.code, el.value); el.className = 'mark-sel ' + el.value; crews(); }

  /* ---------- balance ---------- */
  var COL = { billedAuth: '#8ED8C2', unbilledAuth: '#4E9C88', apparent: '#F2C46D', real: '#FF9C85' };
  function balance() {
    var zones = ['All zones'].concat(Object.keys(S.bal.zones));
    $('#zone-pick').innerHTML = zones.map(function (z) { return '<button class="' + (z === S.zone ? 'on' : '') + '" data-z="' + z + '">' + z + '</button>'; }).join('');
    $('#zone-pick').onclick = function (e) { var b = e.target.closest('button'); if (b) { S.zone = b.dataset.z; balance(); } };
    var b = S.zone === 'All zones' ? S.bal.all : S.bal.zones[S.zone];
    var siv = line(b, 'siv').volume;
    var parts = ['billedAuth', 'unbilledAuth', 'apparent', 'real'];
    $('#bal-bar').innerHTML = '<div class="stack">' + parts.map(function (k) { var l = line(b, k); return '<i title="' + esc(l.label) + '" style="width:' + (l.volume / siv * 100) + '%;background:' + COL[k] + '"></i>'; }).join('') + '</div>' +
      '<div class="legend">' + parts.map(function (k) { var l = line(b, k); return '<span><b style="background:' + COL[k] + '"></b>' + esc(l.label) + ' ' + pct(l.volume / siv) + '</span>'; }).join('') + '</div>';
    $('#bal-lines').innerHTML = '<table class="tbl"><thead><tr><th>IWA line</th><th class="num">kl</th><th class="num">Share</th><th>Grade</th></tr></thead><tbody>' +
      b.lines.map(function (l) { return '<tr class="lv' + l.level + '"><td>' + esc(l.label) + '</td><td class="num">' + fmt(l.volume) + '</td><td class="num">' + pct(l.share) + '</td><td><span class="grade ' + l.grade + '">' + (l.grade || '–') + '</span></td></tr>'; }).join('') + '</tbody></table>';
    var zs = S.zone === 'All zones' ? Object.keys(S.bal.monthly) : [S.zone], months = S.bal.months;
    var series = months.map(function (m, i) { var inp = 0, n = 0, gap = false; zs.forEach(function (z) { var e = S.bal.monthly[z][i]; if (e.nrw == null) gap = true; else { inp += e.input; n += e.nrw; } }); return { m: m, share: gap && zs.length === 1 ? null : n / inp }; });
    var mx = Math.max.apply(null, series.map(function (x) { return x.share || 0; }));
    $('#bal-month').innerHTML = '<div class="months">' + series.map(function (x) { return x.share == null ? '<div class="gap" title="' + x.m + ': left out, bulk reading missing"></div>' : '<div title="' + x.m + ': ' + pct(x.share) + '" style="height:' + (x.share / mx * 100) + '%"></div>'; }).join('') + '</div>' +
      '<div class="mlab">' + series.map(function (x) { return '<span>' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+x.m.slice(5) - 1] + '</span>'; }).join('') + '</div><p class="note">Non-revenue water as a share of system input. Peak month ' + pct(mx) + '. Hatched: month left out because the bulk reading is missing.</p>';
    var NAMES = { stuck: ['Meter reads zero for 3+ months', 'Meter reader visits; replace meter'], estimates: ['Estimated readings for 3+ months', 'Send reader for an actual reading'], unbilled: ['Metered use not billed', 'Revenue clerk fixes tariff or account'], unmetered: ['No meter, billed a flat rate', 'Put first in line for a meter'], litres: ['Reading about 1,000 times too big', 'Billing clerk corrects the bill'], 'bulk-gap': ['Bulk reading missing', 'Fix the bulk meter or its reading'], 'bulk-estimated': ['Bulk reading estimated', 'Read or repair the bulk meter'] };
    $('#bal-find').innerHTML = '<table class="tbl"><thead><tr><th>Problem</th><th class="num">' + (S.zone === 'All zones' ? 'All zones' : S.zone) + '</th><th>Who acts</th></tr></thead><tbody>' +
      S.bal.findings.map(function (f) { var n = S.zone === 'All zones' ? f.count : (f.byZone[S.zone] || 0); var nm = NAMES[f.kind] || [f.kind, '']; return '<tr><td>' + nm[0] + '</td><td class="num">' + n + '</td><td class="sub">' + nm[1] + '</td></tr>'; }).join('') + '</tbody></table>';
  }

  /* ---------- crews ---------- */
  function crews() {
    var m = marks(), done = Object.keys(m).length, found = 0, none = 0, other = 0;
    Object.keys(m).forEach(function (k) { if (m[k] === 'found') found++; else if (m[k] === 'none') none++; else if (m[k] === 'other') other++; });
    $('#crew-sum').innerHTML = [[S.crew.length, 'spots on the list'], [done, 'visited'], [found, 'leaks found'], [none + other, 'no leak or other cause'], [done ? pct(found / done, 0) : '–', 'hit rate so far']]
      .map(function (k) { return '<div class="kpi"><div class="v">' + k[0] + '</div><div class="l">' + k[1] + '</div></div>'; }).join('');
    $('#crew-table').innerHTML = '<table class="tbl"><thead><tr><th class="num">#</th><th>Spot</th><th>Zone</th><th class="num">Satellite score</th><th class="num">Zone real losses</th><th class="num">Priority</th><th>Signal</th><th>Field check</th><th></th></tr></thead><tbody>' +
      S.crew.map(function (s) {
        var rl = line(S.bal.zones[s.zone], 'real').share;
        return '<tr><td class="num">' + s.crewRank + '</td><td><b>' + s.code + '</b><br><span class="sub">' + s.lat.toFixed(5) + ', ' + s.lon.toFixed(5) + '</span></td><td>' + s.zone + ' <span class="pill sample">sample</span></td><td class="num">' + fmt(s.score, 0) + '</td><td class="num">' + pct(rl) + '</td><td class="num"><b>' + fmt(s.priority, 0) + '</b></td><td class="sub">wet in ' + s.passes + '/' + S.run.current_scenes.length + ' passes, ' + fmt(s.area_m2) + ' m²</td><td>' + markSelect(s.code, m[s.code] || '') + '</td><td><a class="linkish" href="#map/' + s.code + '">map</a></td></tr>';
      }).join('') + '</tbody></table>';
    $('#crew-table').querySelectorAll('select').forEach(function (el) { el.onchange = onMark; });
  }
  $('#crew-csv').onclick = function () {
    var m = marks(), rows = [['priority_rank', 'spot', 'zone_sample', 'satellite_score', 'priority', 'lat', 'lon', 'area_m2', 'wet_passes', 'field_check']]
      .concat(S.crew.map(function (s) { return [s.crewRank, s.code, s.zone, s.score, s.priority, s.lat, s.lon, s.area_m2, s.passes + '/' + S.run.current_scenes.length, MARKS[m[s.code] || '']]; }));
    var blob = new Blob([rows.map(function (r) { return r.join(','); }).join('\n')], { type: 'text/csv' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'crew-list-' + AREA.toLowerCase() + '.csv'; a.click();
  };
  $('#crew-reset').onclick = function () { localStorage.removeItem(STORE); crews(); if (S.sel) select(S.sel, false); };

  /* ---------- method ---------- */
  function method() {
    var r = S.run, p = r.params || {};
    $('#run-facts').innerHTML = [
      ['Area', r.area], ['Sentinel-2 tile', r.tile || '35KQP'], ['Passes used, 2026', r.current_scenes.join(', ')], ['Baseline', r.baseline_scene_count + ' passes, June to September ' + r.baseline_years.join(', ')],
      ['Spots found', S.spots.length], ['Set aside', r.excluded ? (r.excluded.too_large + ' too large, ' + r.excluded.green_jump + ' sharp greening') : '–'],
      ['Moisture contrast threshold', '+' + p.contrast_min + ' NDMI'], ['Persistence threshold', pct(p.persist_min, 0) + ' of passes'], ['Change threshold', '+' + p.change_min + ' NDMI'],
      ['Data source', S.source], ['Run date', String(r.generated).slice(0, 10)]
    ].map(function (f) { return '<dt>' + f[0] + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('');
  }

  window.addEventListener('hashchange', route);
  load().then(function () { overview(); balance(); crews(); method(); route(); })
    .catch(function (e) { document.querySelector('main').insertAdjacentHTML('afterbegin', '<p class="panel">The demo data could not load. ' + esc(e.message) + '</p>'); });
})();

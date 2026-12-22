/* MetsiWatch by Root 7: demo. Plain JavaScript, no build step.
   Satellite spots: real (Copernicus Sentinel-2), served from Supabase, with a local copy as fallback.
   Water balance and zones: sample (Root 7 WaterBalance test data, precomputed). */
(function () {
  'use strict';
  var SUPABASE_URL = 'https://qevclchmziypuxbswxwi.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_78HeBUuWAA19xjHtM3dHpQ_DUpXjdWB';   // publishable key: read-only, row level security on
  var BASE = (document.currentScript && document.currentScript.dataset.base) || '';
  var AREA = 'SES';
  var IMG = { w: 1392, h: 1020 };
  // Sample supply zones for the demo. A municipality's own zone boundaries replace these.
  var SPLIT = { lon: 29.40, lat: -23.855 };
  var ZONE_OF = function (s) { return (s.lat >= SPLIT.lat ? (s.lon < SPLIT.lon ? 'Zone A' : 'Zone B') : (s.lon < SPLIT.lon ? 'Zone C' : 'Zone D')); };
  var MARKS = { '': 'Not visited yet', found: 'Leak found', none: 'No leak', other: 'Something else (garden, drain, sewage)' };
  var STORE = 'metsiwatch-marks-v1';
  var STEPS = ['Where water is lost', 'Where the ground is wet', 'Where to send crews', 'What crews found'];

  var S = { step: 1, run: null, spots: [], bal: null, source: '', zone: null, sel: null, minScore: 70, map: null, layers: {}, markers: {}, showAll: false, seen: {} };
  var $ = function (q, el) { return (el || document).querySelector(q); };
  var fmt = function (n, d) { return n == null ? '–' : Number(n).toLocaleString('en-ZA', { maximumFractionDigits: d || 0, minimumFractionDigits: d || 0 }); };
  var pct = function (x, d) { return x == null ? '–' : fmt(x * 100, d == null ? 0 : d) + '%'; };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var marks = function () { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { return {}; } };
  var setMark = function (code, v) { var m = marks(); if (v) m[code] = v; else delete m[code]; localStorage.setItem(STORE, JSON.stringify(m)); };
  var line = function (b, key) { for (var i = 0; i < b.lines.length; i++) if (b.lines[i].key === key) return b.lines[i]; return null; };
  var dirs = function (s) { return 'https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lon; };

  /* ---------- data ---------- */
  function sb(path) {
    return fetch(SUPABASE_URL + '/rest/v1/' + path, { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }
  function load() {
    var local = fetch(BASE + 'data/hotspots.json').then(function (r) { return r.json(); });
    var bal = fetch(BASE + 'data/balance-sample.json').then(function (r) { return r.json(); });
    var live = Promise.all([sb('ls_areas?code=eq.' + AREA), sb('ls_spots?area_code=eq.' + AREA + '&order=rank.asc')])
      .then(function (r) {
        if (!r[0].length || !r[1].length) throw new Error('empty');
        var a = r[0][0];
        return { source: 'Root 7 database (live)', run: { area: a.name, bbox_lonlat: a.bbox_lonlat, current_scenes: a.current_scenes, baseline_scene_count: a.baseline_scene_count, current_year: a.current_year, baseline_years: a.baseline_years, generated: a.generated_at, params: a.params, excluded: a.excluded, tile: a.tile },
          spots: r[1].map(function (s) { return { code: s.code, rank: s.rank, score: +s.score, lat: s.lat, lon: s.lon, area_m2: s.area_m2, contrast: +s.moisture_contrast, change: +s.moisture_change, persistence: +s.persistence, ndvi_now: +s.ndvi_now, ndvi_base: +s.ndvi_baseline }; }) };
      });
    return Promise.all([live.catch(function () { return local.then(function (d) { return { source: 'Copy saved with this page', run: d.run, spots: d.spots }; }); }), bal])
      .then(function (r) { S.run = r[0].run; S.spots = r[0].spots; S.source = r[0].source; S.bal = r[1]; prep(); });
  }
  function prep() {
    var real = {}, max = 0;
    S.zones = Object.keys(S.bal.zones).map(function (z) {
      var b = S.bal.zones[z], l = line(b, 'real'); real[z] = l.share; max = Math.max(max, l.share);
      return { name: z, nrw: line(b, 'nrw'), real: l, apparent: line(b, 'apparent') };
    }).sort(function (a, b) { return b.nrw.share - a.nrw.share; });
    S.n = S.run.current_scenes.length;
    S.spots.forEach(function (s) {
      s.zone = ZONE_OF(s);
      s.passes = Math.round(s.persistence * S.n);
      s.priority = Math.round(s.score * (0.5 + 0.5 * real[s.zone] / max) * 10) / 10;
    });
    S.zones.forEach(function (z) { z.spots = S.spots.filter(function (s) { return s.zone === z.name; }); z.strong = z.spots.filter(function (s) { return s.score >= 70; }).length; });
    S.crew = S.spots.slice().sort(function (a, b) { return b.priority - a.priority; });
    S.crew.forEach(function (s, i) { s.crewRank = i + 1; });
    S.zone = S.zones[0].name;
  }

  /* ---------- steps ---------- */
  function drawSteps() {
    $('#steps').innerHTML = STEPS.map(function (t, i) {
      var n = i + 1, cls = n === S.step ? 'now' : (S.seen[n] ? 'done' : 'todo');
      return '<li class="' + cls + '"><button type="button" data-go="' + n + '"' + (n === S.step ? ' aria-current="step"' : '') + '><b>' + n + '</b>' + t + '</button></li>';
    }).join('');
    $('#where').textContent = 'Step ' + S.step + ' of 4: ' + STEPS[S.step - 1];
  }
  function go(n, focus) {
    S.step = n; S.seen[n] = true;
    for (var i = 1; i <= 4; i++) $('#s' + i).hidden = i !== n;
    drawSteps();
    if (n === 2) { initMap(); setTimeout(function () { S.map.invalidateSize(); }, 60); }
    if (n === 3) crew();
    if (n === 4) record();
    if (focus) { var h = $('#h' + n); h.focus({ preventScroll: true }); $('#steps').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    history.replaceState(null, '', '#step-' + n);
  }
  document.addEventListener('click', function (e) { var b = e.target.closest('[data-go]'); if (b) go(+b.dataset.go, true); });

  /* ---------- step 1: zones ---------- */
  function zones() {
    var w = S.zones[0], maxShare = w.nrw.share;
    $('#zone-verdict').innerHTML = '<span class="ml-tag high">Start here</span><h3>' + w.name + ' loses the most water: ' + pct(w.nrw.share) + ' of what it gets.</h3>' +
      '<p>About ' + fmt(w.real.volume / 1000) + ' million litres leaked out of its pipes in 12 months, and the satellite found ' + w.spots.length + ' wet spots there. <span class="mw-pill sample">Sample data</span></p>';
    $('#zone-list').innerHTML = S.zones.map(function (z) {
      return '<div class="mw-zone"><h3>' + z.name + '</h3><div class="bar" aria-hidden="true"><i style="width:' + (z.nrw.share / maxShare * 100) + '%"></i></div>' +
        '<div><span class="big">' + pct(z.nrw.share) + '</span> <span class="mw-facts">lost</span></div>' +
        '<p class="say">' + advice(z) + ' <span class="mw-facts">· ' + z.spots.length + ' wet spots, ' + z.strong + ' strong</span></p></div>';
    }).join('');
    balance();
  }
  function advice(z) {
    var leaks = z.real.volume >= z.apparent.volume;
    if (z.nrw.share >= 0.35 && z.strong >= 3) return '<b>Send leak crews first.</b> High losses and strong wet-ground signals.';
    if (z.nrw.share >= 0.35) return '<b>Check meters and billing first.</b> High losses but few wet-ground signs.';
    if (z.strong >= 3) return '<b>Check the wet spots, then the bulk meter.</b> Losses are lower, but the ground shows signs.';
    return leaks ? 'Lower priority. Most losses are leaks, but they are small.' : 'Lower priority. Most losses are on paper (meters and billing).';
  }
  var COL = { billedAuth: '#8ED8C2', unbilledAuth: '#4E9C88', apparent: '#A3ACB6', real: '#FF9C85' };
  var PLAIN = { apparent: 'Paper losses (meters, billing, illegal use)', real: 'Real losses (leaks)', billedAuth: 'Billed to customers', unbilledAuth: 'Used but not billed, allowed' };
  function balance() {
    var names = ['All zones'].concat(S.zones.map(function (z) { return z.name; }).sort());
    var cur = S.balZone || 'All zones';
    $('#zone-pick').innerHTML = names.map(function (z) { return '<button type="button" aria-pressed="' + (z === cur) + '" data-z="' + z + '">' + z + '</button>'; }).join('');
    $('#zone-pick').onclick = function (e) { var b = e.target.closest('button'); if (b) { S.balZone = b.dataset.z; balance(); } };
    var b = cur === 'All zones' ? S.bal.all : S.bal.zones[cur], siv = line(b, 'siv').volume, parts = ['billedAuth', 'unbilledAuth', 'apparent', 'real'];
    $('#bal-bar').innerHTML = '<div class="stack">' + parts.map(function (k) { var l = line(b, k); return '<i title="' + esc(PLAIN[k]) + '" style="width:' + (l.volume / siv * 100) + '%;background:' + COL[k] + '"></i>'; }).join('') + '</div>' +
      '<div class="legend">' + parts.map(function (k) { var l = line(b, k); return '<span><b style="background:' + COL[k] + '"></b>' + PLAIN[k] + ' ' + pct(l.volume / siv) + '</span>'; }).join('') + '</div>';
    $('#bal-lines').innerHTML = '<thead><tr><th>Line</th><th>Kilolitres</th><th>Share</th><th>How sure</th></tr></thead><tbody>' +
      b.lines.map(function (l) { return '<tr class="lv' + l.level + '"><td>' + esc(l.label) + '</td><td>' + fmt(l.volume) + '</td><td>' + pct(l.share, 1) + '</td><td>' + (l.grade || '–') + '</td></tr>'; }).join('') + '</tbody>';
    var NAMES = { stuck: ['Meter reads zero for 3 months or more', 'Meter reader visits; replace the meter'], estimates: ['Estimated readings for 3 months or more', 'Send a reader for an actual reading'], unbilled: ['Water used but not billed', 'Revenue clerk fixes the tariff or account'], unmetered: ['No meter, billed a flat rate', 'Put first in line for a meter'], litres: ['Reading about 1,000 times too big', 'Billing clerk corrects the bill'], 'bulk-gap': ['Bulk meter reading missing', 'Fix the bulk meter or its reading'], 'bulk-estimated': ['Bulk meter reading estimated', 'Read or repair the bulk meter'] };
    $('#bal-find').innerHTML = '<thead><tr><th>Problem</th><th>Accounts</th><th>Who fixes it</th></tr></thead><tbody>' +
      S.bal.findings.map(function (f) { var n = cur === 'All zones' ? f.count : (f.byZone[cur] || 0); var nm = NAMES[f.kind] || [f.kind, '']; return '<tr><td>' + nm[0] + '</td><td>' + n + '</td><td>' + nm[1] + '</td></tr>'; }).join('') + '</tbody>';
  }

  /* ---------- step 2: map ---------- */
  function initMap() {
    if (S.map) return;
    var bb = S.run.bbox_lonlat, bounds = L.latLngBounds([bb[1], bb[0]], [bb[3], bb[2]]);
    S.map = L.map('map', { zoomSnap: 0.25, maxBounds: bounds.pad(0.15), minZoom: 13, scrollWheelZoom: false });
    S.map.attributionControl.setPrefix(false);
    L.imageOverlay(BASE + 'data/truecolour.jpg', bounds, { attribution: 'Contains modified Copernicus Sentinel data 2026' }).addTo(S.map);
    S.layers.moist = L.imageOverlay(BASE + 'data/moisture.png', bounds, { opacity: 0.95 }).addTo(S.map);
    S.layers.zones = L.layerGroup().addTo(S.map);
    [['Zone A', [SPLIT.lat, bb[0]], [bb[3], SPLIT.lon]], ['Zone B', [SPLIT.lat, SPLIT.lon], [bb[3], bb[2]]], ['Zone C', [bb[1], bb[0]], [SPLIT.lat, SPLIT.lon]], ['Zone D', [bb[1], SPLIT.lon], [SPLIT.lat, bb[2]]]].forEach(function (z) {
      S.layers.zones.addLayer(L.rectangle([z[1], z[2]], { color: '#A3ACB6', weight: 1.5, dashArray: '6 6', fill: false, interactive: false }));
      S.layers.zones.addLayer(L.marker([z[2][0] - 0.003, z[1][1] + 0.003], { interactive: false, icon: L.divIcon({ className: 'zone-label', html: z[0] + ' <span>(sample)</span>', iconSize: null, iconAnchor: [0, 0] }) }));
    });
    S.layers.spots = L.layerGroup().addTo(S.map);
    S.map.fitBounds(bounds);
    $('#map-src').textContent = 'Spots from the ' + S.source + '. ' + S.n + ' clear satellite passes from ' + S.run.current_scenes[0] + ' to ' + S.run.current_scenes[S.n - 1] + ', compared with ' + S.run.baseline_scene_count + ' passes from the same months of ' + S.run.baseline_years.join(', ') + '.';
    $('#t-moist').onchange = function () { this.checked ? S.layers.moist.addTo(S.map) : S.map.removeLayer(S.layers.moist); };
    $('#t-zones').onchange = function () { this.checked ? S.layers.zones.addTo(S.map) : S.map.removeLayer(S.layers.zones); };
    $('#t-min').oninput = function () { S.minScore = +this.value; $('#t-min-o').textContent = this.value; drawSpots(); };
    drawSpots();
  }
  function drawSpots() {
    S.layers.spots.clearLayers(); S.markers = {};
    var list = S.spots.filter(function (s) { return s.score >= S.minScore; });
    list.forEach(function (s) {
      var m = L.marker([s.lat, s.lon], { icon: dot(s), title: s.code + ', score ' + s.score, riseOnHover: true }).on('click', function () { select(s.code); });
      S.markers[s.code] = m; S.layers.spots.addLayer(m);
    });
    $('#spot-list').innerHTML = list.map(function (s) {
      return '<li data-code="' + s.code + '" tabindex="0"' + (S.sel === s.code ? ' class="sel"' : '') + '><span class="rk">' + s.rank + '</span><span><span class="nm">' + s.code + '</span><span class="mw-sub">' + s.zone + ' · wet in ' + s.passes + ' of ' + S.n + ' passes</span></span><span class="mw-score">' + fmt(s.score) + '<small>score</small></span></li>';
    }).join('') || '<li>No spots at this score. Move the slider down.</li>';
    $('#spot-list').onclick = function (e) { var li = e.target.closest('li[data-code]'); if (li) select(li.dataset.code); };
    $('#spot-list').onkeydown = function (e) { var li = e.target.closest('li[data-code]'); if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(li.dataset.code); } };
  }
  function dot(s) { var hi = s.score >= 75; return L.divIcon({ className: '', html: '<div class="spot-dot' + (hi ? ' hi' : '') + (S.sel === s.code ? ' sel' : '') + '"></div>', iconSize: hi ? [18, 18] : [14, 14] }); }
  function select(code) {
    var s = S.spots.find(function (x) { return x.code === code; }); if (!s) return;
    var prev = S.sel; S.sel = code;
    if (prev && S.markers[prev]) S.markers[prev].setIcon(dot(S.spots.find(function (x) { return x.code === prev; })));
    if (S.markers[code]) S.markers[code].setIcon(dot(s));
    document.querySelectorAll('#spot-list li').forEach(function (li) { li.classList.toggle('sel', li.dataset.code === code); });
    S.map.flyTo([s.lat, s.lon], 16.5, { duration: 0.8 });
    var strength = s.score >= 75 ? 'a strong signal' : s.score >= 60 ? 'a medium signal' : 'a weak signal';
    $('#spot-detail').innerHTML = '<h3>' + s.code + '</h3><p class="mw-src" style="margin-top:.2rem">' + s.zone + ' (sample zone) · score ' + fmt(s.score) + ' of 100, ' + strength + '</p>' +
      '<div class="mw-chip" id="chip" role="img" aria-label="Close-up satellite view of ' + s.code + '"></div>' +
      '<p class="mc-h" style="margin-top:.4rem">Why it was flagged</p><ul class="mw-why">' +
      '<li><i></i><span><b>Wet in ' + s.passes + ' of ' + S.n + '</b> clear dry-season satellite passes in ' + S.run.current_year + '.</span></li>' +
      '<li><i></i><span><b>Wetter than the ground right around it.</b></span></li>' +
      '<li><i></i><span><b>Wetter than in ' + S.run.baseline_years[0] + ' to ' + S.run.baseline_years[S.run.baseline_years.length - 1] + '</b>, so it is likely new, not a garden that is always green.</span></li>' +
      '<li><i></i><span>The wet patch is <b>about ' + fmt(s.area_m2) + ' m²</b>.</span></li></ul>' +
      '<p class="mw-note"><a class="ml-link" target="_blank" rel="noopener" href="' + dirs(s) + '">Get directions to this spot</a></p>' +
      '<details class="mw-tech"><summary>Technical readings</summary><dl><dt>Moisture above nearby ground</dt><dd>+' + fmt(s.contrast, 2) + ' NDMI</dd><dt>Change from earlier years</dt><dd>+' + fmt(s.change, 2) + ' NDMI</dd><dt>Greenness now, before</dt><dd>' + fmt(s.ndvi_now, 2) + ', ' + fmt(s.ndvi_base, 2) + ' NDVI</dd><dt>Location</dt><dd>' + s.lat.toFixed(5) + ', ' + s.lon.toFixed(5) + '</dd></dl></details>';
    chip(s);
  }
  function px(s) {
    var bb = S.run.bbox_lonlat, m = function (lat) { return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)); };
    return { x: (s.lon - bb[0]) / (bb[2] - bb[0]) * IMG.w, y: (m(bb[3]) - m(s.lat)) / (m(bb[3]) - m(bb[1])) * IMG.h };
  }
  function chip(s) {
    var el = $('#chip'), w = el.clientWidth, h = el.clientHeight, z = 4, p = px(s);
    el.style.backgroundImage = 'url(' + BASE + 'data/moisture.png), url(' + BASE + 'data/truecolour.jpg)';
    el.style.backgroundSize = (IMG.w * z) + 'px ' + (IMG.h * z) + 'px';
    el.style.backgroundPosition = Array(2).fill((w / 2 - p.x * z) + 'px ' + (h / 2 - p.y * z) + 'px').join(',');
    el.style.imageRendering = 'pixelated';
  }

  /* ---------- step 3: crew list ---------- */
  function crew() {
    var top = S.crew.slice(0, 5), z = {};
    top.forEach(function (s) { z[s.zone] = (z[s.zone] || 0) + 1; });
    var mainZone = Object.keys(z).sort(function (a, b) { return z[b] - z[a]; })[0];
    $('#crew-verdict').innerHTML = '<span class="ml-tag low">Today\u2019s list</span><h3>Start with ' + S.crew[0].code + ', then work down the list.</h3><p>' + (z[mainZone] === 5 ? 'All of the first 5 spots are' : z[mainZone] + ' of the first 5 spots are') + ' in ' + mainZone + ', the zone losing the most water.</p>';
    var list = S.showAll ? S.crew : S.crew.slice(0, 10);
    $('#crew-list').innerHTML = list.map(function (s) {
      return '<li><span class="n">' + s.crewRank + '</span><span><span class="nm">' + s.code + '</span><span class="mw-sub">' + s.zone + ' · wet in ' + s.passes + ' of ' + S.n + ' passes · about ' + fmt(s.area_m2) + ' m²</span></span>' +
        '<span class="go"><button type="button" data-show="' + s.code + '">See on map</button><a target="_blank" rel="noopener" href="' + dirs(s) + '">Directions</a></span></li>';
    }).join('');
    $('#crew-all').textContent = S.showAll ? 'Show the first 10 only' : 'Show all ' + S.crew.length + ' spots';
  }
  $('#crew-all').onclick = function () { S.showAll = !S.showAll; crew(); };
  $('#crew-list').onclick = function (e) { var b = e.target.closest('[data-show]'); if (b) { go(2, true); setTimeout(function () { select(b.dataset.show); }, 120); } };
  $('#crew-csv').onclick = function () {
    var m = marks(), rows = [['order', 'spot', 'zone (sample)', 'satellite score', 'latitude', 'longitude', 'wet patch m2', 'wet passes', 'what crew found', 'directions']]
      .concat(S.crew.map(function (s) { return [s.crewRank, s.code, s.zone, s.score, s.lat, s.lon, s.area_m2, s.passes + ' of ' + S.n, MARKS[m[s.code] || ''], dirs(s)]; }));
    var blob = new Blob([rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\n')], { type: 'text/csv' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'metsiwatch-crew-list.csv'; a.click();
  };

  /* ---------- step 4: record ---------- */
  function record() {
    var m = marks(), done = 0, found = 0;
    Object.keys(m).forEach(function (k) { done++; if (m[k] === 'found') found++; });
    $('#crew-sum').innerHTML = [[done, 'spots visited'], [found, 'leaks found'], [done - found, 'no leak or something else'], [done ? pct(found / done) : '–', 'of visits found a leak']]
      .map(function (k) { return '<div><b>' + k[0] + '</b><span>' + k[1] + '</span></div>'; }).join('');
    $('#record-list').innerHTML = S.crew.slice(0, S.showAll ? S.crew.length : 10).map(function (s) {
      var v = m[s.code] || '';
      return '<li><span class="n">' + s.crewRank + '</span><span><span class="nm">' + s.code + '</span><span class="mw-sub">' + s.zone + '</span></span><label><span class="mc-where">What the crew found at ' + s.code + '</span><select class="' + v + '" data-code="' + s.code + '">' +
        Object.keys(MARKS).map(function (k) { return '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + MARKS[k] + '</option>'; }).join('') + '</select></label></li>';
    }).join('');
  }
  $('#record-list').onchange = function (e) { var el = e.target; if (el.dataset.code) { setMark(el.dataset.code, el.value); record(); } };
  $('#crew-reset').onclick = function () { localStorage.removeItem(STORE); record(); };

  /* ---------- sources ---------- */
  function facts() {
    var r = S.run;
    $('#run-facts').innerHTML = [
      ['Area', r.area], ['Satellite', 'Copernicus Sentinel-2, tile ' + (r.tile || '35KQP') + ', 10 m pixels'], ['Passes used, ' + r.current_year, r.current_scenes.join(', ')],
      ['Compared with', r.baseline_scene_count + ' passes, June to September ' + r.baseline_years.join(', ')], ['Spots found', S.spots.length + (r.excluded ? ' (another ' + r.excluded.too_large + ' set aside as too large, ' + r.excluded.green_jump + ' as sudden greening)' : '')],
      ['Water figures', 'Sample data from Root 7 test files'], ['Spots served from', S.source], ['Screen run on', String(r.generated).slice(0, 10)]
    ].map(function (f) { return '<dt>' + f[0] + '</dt><dd>' + esc(f[1]) + '</dd>'; }).join('');
  }

  load().then(function () {
    zones(); facts();
    var h = /#step-(\d)/.exec(location.hash); go(h ? Math.min(4, Math.max(1, +h[1])) : 1, false);
  }).catch(function (e) {
    $('#s1').insertAdjacentHTML('afterbegin', '<p class="mc-private"><i></i><span><b>The demo data could not load.</b> Please refresh the page. (' + esc(e.message) + ')</span></p>');
  });
})();

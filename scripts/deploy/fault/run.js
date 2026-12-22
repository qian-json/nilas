// Runs the outage rehearsal: each case opens the app in a frame with one
// outside host blocked or hanging, watches the screen until it settles, and
// records the text, the time it took and whether an ice thickness appeared.
// Open <site>/__fault/run.html on a local server, then call
// window.faultRun.start() (or press Start). Results: window.faultRun.results.
(function () {
  'use strict';

  var HOSTS = [
    { id: 'forecast', host: 'api.open-meteo.com', label: 'Open-Meteo forecast and elevation' },
    { id: 'archive', host: 'archive-api.open-meteo.com', label: 'Open-Meteo archive' },
    { id: 'nominatim', host: 'nominatim.openstreetmap.org', label: 'Nominatim' },
    { id: 'photon', host: 'photon.komoot.io', label: 'Photon' },
    { id: 'overpass', host: 'overpass-api.de', label: 'Overpass (overpass-api.de)' },
    { id: 'mailru', host: 'maps.mail.ru', label: 'Overpass (maps.mail.ru)' },
    { id: 'tiles', host: 'tile.openstreetmap.org', label: 'OpenStreetMap tiles' },
  ];
  var MODES = ['block', 'hang'];

  // Lake points: none in Texas. Pielinen is where Nominatim says "Unable to
  // geocode", so the lookup goes on to Overpass (notes/reliability.md).
  var ROUTES = [
    { id: 'lake', label: 'Mille Lacs Lake by address', path: '?lat=46.2300&lon=-93.6500' },
    { id: 'overpass-lake', label: 'Pielinen by address', path: '?lat=63.3000&lon=29.6000' },
    { id: 'demo', label: 'Demo lake Bemidji', path: '?lat=47.4900&lon=-94.8650' },
    { id: 'search', label: 'Search "Mille Lacs Lake"', path: '', search: 'Mille Lacs Lake' },
    { id: 'sample', label: 'Sample (?sample=1)', path: '?sample=1' },
  ];

  /** Longest wait per run, in ms. The app's own limits: search 10 s, lake 12 s, weather 25 s. */
  var MAX_MS = 75000;
  /** The screen counts as settled once it has not changed for this long and nothing is busy. */
  var QUIET_MS = 3000;
  var TICK_MS = 250;

  // An amount of ice: "3 in", "0 to 7 in", "8 cm", "2.5 inches".
  var AMOUNT = /\b\d+(?:\.\d+)?\s*(?:(?:to|-|–)\s*\d+(?:\.\d+)?\s*)?(?:in|inch|inches|cm)\b(?!\w)/i;

  function cases(only) {
    var out = [{ id: 'none', host: null, mode: null, label: 'nothing blocked' }];
    HOSTS.forEach(function (h) {
      MODES.forEach(function (m) {
        out.push({ id: h.id + '-' + m, host: h.host, mode: m, label: h.label + ', ' + m });
      });
    });
    return only ? out.filter(function (c) { return only.indexOf(c.id) >= 0; }) : out;
  }

  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function visibleText(doc) {
    return doc && doc.body ? doc.body.innerText.replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim() : '';
  }

  function busy(doc) {
    if (!doc) return true;
    return !!doc.querySelector('.status.busy') || /^Searching/m.test(visibleText(doc));
  }

  /** The text that would hold an answer: status lines, the answer panel, the band readout. */
  function answerText(doc) {
    if (!doc) return '';
    var parts = [];
    doc.querySelectorAll('.status, .verdict, [class*="verdict"], [class*="band"], [class*="readout"]').forEach(function (el) {
      if (el.offsetParent !== null || el.getClientRects().length > 0) parts.push(el.innerText.trim());
    });
    return parts.filter(Boolean).join('\n');
  }

  async function runSearch(win, query, deadline) {
    var doc = win.document;
    var input;
    while (Date.now() < deadline) {
      input = doc.querySelector('form.search input[type="search"]');
      if (input) break;
      await sleep(TICK_MS);
    }
    if (!input) return 'no search box';
    input.value = query;
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    input.form.requestSubmit();
    while (Date.now() < deadline) {
      await sleep(TICK_MS);
      var buttons = doc.querySelectorAll('ul.results button');
      if (buttons.length > 0) {
        var pick = Array.prototype.find.call(buttons, function (b) { return /Mille Lacs/i.test(b.textContent); }) || buttons[0];
        var label = pick.textContent;
        pick.click();
        return 'picked: ' + label;
      }
      var status = doc.querySelector('form.search ~ .status, p.status');
      if (status && status.textContent && !/^Searching/.test(status.textContent) && /could not|did not|No /i.test(status.textContent)) {
        return 'search said: ' + status.textContent;
      }
      if (doc.querySelector('.status.busy')) return 'one result, opened';
    }
    return 'search still running';
  }

  async function runOne(stage, c, route) {
    var frame = document.createElement('iframe');
    var plan = { hosts: {}, keepCache: false, replay: true };
    if (c.host) plan.hosts[c.host] = c.mode;
    frame.name = 'nilas-fault:' + JSON.stringify(plan);
    frame.width = '1000';
    frame.height = '720';
    stage.appendChild(frame);
    var t0 = Date.now();
    var deadline = t0 + MAX_MS;
    frame.src = '../' + route.path;
    await new Promise(function (r) { frame.addEventListener('load', r, { once: true }); });
    var win = frame.contentWindow;
    var steps = [];
    var searchNote = null;
    if (route.search) searchNote = await runSearch(win, route.search, deadline);

    var last = '';
    var lastChange = Date.now();
    var timeline = [];
    var settled = false;
    while (Date.now() < deadline) {
      await sleep(TICK_MS);
      var doc = win.document;
      var text = visibleText(doc);
      if (text !== last) {
        last = text;
        lastChange = Date.now();
        var status = doc.querySelector('.status:not([hidden]) .msg, .status:not([hidden])');
        var line = status ? status.innerText.trim().split('\n')[0] : '';
        if (line && (steps.length === 0 || steps[steps.length - 1].text !== line)) {
          steps.push({ t: Date.now() - t0, text: line.slice(0, 240) });
        }
      }
      if (!busy(doc) && Date.now() - lastChange >= QUIET_MS && Date.now() - t0 > 4000) {
        settled = true;
        break;
      }
    }
    var doc2 = win.document;
    var finalText = visibleText(doc2);
    var answer = answerText(doc2);
    var amount = AMOUNT.exec(answer) || AMOUNT.exec(finalText);
    var fault = win.__fault || { log: [], errors: [] };
    var hostsSeen = {};
    fault.log.forEach(function (e) {
      var k = e.host + ' ' + e.mode;
      hostsSeen[k] = (hostsSeen[k] || 0) + 1;
    });
    var result = {
      caseId: c.id,
      route: route.id,
      host: c.host,
      mode: c.mode,
      settled: settled,
      settleMs: settled ? lastChange - t0 : null,
      totalMs: Date.now() - t0,
      search: searchNote,
      steps: steps,
      amount: amount ? amount[0] : null,
      savedCopy: /copy of the weather that it saved/i.test(finalText),
      answer: answer.slice(0, 1200),
      text: finalText.slice(0, 2500),
      url: win.location.pathname + win.location.search,
      requests: hostsSeen,
      faulted: fault.log.filter(function (e) { return e.mode !== 'pass'; }).length,
      errors: fault.errors.slice(0, 10),
      timeline: timeline,
    };
    frame.remove();
    return result;
  }

  var state = { running: false, done: 0, total: 0, results: [], log: [] };

  async function start(opts) {
    opts = opts || {};
    if (state.running) return 'already running';
    state.running = true;
    state.results = [];
    state.done = 0;
    var stage = document.getElementById('stage');
    var list = cases(opts.cases);
    var routes = opts.routes ? ROUTES.filter(function (r) { return opts.routes.indexOf(r.id) >= 0; }) : ROUTES;
    var jobs = [];
    list.forEach(function (c) { routes.forEach(function (r) { jobs.push({ c: c, r: r }); }); });
    state.total = jobs.length;
    var parallel = Math.max(1, opts.parallel || 2);
    // The plain runs go first, one at a time, so later runs can reuse their answers.
    var first = jobs.filter(function (j) { return j.c.id === 'none'; });
    var rest = jobs.filter(function (j) { return j.c.id !== 'none'; });
    for (var i = 0; i < first.length; i++) {
      state.results.push(await runOne(stage, first[i].c, first[i].r));
      state.done++;
    }
    var next = 0;
    async function worker() {
      while (next < rest.length) {
        var j = rest[next++];
        try {
          state.results.push(await runOne(stage, j.c, j.r));
        } catch (e) {
          state.results.push({ caseId: j.c.id, route: j.r.id, failed: String(e) });
        }
        state.done++;
        document.getElementById('progress').textContent = state.done + ' of ' + state.total;
      }
    }
    var workers = [];
    for (var w = 0; w < parallel; w++) workers.push(worker());
    await Promise.all(workers);
    state.running = false;
    document.getElementById('progress').textContent = 'done: ' + state.done + ' of ' + state.total;
    return state.results.length;
  }

  window.faultRun = { start: start, state: state, cases: cases, HOSTS: HOSTS, ROUTES: ROUTES, AMOUNT: AMOUNT, MAX_MS: MAX_MS };
  var button = document.getElementById('start');
  if (button) button.addEventListener('click', function () { start(); });
})();

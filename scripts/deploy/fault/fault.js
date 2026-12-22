// Outage rehearsal for a local copy of the built site. It is never part of a
// published build: scripts/deploy/fault-inject.ts copies it into a local site
// folder, and check-dist refuses any folder that contains it.
//
// It reads a plan from window.name ("nilas-fault:" followed by JSON) or, when
// that is empty, from localStorage "nilas-fault":
//
//   { "hosts": { "api.open-meteo.com": "block" }, "keepCache": false, "replay": false }
//
// Modes for a host:
//   "block"  the request fails at once, as when the host cannot be reached:
//            fetch rejects with a TypeError, an image fires "error".
//   "hang"   the request goes out and no answer ever comes: fetch settles only
//            when its signal aborts, an image never fires "load" or "error".
// Unless keepCache is true, saved weather (localStorage keys that start with
// "wx1:") reads as missing, so every run asks for the weather.
// With replay true, answers from hosts that are not blocked are kept by the
// parent page (window.parent.__faultReplay) and given again to later runs, so
// a rehearsal asks each outside service once per address.
// Every request to another host is logged in window.__fault.log, and console
// errors and uncaught errors in window.__fault.errors.
(function () {
  'use strict';

  var PREFIX = 'nilas-fault:';
  var MODES = { block: true, hang: true };

  /** The plan from window.name or the stored value; null when neither holds one. */
  function parsePlan(name, stored) {
    var raw = null;
    if (typeof name === 'string' && name.indexOf(PREFIX) === 0) raw = name.slice(PREFIX.length);
    else if (typeof stored === 'string' && stored !== '') raw = stored;
    if (raw === null) return null;
    var data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      return null;
    }
    if (!data || typeof data !== 'object') return null;
    var hosts = {};
    var given = data.hosts && typeof data.hosts === 'object' ? data.hosts : {};
    for (var h in given) {
      if (Object.prototype.hasOwnProperty.call(given, h) && MODES[given[h]] === true) hosts[h.toLowerCase()] = given[h];
    }
    return { hosts: hosts, keepCache: data.keepCache === true, replay: data.replay === true };
  }

  /** Host of an address, read against the page address; null for data:, blob: and bad input. */
  function hostOf(url, base) {
    try {
      var u = new URL(String(url), base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      return u.host.toLowerCase();
    } catch (e) {
      return null;
    }
  }

  function install(win) {
    var stored = null;
    try {
      stored = win.localStorage ? win.localStorage.getItem('nilas-fault') : null;
    } catch (e) {
      stored = null;
    }
    var plan = parsePlan(win.name, stored);
    var state = { plan: plan, log: [], errors: [], started: Date.now() };
    win.__fault = state;
    if (!plan) return state;

    var pageHost = win.location ? String(win.location.host).toLowerCase() : '';
    var base = win.location ? String(win.location.href) : undefined;
    var now = function () { return Date.now() - state.started; };
    var record = function (kind, host, mode, url) {
      state.log.push({ t: now(), kind: kind, host: host, mode: mode, url: String(url).slice(0, 300) });
    };
    var modeFor = function (host) { return host && plan.hosts[host] ? plan.hosts[host] : null; };
    var abortError = function (signal) {
      if (signal && signal.reason !== undefined) return signal.reason;
      return new win.DOMException('The operation was aborted.', 'AbortError');
    };

    // fetch
    var realFetch = win.fetch.bind(win);
    var replayStore = function () {
      if (!plan.replay) return null;
      try {
        var p = win.parent;
        if (p && p !== win) {
          if (!p.__faultReplay) p.__faultReplay = new Map();
          return p.__faultReplay;
        }
      } catch (e) {
        return null;
      }
      return null;
    };
    win.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
      var host = hostOf(url, base);
      if (!host || host === pageHost) return realFetch(input, init);
      var mode = modeFor(host);
      var signal = (init && init.signal) || (input && typeof input === 'object' ? input.signal : undefined);
      record('fetch', host, mode || 'pass', url);
      if (mode === 'block') return Promise.reject(new TypeError('Failed to fetch'));
      if (mode === 'hang') {
        return new Promise(function (_resolve, reject) {
          if (!signal) return;
          if (signal.aborted) return reject(abortError(signal));
          signal.addEventListener('abort', function () { reject(abortError(signal)); }, { once: true });
        });
      }
      var store = replayStore();
      if (!store) return realFetch(input, init);
      var method = (init && init.method) || 'GET';
      var body = init && typeof init.body === 'string' ? init.body : '';
      var key = method + ' ' + url + ' ' + body;
      var kept = store.get(key);
      if (kept) {
        return Promise.resolve(new win.Response(kept.body, { status: kept.status, headers: { 'Content-Type': kept.type } }));
      }
      return realFetch(input, init).then(function (res) {
        if (res.ok) {
          res.clone().text().then(
            function (text) { store.set(key, { status: res.status, type: res.headers.get('Content-Type') || '', body: text }); },
            function () {},
          );
        }
        return res;
      });
    };

    // images (map tiles)
    var proto = win.HTMLImageElement && win.HTMLImageElement.prototype;
    var desc = proto && Object.getOwnPropertyDescriptor(proto, 'src');
    if (desc && desc.set) {
      Object.defineProperty(proto, 'src', {
        configurable: true,
        enumerable: desc.enumerable,
        get: desc.get,
        set: function (value) {
          var host = value ? hostOf(value, base) : null;
          if (!host || host === pageHost) return desc.set.call(this, value);
          var mode = modeFor(host);
          record('image', host, mode || 'pass', value);
          if (!mode) return desc.set.call(this, value);
          if (mode === 'block') {
            var img = this;
            win.setTimeout(function () { img.dispatchEvent(new win.Event('error')); }, 0);
          }
          // "hang": the image is left waiting; no event ever fires.
        },
      });
    }

    // saved weather
    if (!plan.keepCache && win.Storage && win.Storage.prototype) {
      var realGet = win.Storage.prototype.getItem;
      win.Storage.prototype.getItem = function (key) {
        if (typeof key === 'string' && key.indexOf('wx1:') === 0 && key !== 'wx1:probe') return null;
        return realGet.call(this, key);
      };
    }

    // errors
    if (win.console && typeof win.console.error === 'function') {
      var realError = win.console.error.bind(win.console);
      win.console.error = function () {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
        state.errors.push({ t: now(), kind: 'console', text: parts.join(' ').slice(0, 300) });
        return realError.apply(null, arguments);
      };
    }
    if (typeof win.addEventListener === 'function') {
      win.addEventListener('error', function (ev) {
        state.errors.push({ t: now(), kind: 'error', text: String(ev && ev.message).slice(0, 300) });
      });
      win.addEventListener('unhandledrejection', function (ev) {
        var r = ev && ev.reason;
        state.errors.push({ t: now(), kind: 'rejection', text: String(r && r.message ? r.message : r).slice(0, 300) });
      });
    }
    return state;
  }

  var api = { parsePlan: parsePlan, hostOf: hostOf, install: install, PREFIX: PREFIX };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') install(window);
})();

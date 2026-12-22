// The outage rehearsal: a script that blocks or stalls one outside host in a
// local copy of the site, the step that puts it there, and the check that
// keeps such a copy from being published.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, test } from 'vitest';
import { checkDist } from '../../scripts/deploy/dist';
import { FAULT_DIR, FAULT_FILES, FAULT_SOURCE, FAULT_TAG, injectFault, withFaultTag } from '../../scripts/deploy/outage';

const SCRIPT = readFileSync(join(FAULT_SOURCE, 'fault.js'), 'utf8');

interface FaultState {
  plan: { hosts: Record<string, string>; keepCache: boolean; replay: boolean } | null;
  log: { kind: string; host: string; mode: string; url: string }[];
  errors: { kind: string; text: string }[];
}
interface FaultApi {
  parsePlan(name: unknown, stored: unknown): FaultState['plan'];
  hostOf(url: string, base?: string): string | null;
  install(win: unknown): FaultState;
  PREFIX: string;
}

function loadApi(): FaultApi {
  const module = { exports: {} as FaultApi };
  runInNewContext(SCRIPT, { module, URL, JSON, Object, Date, Promise, TypeError, String });
  return module.exports;
}

/** A small stand-in for a browser window: fetch, images, localStorage, console. */
function fakeWindow(plan: object | null, opts: { stored?: string } = {}) {
  const calls: string[] = [];
  const imageSets: string[] = [];
  const events: string[] = [];
  const store = new Map<string, string>();
  class Storage {
    getItem(k: string) { return store.has(k) ? store.get(k)! : null; }
    setItem(k: string, v: string) { store.set(k, v); }
  }
  const localStorage = new Storage();
  if (opts.stored !== undefined) store.set('nilas-fault', opts.stored);
  class HTMLImageElement {
    value = '';
    dispatchEvent(ev: { type: string }) { events.push(ev.type); return true; }
  }
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true,
    enumerable: true,
    get(this: { value: string }) { return this.value; },
    set(this: { value: string }, v: string) { imageSets.push(v); this.value = v; },
  });
  const timers: (() => void)[] = [];
  const consoleLines: string[] = [];
  const win = {
    name: plan ? `nilas-fault:${JSON.stringify(plan)}` : '',
    location: { host: '127.0.0.1:5272', href: 'http://127.0.0.1:5272/nilas/' },
    fetch: (url: string, _init?: unknown) => {
      calls.push(url);
      return Promise.resolve({ ok: true, status: 200, url });
    },
    HTMLImageElement,
    Storage,
    localStorage,
    Event: class { constructor(public type: string) {} },
    DOMException: class extends Error { constructor(message: string, public name: string) { super(message); } },
    Response: class {},
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; },
    console: { error: (...a: unknown[]) => { consoleLines.push(a.join(' ')); } },
    addEventListener: () => {},
    parent: undefined as unknown,
  };
  win.parent = win;
  const flush = () => { while (timers.length) timers.shift()!(); };
  return { win, calls, imageSets, events, store, flush, consoleLines };
}

describe('the plan', () => {
  const api = loadApi();

  test('comes from window.name first, then from localStorage', () => {
    const named = api.parsePlan('nilas-fault:{"hosts":{"api.open-meteo.com":"block"}}', '{"hosts":{"photon.komoot.io":"hang"}}');
    expect(named?.hosts).toEqual({ 'api.open-meteo.com': 'block' });
    const stored = api.parsePlan('', '{"hosts":{"photon.komoot.io":"hang"}}');
    expect(stored?.hosts).toEqual({ 'photon.komoot.io': 'hang' });
  });

  test('is null when there is none or it is not JSON, so the site runs untouched', () => {
    expect(api.parsePlan('', null)).toBeNull();
    expect(api.parsePlan('someone-else', null)).toBeNull();
    expect(api.parsePlan('nilas-fault:{oops', null)).toBeNull();
    expect(api.parsePlan('nilas-fault:"text"', null)).toBeNull();
  });

  test('keeps only the two modes, with host names in lower case', () => {
    const plan = api.parsePlan('nilas-fault:{"hosts":{"Tile.OpenStreetMap.org":"hang","a.example":"slow","b.example":"block"}}', null);
    expect(plan).toEqual({ hosts: { 'tile.openstreetmap.org': 'hang', 'b.example': 'block' }, keepCache: false, replay: false });
  });

  test('reads hosts from full addresses and ignores data and blob addresses', () => {
    expect(api.hostOf('https://archive-api.open-meteo.com/v1/archive?x=1')).toBe('archive-api.open-meteo.com');
    expect(api.hostOf('./assets/x.js', 'http://127.0.0.1:5272/nilas/')).toBe('127.0.0.1:5272');
    expect(api.hostOf('data:image/png;base64,AAAA')).toBeNull();
    expect(api.hostOf('not a url')).toBeNull();
  });
});

describe('the script in a page', () => {
  test('without a plan it changes nothing', () => {
    const api = loadApi();
    const f = fakeWindow(null);
    const realFetch = f.win.fetch;
    const state = api.install(f.win);
    expect(state.plan).toBeNull();
    expect(f.win.fetch).toBe(realFetch);
  });

  test('"block" fails a request to that host at once with a TypeError, and lets others through', async () => {
    const api = loadApi();
    const f = fakeWindow({ hosts: { 'api.open-meteo.com': 'block' } });
    const state = api.install(f.win);
    await expect(f.win.fetch('https://api.open-meteo.com/v1/forecast?latitude=46.23')).rejects.toThrow(TypeError);
    await expect(f.win.fetch('https://archive-api.open-meteo.com/v1/archive')).resolves.toMatchObject({ ok: true });
    expect(f.calls).toEqual(['https://archive-api.open-meteo.com/v1/archive']);
    expect(state.log.map((e) => `${e.host} ${e.mode}`)).toEqual(['api.open-meteo.com block', 'archive-api.open-meteo.com pass']);
  });

  test('"hang" never answers, and fails with the abort reason when the caller gives up', async () => {
    const api = loadApi();
    const f = fakeWindow({ hosts: { 'nominatim.openstreetmap.org': 'hang' } });
    api.install(f.win);
    const ctl = new AbortController();
    let settled = false;
    const p = f.win.fetch('https://nominatim.openstreetmap.org/reverse', { signal: ctl.signal } as never).finally(() => { settled = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    expect(f.calls).toEqual([]);
    const reason = new Error('stopped waiting');
    ctl.abort(reason);
    await expect(p).rejects.toBe(reason);
  });

  test('requests to the page\'s own host are never touched or logged', async () => {
    const api = loadApi();
    const f = fakeWindow({ hosts: { '127.0.0.1:5272': 'block' } });
    const state = api.install(f.win);
    await f.win.fetch('http://127.0.0.1:5272/nilas/assets/x.js');
    expect(f.calls).toHaveLength(1);
    expect(state.log).toEqual([]);
  });

  test('map tiles: "block" fires an error event, "hang" fires nothing, other hosts load', () => {
    const api = loadApi();
    const f = fakeWindow({ hosts: { 'tile.openstreetmap.org': 'block' } });
    api.install(f.win);
    const img = new f.win.HTMLImageElement() as unknown as { src: string };
    img.src = 'https://tile.openstreetmap.org/11/490/740.png';
    expect(f.imageSets).toEqual([]);
    f.flush();
    expect(f.events).toEqual(['error']);
    img.src = '';
    img.src = 'https://other.example/a.png';
    expect(f.imageSets).toEqual(['', 'https://other.example/a.png']);

    const api2 = loadApi();
    const g = fakeWindow({ hosts: { 'tile.openstreetmap.org': 'hang' } });
    api2.install(g.win);
    const img2 = new g.win.HTMLImageElement() as unknown as { src: string };
    img2.src = 'https://tile.openstreetmap.org/11/490/740.png';
    g.flush();
    expect(g.imageSets).toEqual([]);
    expect(g.events).toEqual([]);
  });

  test('saved weather reads as missing unless keepCache is set; other keys are untouched', () => {
    const api = loadApi();
    const f = fakeWindow({ hosts: {} });
    f.store.set('wx1:46.23,-93.65:2026-09-01:2026-12-29', '{"savedAt":1,"days":[]}');
    f.store.set('other', 'kept');
    api.install(f.win);
    expect(f.win.localStorage.getItem('wx1:46.23,-93.65:2026-09-01:2026-12-29')).toBeNull();
    expect(f.win.localStorage.getItem('other')).toBe('kept');

    const api2 = loadApi();
    const g = fakeWindow({ hosts: {}, keepCache: true });
    g.store.set('wx1:k', 'v');
    api2.install(g.win);
    expect(g.win.localStorage.getItem('wx1:k')).toBe('v');
  });

  test('console errors are kept for the report', () => {
    const api = loadApi();
    const f = fakeWindow({ hosts: {} });
    const state = api.install(f.win);
    f.win.console.error('boom', 3);
    expect(state.errors.map((e) => e.text)).toEqual(['boom 3']);
    expect(f.consoleLines).toEqual(['boom 3']);
  });
});

describe('preparing a site folder', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  function site(): string {
    dir = mkdtempSync(join(tmpdir(), 'nilas-outage-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets', 'index-x.js'), 'console.log(1);');
    writeFileSync(join(dir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    writeFileSync(join(dir, 'social.png'), 'png');
    writeFileSync(join(dir, '404.html'), '<!doctype html><html><head><title>Not found</title></head><body><a id="home" href="/nilas/">Nilas</a></body></html>');
    writeFileSync(
      join(dir, 'index.html'),
      '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <link rel="icon" href="./favicon.svg" />\n' +
        '    <meta property="og:image" content="./social.png" />\n    <meta name="twitter:image" content="./social.png" />\n' +
        '    <script type="module" src="./assets/index-x.js"></script>\n  </head>\n  <body></body>\n</html>\n',
    );
    return dir;
  }

  test('the tag goes first in <head>, before the app\'s scripts, once', () => {
    const html = '<html><head lang="x"><script type="module" src="./a.js"></script></head></html>';
    const once = withFaultTag(html);
    expect(once.indexOf(FAULT_TAG)).toBeLessThan(once.indexOf('./a.js'));
    expect(once.indexOf(FAULT_TAG)).toBeGreaterThan(once.indexOf('<head'));
    expect(withFaultTag(once)).toBe(once);
    expect(() => withFaultTag('<html><body></body></html>')).toThrow(/no <head>/);
  });

  test('copies the three files and adds the tag; the tag path is relative', () => {
    const d = site();
    expect(checkDist(d)).toEqual([]);
    const written = injectFault(d);
    expect(written).toEqual([...FAULT_FILES.map((f) => `${FAULT_DIR}/${f}`), 'index.html']);
    const html = readFileSync(join(d, 'index.html'), 'utf8');
    expect(html).toContain(FAULT_TAG);
    expect(FAULT_TAG).toMatch(/src="\.\//);
    for (const f of FAULT_FILES) expect(readFileSync(join(d, FAULT_DIR, f), 'utf8')).toBe(readFileSync(join(FAULT_SOURCE, f), 'utf8'));
  });

  test('check-dist refuses a prepared folder, and still refuses it if only the tag is left', () => {
    const d = site();
    injectFault(d);
    const problems = checkDist(d);
    expect(problems.map((p) => p.file).sort()).toEqual(FAULT_FILES.map((f) => `${FAULT_DIR}/${f}`).sort());
    expect(problems[0].message).toMatch(/outage rehearsal/);
    rmSync(join(d, FAULT_DIR), { recursive: true });
    expect(checkDist(d).map((p) => p.file)).toEqual(['index.html']);
  });

  test('a folder with no index.html is an error, not a silent pass', () => {
    dir = mkdtempSync(join(tmpdir(), 'nilas-outage-'));
    expect(() => injectFault(dir)).toThrow(/Run the build first/);
  });
});

describe('the rehearsal page', () => {
  const run = readFileSync(join(FAULT_SOURCE, 'run.js'), 'utf8');

  test('covers the seven outside hosts in both modes', () => {
    const hosts = [
      'api.open-meteo.com', 'archive-api.open-meteo.com', 'nominatim.openstreetmap.org', 'photon.komoot.io',
      'overpass-api.de', 'maps.mail.ru', 'tile.openstreetmap.org',
    ];
    for (const h of hosts) expect(run).toContain(`host: '${h}'`);
    expect(run).toMatch(/var MODES = \['block', 'hang'\];/);
  });

  test('the amount pattern finds an ice thickness and nothing else', () => {
    const m = /var AMOUNT = (\/.*\/i);/.exec(run);
    expect(m).not.toBeNull();
    const amount = runInNewContext(m![1]) as RegExp;
    for (const s of ['0 in', '0 to 7 inches', '17 cm', '2.5 in', 'High\n7 in']) expect(amount.test(s)).toBe(true);
    for (const s of ['Try again in one minute.', 'Lake Mendota', '22 December', 'in 2026', 'Look in the map']) {
      expect(amount.test(s)).toBe(false);
    }
  });

  test('no lake point is in Texas', () => {
    for (const m of run.matchAll(/lat=(-?\d+\.\d+)&lon=(-?\d+\.\d+)/g)) {
      const [lat, lon] = [Number(m[1]), Number(m[2])];
      const inTexas = lat > 25.8 && lat < 36.5 && lon > -106.7 && lon < -93.5;
      expect(inTexas).toBe(false);
    }
  });
});

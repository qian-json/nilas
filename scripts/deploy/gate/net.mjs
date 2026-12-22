// Blocks and records every attempt of a Node process to reach another machine,
// for the date and network gate (scripts/deploy/gate.ts). Load it before any other code:
//
//   NILAS_NETLOG=/path/net.jsonl NODE_OPTIONS="--import file:///.../net.mjs" node ...
//
// fetch() to a host that is not this machine rejects at once with a TypeError,
// as it does when a name cannot be found. A socket to such a host fails with
// ENOTFOUND. Each attempt adds one JSON line to NILAS_NETLOG: the host, the test
// file and the test name. Requests to localhost and 127.x go through.
// Tests that replace fetch with their own stand-in are not seen, which is
// intended: only real requests matter here.
import { appendFileSync } from 'node:fs';
import net from 'node:net';

const file = process.env.NILAS_NETLOG;
const isLocal = (host) =>
  host == null || host === '' || host === 'localhost' || host === '::1' || host === '[::1]' || host === '0.0.0.0' || /^127\./.test(host);

function note(kind, host, where) {
  if (!file) return;
  const worker = globalThis.__vitest_worker__;
  const line = { kind, host, where, file: worker?.filepath ?? null, test: worker?.current?.name ?? null };
  try {
    appendFileSync(file, JSON.stringify(line) + '\n');
  } catch {
    // The record is a help; a full disk must not change the test result.
  }
}

const realFetch = globalThis.fetch;
if (typeof realFetch === 'function') {
  globalThis.fetch = function fetch(input, init) {
    let url = null;
    try {
      url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
    } catch {
      // A relative or broken address goes to the real fetch, which rejects it.
    }
    if (url && /^https?:$/.test(url.protocol) && !isLocal(url.hostname)) {
      note('fetch', url.hostname, url.pathname);
      return Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${url.hostname}`), { code: 'ENOTFOUND' }) }));
    }
    return realFetch.call(this, input, init);
  };
}

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  // net.connect() passes its arguments on as one array; a direct socket.connect() passes them as they are.
  const list = Array.isArray(args[0]) ? args[0] : args;
  const first = list[0];
  let host = null;
  let port = null;
  if (first && typeof first === 'object') {
    if (first.path == null) {
      host = first.host ?? 'localhost';
      port = first.port ?? null;
    }
  } else if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    port = Number(first);
    host = typeof list[1] === 'string' ? list[1] : 'localhost';
  }
  if (host != null && !isLocal(host)) {
    note('socket', host, port);
    const error = Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND', hostname: host });
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return realConnect.apply(this, args);
};

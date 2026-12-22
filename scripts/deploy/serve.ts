// Serves a built site folder under a sub-path the way GitHub Pages serves a project site.
//
//   npx vite build
//   npx vite-node scripts/deploy/serve.ts -- --dir dist --base /nilas/ --port 5272
//
// Then open http://127.0.0.1:5272/nilas/ and watch the network and console panels:
// any 404, wrong Content-Type or root-absolute path shows here before it shows on Pages.
// The rules it copies are listed at the top of pages-server.ts.
//
// Options: --dir (default dist), --base (default /nilas/), --port (default 5272),
// --host (default 127.0.0.1), --max-minutes (default 30; the server stops by itself
// after this long so a forgotten server does not keep running; 0 for never).
// Each request prints one line: status, method, address and Content-Type.
import { createPagesServer, parseServeArgs } from './pages-server';

let args;
try {
  args = parseServeArgs(process.argv.slice(2));
} catch (e) {
  console.error(`serve: ${(e as Error).message}`);
  process.exit(2);
}

const { dir, base, port, host, maxMinutes } = args;
const server = createPagesServer({ dir, base, log: (line) => console.log(line) });

function stop(why: string): void {
  console.log(`serve: stopping (${why}).`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

server.on('error', (e) => {
  console.error(`serve: ${(e as Error).message}`);
  process.exit(1);
});
server.listen(port, host, () => {
  console.log(`serve: ${dir} at http://${host}:${port}${base}`);
  if (maxMinutes > 0) console.log(`serve: stops by itself after ${maxMinutes} minute${maxMinutes === 1 ? '' : 's'}.`);
});
if (maxMinutes > 0) setTimeout(() => stop(`${maxMinutes} minutes passed`), maxMinutes * 60_000).unref();
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));

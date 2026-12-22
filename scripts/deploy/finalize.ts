// Finishes the built site for the address it is published at. The publish
// workflow runs it after `vite build` and before the dist check.
//
//   SITE_URL=https://someone.github.io/nilas/ npx vite-node scripts/deploy/finalize.ts -- dist
//
// It writes dist/404.html from scripts/deploy/site/404.html with the site
// folder (/nilas/) as its link home; the link keeps the query string. It makes
// og:image, twitter:image and og:url in dist/index.html full https addresses
// under SITE_URL, and adds og:url when the page has none. On a CI runner it
// fails when SITE_URL is not set.
import { runFinalize } from './finish';

process.exit(runFinalize(process.argv.slice(2), process.env));

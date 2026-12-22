// GitHub Pages serves 404.html for every address it does not have and keeps
// the address as typed. scripts/deploy/finalize.ts writes the site folder into
// the page's link home; the page's script adds the query string, so a lake
// address with a wrong path still opens the lake.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vitest';
import { NOT_FOUND_TEMPLATE, renderNotFoundPage } from '../../scripts/deploy/finish';

const template = readFileSync(NOT_FOUND_TEMPLATE, 'utf8');
const scriptsOf = (page: string) => [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

/** Runs the page's script as if the browser were at `address`; returns the link's href. */
function homeLinkAt(page: string, address: string): string | null {
  const url = new URL(address);
  let href: string | null = /<a id="home" href="([^"]*)"/.exec(page)?.[1] ?? null;
  const link = {
    getAttribute: (name: string) => (name === 'href' ? href : null),
    setAttribute: (name: string, value: string) => (name === 'href' ? (href = value) : undefined),
  };
  runInNewContext(scriptsOf(page)[0], {
    location: { hostname: url.hostname, pathname: url.pathname, search: url.search, hash: url.hash },
    document: { getElementById: (id: string) => (id === 'home' ? link : null) },
  });
  return href;
}

describe('the 404 page', () => {
  test('has one inline script and no files to load', () => {
    expect(scriptsOf(template)).toHaveLength(1);
    expect(template).not.toMatch(/<(?:script|link|img)\b[^>]*\s(?:src|href)\s*=\s*["'](?!#)[^"']*\.(?:js|css|png|svg)/i);
  });

  test('with the base path /nilas/, the link points at /nilas/ from any depth', () => {
    const page = renderNotFoundPage(template, '/nilas/');
    expect(homeLinkAt(page, 'https://someone.github.io/nilas/no/such/page')).toBe('/nilas/');
    expect(homeLinkAt(page, 'https://someone.github.io/nilas/missing.html')).toBe('/nilas/');
    expect(homeLinkAt(page, 'https://someone.github.io/nilas/a/b/c/d/')).toBe('/nilas/');
  });

  test('the link keeps the query string and the fragment', () => {
    const page = renderNotFoundPage(template, '/nilas/');
    expect(homeLinkAt(page, 'https://someone.github.io/nilas/old/path?lat=43.1050&lon=-89.4200')).toBe(
      '/nilas/?lat=43.1050&lon=-89.4200',
    );
    expect(homeLinkAt(page, 'https://someone.github.io/nilas/x?sample=1#top')).toBe('/nilas/?sample=1#top');
  });

  test('the base path does not depend on the host name: a custom domain gets what SITE_URL gave', () => {
    const page = renderNotFoundPage(template, '/');
    expect(homeLinkAt(page, 'https://nilas.example.org/no/such/page?lat=1&lon=2')).toBe('/?lat=1&lon=2');
    expect(homeLinkAt(page, 'https://someone.github.io/')).toBe('/');
  });

  test('without its script, the link still points at the site folder', () => {
    expect(/<a id="home" href="([^"]*)"/.exec(renderNotFoundPage(template, '/nilas/'))?.[1]).toBe('/nilas/');
  });
});

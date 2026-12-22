// The address a site folder is published at, read from SITE_URL.
//
// The publish workflow sets SITE_URL from actions/configure-pages
// (steps.pages.outputs.base_url): https://someone.github.io/nilas on a
// project site, https://nilas.example.org on a custom domain.

/** The published address of the site. */
export interface SiteAddress {
  /** Full address of the site folder, ending in "/": https://someone.github.io/nilas/ */
  url: string;
  /** Path of the site folder from the server root, ending in "/": /nilas/ */
  basePath: string;
}

/** Repository names on GitHub use these characters; a custom domain gives "/". */
export const SAFE_BASE_PATH = /^\/(?:[A-Za-z0-9._~-]+\/)*$/;

/**
 * Reads SITE_URL. Accepts the configure-pages base_url with or without a
 * trailing slash ("https://someone.github.io/nilas", "https://nilas.example.org").
 * Returns null when it is empty; throws with a sentence when it is not usable.
 */
export function parseSiteUrl(raw: string | undefined): SiteAddress | null {
  const text = (raw ?? '').trim();
  if (text === '') return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`SITE_URL "${text}" is not a full address. Give one such as https://someone.github.io/nilas/.`);
  }
  if (url.protocol !== 'https:') throw new Error(`SITE_URL "${text}" must start with https://. GitHub Pages serves over https.`);
  if (url.username || url.password) throw new Error(`SITE_URL "${text}" must not hold a user name or password.`);
  if (url.search || url.hash || text.includes('?') || text.includes('#')) {
    throw new Error(`SITE_URL "${text}" must not hold a query string or a fragment.`);
  }
  const basePath = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  if (!SAFE_BASE_PATH.test(basePath)) {
    throw new Error(`SITE_URL "${text}" has a path with characters a GitHub repository name cannot hold.`);
  }
  return { url: `${url.origin}${basePath}`, basePath };
}

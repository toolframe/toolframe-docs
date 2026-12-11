import { SITE_BASE } from './site-path.mjs';

export function agentBase(base = SITE_BASE) {
  return `/${base.split('/').filter(Boolean).join('/')}`.replace(/\/$/, '');
}

export function guideMarkdownPath(pathname, { base = SITE_BASE } = {}) {
  base = agentBase(base);
  if (pathname !== base && !pathname.startsWith(`${base}/`)) {
    throw new Error(`Guide URL is outside the site base: ${pathname}`);
  }
  let slug = pathname.slice(base.length).replace(/^\//, '').replace(/\/$/, '');
  if (slug === 'index.html') slug = '';
  else if (slug.endsWith('/index.html')) slug = slug.slice(0, -11);
  else if (slug.endsWith('.html')) slug = slug.slice(0, -5);
  return `${base}/${slug || 'index'}.md`;
}

/**
 * Advertise only artifacts produced by the static build.
 * @returns {{tag: 'link', attrs: {rel: string, type: string, href: string}}[]}
 */
export function agentDiscoveryLinks(pathname, { base = SITE_BASE, build = false, draft = false, notFound = false } = {}) {
  if (!build || draft || notFound) return [];
  const markdown = guideMarkdownPath(pathname, { base });
  const links = [{ tag: 'link', attrs: { rel: 'alternate', type: 'text/markdown', href: markdown } }];
  if (markdown === `${agentBase(base)}/index.md`) {
    links.push({ tag: 'link', attrs: { rel: 'help', type: 'text/plain', href: `${agentBase(base)}/llms.txt` } });
  }
  return links;
}

/** Resolve links against their HTML page before moving them into a Markdown file. */
export function guideHrefResolver({ htmlUrl, guides, site, base = SITE_BASE }) {
  const source = new URL(htmlUrl, site);
  base = agentBase(base);
  const aliases = new Map();
  for (const guide of guides) {
    const url = new URL(guide.htmlUrl, site);
    aliases.set(url.pathname, guide.markdownUrl);
    if (url.pathname.endsWith('/')) {
      aliases.set(`${url.pathname}index.html`, guide.markdownUrl);
      aliases.set(url.pathname.slice(0, -1) || '/', guide.markdownUrl);
    }
  }
  return (target) => {
    if (!target || target.startsWith('#')) return target;
    let url;
    try { url = new URL(target, source); }
    catch { return target; }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== source.origin) return target;
    const markdown = aliases.get(url.pathname);
    const outsideSite = url.pathname !== base && !url.pathname.startsWith(`${base}/`);
    if (!markdown && outsideSite && /^(?:https?:|\/\/)/i.test(target)) return target;
    return `${markdown || url.pathname}${url.search}${url.hash}`;
  };
}

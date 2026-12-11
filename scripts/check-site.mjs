import { readFile, readdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';
import { sidebarSlugs } from '../src/lib/navigation.mjs';
import { inspectMarkdown } from './check-markdown.mjs';
import { SITE_BASE } from './site-path.mjs';

const origin = 'https://toolframe.github.io';

async function filesIn(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = `${prefix}${entry.name}`;
    if (entry.isDirectory()) files.push(...await filesIn(resolve(directory, entry.name), `${name}/`));
    else if (entry.isFile()) files.push(name);
  }
  return files;
}

function walk(node, visit, inGuide = false) {
  const inContent = inGuide || node.attrs?.some(({ name, value }) => name === 'class' && value.split(/\s+/).includes('sl-markdown-content'));
  visit(node, inContent);
  for (const child of node.childNodes || []) walk(child, visit, inContent);
  if (node.content) walk(node.content, visit, inContent);
}

function labelText(element) {
  let text = '';
  walk(element, (node) => { if (node.nodeName === '#text') text += node.value; });
  return text.replace(/\s+/g, ' ').trim();
}

function checkGuideOutline(file, headings, menus, fail) {
  if (!headings.length && !menus.size) return;
  const levels = [2]; // Starlight's Overview can contain a leading subheading.
  const seen = new Set();
  const expected = headings.map(({ id, level, label }) => {
    if (!id || seen.has(id)) fail(file, label, 'guide heading needs a unique ID');
    seen.add(id);
    while (levels.length && levels.at(-1) >= level) levels.pop();
    levels.push(level);
    return { id, label, depth: levels.length - 1 };
  });

  for (const tag of ['starlight-toc', 'mobile-starlight-toc']) {
    const menu = menus.get(tag);
    if (!menu) {
      fail(file, tag, 'missing on-page navigation');
      continue;
    }
    const entries = [];
    walk(menu, (node) => {
      if (node.tagName !== 'a') return;
      const href = node.attrs.find((attr) => attr.name === 'href')?.value;
      if (href === '#_top') return;
      let id = href?.startsWith('#') ? href.slice(1) : '';
      try { id = decodeURIComponent(id); } catch { /* checkReference reports malformed fragments. */ }
      let depth = -1;
      for (let parent = node.parentNode; parent !== menu; parent = parent.parentNode) {
        if (parent.tagName === 'li') depth++;
      }
      entries.push({ id, label: labelText(node), depth });
    });
    for (let i = 0; i < Math.max(expected.length, entries.length); i++) {
      const heading = expected[i];
      const link = entries[i];
      if (heading && link && heading.id === link.id && heading.label === link.label && heading.depth === link.depth) continue;
      const describe = (item) => item ? `"${item.label}" (#${item.id}, depth ${item.depth})` : 'end of list';
      fail(file, tag, `expected ${describe(heading)}, found ${describe(link)}`);
      break;
    }
  }
}

// A data URL may contain commas; separators after its descriptor still end a candidate.
export function srcsetUrls(value) {
  const urls = [];
  let rest = value.trim();
  while (rest) {
    rest = rest.replace(/^[\s,]+/, '');
    if (!rest) break;
    const token = rest.match(/^\S+/)[0];
    const candidate = token.replace(/,+$/, '');
    urls.push(candidate);
    rest = rest.slice(token.length);
    if (!token.endsWith(',')) rest = rest.replace(/^[^,]*(,|$)/, '');
  }
  return urls;
}

function cssUrls(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...clean.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]*))\s*\)|@import\s+["']([^"']+)["']/gi)]
    .map((match) => match[1] ?? match[2] ?? match[3] ?? match[4]);
}

export async function checkSite({ root = process.cwd(), dist = resolve(root, 'dist'), expectedRoutes = sidebarSlugs(), base = `${SITE_BASE}/`, site = origin } = {}) {
  const errors = [];
  const fail = (page, target, reason) => errors.push(`${page} -> ${JSON.stringify(target)}: ${reason}`);
  base = `/${base.split('/').filter(Boolean).join('/')}/`;
  if (base === '//') base = '/';
  const siteOrigin = new URL(site).origin;
  const files = await filesIn(dist);
  const fileSet = new Set(files);
  const documents = new Map();
  const guides = new Set();
  const markdownSources = new Map();
  const references = [];
  let headingCount = 0;
  const pageUrl = (file) => new URL(`${base}${(file === 'index.html' || file.endsWith('/index.html')) ? file.slice(0, -10) : file}`, siteOrigin);
  for (const file of files) {
    if (extname(file) === '.html') {
      const tree = parse(await readFile(resolve(dist, file), 'utf8'));
      const ids = new Set();
      const headings = [];
      const menus = new Map();
      let documentBase = pageUrl(file);
      walk(tree, (node, inContent) => {
        const attrs = Object.fromEntries((node.attrs || []).map(({ name, value }) => [name, value]));
        if (inContent && file !== '404.html') guides.add(file);
        if (inContent && /^h[2-6]$/.test(node.tagName)) {
          headings.push({ id: attrs.id, label: labelText(node), level: Number(node.tagName[1]) });
        }
        if (node.tagName === 'starlight-toc' || node.tagName === 'mobile-starlight-toc') menus.set(node.tagName, node);
        if (node.tagName === 'base' && attrs.href) {
          try {
            documentBase = new URL(attrs.href, documentBase);
            if (documentBase.origin !== siteOrigin || !documentBase.pathname.startsWith(base)) fail(file, attrs.href, `base element must stay inside Pages base ${base}`);
          } catch { fail(file, attrs.href, 'invalid base URL'); }
        }
        if (attrs.id) ids.add(attrs.id);
        if (node.tagName === 'a' && attrs.name) ids.add(attrs.name);
      });
      if (file !== '404.html') {
        checkGuideOutline(file, headings, menus, fail);
        headingCount += headings.length;
      }
      documents.set(file, ids);
      walk(tree, (node, inContent) => {
        const attrs = Object.fromEntries((node.attrs || []).map(({ name, value }) => [name, value]));
        if (node.tagName === 'link' && attrs.rel === 'alternate' && attrs.type === 'text/markdown' && attrs.href) {
          const alternate = URL.parse(attrs.href, documentBase);
          if (alternate) markdownSources.set(alternate.href, file);
        }
        for (const name of ['href', 'src', 'poster', 'data']) {
          if (name in attrs && node.tagName !== 'base' && (name !== 'data' || node.tagName === 'object')) {
            const guideLink = inContent && node.tagName === 'a' && name === 'href';
            references.push({ file, target: attrs[name], from: documentBase, guideLink });
          }
        }
        for (const name of ['srcset', 'imagesrcset']) {
          if (attrs[name]) for (const target of srcsetUrls(attrs[name])) references.push({ file, target, from: documentBase });
        }
        if (attrs.style) for (const target of cssUrls(attrs.style)) references.push({ file, target, from: documentBase });
        if (node.tagName === 'style') {
          for (const target of cssUrls((node.childNodes || []).map((child) => child.value || '').join(''))) references.push({ file, target, from: documentBase });
        }
      });
    } else if (extname(file) === '.md' || file === 'llms.txt') {
      const guide = inspectMarkdown(await readFile(resolve(dist, file), 'utf8'));
      for (const target of guide.links) references.push({ file, target, from: pageUrl(file) });
    } else if (extname(file) === '.css') {
      for (const target of cssUrls(await readFile(resolve(dist, file), 'utf8'))) references.push({ file, target, from: pageUrl(file) });
    }
  }

  function checkReference({ file, target, from = pageUrl(file) }) {
    let url;
    try { url = new URL(target, from); } catch { fail(file, target, 'invalid URL'); return; }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== siteOrigin) return;
    if (!url.pathname.startsWith(base)) { fail(file, target, `outside Pages base ${base}`); return; }
    let path;
    try { path = decodeURIComponent(url.pathname.slice(base.length)); } catch { fail(file, target, 'invalid path encoding'); return; }
    if (path.split('/').some((part) => part === '..' || part === '.') || path.includes('\\')) { fail(file, target, 'invalid output path'); return; }
    const candidates = path.endsWith('/') || !path ? [`${path}index.html`] : [path, `${path}/index.html`];
    const found = candidates.find((candidate) => fileSet.has(candidate));
    if (!found) { fail(file, target, 'missing output file'); return; }
    if (markdownSources.has(from.href) && guides.has(found)) fail(file, target, 'guide links should point to the Markdown edition');
    const guideFile = markdownSources.get(url.origin + url.pathname) ?? found;
    if (url.hash && documents.has(guideFile)) {
      let fragment;
      try { fragment = decodeURIComponent(url.hash.slice(1).split(':~:')[0]); } catch { fail(file, target, 'invalid fragment encoding'); return; }
      if (fragment && fragment !== 'top' && !documents.get(guideFile).has(fragment)) fail(file, target, `missing fragment in ${guideFile}`);
    }
    return found;
  }
  for (const ref of references) checkReference(ref);

  if (!documents.has('404.html')) fail('GitHub Pages', `${base}404.html`, 'missing error document');

  for (const slug of expectedRoutes) {
    const url = slug ? `${base}${slug}/` : base;
    const file = checkReference({ file: 'sidebar', target: url });
    if (file && !documents.has(file)) fail('sidebar', url, 'expected a guide in HTML');
    if (documents.has(file)) guides.add(file);
  }

  const directoryLinks = references
    .filter((ref) => ref.file === 'plugins/index.html' && ref.guideLink)
    .map((ref) => URL.parse(ref.target, ref.from))
    .filter((url) => url?.origin === siteOrigin);
  const linkedPlugins = new Set(directoryLinks.map((url) => url.pathname.replace(/\/$/, '')));
  for (const file of documents.keys()) {
    if (!/^plugins\/[^/]+\/index\.html$/.test(file)) continue;
    const url = pageUrl(file).pathname;
    if (!linkedPlugins.has(url.replace(/\/$/, ''))) fail('plugins/index.html', url, 'plugin missing from directory content');
  }

  const entry = 'pagefind/pagefind-entry.json';
  for (const file of ['pagefind/pagefind.js', entry]) {
    if (!fileSet.has(file)) fail('search', `${base}${file}`, 'missing Pagefind runtime or entry');
  }
  if (fileSet.has(entry)) {
    try {
      const data = JSON.parse(await readFile(resolve(dist, entry), 'utf8'));
      const languages = Object.entries(data.languages || {});
      if (!languages.length) throw new Error('missing indexed languages');
      for (const [language, value] of languages) {
        if (!value?.hash || !value.page_count || !value.wasm) throw new Error(`empty index for ${language}`);
        const meta = `pagefind/pagefind.${value.hash}.pf_meta`;
        if (!fileSet.has(meta)) fail(entry, meta, 'missing Pagefind metadata');
        const wasm = `pagefind/wasm.${value.wasm}.pagefind`;
        if (!fileSet.has(wasm)) fail(entry, wasm, 'missing Pagefind search engine');
        for (const [directory, extension] of [['fragment', '.pf_fragment'], ['index', '.pf_index']]) {
          if (!files.some((file) => file.startsWith(`pagefind/${directory}/${language}_`) && file.endsWith(extension))) fail(entry, `pagefind/${directory}/${language}_*${extension}`, 'missing Pagefind index data');
        }
      }
    } catch (error) { fail(entry, 'search index', error.message); }
  }
  const guideRoutes = [...guides].map((file) => pageUrl(file).pathname);
  return { errors, pages: documents.size, headingCount, references: references.length, guideCount: guideRoutes.length, guideRoutes };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  checkSite().then(async (result) => {
    if (result.errors.length) {
      console.error(`Static site validation failed (${result.errors.length}):\n${result.errors.join('\n')}`);
      process.exitCode = 1;
    } else {
      console.log(`Validated ${result.pages} HTML pages, ${result.guideCount} guides and ${result.references} references. Desktop and mobile navigation match all ${result.headingCount} guide headings.`);
      const { checkPreview } = await import('./check-preview.mjs');
      const preview = await checkPreview({ guideRoutes: result.guideRoutes });
      const { guides, examples, rows } = preview.markdown;
      console.log(`Fetched llms.txt and ${guides} Markdown guides over HTTP. All ${examples} code examples and ${rows} table rows match the HTML.`);
      console.log(`Previewed the homepage, plugin index and SDK guide under ${SITE_BASE}/; Pagefind ${JSON.stringify(preview.query)} returned ${preview.sdkRoutes.join(', ')} (HTTP 200).`);
    }
  }).catch((error) => { console.error(`Static site validation failed: ${error.message}`); process.exitCode = 1; });
}

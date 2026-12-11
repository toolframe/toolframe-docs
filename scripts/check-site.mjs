import { readFile, readdir } from 'node:fs/promises';
import { resolve, relative, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';
import { SITE_BASE } from './content/constants.mjs';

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

function walk(node, visit) {
  visit(node);
  for (const child of node.childNodes || []) walk(child, visit);
  if (node.content) walk(node.content, visit);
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

export async function checkSite({ root = process.cwd(), dist = resolve(root, 'dist'), manifest = resolve(root, 'build/pages.json'), base = `${SITE_BASE}/`, site = origin } = {}) {
  const errors = [];
  const fail = (page, target, reason) => errors.push(`${page} -> ${JSON.stringify(target)}: ${reason}`);
  base = `/${base.split('/').filter(Boolean).join('/')}/`;
  if (base === '//') base = '/';
  const siteOrigin = new URL(site).origin;
  const files = await filesIn(dist);
  const fileSet = new Set(files);
  const documents = new Map();
  const references = [];
  const pageUrl = (file) => new URL(`${base}${(file === 'index.html' || file.endsWith('/index.html')) ? file.slice(0, -10) : file}`, siteOrigin);
  for (const file of files) {
    if (extname(file) === '.html') {
      const tree = parse(await readFile(resolve(dist, file), 'utf8'));
      const ids = new Set();
      let documentBase = pageUrl(file);
      walk(tree, (node) => {
        const attrs = Object.fromEntries((node.attrs || []).map(({ name, value }) => [name, value]));
        if (node.tagName === 'base' && attrs.href) {
          try {
            documentBase = new URL(attrs.href, documentBase);
            if (documentBase.origin !== siteOrigin || !documentBase.pathname.startsWith(base)) fail(file, attrs.href, `base element must stay inside Pages base ${base}`);
          } catch { fail(file, attrs.href, 'invalid base URL'); }
        }
        if (attrs.id) ids.add(attrs.id);
        if (node.tagName === 'a' && attrs.name) ids.add(attrs.name);
      });
      documents.set(file, ids);
      walk(tree, (node) => {
        const attrs = Object.fromEntries((node.attrs || []).map(({ name, value }) => [name, value]));
        for (const name of ['href', 'src', 'poster', 'data']) {
          if (name in attrs && node.tagName !== 'base' && (name !== 'data' || node.tagName === 'object')) {
            references.push({ file, target: attrs[name], from: documentBase });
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
    if (url.hash && documents.has(found)) {
      let fragment;
      try { fragment = decodeURIComponent(url.hash.slice(1).split(':~:')[0]); } catch { fail(file, target, 'invalid fragment encoding'); return; }
      if (fragment && fragment !== 'top' && !documents.get(found).has(fragment)) fail(file, target, `missing fragment in ${found}`);
    }
    return found;
  }
  for (const ref of references) checkReference(ref);

  let pages;
  try {
    pages = JSON.parse(await readFile(manifest, 'utf8'));
    if (!Array.isArray(pages) || !pages.length) throw new Error('expected a nonempty page array');
  } catch (error) { fail(relative(root, manifest), 'page manifest', error.message); pages = []; }
  for (const page of pages) {
    if (!page || typeof page.id !== 'string' || !page.id || page.id.split('/').some((part) => !part || part === '..' || part === '.')) {
      fail(relative(root, manifest), page?.id, 'invalid page id');
      continue;
    }
    const output = checkReference({ file: relative(root, manifest), target: `${base}${page.id}/` });
    if (output && !documents.has(output)) fail(relative(root, manifest), page.id, 'source route is not an HTML page');
  }
  checkReference({ file: 'site', target: base });
  checkReference({ file: 'site', target: `${base}plugins/` });
  for (const page of pages.filter((page) => page && /^plugins\/[^/]+$/.test(page.id))) {
    const target = `${base}${page.id}/`;
    if (!references.some((ref) => ref.file === 'plugins/index.html' && (() => {
      try { return new URL(ref.target, ref.from).pathname.replace(/\/$/, '') === target.replace(/\/$/, ''); } catch { return false; }
    })())) fail('plugins/index.html', target, 'plugin missing from index links');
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
  return { errors, pages: documents.size, references: references.length, sourcePages: pages.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  checkSite().then(async (result) => {
    if (result.errors.length) {
      console.error(`Static site validation failed (${result.errors.length}):\n${result.errors.join('\n')}`);
      process.exitCode = 1;
    } else {
      console.log(`Validated ${result.pages} HTML pages, ${result.sourcePages} source routes and ${result.references} references, including the plugin index and Pagefind assets.`);
      const { checkPreview } = await import('./check-preview.mjs');
      const preview = await checkPreview();
      console.log(`Previewed the homepage, plugin index and SDK guide under ${SITE_BASE}/; Pagefind ${JSON.stringify(preview.query)} returned ${preview.sdkRoutes.join(', ')} (HTTP 200).`);
    }
  }).catch((error) => { console.error(`Static site validation failed: ${error.message}`); process.exitCode = 1; });
}

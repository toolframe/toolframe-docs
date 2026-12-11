import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview } from 'astro';
import { SITE_BASE } from './content/constants.mjs';

export async function checkPreview({ root = process.cwd(), dist = resolve(root, 'dist'), manifest = resolve(root, 'build/pages.json'), base = `${SITE_BASE}/`, query = 'PluginDefinition' } = {}) {
  const pages = JSON.parse(await readFile(manifest, 'utf8'));
  const sdkPages = pages.filter((page) => page.source === 'sdk');
  if (!sdkPages.length) throw new Error('Preview search: no SDK routes in build/pages.json');
  const route = (page) => `${base}${page.id}/`;
  const sdkRoutes = new Set(sdkPages.map(route));
  const deepPage = sdkPages.find((page) => page.sourcePath.startsWith('docs/')) || sdkPages[0];
  const server = await preview({ root, outDir: dist, server: { host: '127.0.0.1', port: 0, open: false }, logLevel: 'silent' });
  const origin = `http://127.0.0.1:${server.port}`;
  let index;
  let timer;
  async function checkPage(path) {
    const url = new URL(path, origin);
    if (url.origin !== origin || !url.pathname.startsWith(base)) throw new Error(`Preview: ${path} leaves Pages base ${base}`);
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    try {
      if (response.status !== 200 || !response.headers.get('content-type')?.includes('text/html')) throw new Error(`Preview: ${path} expected HTML 200, received ${response.status}`);
    } finally { await response.body?.cancel(); }
  }
  try {
    await checkPage(base);
    await checkPage(`${base}plugins/`);
    await checkPage(route(deepPage));
    const { createInstance } = await import(pathToFileURL(resolve(dist, 'pagefind/pagefind.js')));
    index = createInstance({ basePath: `${origin}${base}pagefind/`, baseUrl: base });
    // Use the shipped browser runtime so WASM, index chunks and result fragments load over HTTP.
    const matches = await Promise.race([
      (async () => {
        const result = await index.search(query);
        return Promise.all(result.results.map((match) => match.data()));
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Preview search timed out for ${query}`)), 15_000); }),
    ]);
    const sdkMatches = matches.filter((match) => {
      const url = new URL(match.url, origin);
      return url.origin === origin && sdkRoutes.has(decodeURI(url.pathname));
    });
    if (!sdkMatches.length) throw new Error(`Preview search: ${JSON.stringify(query)} returned no SDK route from build/pages.json`);
    for (const match of sdkMatches) await checkPage(match.url);
    return { origin, query, sdkRoutes: [...new Set(sdkMatches.map((match) => match.url))] };
  } finally {
    clearTimeout(timer);
    try { await index?.destroy(); }
    finally { await server.stop(); }
  }
}

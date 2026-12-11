import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { findPackageJSON } from 'node:module';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkSite, srcsetUrls } from '../scripts/check-site.mjs';
import { checkPreview } from '../scripts/check-preview.mjs';

async function fixture(t, changes = {}) {
  const root = await mkdtemp(resolve(tmpdir(), 'check-site-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    'build/pages.json': JSON.stringify([{ id: 'core' }, { id: 'plugins/web' }]),
    'dist/index.html': '<a href="/toolframe-docs/plugins/">Plugins</a>',
    'dist/plugins/index.html': '<a href="/toolframe-docs/plugins/web/">Web</a>',
    'dist/plugins/web/index.html': '<h1 id="web">Web</h1>',
    'dist/core/index.html': `<html lang="en"><head><title>Core</title><link rel="stylesheet" href="../assets/site.css?v=1"></head><body data-pagefind-body>
      <h1 id="core">Core documentation</h1><h2 id="安裝">Installation</h2>
      <a href="?theme=dark#core">Self</a><a href="index.html?x=1#%E5%AE%89%E8%A3%9D">Encoded anchor</a>
      <a href="../plugins/web?from=core#web">Web</a><a href="../assets/download.txt?download=1">Download</a>
      <a href="https://toolframe.github.io/toolframe-docs/plugins/web/#web">Absolute</a>
      <a href="https://external.invalid/unreachable#missing">External</a><a href="mailto:docs@example.com">Email</a>
      <img src="../assets/image.svg" srcset="../assets/image.svg 1x, ../assets/image@2x.svg 2x">
      <picture><source srcset="data:image/svg+xml,%3Csvg%3E 1x, ../assets/image@2x.svg 2x"></picture>
      <script src="../assets/site.js?version=2"></script><span style="background:url('../assets/image.svg')"></span>
      </body></html>`,
    'dist/assets/site.css': '@import "extra.css"; .banner { background: url(image.svg); }',
    'dist/assets/extra.css': '.x { color: red; }',
    'dist/assets/site.js': 'console.log("fixture");',
    'dist/assets/image.svg': '<svg/>',
    'dist/assets/image@2x.svg': '<svg/>',
    'dist/assets/download.txt': 'download',
    'dist/pagefind/pagefind.js': '/* runtime */',
    'dist/pagefind/pagefind-entry.json': JSON.stringify({ languages: { en: { hash: 'en_fixture', wasm: 'en', page_count: 1 } } }),
    'dist/pagefind/pagefind.en_fixture.pf_meta': 'metadata',
    'dist/pagefind/wasm.en.pagefind': 'wasm',
    'dist/pagefind/index/en_fixture.pf_index': 'index',
    'dist/pagefind/fragment/en_fixture.pf_fragment': 'fragment',
    ...changes,
  };
  for (const [file, content] of Object.entries(files)) {
    if (content === null) continue;
    await mkdir(dirname(resolve(root, file)), { recursive: true });
    await writeFile(resolve(root, file), content);
  }
  return root;
}

test('validates Pages paths, directory indexes, files, queries, encoded fragments, CSS and srcset without fetching', async (t) => {
  const root = await fixture(t);
  const result = await checkSite({ root });
  assert.deepEqual(result.errors, []);
  assert.equal(result.pages, 4);
  assert.equal(result.sourcePages, 2);
  assert.ok(result.references > 15);
});

test('reports broken links, assets and CSS with their source file and target', async (t) => {
  const root = await fixture(t, {
    'dist/core/index.html': '<a href="../missing/?q=1">Broken</a><img src="../assets/gone.png"><script src="../assets/gone.js"></script>',
    'dist/assets/site.css': '.x { background: url(gone.svg); }',
  });
  const { errors } = await checkSite({ root });
  assert.ok(errors.some((error) => error.includes('core/index.html -> "../missing/?q=1": missing output file')));
  assert.ok(errors.some((error) => error.includes('core/index.html -> "../assets/gone.png"')));
  assert.ok(errors.some((error) => error.includes('core/index.html -> "../assets/gone.js"')));
  assert.ok(errors.some((error) => error.includes('assets/site.css -> "gone.svg"')));
});

test('rejects missing or duplicated Pages base and broken srcset candidates', async (t) => {
  const root = await fixture(t, { 'dist/core/index.html': '<a href="/plugins/web/">No base</a><img src="/toolframe-docs/toolframe-docs/assets/image.svg" srcset="/toolframe-docs/assets/missing.svg 2x">' });
  const { errors } = await checkSite({ root });
  assert.ok(errors.some((error) => error.includes('"/plugins/web/": outside Pages base')));
  assert.ok(errors.some((error) => error.includes('"/toolframe-docs/toolframe-docs/assets/image.svg": missing output file')));
  assert.ok(errors.some((error) => error.includes('"/toolframe-docs/assets/missing.svg": missing output file')));
});

test('checks fragments after queries and handles legacy anchors and text fragments', async (t) => {
  const root = await fixture(t, { 'dist/core/index.html': '<a name="legacy"></a><a href="?q=1#legacy">OK</a><a href="#top">Top</a><a href="#:~:text=Core">Text</a><a href="../plugins/web/?q=1#gone">Bad</a>' });
  const { errors } = await checkSite({ root });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /core\/index.html -> "\.\.\/plugins\/web\/\?q=1#gone": missing fragment in plugins\/web\/index.html/);
});

test('requires every manifest route and each plugin on the plugin index', async (t) => {
  const root = await fixture(t, { 'build/pages.json': '[{"id":"core"},{"id":"plugins/web"},{"id":"sdk/guide"}]', 'dist/plugins/index.html': '<h1>Plugins</h1>' });
  const { errors } = await checkSite({ root });
  assert.ok(errors.some((error) => error.includes('build/pages.json -> "/toolframe-docs/sdk/guide/": missing output file')));
  assert.ok(errors.some((error) => error.includes('plugins/index.html -> "/toolframe-docs/plugins/web/": plugin missing from index links')));
});

test('requires the manifest, landing pages and Pagefind index data', async (t) => {
  const root = await fixture(t, { 'build/pages.json': '{}', 'dist/index.html': null, 'dist/plugins/index.html': null, 'dist/pagefind/index/en_fixture.pf_index': null, 'dist/pagefind/pagefind.en_fixture.pf_meta': null });
  const { errors } = await checkSite({ root });
  assert.ok(errors.some((error) => error.includes('expected a nonempty page array')));
  assert.ok(errors.some((error) => error.includes('site -> "/toolframe-docs/": missing output file')));
  assert.ok(errors.some((error) => error.includes('missing Pagefind index data')));
  assert.ok(errors.some((error) => error.includes('missing Pagefind metadata')));
});

test('separates srcset candidates while preserving data URLs', () => {
  assert.deepEqual(srcsetUrls('data:image/png;base64,abc 1x, image.png 2x'), ['data:image/png;base64,abc', 'image.png']);
  assert.deepEqual(srcsetUrls('small.png, large.png 2x'), ['small.png', 'large.png']);
});

test('accepts an index produced by the installed Starlight Pagefind dependency', async (t) => {
  const root = await fixture(t);
  await rm(resolve(root, 'dist/pagefind'), { recursive: true });
  const packagePath = findPackageJSON('pagefind', import.meta.resolve('@astrojs/starlight'));
  const { main } = JSON.parse(await readFile(packagePath, 'utf8'));
  const pagefind = await import(pathToFileURL(resolve(dirname(packagePath), main)));
  const { index } = await pagefind.createIndex();
  t.after(() => pagefind.close());
  await index.addHTMLFile({ url: '/toolframe-docs/core/', content: await readFile(resolve(root, 'dist/core/index.html'), 'utf8') });
  const result = await index.writeFiles({ outputPath: resolve(root, 'dist/pagefind') });
  assert.equal(result.errors.length, 0);
  assert.deepEqual((await checkSite({ root })).errors, []);
});


test('requires the WASM file selected by each indexed language', async (t) => {
  const root = await fixture(t, { 'dist/pagefind/wasm.en.pagefind': null, 'dist/pagefind/wasm.unknown.pagefind': 'fallback' });
  const { errors } = await checkSite({ root });
  assert.ok(errors.some((error) => error.includes('pagefind/wasm.en.pagefind')));
});

test('CLI exits unsuccessfully and identifies the broken page and target', async (t) => {
  const root = await fixture(t, { 'dist/core/index.html': '<a href="./?q=1#gone">Broken anchor</a>' });
  const cli = fileURLToPath(new URL('../scripts/check-site.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /core\/index.html -> "\.\/\?q=1#gone": missing fragment/);
});


test('previews the real base and searches SDK source routes with overridden slugs, then closes the server', async (t) => {
  const root = await fixture(t, {
    'astro.config.mjs': "export default { base: '/toolframe-docs', output: 'static' };",
    'build/pages.json': JSON.stringify([{ id: 'reference/renamed', source: 'sdk', sourcePath: 'docs/contracts.md' }]),
    'dist/reference/renamed/index.html': '<html lang="en"><head><title>SDK reference</title></head><body data-pagefind-body><h1>SDK reference</h1><p>PluginDefinition describes a plugin.</p></body></html>',
  });
  await rm(resolve(root, 'dist/pagefind'), { recursive: true });
  const packagePath = findPackageJSON('pagefind', import.meta.resolve('@astrojs/starlight'));
  const { main } = JSON.parse(await readFile(packagePath, 'utf8'));
  const pagefind = await import(pathToFileURL(resolve(dirname(packagePath), main)));
  const { index } = await pagefind.createIndex();
  t.after(() => pagefind.close());
  await index.addHTMLFile({ url: '/reference/renamed/', content: await readFile(resolve(root, 'dist/reference/renamed/index.html'), 'utf8') });
  await index.writeFiles({ outputPath: resolve(root, 'dist/pagefind') });
  const result = await checkPreview({ root });
  assert.deepEqual(result.sdkRoutes, ['/toolframe-docs/reference/renamed/']);
  await assert.rejects(fetch(`${result.origin}/toolframe-docs/`, { signal: AbortSignal.timeout(1000) }));
  await assert.rejects(checkPreview({ root, query: 'NotAnIndexedWord' }), /returned no SDK route/);
  await writeFile(resolve(root, 'astro.config.mjs'), "export default { base: '/incorrect', output: 'static' };");
  await assert.rejects(checkPreview({ root }), /Preview: \/toolframe-docs\/ expected HTML 200/);
});

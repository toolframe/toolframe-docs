import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { findPackageJSON } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { checkSite as validateSite, srcsetUrls } from '../scripts/check-site.mjs';
import { checkPreview } from '../scripts/check-preview.mjs';

const checkSite = (options) => validateSite({ expectedRoutes: ['', 'core', 'plugins', 'plugins/web'], ...options });

async function fixture(t, changes = {}) {
  const root = await mkdtemp(resolve(tmpdir(), 'check-site-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    'dist/index.html': '<a href="/toolframe-docs/plugins/">Plugins</a>',
    'dist/404.html': '<main>Page not found</main>',
    'dist/plugins/index.html': '<main><article class="sl-markdown-content"><a href="/toolframe-docs/plugins/web/">Web</a></article></main>',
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
  assert.equal(result.pages, 5);
  assert.equal(result.guideCount, 4);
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

test('checks guide links and assets from the Markdown file URL and skips fenced commands', async (t) => {
  const root = await fixture(t, {
    'dist/llms.txt': '- [Core](/toolframe-docs/core.md)\n',
    'dist/core/index.html': '<link rel="alternate" type="text/markdown" href="../core.md"><article class="sl-markdown-content">Core</article>',
    'dist/plugins/web/index.html': '<link rel="alternate" type="text/markdown" href="../web.md"><article class="sl-markdown-content"><h1 id="web">Web</h1></article>',
    'dist/core.md': '[Section](plugins/web.md?view=1#web)\n\n![Diagram](assets/image.svg)\n\n```txt\n[sample](missing)\n```',
    'dist/plugins/web.md': '# Web\n',
  });
  assert.deepEqual((await checkSite({ root })).errors, []);
  await writeFile(resolve(root, 'dist/core.md'), '[HTML](plugins/web/)\n\n[Gone](plugins/web.md#gone)\n\n![Image](missing.png)');
  const { errors } = await checkSite({ root });
  assert.ok(errors.some((error) => error.includes('guide links should point to the Markdown edition')));
  assert.ok(errors.some((error) => error.includes('missing fragment in plugins/web/index.html')));
  assert.ok(errors.some((error) => error.includes('missing.png') && error.includes('missing output file')));
});

test('matches desktop and mobile navigation to rendered heading labels, order and nesting', async (t) => {
  const root = await fixture(t, { 'dist/404.html': '<article class="sl-markdown-content"><h2>Find a guide</h2></article>' });
  const path = resolve(root, 'dist/core/index.html');
  const article = '<article class="sl-markdown-content"><h2 id="setup">Set up</h2><section><h3 id="配置">Use <code>uv</code></h3></section><h2 id="run">Run</h2></article>';
  const child = '<li><a href="#%E9%85%8D%E7%BD%AE">Use uv</a></li>';
  const submenu = `<ul>${child}</ul>`;
  const entries = `<li><a href="#setup">Set up</a>${submenu}</li><li><a href="#run">Run</a></li>`;
  const menu = (tag, items) => `<${tag}><nav><ul>${items}</ul></nav></${tag}>`;
  const desktop = menu('starlight-toc', entries);
  const mobile = menu('mobile-starlight-toc', entries);
  await writeFile(path, article + desktop + mobile);
  const valid = await checkSite({ root });
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.headingCount, 3);

  const cases = [
    [desktop.replace(submenu, '') + mobile, 'starlight-toc', 'found "Run"'],
    [desktop + mobile.replace(submenu + '</li>', '</li>' + child), 'mobile-starlight-toc', 'found "Use uv" (#配置, depth 0)'],
    [desktop + mobile.replace('>Use uv<', '>Use Python<'), 'mobile-starlight-toc', 'found "Use Python"'],
    [desktop, 'mobile-starlight-toc', 'missing on-page navigation'],
  ];
  for (const [html, tag, reason] of cases) {
    await writeFile(path, article + html);
    const { errors } = await checkSite({ root });
    assert.equal(errors.length, 1);
    assert.ok(errors[0].includes(tag) && errors[0].includes(reason), errors[0]);
  }
  await writeFile(path, article.replace('id="配置"', 'id="setup"') + desktop + mobile);
  assert.ok((await checkSite({ root })).errors.some((error) => error.includes('guide heading needs a unique ID')));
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

test('detects a missing guide and a plugin linked only from navigation or pagination', async (t) => {
  const root = await fixture(t, {
    'dist/plugins/index.html': '<nav><a href="./web/">Web</a></nav><main><article class="sl-markdown-content">Plugins</article><footer><a href="./web/">Next</a></footer></main>',
  });
  const { errors } = await checkSite({ root, expectedRoutes: ['sdk/guide'] });
  assert.ok(errors.some((error) => error.includes('sidebar -> "/toolframe-docs/sdk/guide/": missing output file')));
  assert.ok(errors.some((error) => error.includes('plugin missing from directory content')));
});

test('requires landing pages, the GitHub Pages error document and Pagefind index data', async (t) => {
  const root = await fixture(t, { 'dist/index.html': null, 'dist/plugins/index.html': null, 'dist/404.html': null, 'dist/404/index.html': 'Nested route', 'dist/pagefind/index/en_fixture.pf_index': null, 'dist/pagefind/pagefind.en_fixture.pf_meta': null });
  const { errors } = await checkSite({ root });
  assert.ok(errors.some((error) => error.includes('sidebar -> "/toolframe-docs/": missing output file')));
  assert.ok(errors.some((error) => error.includes('404.html": missing error document')));
  assert.ok(errors.some((error) => error.includes('missing Pagefind index data')));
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


test('serves authored guides at the project base and opens a live SDK search result', async (t) => {
  const root = await fixture(t, {
    'astro.config.mjs': "export default { base: '/toolframe-docs', output: 'static' };",
    'dist/sdk/authoring/index.html': '<html lang="en"><head><title>SDK reference</title></head><body data-pagefind-body><h1>SDK reference</h1><p>PluginDefinition describes a plugin.</p></body></html>',
  });
  await rm(resolve(root, 'dist/pagefind'), { recursive: true });
  const packagePath = findPackageJSON('pagefind', import.meta.resolve('@astrojs/starlight'));
  const { main } = JSON.parse(await readFile(packagePath, 'utf8'));
  const pagefind = await import(pathToFileURL(resolve(dirname(packagePath), main)));
  const { index } = await pagefind.createIndex();
  t.after(() => pagefind.close());
  await index.addHTMLFile({ url: '/sdk/authoring/', content: await readFile(resolve(root, 'dist/sdk/authoring/index.html'), 'utf8') });
  await index.writeFiles({ outputPath: resolve(root, 'dist/pagefind') });
  const result = await checkPreview({ root });
  assert.deepEqual(result.sdkRoutes, ['/toolframe-docs/sdk/authoring/']);
  await assert.rejects(fetch(`${result.origin}/toolframe-docs/`, { signal: AbortSignal.timeout(1000) }));
  await assert.rejects(checkPreview({ root, query: 'NotAnIndexedWord' }), /returned no SDK guide/);
  await writeFile(resolve(root, 'astro.config.mjs'), "export default { base: '/incorrect', output: 'static' };");
  await assert.rejects(checkPreview({ root }), /Preview: \/toolframe-docs\/ expected HTML 200/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { agentBase, agentDiscoveryLinks, guideHrefResolver, guideMarkdownPath } from '../scripts/agent-documents-paths.mjs';
import { agentDocuments, discoverAgentGuides, publishAgentDocuments } from '../scripts/agent-documents.mjs';

const base = '/toolframe-docs';
const site = 'https://toolframe.github.io';
async function fixture(t) {
  await mkdir('build', { recursive: true });
  const directory = await mkdtemp(resolve('build/agent-documents-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function page(directory, slug, { title = slug || 'What is Toolframe?', description = 'A guide for readers.', draft = false, notFound = false, advertise = true, content = '<p>Rendered guide.</p>' } = {}) {
  const pathname = `${base}/${slug ? `${slug}/` : ''}`;
  const links = advertise ? agentDiscoveryLinks(pathname, { build: true, draft, notFound }) : [];
  const head = links.map(({ attrs }) => `<link rel="${attrs.rel}" type="${attrs.type}" href="${attrs.href}">`).join('');
  const html = `<!doctype html><html><head><title>${title} | Toolframe Docs</title><meta name="description" content="${description}">${head}</head><body><nav>Site navigation</nav><main><h1>${title}</h1><div class="sl-markdown-content">${content}</div></main></body></html>`;
  const output = resolve(directory, slug, 'index.html');
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, html);
  return html;
}
const absent = (file) => assert.rejects(access(file), { code: 'ENOENT' });

test('maps the homepage, directory indexes, and nested guides to their Markdown URLs', () => {
  assert.equal(agentBase('/toolframe-docs/'), base);
  assert.equal(agentBase('/'), '');
  for (const pathname of [base, `${base}/`, `${base}/index.html`]) assert.equal(guideMarkdownPath(pathname), `${base}/index.md`);
  for (const pathname of [`${base}/core/`, `${base}/core/index.html`]) assert.equal(guideMarkdownPath(pathname), `${base}/core.md`);
  assert.equal(guideMarkdownPath(`${base}/core/quick-start/`), `${base}/core/quick-start.md`);
  assert.equal(guideMarkdownPath('/sdk/', { base: '/' }), '/sdk.md');
  assert.throws(() => guideMarkdownPath('/another-site/core/'), /outside the site base/);
});

test('advertises Markdown only for built published guides and llms.txt only on the homepage', () => {
  assert.deepEqual(agentDiscoveryLinks(`${base}/core/`), []);
  assert.deepEqual(agentDiscoveryLinks(`${base}/core/`, { build: true, draft: true }), []);
  assert.deepEqual(agentDiscoveryLinks(`${base}/404/`, { build: true, notFound: true }), []);
  const home = agentDiscoveryLinks(`${base}/`, { build: true });
  assert.deepEqual(home.map(({ attrs }) => attrs), [
    { rel: 'alternate', type: 'text/markdown', href: `${base}/index.md` },
    { rel: 'help', type: 'text/plain', href: `${base}/llms.txt` },
  ]);
  assert.equal(agentDiscoveryLinks(`${base}/core/`, { build: true }).length, 1);
});

test('resolves HTML-relative guide links and assets from the Markdown representation', () => {
  const guides = [
    ['', 'index'], ['core', 'core'], ['core/quick-start', 'core/quick-start'],
    ['core/operations', 'core/operations'], ['sdk', 'sdk'], ['sdk/contracts', 'sdk/contracts'],
  ].map(([slug, md]) => ({ htmlUrl: `${base}/${slug ? `${slug}/` : ''}`, markdownUrl: `${base}/${md}.md` }));
  const href = guideHrefResolver({ htmlUrl: `${base}/core/quick-start/`, guides, site });
  const cases = [
    ['../', `${base}/core.md`],
    ['../../', `${base}/index.md`],
    ['../../sdk/', `${base}/sdk.md`],
    ['../../sdk/contracts/?view=full#schemas', `${base}/sdk/contracts.md?view=full#schemas`],
    [`${base}/core/index.html#quick-start`, `${base}/core.md#quick-start`],
    [`${site}${base}/core/operations/`, `${base}/core/operations.md`],
    ['?view=raw#install', `${base}/core/quick-start.md?view=raw#install`],
    ['#install', '#install'],
    ['../../_astro/entry.webp?width=850', `${base}/_astro/entry.webp?width=850`],
    ['./diagram.svg', `${base}/core/quick-start/diagram.svg`],
    ['../not-published/', `${base}/core/not-published/`],
    ['../../../download.zip', '/download.zip'],
    [`${site}/`, `${site}/`],
    [`${site}/other-project/?view=full#x`, `${site}/other-project/?view=full#x`],
    ['https://example.com/guide/?a=1#x', 'https://example.com/guide/?a=1#x'],
    ['//example.com/image.png', '//example.com/image.png'],
    ['mailto:hello@example.com', 'mailto:hello@example.com'],
    ['', ''],
  ];
  for (const [input, expected] of cases) assert.equal(href(input), expected, input);
});

test('discovers only published guide output, including guides absent from the sidebar', async (t) => {
  const directory = await fixture(t);
  await page(directory, '');
  await page(directory, 'core');
  await page(directory, 'core/new-guide', { title: 'A new guide' });
  await page(directory, 'core/draft', { draft: true });
  await page(directory, '404', { notFound: true });
  await page(directory, 'search', { advertise: false });
  // A sidebar entry without output is deliberately omitted.
  const guides = await discoverAgentGuides({ directory, site, order: ['', 'core', 'core/missing'] });
  assert.deepEqual(guides.map(({ slug }) => slug), ['', 'core', 'core/new-guide']);
  assert.equal(guides[2].title, 'A new guide');
  assert.equal(guides[2].markdownFile, 'core/new-guide.md');
});

test('publishes async rendered content and groups every guide exactly once in llms.txt', async (t) => {
  const directory = await fixture(t);
  for (const slug of ['', 'core', 'core/operations', 'sdk', 'plugins', 'plugins/web', 'reference/environment']) {
    await page(directory, slug, { title: slug || 'What is Toolframe?', description: `Use ${slug || 'Toolframe'}.` });
  }
  const observed = [];
  const result = await publishAgentDocuments({ directory, site, order: ['', 'core/operations', 'core'], renderGuideMarkdown: async (html, { title, resolveHref }) => {
    assert.match(html, /<nav>Site navigation<\/nav>/);
    assert.match(html, /sl-markdown-content/);
    observed.push({ title, target: resolveHref(`${base}/sdk/`) });
    return `# ${title}\n\nPublished body.\n`;
  } });
  assert.equal(observed.length, 7);
  assert.ok(observed.every(({ target }) => target === `${base}/sdk.md`));
  assert.equal(await readFile(resolve(directory, 'index.md'), 'utf8'), '# What is Toolframe?\n\nPublished body.\n');
  await absent(resolve(directory, 'core/index.md'));
  const index = await readFile(resolve(directory, 'llms.txt'), 'utf8');
  assert.deepEqual([...index.matchAll(/^## (.+)$/gm)].map((match) => match[1]), ['Overview', 'Core', 'SDK', 'Plugins', 'Reference']);
  assert.equal([...index.matchAll(/^- \[/gm)].length, 7);
  assert.ok(index.indexOf('core/operations.md') < index.indexOf('](\/toolframe-docs/core.md)'));
  assert.match(index, /Use reference\/environment\./);
  assert.ok(index.endsWith('\n'));
  assert.deepEqual(result.files.sort(), ['index.md', 'core.md', 'core/operations.md', 'sdk.md', 'plugins.md', 'plugins/web.md', 'reference/environment.md', 'llms.txt'].sort());
});

test('groups Testkit with SDK guides without listing it as a plugin', async (t) => {
  const directory = await fixture(t);
  await page(directory, 'testkit', { title: 'Test an installed plugin' });
  const guides = await discoverAgentGuides({ directory, site });
  assert.equal(guides[0].group, 'SDK');
  assert.equal(guides[0].markdownUrl, `${base}/testkit.md`);
});

test('decodes rendered titles and descriptions and escapes index labels', async (t) => {
  const directory = await fixture(t);
  await page(directory, '', { title: 'Tools &amp; [guides]', description: 'Read &quot;Core&quot; &amp; SDK.' });
  await publishAgentDocuments({ directory, site, renderGuideMarkdown: async (_html, { title }) => `# ${title}\n` });
  assert.equal(await readFile(resolve(directory, 'index.md'), 'utf8'), '# Tools & [guides]\n');
  assert.match(await readFile(resolve(directory, 'llms.txt'), 'utf8'), /Tools & \\\[guides\\\]/);
  assert.match(await readFile(resolve(directory, 'llms.txt'), 'utf8'), /Read "Core" & SDK\./);
});

test('indexes registered IDs and package names only on published plugin guides', async (t) => {
  const directory = await fixture(t);
  await page(directory, 'plugins/map', { title: 'Available plugins' });
  await page(directory, 'plugins/entry-register', { title: 'Entry Register', description: 'Try the sample app.' });
  await page(directory, 'plugins/web', { draft: true });
  await page(directory, 'core/web');
  await publishAgentDocuments({ directory, site });
  const index = await readFile(resolve(directory, 'llms.txt'), 'utf8');
  assert.ok(index.includes(`[Available plugins](${base}/plugins/map.md): A guide for readers.`));
  assert.ok(index.includes(`[Entry Register](${base}/plugins/entry-register.md): Plugin ID \`entry-register\`, package \`toolframe-demo-entry-register\`. Try the sample app.`));
  assert.equal(index.match(/Plugin ID /g)?.length, 1);
  assert.doesNotMatch(index, /toolframe-web|toolframe-map/);
});

test('distinguishes both MCP providers, MCP Auth, and scheduled work in llms.txt', async (t) => {
  const directory = await fixture(t);
  const packages = new Map([
    ['fastmcp', 'toolframe-fastmcp'],
    ['mcp', 'toolframe-mcp'],
    ['mcp-auth', 'toolframe-mcp-auth'],
    ['scheduler', 'toolframe-scheduler'],
  ]);
  for (const id of packages.keys()) await page(directory, `plugins/${id}`);
  await page(directory, 'sdk/mcp');
  await publishAgentDocuments({ directory, site });
  const index = await readFile(resolve(directory, 'llms.txt'), 'utf8');
  for (const [id, name] of packages) {
    assert.ok(index.includes(`(${base}/plugins/${id}.md): Plugin ID \`${id}\`, package \`${name}\`.`));
  }
  assert.equal(index.match(/Plugin ID /g)?.length, packages.size);
});

test('rejects broken advertised output before writing agent artifacts', async (t) => {
  const directory = await fixture(t);
  await page(directory, '');
  const bad = await page(directory, 'core');
  await writeFile(resolve(directory, 'core/index.html'), bad.replace(`${base}/core.md`, `${base}/incorrect.md`));
  await assert.rejects(publishAgentDocuments({ directory, site, renderGuideMarkdown: async () => '# Title\n' }), /Incorrect Markdown alternate/);
  await absent(resolve(directory, 'index.md'));
  await absent(resolve(directory, 'llms.txt'));
});

test('renderer failures preserve existing artifacts and never publish a partial index', async (t) => {
  const directory = await fixture(t);
  await page(directory, ''); await page(directory, 'core');
  await writeFile(resolve(directory, 'index.md'), 'Previous result\n');
  await assert.rejects(publishAgentDocuments({ directory, site, renderGuideMarkdown: async (_html, { title }) => {
    if (title === 'core') throw new Error('Renderer failed');
    return `# ${title}\n`;
  } }), /Renderer failed/);
  assert.equal(await readFile(resolve(directory, 'index.md'), 'utf8'), 'Previous result\n');
  await absent(resolve(directory, 'llms.txt'));
});

test('the Astro build hook writes static artifacts through an injected renderer', async (t) => {
  const directory = await fixture(t);
  await page(directory, '');
  const integration = agentDocuments({ renderGuideMarkdown: async (_html, { title }) => `# ${title}\n` });
  await integration.hooks['astro:config:done']({ config: { base, site } });
  const logs = [];
  await integration.hooks['astro:build:done']({ dir: pathToFileURL(`${directory}/`), logger: { info: (message) => logs.push(message) } });
  assert.equal(await readFile(resolve(directory, 'index.md'), 'utf8'), '# What is Toolframe?\n');
  assert.match(logs[0], /1 Markdown guides/);
});

test('requires discovery metadata in the document head and excludes a forged 404 advertisement', async (t) => {
  const directory = await fixture(t);
  const body = await page(directory, 'ordinary-page', { advertise: false });
  await writeFile(resolve(directory, 'ordinary-page/index.html'), body.replace('<main>', `<link rel="alternate" type="text/markdown" href="${base}/ordinary-page.md"><main>`));
  await page(directory, '404');
  await page(directory, '');
  assert.deepEqual((await discoverAgentGuides({ directory, site })).map(({ slug }) => slug), ['']);
});

test('publishes newly added Unicode and spaced guide paths with URL-safe discovery links', async (t) => {
  const directory = await fixture(t);
  await page(directory, 'plugins/new guide', { title: 'A new guide — 新指南' });
  const result = await publishAgentDocuments({ directory, site, renderGuideMarkdown: async (_html, { title }) => `# ${title}\n` });
  assert.equal(result.guides[0].markdownUrl, `${base}/plugins/new%20guide.md`);
  assert.equal(await readFile(resolve(directory, 'plugins/new guide.md'), 'utf8'), '# A new guide — 新指南\n');
  assert.match(await readFile(resolve(directory, 'llms.txt'), 'utf8'), /new%20guide\.md/);
});

test('does not strip index.html from an unrelated filename ending in that text', async (t) => {
  const directory = await fixture(t);
  const html = await page(directory, 'manual');
  await rm(resolve(directory, 'manual'), { recursive: true });
  await writeFile(resolve(directory, 'myindex.html'), html.replace(`${base}/manual.md`, `${base}/myindex.md`));
  assert.equal((await discoverAgentGuides({ directory, site }))[0].markdownFile, 'myindex.md');
});

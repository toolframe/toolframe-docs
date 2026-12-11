import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { importContent, SITE_BASE } from '../scripts/import-content.mjs';

async function fixture(t, documents, key = 'core', repo = 'toolframe/toolframe-core') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tf-content-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'source', key);
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries(documents)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  return { root, source: { key, repo, defaultBranch: 'main', sha: 'abc123', dir } };
}
const output = (root, file) => readFile(path.join(root, 'build/content', file), 'utf8');

test('maps selected pages, index routes and cross-source links at the project base', async (t) => {
  const { root, source } = await fixture(t, {
    'README.md': '# Core\n\n[Guide](docs/nested/index.md?q=1#setup)\n[License](LICENSE)\n[SDK](https://github.com/toolframe/toolframe-sdk/blob/main/docs/guide.md#sdk)\n[Old](https://github.com/toolframe/toolframe-sdk/blob/v1/docs/guide.md)\n',
    'docs/nested/index.md': '# Setup\n\n[Root](../../README.md#core)',
    'CONTRIBUTING.md': '# Private draft', 'LICENSE': 'License text',
  });
  const sdk = await fixture(t, { 'README.md': '# SDK', 'docs/guide.md': '# SDK guide' }, 'sdk', 'toolframe/toolframe-sdk');
  const pages = await importContent({ root, sources: [source, sdk.source] });
  assert.deepEqual(pages.map((page) => page.id), ['core', 'core/nested', 'sdk', 'sdk/guide']);
  assert.equal(pages[0].entry, 'core/README.md');
  const text = await output(root, 'core/README.md');
  assert.match(text, /\[Guide\]\(\/toolframe-docs\/core\/nested\/\?q=1#setup\)/);
  assert.match(text, /\[License\]\(https:\/\/github.com\/toolframe\/toolframe-core\/blob\/abc123\/LICENSE\)/);
  assert.match(text, /\[SDK\]\(\/toolframe-docs\/sdk\/guide\/#sdk\)/);
  assert.match(text, /blob\/v1\/docs\/guide.md/);
  assert.match(text, /<a id="core"><\/a>/);
  assert.match(text, /sourceUrl: https:\/\/github.com\/toolframe\/toolframe-core\/blob\/abc123\/README.md/);
  assert.match(text, /editUrl: https:\/\/github.com\/toolframe\/toolframe-core\/edit\/main\/README.md/);
  assert.deepEqual(await readdir(path.join(root, 'build/content/core')), ['README.md', 'docs']);
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'build/pages.json'), 'utf8')), pages);
  assert.equal(SITE_BASE, '/toolframe-docs');
});

test('rewrites real markdown destinations, reference links, HTML picture and srcset while retaining code', async (t) => {
  const code = '```md\n![Example](assets/a.svg)\n<img src="assets/a.svg">\n```';
  const { root, source } = await fixture(t, {
    'README.md': '<picture><source srcset="assets/a.svg 1x, assets/b.svg 2x"><img src="assets/a.svg?x=1#icon"></picture>\n\n# **Core**\n\n[Guide][g]\n![Banner][b]\n\n[g]: docs/guide.md "Guide"\n[b]: assets/a.svg\n\n![Inline](assets/a.svg "Image")\n\n' + code + '\n\n`[Guide](docs/guide.md)`',
    'docs/guide.md': '# Guide', 'assets/a.svg': '<svg/>', 'assets/b.svg': '<svg/>',
    'assets/unreferenced.svg': '<svg/>',
  });
  await importContent({ root, sources: [source] });
  const text = await output(root, 'core/README.md');
  assert.match(text, /srcset="\/toolframe-docs\/media\/core\/assets\/a.svg 1x, \/toolframe-docs\/media\/core\/assets\/b.svg 2x"/);
  assert.match(text, /src="\/toolframe-docs\/media\/core\/assets\/a.svg\?x=1#icon"/);
  assert.match(text, /\[g\]: \/toolframe-docs\/core\/guide\/ "Guide"/);
  assert.match(text, /\[b\]: \/toolframe-docs\/media\/core\/assets\/a.svg/);
  assert.match(text, /!\[Inline\]\(\/toolframe-docs\/media\/core\/assets\/a.svg "Image"\)/);
  assert.ok(text.includes(code));
  assert.ok(text.includes('`[Guide](docs/guide.md)`'));
  assert.deepEqual(await readdir(path.join(root, 'build/public/media/core/assets')), ['a.svg', 'b.svg']);
});

test('preserves frontmatter, removes only matching H1 and preserves its anchor', async (t) => {
  const { root, source } = await fixture(t, {
    'README.md': '---\ntitle: Custom\ndescription: Keep me\nsidebar:\n  order: 3\n---\n# Different\n\nText',
    'docs/fallback.md': 'No heading here.',
  });
  await importContent({ root, sources: [{ ...source, title: 'Fallback' }] });
  const text = await output(root, 'core/README.md');
  assert.match(text, /description: Keep me/);
  assert.match(text, /order: 3/);
  assert.match(text, /# Different/);
  assert.match(await output(root, 'core/docs/fallback.md'), /title: Fallback/);
});

test('copies transitive MDX component and image imports without making dependency pages', async (t) => {
  const { root, source } = await fixture(t, {
    'README.mdx': 'import { Tabs, TabItem } from "@astrojs/starlight/components";\nimport Card from "./components/Card.astro";\nimport Fragment from "./fragments/Details.mdx";\nimport image from "./assets/a.svg";\n\n# MDX Core\n\n<Tabs><TabItem label="One"><Card /><Fragment /><img src={image.src} /></TabItem></Tabs>\n\n<img src="assets/a.svg" />\n[Guide](docs/guide.mdx)',
    'components/Card.astro': '---\nimport Nested from "./Nested.astro";\nimport image from "../assets/a.svg";\n---\n<Nested /><img src={image.src} />',
    'components/Nested.astro': '<strong>Nested component</strong>',
    'fragments/Details.mdx': '[Guide](../docs/guide.mdx)\n\n![Image](../assets/a.svg)',
    'docs/guide.mdx': '# Guide\n\n[Root](../README.mdx)',
    'assets/a.svg': '<svg/>', 'components/unused.astro': '<div>Unused</div>',
  });
  const pages = await importContent({ root, sources: [source] });
  assert.equal(pages.length, 2);
  const text = await output(root, 'core/README.mdx');
  assert.match(text, /import Card from "\.\/components\/Card.astro"/);
  assert.match(text, /src=\{image.src\}/);
  assert.match(text, /src="\/toolframe-docs\/media\/core\/assets\/a.svg"/);
  assert.match(await output(root, 'core/fragments/Details.mdx'), /\/toolframe-docs\/core\/guide\//);
  assert.deepEqual(await readdir(path.join(root, 'build/content/core/components')), ['Card.astro', 'Nested.astro']);
  assert.equal(await output(root, 'core/assets/a.svg'), '<svg/>');
  const starlightRequire = createRequire(import.meta.resolve('@astrojs/starlight'));
  const mdxRequire = createRequire(starlightRequire.resolve('@astrojs/mdx'));
  const { compile } = await import(pathToFileURL(mdxRequire.resolve('@mdx-js/mdx')).href);
  const compiled = String(await compile(text, { remarkPlugins: [ (await import('remark-frontmatter')).default ] }));
  assert.match(compiled, /@astrojs\/starlight\/components/);
  assert.match(compiled, /components\/Card.astro/);
  await compile(await output(root, 'core/fragments/Details.mdx'));
  await compile(await output(root, 'core/docs/guide.mdx'), { remarkPlugins: [(await import('remark-frontmatter')).default] });
});

test('cleans removed pages and old assets on subsequent imports', async (t) => {
  const { root, source } = await fixture(t, { 'README.md': '# Core\n\n![a](a.svg)', 'docs/old.md': '# Old', 'a.svg': '<svg/>' });
  await importContent({ root, sources: [source] });
  await writeFile(path.join(source.dir, 'README.md'), '# Core');
  await rm(path.join(source.dir, 'docs/old.md'));
  await importContent({ root, sources: [source] });
  await assert.rejects(output(root, 'core/docs/old.md'), /ENOENT/);
  await assert.rejects(readFile(path.join(root, 'build/public/media/core/a.svg')), /ENOENT/);
});

for (const [name, documents, pattern] of [
  ['collision', { 'README.md': '# Core', 'docs/index.mdx': '# Index' }, /Route collision core: core:README.md and core:docs\/index.mdx|Route collision core: core:docs\/index.mdx and core:README.md/],
  ['missing image', { 'README.md': '# Core\n\n![a](missing.svg)' }, /Missing dependency core:missing.svg/],
  ['missing import', { 'README.mdx': 'import A from "./missing.astro";\n\n# Core' }, /Missing dependency core:missing.astro/],
  ['unsupported import', { 'README.mdx': 'import A from "unlisted-package";\n\n# Core' }, /Unsupported import in core:README.mdx:1:15: unlisted-package/],
  ['missing title', { 'README.md': 'Text only' }, /Missing title in core:README.md/],
]) test(`reports ${name} with source context`, async (t) => {
  const { root, source } = await fixture(t, documents);
  await assert.rejects(importContent({ root, sources: [source] }), pattern);
});

test('rejects dependencies that resolve outside the source', async (t) => {
  const { root, source } = await fixture(t, { 'README.md': '# Core\n\n![a](a.svg)' });
  await writeFile(path.join(root, 'outside.svg'), '<svg/>');
  await symlink(path.join(root, 'outside.svg'), path.join(source.dir, 'a.svg'));
  await assert.rejects(importContent({ root, sources: [source] }), /Dependency escapes source/);
});

test('keeps underscore-prefixed docs fragments as imports without publishing routes', async (t) => {
  const { root, source } = await fixture(t, {
    'README.mdx': 'import A from "./docs/_partials/foo.mdx";\nimport B from "./docs/_snippet.mdx";\n\n# Core\n\n<A /><B />',
    'docs/_partials/foo.mdx': 'import C from "../_nested.mdx";\n\n<C />\n\n[Guide](../guide.md)',
    'docs/_snippet.mdx': 'A reusable fragment.',
    'docs/_nested.mdx': 'Nested fragment.',
    'docs/guide.md': '# Guide',
    'docs/_unreferenced.mdx': 'Do not copy me.',
  });
  const pages = await importContent({ root, sources: [source] });
  assert.deepEqual(pages.map((page) => page.id), ['core', 'core/guide']);
  assert.match(await output(root, 'core/docs/_partials/foo.mdx'), /\/toolframe-docs\/core\/guide\//);
  assert.equal(await output(root, 'core/docs/_snippet.mdx'), 'A reusable fragment.');
  assert.equal(await output(root, 'core/docs/_nested.mdx'), 'Nested fragment.');
  await assert.rejects(output(root, 'core/docs/_unreferenced.mdx'), /ENOENT/);
});

test('retains existing base, query-only links and historical SHAs; resolves directory targets', async (t) => {
  const { root, source } = await fixture(t, {
    'README.md': '# Core\n\n[Root](/toolframe-docs)\n[Base](/toolframe-docs/core/?q=1#core)\n[Query](?q=1#core)\n[Directory](docs/nested/)\n[Current](https://github.com/toolframe/toolframe-core/blob/abc123/docs/nested/index.md#guide)\n[History](https://github.com/toolframe/toolframe-core/blob/deadbeef/docs/nested/index.md#guide)',
    'docs/nested/index.md': '# Guide',
  });
  await importContent({ root, sources: [source] });
  const text = await output(root, 'core/README.md');
  assert.ok(text.includes('[Root](/toolframe-docs)'));
  assert.ok(text.includes('[Base](/toolframe-docs/core/?q=1#core)'));
  assert.ok(text.includes('[Query](?q=1#core)'));
  assert.ok(text.includes('[Directory](/toolframe-docs/core/nested/)'));
  assert.ok(text.includes('[Current](/toolframe-docs/core/nested/#guide)'));
  assert.ok(text.includes('[History](https://github.com/toolframe/toolframe-core/blob/deadbeef/docs/nested/index.md#guide)'));
});

test('reports both the missing image and its referencing page', async (t) => {
  const { root, source } = await fixture(t, { 'README.md': '# Core', 'docs/nested/guide.md': '# Guide\n\n![Missing](../../assets/missing.svg)' });
  await assert.rejects(importContent({ root, sources: [source] }), /Missing dependency core:assets\/missing.svg \(referenced by core:docs\/nested\/guide.md\)/);
});

test('rewrites escaped, angle-delimited and parenthesized markdown destinations', async (t) => {
  const { root, source } = await fixture(t, {
    'README.md': '# Core\n\n[Space](<docs/a b.md> "title")\n[Escaped](docs/a\\(b\\).md)\n[Parens](docs/a(b).md)\n[Inline `code`](docs/a(b).md)',
    'docs/a b.md': '# Space', 'docs/a(b).md': '# Parentheses',
  });
  await importContent({ root, sources: [source] });
  const text = await output(root, 'core/README.md');
  assert.ok(text.includes('[Space](</toolframe-docs/core/a%20b/> "title")'));
  assert.ok(text.includes('[Escaped](/toolframe-docs/core/a%28b%29/)'));
  assert.ok(text.includes('[Parens](/toolframe-docs/core/a%28b%29/)'));
  assert.ok(text.includes('[Inline `code`](/toolframe-docs/core/a%28b%29/)'));
});

test('retains srcset data URLs, comma-bearing queries and original descriptors', async (t) => {
  const { root, source } = await fixture(t, {
    'README.md': '<picture><source srcset="data:image/png;base64,AAAA 1x,   a.svg?colors=red,blue#icon 2x"><img src="a.svg"></picture>\n\n# Core',
    'a.svg': '<svg/>',
  });
  await importContent({ root, sources: [source] });
  assert.match(await output(root, 'core/README.md'), /srcset="data:image\/png;base64,AAAA 1x,   \/toolframe-docs\/media\/core\/a.svg\?colors=red,blue#icon 2x"/);
});

test('keeps rewritten explicit and GFM autolinks clickable and preserves link titles', async (t) => {
  const { root, source } = await fixture(t, {
    'README.md': '# Core\n\n<https://github.com/toolframe/toolframe-core/blob/main/docs/guide.md>\n\nhttps://github.com/toolframe/toolframe-core/blob/main/docs/guide.md\n\n[Guide](docs/guide.md "Example ](docs/not-a-link.md)")\n\n[![Badge](badge.svg)](docs/guide.md)',
    'docs/guide.md': '# Guide', 'badge.svg': '<svg/>',
  });
  await importContent({ root, sources: [source] });
  const text = await output(root, 'core/README.md');
  assert.equal(text.split('[https://github.com/toolframe/toolframe-core/blob/main/docs/guide.md](/toolframe-docs/core/guide/)').length - 1, 2);
  assert.ok(text.includes('[Guide](/toolframe-docs/core/guide/ "Example ](docs/not-a-link.md)")'));
  assert.ok(text.includes('[![Badge](/toolframe-docs/media/core/badge.svg)](/toolframe-docs/core/guide/)'));
});

test('keeps GitHub repository readme anchors valid when linking to imported roots', async (t) => {
  const { root, source } = await fixture(t, { 'README.mdx': '# Core\n\n[Core](https://github.com/toolframe/toolframe-core#readme)' });
  await importContent({ root, sources: [source] });
  const text = await output(root, 'core/README.mdx');
  assert.match(text, /<a id="readme"><\/a>/);
  assert.match(text, /\[Core\]\(\/toolframe-docs\/core\/#readme\)/);
  assert.match(text, /<a id="core"><\/a>/);
});

test('accepts Astro virtual modules and packages declared by the docs repository', async (t) => {
  const { root, source } = await fixture(t, {
    'README.mdx': 'import { Image } from "astro:assets";\nimport { Thing } from "declared-package/subpath";\nimport Card from "./Card.astro";\n\n# Core\n\n<Image src="https://example.com/a.png" alt="Image" /><Thing /><Card />',
    'Card.astro': '---\nimport { Image } from "astro:assets";\nimport { Widget } from "@example/components/widget";\n---\n<Widget />',
  });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { 'declared-package': '1.0.0' }, devDependencies: { '@example/components': '2.0.0' } }));
  await importContent({ root, sources: [source] });
  assert.match(await output(root, 'core/README.mdx'), /from "astro:assets"/);
  assert.match(await output(root, 'core/README.mdx'), /from "declared-package\/subpath"/);
  assert.match(await output(root, 'core/Card.astro'), /from "@example\/components\/widget"/);
  await writeFile(path.join(source.dir, 'Card.astro'), '---\nimport Thing from "undeclared-package/widget";\n---\n<Thing />');
  await assert.rejects(importContent({ root, sources: [source] }), /Unsupported import in core:Card.astro:2:1: undeclared-package\/widget/);
});

test('applies repository title and slug overrides before building the route table', async (t) => {
  const { root, source } = await fixture(t, {
    'README.md': '# Core\n\n[Old](docs/old.md?view=full#details)\n[Guide](docs/index.md)',
    'docs/old.md': 'A guide without a heading.',
    'docs/index.md': '# Guide',
  });
  await writeFile(path.join(root, 'source-overrides.json'), JSON.stringify({ core: {
    'docs/old.md': { title: 'Old guide', slug: 'reference/old' }, 'docs/index.md': { slug: 'guides' },
  } }));
  const pages = await importContent({ root, sources: [source] });
  assert.deepEqual(pages.map((page) => page.id), ['core', 'core/guides', 'core/reference/old']);
  assert.equal(pages.find((page) => page.sourcePath === 'docs/old.md').title, 'Old guide');
  assert.match(await output(root, 'core/docs/old.md'), /title: Old guide/);
  const text = await output(root, 'core/README.md');
  assert.ok(text.includes('[Old](/toolframe-docs/core/reference/old/?view=full#details)'));
  assert.ok(text.includes('[Guide](/toolframe-docs/core/guides/)'));
});

for (const slug of ['../outside', '/absolute', 'trailing/', 'double//slash', 'a/../b', 'a?query=1', 'a#fragment', 'a\\b', '']) {
  test(`rejects invalid override slug ${JSON.stringify(slug)}`, async (t) => {
    const { root, source } = await fixture(t, { 'README.md': '# Core' });
    await writeFile(path.join(root, 'source-overrides.json'), JSON.stringify({ core: { 'README.md': { slug } } }));
    await assert.rejects(importContent({ root, sources: [source] }), /Invalid slug in source-overrides.json core:README.md/);
  });
}

test('reports override collisions, stale page references and invalid metadata', async (t) => {
  const { root, source } = await fixture(t, { 'README.md': '# Core', 'docs/a.md': '# A', 'docs/b.md': '# B' });
  for (const [config, pattern] of [
    [{ core: { 'docs/a.md': { slug: 'b' } } }, /Route collision core\/b: core:docs\/a.md and core:docs\/b.md/],
    [{ core: { 'docs/missing.md': { title: 'Missing' } } }, /Override does not match a selected page: core:docs\/missing.md/],
    [{ core: { 'README.md': { title: '' } } }, /Invalid title/],
    [{ core: { '../escape.md': { title: 'Escape' } } }, /Invalid page path/],
    [{ typo: {} }, /Unknown source/],
    [[], /must contain an object/],
  ]) {
    await writeFile(path.join(root, 'source-overrides.json'), JSON.stringify(config));
    await assert.rejects(importContent({ root, sources: [source] }), pattern);
  }
});

test('uses pinned blob and tree URLs only for existing unpublished source targets', async (t) => {
  const { root, source } = await fixture(t, {
    'README.md': '# Core\n\n[Source](src/module.py?plain=1#L3)\n[Directory](src/?view=1#listing)\n[Private fragment](docs/_snippet.mdx)',
    'src/module.py': 'print("source")', 'docs/_snippet.mdx': 'Private fragment',
  });
  await importContent({ root, sources: [source] });
  const text = await output(root, 'core/README.md');
  assert.ok(text.includes('[Source](https://github.com/toolframe/toolframe-core/blob/abc123/src/module.py?plain=1#L3)'));
  assert.ok(text.includes('[Directory](https://github.com/toolframe/toolframe-core/tree/abc123/src/?view=1#listing)'));
  assert.ok(text.includes('[Private fragment](https://github.com/toolframe/toolframe-core/blob/abc123/docs/_snippet.mdx)'));
  await assert.rejects(output(root, 'core/src/module.py'), /ENOENT/);
  await writeFile(path.join(source.dir, 'README.md'), '# Core\n\n[Missing](src/missing.py)');
  await assert.rejects(importContent({ root, sources: [source] }), /Missing dependency core:src\/missing.py \(link target src\/missing.py, referenced by core:README.md\)/);
});

test('retains the previous successful outputs on failure and preserves unrelated build files', async (t) => {
  const { root, source } = await fixture(t, { 'README.md': '# Core\n\n![Image](a.svg)', 'a.svg': '<svg>old</svg>' });
  await importContent({ root, sources: [source] });
  await writeFile(path.join(root, 'build/public/keep.txt'), 'Unrelated public output');
  await mkdir(path.join(root, 'build/inputs'), { recursive: true });
  await writeFile(path.join(root, 'build/inputs/keep.txt'), 'Staged inputs');
  const original = await output(root, 'core/README.md');
  const manifest = await readFile(path.join(root, 'build/pages.json'), 'utf8');
  await writeFile(path.join(source.dir, 'README.md'), '# Changed title\n\n![Image](missing.svg)');
  await assert.rejects(importContent({ root, sources: [source] }), /Missing dependency/);
  assert.equal(await output(root, 'core/README.md'), original);
  assert.equal(await readFile(path.join(root, 'build/pages.json'), 'utf8'), manifest);
  assert.equal(await readFile(path.join(root, 'build/public/media/core/a.svg'), 'utf8'), '<svg>old</svg>');
  assert.equal(await readFile(path.join(root, 'build/public/keep.txt'), 'utf8'), 'Unrelated public output');
  assert.equal(await readFile(path.join(root, 'build/inputs/keep.txt'), 'utf8'), 'Staged inputs');
  assert.deepEqual((await readdir(path.join(root, 'build'))).filter((name) => name.startsWith('.content-import-')), []);
  await writeFile(path.join(source.dir, 'README.md'), '# Changed title');
  await importContent({ root, sources: [source] });
  assert.match(await output(root, 'core/README.md'), /title: Changed title/);
  await assert.rejects(readFile(path.join(root, 'build/public/media/core/a.svg')), /ENOENT/);
  assert.equal(await readFile(path.join(root, 'build/public/keep.txt'), 'utf8'), 'Unrelated public output');
});

test('restores all prior outputs when publishing a prepared set fails partway', async (t) => {
  const { publishContent } = await import('../scripts/content/publish.mjs');
  const { root } = await fixture(t, {});
  const build = path.join(root, 'build');
  const stage = path.join(build, '.content-import-test');
  for (const [base, value] of [[build, 'old'], [stage, 'new']]) {
    await mkdir(path.join(base, 'content'), { recursive: true });
    await mkdir(path.join(base, 'public/media'), { recursive: true });
    await writeFile(path.join(base, 'content/page.md'), value);
    await writeFile(path.join(base, 'public/media/image.svg'), value);
  }
  await writeFile(path.join(build, 'pages.json'), '["old"]');
  // The missing staged manifest forces failure after the two directory replacements.
  await assert.rejects(publishContent(stage, build), /ENOENT/);
  assert.equal(await readFile(path.join(build, 'content/page.md'), 'utf8'), 'old');
  assert.equal(await readFile(path.join(build, 'public/media/image.svg'), 'utf8'), 'old');
  assert.equal(await readFile(path.join(build, 'pages.json'), 'utf8'), '["old"]');
});

test('retains explicit default-branch URLs absent from the pinned release without probing the network', async (t) => {
  const branchOnly = 'https://github.com/toolframe/toolframe-fastmcp/blob/main/docs/macos-intel.md?plain=1#requirements';
  const { root, source } = await fixture(t, {
    'README.md': `# Core\n\n[Newer guide](${branchOnly})\n[Released guide](https://github.com/toolframe/toolframe-fastmcp/blob/main/docs/guide.md#setup)\n[Source](https://github.com/toolframe/toolframe-fastmcp/blob/main/src/plugin.py?plain=1#L2)\n[Directory](https://github.com/toolframe/toolframe-fastmcp/tree/main/src/)`,
  });
  const fastmcp = await fixture(t, { 'README.md': '# FastMCP', 'docs/guide.md': '# Guide', 'src/plugin.py': 'print("released")' }, 'plugins/fastmcp', 'toolframe/toolframe-fastmcp');
  await importContent({ root, sources: [source, fastmcp.source] });
  const text = await output(root, 'core/README.md');
  assert.ok(text.includes(`[Newer guide](${branchOnly})`));
  assert.ok(text.includes('[Released guide](/toolframe-docs/plugins/fastmcp/guide/#setup)'));
  assert.ok(text.includes('[Source](https://github.com/toolframe/toolframe-fastmcp/blob/abc123/src/plugin.py?plain=1#L2)'));
  assert.ok(text.includes('[Directory](https://github.com/toolframe/toolframe-fastmcp/tree/abc123/src/)'));
});

for (const [name, link, pattern] of [
  ['relative missing page', '[Missing](docs/missing.md)', /Missing dependency core:docs\/missing.md.*referenced by core:README.md/],
  ['relative missing image', '![Missing](missing.svg)', /Missing dependency core:missing.svg.*referenced by core:README.md/],
  ['explicit pinned-SHA missing page', '[Missing](https://github.com/toolframe/toolframe-core/blob/abc123/docs/missing.md)', /Missing dependency core:docs\/missing.md.*referenced by core:README.md/],
  ['explicit pinned-SHA missing image', '![Missing](https://github.com/toolframe/toolframe-core/blob/abc123/missing.svg)', /Missing dependency core:missing.svg.*referenced by core:README.md/],
]) test(`still diagnoses ${name} with moving-branch fallback enabled`, async (t) => {
  const { root, source } = await fixture(t, { 'README.md': `# Core\n\n${link}` });
  await assert.rejects(importContent({ root, sources: [source] }), pattern);
});

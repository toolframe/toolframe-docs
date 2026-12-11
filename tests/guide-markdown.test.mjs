import test from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { renderGuideMarkdown } from '../scripts/guide-markdown.mjs';

const wrap = (body) => `<!doctype html><html><head><title>Browser title | Site</title></head><body><header>Site navigation</header><main><h1>Visible page title</h1><div class="sl-markdown-content">${body}</div></main><footer>Footer navigation</footer></body></html>`;
const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const parse = (markdown) => unified().use(remarkParse).use(remarkGfm).parse(markdown);
const nodes = (tree, type) => [...(tree.type === type ? [tree] : []), ...(tree.children || []).flatMap((child) => nodes(child, type))];
const text = (node) => node.value ?? (node.children || []).map(text).join('');
const render = (body, options = {}) => renderGuideMarkdown(wrap(body), { title: 'The guide', ...options });
function expressive(code, { copy = true, lang = 'python', caption = '' } = {}) {
  const lines = code.split('\n').map((line, index) => `<div class="ec-line"><div class="gutter">${index + 1}</div><div class="code"><span>${line ? escape(line) : '\n'}</span></div></div>`).join('');
  return `<div class="expressive-code"><link rel="stylesheet" href="ui.css"><script>copyUI()</script><figure class="frame not-content"><figcaption class="header"><span class="title">${escape(caption)}</span><span class="sr-only">Terminal window</span></figcaption><pre data-language="${lang}"><code>${lines}</code></pre><div class="copy"><button${copy ? ` data-code="${escape(code.replaceAll('\n', '\u007f'))}"` : ''}>Copy to clipboard</button><div aria-live="polite">Copied!</div></div></figure></div>`;
}

test('extracts only the article body and adds exactly one plain page title', async () => {
  const markdown = await render('<h1>The guide</h1><p>Introduction.</p><h1>Another heading</h1><h2>Topic</h2><h3>Detail</h3>', { title: 'The guide' });
  const tree = parse(markdown);
  assert.deepEqual(nodes(tree, 'heading').map((node) => [node.depth, text(node)]), [[1, 'The guide'], [2, 'Another heading'], [2, 'Topic'], [3, 'Detail']]);
  assert.ok(markdown.endsWith('\n'));
  assert.ok(!markdown.includes('\r'));
  assert.doesNotMatch(markdown, /Browser title|Visible page title|Site navigation|Footer navigation/);
  const literalTitle = parse(await render('<p>Text</p>', { title: 'A `literal` [title]' }));
  assert.equal(text(nodes(literalTitle, 'heading')[0]), 'A `literal` [title]');
});

test('removes filter, copy, scripts, styles and heading UI while retaining authored inline content', async () => {
  const markdown = await render('<div class="lookup" hidden><label>Filter by variable name<input></label><output>14 matching entries</output></div><div class="sl-heading-wrapper"><h2 id="topic">Topic</h2><a class="sl-anchor-link" href="#topic"><span class="sr-only">Section titled Topic</span><svg>icon</svg></a></div><p>Read <code>input</code> and <strong>keep this</strong>.</p><script>privateScript()</script><style>.hidden{}</style><button>Copy to clipboard</button>');
  assert.match(markdown, /## Topic/);
  assert.match(markdown, /Read `input` and \*\*keep this\*\*/);
  assert.doesNotMatch(markdown, /Filter by|matching entries|Section titled|privateScript|\.hidden|Copy to clipboard|<script|<style|<div/);
});

test('resolves each actual link and image, preserving alt, query and fragment data', async () => {
  const called = [];
  const markdown = await render('<p><a href="../guide/?q=1&amp;view=full#part">Read guide</a> <a href="#local">Local</a> <a href="https://example.com/">External</a></p><picture><source srcset="dark.png"><img src="../../_astro/picture.webp?w=2&amp;h=3" alt="A &quot;quoted&quot; [diagram]" title="The diagram"></picture>', {
    resolveHref: (target) => { called.push(target); return `/resolved/${target}`; },
  });
  const tree = parse(markdown);
  assert.deepEqual(called, ['../guide/?q=1&view=full#part', '#local', 'https://example.com/', '../../_astro/picture.webp?w=2&h=3']);
  assert.deepEqual(nodes(tree, 'link').map((node) => node.url), called.slice(0, 3).map((target) => `/resolved/${target}`));
  const image = nodes(tree, 'image')[0];
  assert.equal(image.url, `/resolved/${called[3]}`);
  assert.equal(image.alt, 'A "quoted" [diagram]');
  assert.equal(image.title, 'The diagram');
});

test('round-trips Expressive Code copy data including indentation, blank lines, continuations and fences', async () => {
  const original = 'def count(text):\n\n    if text:\n        return text.split("|")\n    \n    return []\n\n# ``` in a comment\ncommand \\\n  --argument "a|b"\n\n';
  const markdown = await render(expressive(original, { caption: 'src/count.py' }));
  const tree = parse(markdown);
  assert.equal(nodes(tree, 'code')[0].value, original);
  assert.equal(nodes(tree, 'code')[0].lang, 'python');
  assert.match(markdown, /\*\*`src\/count.py`\*\*/);
  assert.match(markdown, /````python/);
  assert.doesNotMatch(markdown, /Terminal window|Copy to clipboard|Copied!|copyUI|ui.css/);
});

test('recovers highlighted lines without copy data and discards line-number gutters', async () => {
  const original = 'def run():\n\n    print("<Tag>{{ value }}</Tag>")\n    return "a|b`c"';
  const markdown = await render(expressive(original, { copy: false }));
  assert.equal(nodes(parse(markdown), 'code')[0].value, original);
});

test('keeps separate code frames, languages and only real captions', async () => {
  const markdown = await render(expressive('echo one', { lang: 'sh' }) + expressive('print("two")', { caption: 'example.py' }));
  assert.deepEqual(nodes(parse(markdown), 'code').map((node) => [node.lang, node.value]), [['sh', 'echo one'], ['python', 'print("two")']]);
  assert.match(markdown, /example.py/);
  assert.doesNotMatch(markdown, /Terminal window/);
});

test('does not interpret or rewrite HTML, template syntax or URLs inside code', async () => {
  const original = '<script src="./keep.js">{{ value }}</script>\n[link](../keep/)\n<img src="./keep.png">';
  const called = [];
  const markdown = await render(`<pre><code class="language-html">${escape(original)}\n</code></pre>`, { resolveHref: (target) => { called.push(target); return 'changed'; } });
  assert.equal(nodes(parse(markdown), 'code')[0].value, original);
  assert.deepEqual(called, []);
});

test('preserves Steps as native ordered lists with nested headings and exact code', async () => {
  const markdown = await render(`<ol class="sl-steps" start="2"><li><div class="sl-heading-wrapper"><h3>Generate a package</h3><a class="sl-anchor-link">Section titled</a></div>${expressive('toolframe plugin new sample \\\n  --output ./sample', { lang: 'sh' })}<p>Keep its tests.</p></li><li><h3>Build it</h3><p>Run the build.</p></li></ol>`);
  const tree = parse(markdown);
  const list = nodes(tree, 'list')[0];
  assert.equal(list.ordered, true);
  assert.equal(list.start, 2);
  assert.equal(list.children.length, 2);
  assert.deepEqual(nodes(list, 'heading').map(text), ['Generate a package', 'Build it']);
  assert.equal(nodes(list, 'code')[0].value, 'toolframe plugin new sample \\\n  --output ./sample');
});

test('includes every tab label and all panels, including hidden panels, once', async () => {
  const markdown = await render(`<starlight-tabs><div class="tablist-wrapper not-content"><ul role="tablist"><li><a role="tab" id="tab-a" href="#panel-a">Shell</a></li><li><a role="tab" id="tab-b" href="#panel-b">Docker</a></li></ul></div><div role="tabpanel" id="panel-a" aria-labelledby="tab-a"><p>Shell instructions.</p>${expressive('echo hello', { lang: 'sh' })}</div><div role="tabpanel" id="panel-b" aria-labelledby="tab-b" hidden><p>Docker instructions.</p>${expressive('docker run image', { lang: 'sh' })}</div></starlight-tabs>`);
  assert.match(markdown, /\*\*Shell\*\*/);
  assert.match(markdown, /\*\*Docker\*\*/);
  assert.equal(markdown.split('Docker instructions.').length - 1, 1);
  assert.deepEqual(nodes(parse(markdown), 'code').map((node) => node.value), ['echo hello', 'docker run image']);
  assert.doesNotMatch(markdown, /tabpanel|starlight-tabs|panel-a|panel-b/);
});

test('retains callout severity, custom title, body and links without decorative markup', async () => {
  const markdown = await render('<aside class="starlight-aside starlight-aside--caution"><p class="starlight-aside__title" aria-hidden="true"><svg>icon</svg>Protect archives</p><div class="starlight-aside__content"><p>Backups contain <strong>private data</strong>. <a href="../backup/">Read more</a>.</p></div></aside>');
  const quote = nodes(parse(markdown), 'blockquote')[0];
  assert.ok(text(quote).includes('Caution: Protect archives'));
  assert.ok(text(quote).includes('Backups contain private data.'));
  assert.equal(nodes(quote, 'link')[0].url, '../backup/');
  assert.doesNotMatch(markdown, /<aside|<svg|icon/);
});

test('expands details while keeping its summary, full test and following commands', async () => {
  const original = 'def test_result():\n    assert 1 == 1\n\n';
  const markdown = await render(`<details><summary>Add a routing test</summary><p>Save this test.</p>${expressive(original, { caption: 'tests/test_result.py' })}</details>${expressive('uv run pytest -q\nuv build', { lang: 'sh' })}`);
  const tree = parse(markdown);
  assert.match(markdown, /\*\*Add a routing test\*\*/);
  assert.match(markdown, /Save this test/);
  assert.deepEqual(nodes(tree, 'code').map((node) => node.value), [original, 'uv run pytest -q\nuv build']);
  assert.doesNotMatch(markdown, /<details|<summary/);
});

test('keeps LinkCard descriptions and definition-list values readable', async () => {
  const markdown = await render('<div class="card-grid"><div class="sl-link-card"><span><a href="../sdk/">Build a plugin</a><span class="description">Write and test your service.</span></span><svg>arrow</svg></div></div><dl><div><dt>Label</dt><dd>Coffee beans</dd></div><div><dt>Value</dt><dd>12.50</dd></div></dl>');
  assert.match(markdown, /\[Build a plugin\]\(\.\.\/sdk\/\)/);
  assert.match(markdown, /Write and test your service/);
  assert.match(markdown, /Coffee beans/);
  assert.match(markdown, /12\.50/);
  assert.equal(nodes(parse(markdown), 'list')[0].children.length, 2);
  assert.doesNotMatch(markdown, /card-grid|<dl|arrow/);
});

test('round-trips a 154-row GFM table with pipes, backticks and linked values', async () => {
  const cells = Array.from({ length: 154 }, (_, index) => `<tr><td><code>VAR_${index}</code></td><td><code>a|b\`c</code></td><td>Use a | b and <a href="../guide/#value">read the guide</a>.</td></tr>`).join('');
  const markdown = await render(`<table><thead><tr><th>Variable</th><th>Default when unset</th><th>Who uses it and why</th></tr></thead><tbody>${cells}</tbody></table>`);
  const table = nodes(parse(markdown), 'table')[0];
  assert.equal(table.children.length, 155);
  assert.ok(table.children.every((row) => row.children.length === 3));
  assert.equal(text(table.children[1].children[1]), 'a|b`c');
  assert.equal(text(table.children[154].children[0]), 'VAR_153');
  assert.equal(nodes(table, 'link').length, 154);
});

test('reports missing/ambiguous bodies and invalid resolver contracts', async () => {
  await assert.rejects(renderGuideMarkdown('<p>Outside</p>', { title: 'Missing' }), /Expected one .* found 0/);
  await assert.rejects(renderGuideMarkdown('<div class="sl-markdown-content"></div><div class="sl-markdown-content"></div>', { title: 'Duplicate' }), /found 2/);
  await assert.rejects(render('<p>Text</p>', { title: '' }), /nonempty string/);
  await assert.rejects(render('<a href="./">Link</a>', { resolveHref: async () => 'later' }), /must return a string/);
});

test('keeps nested tabs in their owning panel without duplicate labels or code', async () => {
  const inner = `<starlight-tabs><ul role="tablist"><li><a role="tab" href="#inner-panel" id="inner">Nested label</a></li></ul><div role="tabpanel" id="inner-panel" aria-labelledby="inner">${expressive('nested_code()', { lang: 'python' })}</div></starlight-tabs>`;
  const markdown = await render(`<starlight-tabs><ul role="tablist"><li><a role="tab" href="#outer-panel" id="outer">Outer label</a></li></ul><div role="tabpanel" id="outer-panel" aria-labelledby="outer"><p>Outer content.</p>${inner}</div></starlight-tabs>`);
  assert.equal(markdown.split('Nested label').length - 1, 1);
  assert.equal(markdown.split('Outer label').length - 1, 1);
  assert.equal(nodes(parse(markdown), 'code').length, 1);
  assert.ok(markdown.indexOf('Outer label') < markdown.indexOf('Outer content.'));
  assert.ok(markdown.indexOf('Outer content.') < markdown.indexOf('Nested label'));
});

test('preserves spaces in actual filename captions', async () => {
  const markdown = await render(expressive('value = 1', { caption: 'my  example.py' }));
  assert.equal(nodes(parse(markdown), 'inlineCode')[0].value, 'my  example.py');
});

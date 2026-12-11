import { deepStrictEqual, strictEqual } from 'node:assert';
import { parse } from 'parse5';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

const markdown = unified().use(remarkParse).use(remarkGfm);
const compact = (value) => value.replace(/\s+/g, ' ').trim();

function* descendants(node, children) {
  yield node;
  for (const child of node[children] ?? []) yield* descendants(child, children);
}

function markdownText(node) {
  return node.value ?? node.alt ?? (node.children ?? []).map(markdownText).join('');
}

export function inspectMarkdown(source) {
  const headings = [];
  const outline = [];
  const links = [];
  const examples = [];
  const rows = [];
  for (const node of descendants(markdown.parse(source), 'children')) {
    if (node.type === 'heading' && node.depth === 1) headings.push(markdownText(node));
    if (node.type === 'heading' && node.depth > 1) outline.push([node.depth, compact(markdownText(node))]);
    if (node.url) links.push(node.url);
    if (node.type === 'code') examples.push([node.lang ?? '', node.value]);
    if (node.type === 'tableRow') rows.push(node.children.map((cell) => compact(markdownText(cell))));
  }
  return { headings, outline, links, examples, rows };
}

const attr = (node, name) => node?.attrs?.find((entry) => entry.name === name)?.value;
const hasClass = (node, name) => attr(node, 'class')?.split(/\s+/).includes(name);

function htmlText(node) {
  return [...descendants(node, 'childNodes')].filter((child) => child.nodeName === '#text').map((child) => child.value).join('');
}

function codeExample(pre) {
  const frame = pre.parentNode;
  if (frame.tagName === 'figure') {
    const copy = [...descendants(frame, 'childNodes')].find((node) => node.tagName === 'button' && attr(node, 'data-code') !== undefined);
    // Expressive Code uses DEL between the original lines in its copy control.
    if (copy) return attr(copy, 'data-code').replaceAll('\x7f', '\n');
  }
  const lines = [...descendants(pre, 'childNodes')].filter((node) => hasClass(node, 'code') && hasClass(node.parentNode, 'ec-line'));
  if (lines.length) return lines.map((line) => htmlText(line).replace(/^\n$/, '')).join('\n');
  return htmlText(pre).replace(/\n$/, '');
}

function inspectGuide(html, page) {
  const nodes = [...descendants(parse(html), 'childNodes')];
  const head = nodes.find((node) => node.tagName === 'head');
  const metadata = head.childNodes.filter((node) => node.tagName === 'link');
  const alternate = metadata.find((link) => attr(link, 'rel') === 'alternate' && attr(link, 'type') === 'text/markdown');
  const title = nodes.find((node) => node.tagName === 'h1');
  const article = nodes.find((node) => hasClass(node, 'sl-markdown-content'));
  if (!attr(alternate, 'href') || !title || !article) throw new Error(`${page} needs a Markdown alternate, title and article`);
  const examples = [];
  const rows = [];
  const outline = [];
  for (const node of descendants(article, 'childNodes')) {
    if (/^h[2-6]$/.test(node.tagName)) outline.push([Number(node.tagName[1]), compact(htmlText(node))]);
    if (node.tagName === 'pre') {
      const code = node.childNodes.find((child) => child.tagName === 'code');
      const language = attr(node, 'data-language') ?? attr(code, 'class')?.match(/(?:^|\s)language-(\S+)/)?.[1] ?? '';
      examples.push([language, codeExample(node)]);
    }
    if (node.tagName === 'tr') rows.push(node.childNodes.filter((cell) => ['th', 'td'].includes(cell.tagName)).map((cell) => compact(htmlText(cell))));
  }
  return { title: compact(htmlText(title)), alternate: attr(alternate, 'href'), metadata, outline, examples, rows };
}

export async function checkMarkdownPreview({ origin, base, routes }) {
  const indexUrl = new URL(`${base}llms.txt`, origin);
  async function read(url, types) {
    if (url.origin !== origin || !url.pathname.startsWith(base)) throw new Error(`Guide URL leaves the preview: ${url}`);
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    const type = response.headers.get('content-type')?.split(';')[0];
    if (response.status !== 200 || !types.includes(type)) {
      await response.body?.cancel();
      throw new Error(`${url.pathname} expected ${types.join(' or ')} over HTTP, received ${response.status} ${type}`);
    }
    return response.text();
  }
  const index = inspectMarkdown(await read(indexUrl, ['text/plain', 'text/markdown']));
  deepStrictEqual(index.headings, ['Toolframe Docs'], 'llms.txt needs a project title');
  const indexed = new Set(index.links.map((target) => new URL(target, indexUrl).href));
  strictEqual(indexed.size, index.links.length, 'llms.txt repeats a guide');
  let examples = 0;
  let rows = 0;
  for (const route of routes) {
    const page = new URL(route, origin);
    const article = inspectGuide(await read(page, ['text/html']), route);
    if (route === base && !article.metadata.some((link) => new URL(attr(link, 'href'), page).href === indexUrl.href)) {
      throw new Error(`${route} does not advertise llms.txt`);
    }
    const url = new URL(article.alternate, page);
    if (!indexed.delete(url.href)) throw new Error(`${route} advertises ${url.pathname}, which needs its own llms.txt entry`);
    const exported = inspectMarkdown(await read(url, ['text/markdown', 'text/plain']));
    deepStrictEqual(exported.headings, [article.title], `${url.pathname} title differs from HTML`);
    deepStrictEqual(exported.outline, article.outline, `${url.pathname} heading hierarchy differs from HTML`);
    deepStrictEqual(exported.examples, article.examples, `${url.pathname} code blocks differ from the copyable examples`);
    deepStrictEqual(exported.rows, article.rows, `${url.pathname} table cells differ from HTML`);
    examples += exported.examples.length;
    rows += exported.rows.length;
  }
  if (indexed.size) throw new Error(`llms.txt contains unknown guides: ${[...indexed].join(', ')}`);
  return { guides: routes.length, examples, rows };
}

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { pluginMap } from '../src/lib/plugin-map.mjs';
import { SITE_BASE } from './site-path.mjs';
import { agentBase, guideHrefResolver, guideMarkdownPath } from './agent-documents-paths.mjs';

const groups = ['Overview', 'Core', 'SDK', 'Plugins', 'Reference'];
const attribute = (node, name) => node.attrs?.find((item) => item.name === name)?.value;
function* nodes(node) {
  yield node;
  for (const child of node.childNodes || []) yield* nodes(child);
}
const nodeText = (node) => [...nodes(node)].filter((child) => child.nodeName === '#text').map((child) => child.value).join('').replace(/\s+/g, ' ').trim();

async function htmlFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = `${prefix}${entry.name}`;
    if (entry.isDirectory()) files.push(...await htmlFiles(resolve(directory, entry.name), `${relative}/`));
    else if (entry.isFile() && entry.name.endsWith('.html')) files.push(relative);
  }
  return files.sort();
}

function fileUrl(file, base) {
  const encoded = file.split('/').map(encodeURIComponent).join('/');
  return `${base}/${(encoded === 'index.html' || encoded.endsWith('/index.html')) ? encoded.slice(0, -10) : encoded}`;
}

function groupFor(slug) {
  if (!slug) return 'Overview';
  return ({ core: 'Core', sdk: 'SDK', testkit: 'SDK', plugins: 'Plugins', reference: 'Reference' })[slug.split('/')[0]] || 'Overview';
}

function outputFile(url, base) {
  const parts = url.slice(base.length + 1).split('/').map(decodeURIComponent);
  if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\\0]/.test(part))) {
    throw new Error(`Unsafe Markdown output URL: ${url}`);
  }
  return parts.join('/');
}

/** Read only built pages that advertise their Markdown representation. */
export async function discoverAgentGuides({ directory, base = SITE_BASE, site, order = [] }) {
  base = agentBase(base);
  const guides = [];
  for (const file of await htmlFiles(directory)) {
    if (file === '404.html' || file === '404/index.html') continue;
    const html = await readFile(resolve(directory, file), 'utf8');
    const all = [...nodes(parse(html))];
    const head = all.find((node) => node.tagName === 'head');
    const metadata = head ? [...nodes(head)] : [];
    const alternate = metadata.find((node) => node.tagName === 'link' && attribute(node, 'rel')?.split(/\s+/).includes('alternate') && attribute(node, 'type') === 'text/markdown');
    if (!alternate) continue;
    const content = all.find((node) => attribute(node, 'class')?.split(/\s+/).includes('sl-markdown-content'));
    if (!content) throw new Error(`Published guide has no .sl-markdown-content: ${file}`);
    const heading = all.find((node) => node.tagName === 'h1');
    const title = heading && nodeText(heading);
    if (!title) throw new Error(`Published guide has no title: ${file}`);
    const htmlUrl = fileUrl(file, base);
    const markdownUrl = guideMarkdownPath(htmlUrl, { base });
    const advertised = new URL(attribute(alternate, 'href'), new URL(htmlUrl, site));
    const expected = new URL(markdownUrl, site);
    if (advertised.href !== expected.href) throw new Error(`Incorrect Markdown alternate URL in ${file}`);
    const slug = htmlUrl.slice(base.length + 1).replace(/\/$/, '');
    const description = metadata.find((node) => node.tagName === 'meta' && attribute(node, 'name') === 'description');
    guides.push({
      htmlFile: file, htmlUrl, markdownUrl, markdownFile: outputFile(markdownUrl, base),
      slug, title, description: description ? attribute(description, 'content') || '' : '', group: groupFor(slug), html,
    });
  }
  const seen = new Set();
  for (const guide of guides) {
    if (seen.has(guide.markdownUrl)) throw new Error(`Duplicate Markdown guide: ${guide.markdownUrl}`);
    seen.add(guide.markdownUrl);
  }
  return guides.sort((a, b) => {
    const group = groups.indexOf(a.group) - groups.indexOf(b.group);
    const aOrder = order.indexOf(a.slug), bOrder = order.indexOf(b.slug);
    return group || (aOrder < 0 ? Infinity : aOrder) - (bOrder < 0 ? Infinity : bOrder) || a.htmlUrl.localeCompare(b.htmlUrl, 'en');
  });
}

const label = (value) => value.replace(/([\\[\]])/g, '\\$1');
export function renderGuideIndex(guides) {
  const lines = ['# Toolframe Docs', '', '> Run Toolframe applications and build plugins using these published guides.', ''];
  for (const group of groups) {
    const entries = guides.filter((guide) => guide.group === group);
    if (!entries.length) continue;
    lines.push(`## ${group}`, '');
    for (const guide of entries) {
      const id = guide.slug?.match(/^plugins\/([^/]+)$/)?.[1];
      const plugin = pluginMap.get(id);
      const details = [
        plugin && `Plugin ID \`${id}\`, package \`${plugin.packageName}\`.`,
        guide.description?.replace(/\s+/g, ' ').trim(),
      ].filter(Boolean).join(' ');
      lines.push(`- [${label(guide.title)}](${guide.markdownUrl})${details ? `: ${details}` : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function loadRenderer() {
  const moduleUrl = new URL('./guide-markdown.mjs', import.meta.url);
  const module = await import(moduleUrl.href);
  if (typeof module.renderGuideMarkdown !== 'function') throw new Error('The guide renderer must export renderGuideMarkdown.');
  return module.renderGuideMarkdown;
}

/** Publish rendered Markdown and discovery text after Astro finishes HTML output. */
export async function publishAgentDocuments({ directory, base = SITE_BASE, site, order = [], renderGuideMarkdown }) {
  const guides = await discoverAgentGuides({ directory, base, site, order });
  if (!guides.length) throw new Error('No published guide HTML was found for agent documents.');
  const render = renderGuideMarkdown || await loadRenderer();
  const documents = [];
  for (const guide of guides) {
    const resolveHref = guideHrefResolver({ htmlUrl: guide.htmlUrl, guides, site, base });
    const markdown = await render(guide.html, { title: guide.title, resolveHref });
    if (typeof markdown !== 'string' || !markdown.endsWith('\n')) throw new Error(`Guide renderer must return Markdown ending with LF: ${guide.htmlFile}`);
    documents.push({ file: guide.markdownFile, markdown });
  }
  for (const document of documents) {
    const output = resolve(directory, document.file);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, document.markdown);
  }
  await writeFile(resolve(directory, 'llms.txt'), renderGuideIndex(guides));
  return { guides: guides.map(({ html, ...guide }) => guide), files: [...documents.map(({ file }) => file), 'llms.txt'] };
}

export function agentDocuments({ order = [], renderGuideMarkdown } = {}) {
  let base = SITE_BASE, site;
  return {
    name: 'toolframe-agent-documents',
    hooks: {
      'astro:config:done': ({ config }) => { base = config.base; site = config.site; },
      'astro:build:done': async ({ dir, logger }) => {
        const result = await publishAgentDocuments({ directory: fileURLToPath(dir), base, site, order, renderGuideMarkdown });
        logger.info(`Published llms.txt and ${result.guides.length} Markdown guides.`);
      },
    },
  };
}

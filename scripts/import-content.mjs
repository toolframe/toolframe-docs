import { mkdir, readdir, readFile, writeFile, copyFile, rm, realpath, stat, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkFrontmatter from 'remark-frontmatter';
import { parseFragment } from 'parse5';
import { parseDocument } from 'yaml';
import GithubSlugger from 'github-slugger';
import { SITE_BASE } from './content/constants.mjs';
import { rewriteSrcset } from './content/srcset.mjs';
import { contentConfig } from './content/config.mjs';
import { publishContent } from './content/publish.mjs';
export { SITE_BASE } from './content/constants.mjs';

const posix = path.posix;
const encodePath = (value) => value.split('/').map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
const walk = (node, visit) => { visit(node); for (const child of node.children || []) walk(child, visit); };
const plain = (node) => node.value ?? (node.children || []).map(plain).join('');
const parser = (mdx) => {
  const result = unified().use(remarkParse).use(remarkGfm).use(remarkFrontmatter, ['yaml']);
  return mdx ? result.use(remarkMdx) : result;
};
async function files(dir, prefix = '') {
  const entries = await readdir(path.join(dir, prefix), { withFileTypes: true });
  const result = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const name = posix.join(prefix, entry.name);
    if (entry.isDirectory()) result.push(...await files(dir, name));
    else if (entry.isFile()) result.push(name);
  }
  return result;
}
function route(source, file) {
  let local = /^README\.mdx?$/i.test(file) ? '' : file.replace(/^docs\//, '').replace(/\.mdx?$/i, '');
  local = local.replace(/(^|\/)index$/i, '');
  return posix.join(source.key, local).replace(/\/$/, '');
}
const sourceUrl = (source, file, kind = 'blob') => `https://github.com/${source.repo}/${kind}/${source.sha}/${encodePath(file === '.' ? '' : file)}`;
const pageUrl = (id) => `${SITE_BASE}/${encodePath(id)}/`;

/** Import only selected documentation and its referenced dependencies. */
export async function importContent({ root, sources }) {
  const config = await contentConfig(root, sources);
  const build = path.resolve(root, 'build');
  await mkdir(build, { recursive: true });
  const stage = await mkdtemp(path.join(build, '.content-import-'));
  try {
    const pages = await prepareContent({ sources, stage, ...config });
    await publishContent(stage, build);
    return pages;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function prepareContent({ sources, stage, packages, overrides }) {
  const content = path.join(stage, 'content');
  const media = path.join(stage, 'public/media');
  await Promise.all([mkdir(content, { recursive: true }), mkdir(media, { recursive: true })]);
  const pages = [];
  const routes = new Map();
  const originals = new Map();
  for (const source of sources) {
    if (!/^[a-z0-9]+(?:[/-][a-z0-9]+)*$/.test(source.key)) throw new Error(`Invalid source key: ${source.key}`);
    const rootFiles = (await readdir(source.dir)).filter((file) => /^README\.mdx?$/i.test(file));
    const docFiles = await files(path.join(source.dir, 'docs')).catch((error) => { if (error.code === 'ENOENT') return []; throw error; });
    for (const file of [...rootFiles.sort(), ...docFiles.map((file) => `docs/${file}`)]) {
      if (!/^(?:README\.mdx?|docs\/.*\.mdx?)$/i.test(file)) continue;
      if (file.split('/').some((part) => part.startsWith('_'))) continue;
      const override = overrides.get(`${source.key}:${file}`);
      const id = override?.slug ? posix.join(source.key, override.slug) : route(source, file);
      if (routes.has(id)) throw new Error(`Route collision ${id}: ${routes.get(id)} and ${source.key}:${file}`);
      routes.set(id, `${source.key}:${file}`);
      const page = { id, entry: posix.join(source.key, file), source: source.key, sourcePath: file,
        sourceUrl: sourceUrl(source, file), editUrl: `https://github.com/${source.repo}/edit/${source.defaultBranch}/${encodePath(file)}` };
      pages.push(page);
      originals.set(`${source.key}:${file}`, page);
    }
  }
  for (const key of overrides.keys()) if (!originals.has(key)) throw new Error(`Override does not match a selected page: ${key}`);
  const copied = new Set();
  async function safeFile(source, file) {
    const full = path.resolve(source.dir, file);
    const base = await realpath(source.dir);
    const actual = await realpath(full).catch((error) => { throw new Error(`Missing dependency ${source.key}:${file}`, { cause: error }); });
    if (actual !== base && !actual.startsWith(`${base}${path.sep}`)) throw new Error(`Dependency escapes source ${source.key}:${file}`);
    return full;
  }
  async function asset(source, file, origin) {
    const from = await safeFile(source, file).catch((error) => { throw new Error(`${error.message} (referenced by ${origin})`); });
    const to = path.join(media, source.key, file);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
    return `${SITE_BASE}/media/${encodePath(posix.join(source.key, file))}`;
  }
  async function rewrite(url, source, file, image = false) {
    if (!url || url.startsWith('#') || url.startsWith('?') || url.startsWith('//') || url === SITE_BASE || url.startsWith(`${SITE_BASE}/`) || url.startsWith(`${SITE_BASE}?`) || url.startsWith(`${SITE_BASE}#`) || /^(?:data|mailto|tel):/i.test(url)) return url;
    const suffixAt = url.search(/[?#]/);
    const target = suffixAt < 0 ? url : url.slice(0, suffixAt);
    const suffix = suffixAt < 0 ? '' : url.slice(suffixAt);
    let selected = source;
    let relative;
    let defaultBranchLink = false;
    if (/^https?:/i.test(target)) {
      const github = target.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)(?:\/(blob|tree)\/([^/]+)\/(.*))?\/?$/);
      if (!github) return url;
      selected = sources.find((candidate) => candidate.repo === github[1]);
      if (!selected) return url;
      if (!github[2]) relative = originals.has(`${selected.key}:README.md`) ? 'README.md' : 'README.mdx';
      else {
        if (![selected.defaultBranch, selected.sha].includes(github[3])) return url;
        defaultBranchLink = github[3] === selected.defaultBranch && github[3] !== selected.sha;
        relative = decodeURIComponent(github[4]);
      }
    } else if (/^[a-z][a-z\d+.-]*:/i.test(target)) return url;
    else relative = target.startsWith('/') ? decodeURIComponent(target.slice(1)) : posix.normalize(posix.join(posix.dirname(file), decodeURIComponent(target)));
    if (relative === '..' || relative.startsWith('../')) throw new Error(`Link escapes source ${source.key}:${file}: ${url}`);
    const candidates = [relative, `${relative}.md`, `${relative}.mdx`, posix.join(relative, 'index.md'), posix.join(relative, 'index.mdx'), posix.join(relative, 'README.md')];
    const page = candidates.map((candidate) => originals.get(`${selected.key}:${candidate}`)).find(Boolean);
    if (defaultBranchLink && !page) {
      // An explicit moving-branch URL can refer to a file newer than the pinned release.
      try { await safeFile(selected, relative); }
      catch (error) { if (error.cause?.code === 'ENOENT') return url; throw error; }
    }
    if (image) return `${await asset(selected, relative, `${source.key}:${file}`)}${suffix}`;
    if (page) return `${pageUrl(page.id)}${suffix}`;
    // Downloads are copied; source files remain inspectable at their pinned revision.
    if (/\.(?:png|jpe?g|gif|svg|webp|avif|ico|pdf|zip|mp4|webm|woff2?)$/i.test(relative)) return `${await asset(selected, relative, `${source.key}:${file}`)}${suffix}`;
    const targetFile = await safeFile(selected, relative).catch((error) => { throw new Error(`${error.message} (link target ${relative}, referenced by ${source.key}:${file})`); });
    const kind = (await stat(targetFile)).isDirectory() ? 'tree' : 'blob';
    return `${sourceUrl(selected, relative, kind)}${suffix}`;
  }
  const srcset = (value, source, file) => rewriteSrcset(value, (url) => rewrite(url, source, file, true));
  async function dependency(source, file) {
    const key = `${source.key}:${file}`;
    if (copied.has(key)) return;
    copied.add(key);
    const from = await safeFile(source, file);
    const to = path.join(content, source.key, file);
    await mkdir(path.dirname(to), { recursive: true });
    if (/\.(?:mdx?|astro|[cm]?[jt]sx?|css)$/i.test(file)) {
      const text = await readFile(from, 'utf8');
      if (/\.mdx?$/i.test(file)) await transform(source, file, text, originals.get(key));
      else {
        await imports(source, file, text);
        await writeFile(to, text);
      }
    } else await copyFile(from, to);
  }
  async function imports(source, file, text, nodes) {
    const specifiers = [];
    if (nodes) for (const node of nodes) for (const statement of node.data?.estree?.body || []) {
      if (statement.source?.value) specifiers.push({ value: statement.source.value, line: statement.source.loc?.start.line || node.position.start.line, column: (statement.source.loc?.start.column ?? 0) + 1 });
    }
    else {
      for (const match of text.matchAll(/(?:\b(?:import|export)\s+(?:[^;'"]*?\s+from\s*)?|\bimport\s*\()(['"])([^'"\n]+)\1/g)) specifiers.push({ value: match[2], line: text.slice(0, match.index).split('\n').length, column: match.index - text.lastIndexOf('\n', match.index) });
      for (const match of text.matchAll(/url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/g)) {
        if (!/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(match[1])) specifiers.push({ value: match[1].startsWith('.') ? match[1] : `./${match[1]}`, line: text.slice(0, match.index).split('\n').length, column: 1 });
      }
    }
    for (const { value: specifier, line, column } of specifiers) {
      const packageName = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
      if (specifier.startsWith('astro:') || packages.has(packageName)) continue;
      if (!specifier.startsWith('.')) throw new Error(`Unsupported import in ${source.key}:${file}:${line}:${column}: ${specifier}`);
      const relative = posix.normalize(posix.join(posix.dirname(file), specifier.split(/[?#]/)[0]));
      await dependency(source, relative).catch((error) => { throw new Error(`${error.message} (imported by ${source.key}:${file})`); });
    }
  }
  async function transform(source, file, text, page) {
    let tree;
    try { tree = parser(file.endsWith('.mdx')).parse(text); }
    catch (error) { throw new Error(`Cannot parse ${source.key}:${file}: ${error.message}`); }
    const edits = [];
    const jobs = [];
    const esm = [];
    const imageReferences = new Set();
    walk(tree, (node) => { if (node.type === 'imageReference') imageReferences.add(node.identifier); });
    const add = (start, end, value) => edits.push({ start, end, value });
    walk(tree, (node) => {
      if (node.type === 'mdxjsEsm') esm.push(node);
      if (['link', 'image', 'definition'].includes(node.type)) jobs.push((async () => {
        const start = node.position.start.offset;
        const raw = text.slice(start, node.position.end.offset);
        const value = await rewrite(node.url, source, file, node.type === 'image' || (node.type === 'definition' && imageReferences.has(node.identifier)));
        if (value === node.url) return;
        if (node.type === 'link' && !raw.startsWith('[')) {
          // Relative URLs cannot use Markdown's scheme-only autolink syntax.
          add(start, node.position.end.offset, `[${plain(node)}](${value})`);
          return;
        }
        let closing = -1;
        let depth = 0;
        for (let index = raw.indexOf('['); index < raw.length; index++) {
          if (raw[index] === '\\') { index++; continue; }
          if (raw[index] === '[') depth++;
          if (raw[index] === ']' && --depth === 0) { closing = index; break; }
        }
        if (node.type === 'link' && node.children?.length) {
          const childEnd = node.children.at(-1).position.end.offset - start;
          closing = raw.indexOf('](', childEnd);
        }
        const begin = closing + 2;
        if (closing < 0) return;
        const match = raw.slice(begin).match(/^\s*(?:<([^>]*)>|((?:\\.|[^\s])*)?)/);
        const original = match[1] ?? match[2] ?? '';
        // Limit bare destinations to balanced parentheses, excluding the link terminator.
        let destination = original;
        if (match[1] === undefined && node.type !== 'definition') {
          let depth = 0; let end = 0;
          for (; end < destination.length; end++) { if (destination[end] === '\\') { end++; continue; } if (destination[end] === '(') depth++; if (destination[end] === ')' && --depth < 0) break; }
          destination = destination.slice(0, end);
        }
        const offset = start + begin + match[0].indexOf(original);
        add(offset, offset + destination.length, value);
      })());
      if (node.type === 'html') {
        const fragment = parseFragment(node.value, { sourceCodeLocationInfo: true });
        const visitHtml = (element) => {
          for (const attr of element.attrs || []) if (['href', 'src', 'srcset', 'poster'].includes(attr.name)) jobs.push((async () => {
            const value = attr.name === 'srcset' ? await srcset(attr.value, source, file) : await rewrite(attr.value, source, file, attr.name !== 'href');
            const location = element.sourceCodeLocation?.attrs?.[attr.name];
            if (location && value !== attr.value) add(node.position.start.offset + location.startOffset, node.position.start.offset + location.endOffset, `${attr.name}="${value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`);
          })());
          for (const child of element.childNodes || []) visitHtml(child);
        };
        visitHtml(fragment);
      }
      if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') for (const attr of node.attributes || []) {
        if (typeof attr.value !== 'string' || !['href', 'src', 'srcset', 'srcSet', 'poster'].includes(attr.name)) continue;
        jobs.push((async () => {
          const value = /srcset/i.test(attr.name) ? await srcset(attr.value, source, file) : await rewrite(attr.value, source, file, attr.name !== 'href');
          if (value !== attr.value) add(attr.position.start.offset, attr.position.end.offset, `${attr.name}=${JSON.stringify(value)}`);
        })());
      }
    });
    const results = await Promise.allSettled(jobs);
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
    await imports(source, file, text, esm);
    if (page) {
      const frontmatter = tree.children.find((node) => node.type === 'yaml');
      const document = parseDocument(frontmatter?.value || '');
      if (document.errors.length) throw new Error(`Invalid frontmatter ${source.key}:${file}: ${document.errors[0].message}`);
      const h1 = tree.children.find((node) => node.type === 'heading' && node.depth === 1);
      const title = overrides.get(`${source.key}:${file}`)?.title || document.get('title') || (h1 && plain(h1)) || source.title;
      if (!title) throw new Error(`Missing title in ${source.key}:${file}`);
      page.title = String(title);
      document.set('title', title);
      document.set('sourceUrl', page.sourceUrl);
      document.set('editUrl', page.editUrl);
      if (h1 && plain(h1) === title) {
        const slug = new GithubSlugger().slug(plain(h1));
        add(h1.position.start.offset, h1.position.end.offset, `<a id="${slug}"></a>`);
      }
      const readmeAlias = /^README\.mdx?$/i.test(file) && (!h1 || new GithubSlugger().slug(plain(h1)) !== 'readme') ? '<a id="readme"></a>\n' : '';
      const fm = `---\n${document.toString()}---\n${readmeAlias}`;
      if (frontmatter) add(frontmatter.position.start.offset, frontmatter.position.end.offset, fm.trimEnd());
      else add(0, 0, fm);
    }
    // A replaced heading may contain links whose smaller edits are now redundant.
    const applicable = edits.filter((edit) => !(edit.start < edit.end && edits.some((outer) => outer !== edit && outer.start <= edit.start && outer.end >= edit.end && (outer.start < edit.start || outer.end > edit.end))));
    applicable.sort((a, b) => b.start - a.start || b.end - a.end);
    for (const edit of applicable) text = text.slice(0, edit.start) + edit.value + text.slice(edit.end);
    const destination = path.join(content, source.key, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, text);
  }
  for (const page of pages) await dependency(sources.find((source) => source.key === page.source), page.sourcePath);
  await writeFile(path.join(stage, 'pages.json'), `${JSON.stringify(pages, null, 2)}\n`);
  return pages;
}

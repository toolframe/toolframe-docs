import { unified } from 'unified';
import rehypeParse from 'rehype-parse';
import rehypeRemark from 'rehype-remark';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';

const classes = (node) => node.properties?.className || [];
const hasClass = (node, name) => classes(node).includes(name);
const text = (node) => node.type === 'text' ? node.value : (node.children || []).map(text).join('');
const all = (node, predicate) => [
  ...(predicate(node) ? [node] : []),
  ...(node.children || []).flatMap((child) => all(child, predicate)),
];
const tabDescendants = (node, predicate) => (node.children || []).flatMap((child) => child.tagName === 'starlight-tabs' ? [] : [
  ...(predicate(child) ? [child] : []), ...tabDescendants(child, predicate),
]);
const element = (tagName, children, properties = {}) => ({ type: 'element', tagName, properties, children });
const label = (value) => element('p', [element('strong', [{ type: 'text', value }])]);
const labelText = (node) => node.tagName === 'svg' || hasClass(node, 'sr-only') ? '' : node.type === 'text' ? node.value : (node.children || []).map(labelText).join('');
const plainLabel = (node) => labelText(node).replace(/\s+/g, ' ').trim();

/** Convert one rendered Starlight guide into a complete, standalone GFM document. */
export async function renderGuideMarkdown(html, { title, resolveHref = (target) => target } = {}) {
  if (typeof html !== 'string') throw new TypeError('Guide HTML must be a string.');
  if (typeof title !== 'string' || !title.trim()) throw new TypeError('Guide title must be a nonempty string.');
  if (typeof resolveHref !== 'function') throw new TypeError('resolveHref must be a synchronous function.');
  const pageTitle = title.replace(/\s+/g, ' ').trim();
  const parser = unified().use(rehypeParse);
  const document = parser.parse(html);
  const bodies = all(document, (node) => hasClass(node, 'sl-markdown-content'));
  if (bodies.length !== 1) throw new Error(`Expected one .sl-markdown-content body for ${pageTitle}, found ${bodies.length}.`);

  function rewrite(target) {
    const result = resolveHref(target);
    if (typeof result !== 'string') throw new TypeError('resolveHref must return a string.');
    return result;
  }

  function codeBlock(pre, frame) {
    const copy = frame && all(frame, (node) => typeof node.properties?.dataCode === 'string')[0];
    const lines = all(pre, (node) => hasClass(node, 'ec-line'));
    let value;
    if (copy) {
      // Expressive Code stores original lines separated by DEL in its copy button.
      value = copy.properties.dataCode.replaceAll('\u007f', '\n');
    } else if (lines.length) {
      value = lines.map((line) => {
        const content = all(line, (node) => hasClass(node, 'code'))[0];
        if (!content) throw new Error(`Missing Expressive Code line content in ${pageTitle}.`);
        const raw = text(content);
        // Empty highlighted lines contain a layout newline, not a second source line.
        return raw === '\n' ? '' : raw;
      }).join('\n');
    } else {
      const code = (pre.children || []).find((node) => node.tagName === 'code');
      value = text(code || pre).replace(/\n$/, '');
    }
    const code = (pre.children || []).find((node) => node.tagName === 'code');
    const languageClass = classes(code || {}).find((name) => name.startsWith('language-'));
    const lang = pre.properties?.dataLanguage || languageClass?.slice('language-'.length) || null;
    return { ...element('pre', []), data: { guideCode: { type: 'code', value, lang, meta: null } } };
  }

  function normalize(node) {
    if (node.type === 'comment' || node.type === 'doctype') return [];
    if (node.type !== 'element') return [node];
    if (hasClass(node, 'expressive-code')) {
      const frames = all(node, (child) => child.tagName === 'figure');
      const containers = frames.length ? frames : [node];
      return containers.flatMap((frame) => {
        const pre = all(frame, (child) => child.tagName === 'pre')[0];
        if (!pre) throw new Error(`Missing Expressive Code block in ${pageTitle}.`);
        const caption = all(frame, (child) => child.tagName === 'figcaption')[0];
        const captionTitle = caption && all(caption, (child) => hasClass(child, 'title'))[0];
        const filename = captionTitle && labelText(captionTitle).trim();
        return [
          ...(filename ? [element('p', [element('strong', [{ type: 'guideFilename', value: filename }])])] : []),
          codeBlock(pre, frame),
        ];
      });
    }
    if (node.tagName === 'pre') return [codeBlock(node)];
    if (['script', 'style', 'link', 'meta', 'svg', 'button', 'input', 'select', 'textarea', 'output', 'nav'].includes(node.tagName)
      || hasClass(node, 'sl-anchor-link') || hasClass(node, 'sr-only') || hasClass(node, 'lookup')
      || hasClass(node, 'copy') || node.properties?.role === 'tablist') return [];
    if (node.tagName === 'starlight-tabs') {
      const tabs = tabDescendants(node, (child) => child.properties?.role === 'tab');
      const panels = tabDescendants(node, (child) => child.properties?.role === 'tabpanel');
      return panels.flatMap((panel) => {
        const tab = tabs.find((candidate) => candidate.properties?.id === panel.properties?.ariaLabelledBy
          || candidate.properties?.href === `#${panel.properties?.id}`);
        const name = tab ? plainLabel(tab) : panel.properties?.ariaLabel;
        if (!name) throw new Error(`Missing tab label in ${pageTitle}.`);
        return [label(name), ...normalizeChildren(panel)];
      });
    }
    if (hasClass(node, 'sl-link-card')) {
      const anchor = all(node, (child) => child.tagName === 'a')[0];
      const description = all(node, (child) => hasClass(child, 'description'))[0];
      return [
        ...(anchor ? [element('p', normalize(anchor))] : []),
        ...(description ? [element('p', normalizeChildren(description))] : []),
      ];
    }
    if (hasClass(node, 'starlight-aside')) {
      const heading = all(node, (child) => hasClass(child, 'starlight-aside__title'))[0];
      const content = all(node, (child) => hasClass(child, 'starlight-aside__content'))[0];
      const kind = classes(node).find((name) => name.startsWith('starlight-aside--'))?.slice('starlight-aside--'.length);
      const title = heading && plainLabel(heading);
      const kindLabel = kind && kind[0].toUpperCase() + kind.slice(1);
      return [element('blockquote', [
        ...(title ? [label(kindLabel && title !== kindLabel ? `${kindLabel}: ${title}` : title)] : []),
        ...normalizeChildren(content || element('div', (node.children || []).filter((child) => child !== heading))),
      ])];
    }
    if (node.tagName === 'details') {
      const summary = (node.children || []).find((child) => child.tagName === 'summary');
      return [
        ...(summary ? [element('p', [element('strong', normalizeChildren(summary))])] : []),
        ...(node.children || []).filter((child) => child !== summary).flatMap(normalize),
      ];
    }
    if (node.tagName === 'h1' && plainLabel(node) === pageTitle) return [];
    const tagName = node.tagName === 'h1' ? 'h2' : node.tagName;
    const properties = { ...node.properties };
    if (tagName === 'a' && typeof properties.href === 'string') properties.href = rewrite(properties.href);
    if (tagName === 'img' && typeof properties.src === 'string') properties.src = rewrite(properties.src);
    // Hidden tab content remains public content. UI controls are removed explicitly above.
    delete properties.hidden;
    return [element(tagName, normalizeChildren(node), properties)];
  }
  function normalizeChildren(node) {
    return (node.children || []).flatMap(normalize);
  }

  const root = { type: 'root', children: normalizeChildren(bodies[0]) };
  const converter = unified()
    .use(rehypeRemark, {
      handlers: { pre: (_state, node) => node.data.guideCode },
      nodeHandlers: { guideFilename: (_state, node) => ({ type: 'inlineCode', value: node.value }) },
    })
    .use(remarkGfm, { tablePipeAlign: false })
    .use(remarkStringify, { fences: true, bullet: '-', listItemIndent: 'one', incrementListMarker: true });
  const markdown = await converter.run(root);
  markdown.children.unshift({ type: 'heading', depth: 1, children: [{ type: 'text', value: pageTitle }] });
  return converter.stringify(markdown);
}

import publishedPages from '../../build/pages.json' with { type: 'json' };

/** Published pages only; component fragments are deliberately absent. */
export const pages = publishedPages;

const ids = new Set();
const entries = new Set();
for (const page of pages) {
  for (const field of ['id', 'entry', 'title', 'source', 'sourcePath', 'sourceUrl', 'editUrl']) {
    if (typeof page[field] !== 'string' || !page[field]) {
      throw new Error(`Invalid build/pages.json: every page needs a nonempty ${field}.`);
    }
  }
  if (ids.has(page.id) || entries.has(page.entry)) {
    throw new Error(`Duplicate published page: ${page.id} (${page.entry}).`);
  }
  ids.add(page.id);
  entries.add(page.entry);
}

export const pluginGroups = [
  { title: 'Interfaces & tools', ids: ['web', 'streamlit-dashboard', 'fastmcp', 'llms-txt'] },
  { title: 'Identity & access', ids: ['auth', 'dashboard-auth', 'mcp-auth', 'oidc-auth'] },
  { title: 'Data & execution', ids: ['sql-sqlite', 'sql-postgres', 'object-store-local', 'object-store-s3', 'jobs', 'audit', 'backup'] },
  { title: 'Examples', ids: ['entry-register'] },
];

export function labelFor(segment) {
  return ({ sdk: 'SDK', api: 'API', mdx: 'MDX' })[segment] ??
    segment.replace(/[-_]/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase());
}

export function pageHref(id, base = '/toolframe-docs') {
  return `${base.replace(/\/$/, '')}/${id ? `${id}/` : ''}`;
}

export function sourceOverview(source, manifest = pages) {
  const overview = manifest.find((page) => page.source === source && /^README\.mdx?$/i.test(page.sourcePath))
    ?? manifest.find((page) => page.source === source);
  if (!overview) throw new Error(`No published documentation for source: ${source}`);
  return overview;
}

/** Keep directory hierarchy while making every published page reachable. */
function sourceItems(source, manifest) {
  const overview = sourceOverview(source, manifest);
  const root = { pages: [], children: new Map() };
  for (const page of manifest.filter((page) => page.source === source)) {
    const relative = page === overview ? '' : page.id.slice(source.length + 1);
    const segments = relative.split('/').filter(Boolean);
    let node = root;
    for (const segment of segments.slice(0, -1)) {
      if (!node.children.has(segment)) node.children.set(segment, { pages: [], children: new Map() });
      node = node.children.get(segment);
    }
    node.pages.push(page);
  }
  function items(node) {
    return [
      ...node.pages.sort((a, b) => (a === overview ? -1 : b === overview ? 1 : a.title.localeCompare(b.title)))
        .map((page) => ({ slug: page.id, label: page === overview ? 'Overview' : page.title })),
      ...[...node.children].sort(([a], [b]) => a.localeCompare(b))
        .map(([name, child]) => ({ label: labelFor(name), collapsed: true, items: items(child) })),
    ];
  }
  return items(root);
}

export function createSidebar(manifest) {
  const sources = [...new Set(manifest.map((page) => page.source))];
  const pluginSources = sources.filter((source) => source.startsWith('plugins/'));
  const known = new Set(pluginGroups.flatMap((group) => group.ids.map((id) => `plugins/${id}`)));
  const groups = [...pluginGroups, { title: 'More plugins', ids: pluginSources.filter((source) => !known.has(source)).map((source) => source.slice(8)) }];
  return [
    { label: 'Documentation', link: '/' },
    ...['core', 'sdk'].filter((source) => sources.includes(source)).map((source) => ({
      label: source === 'core' ? 'Core' : 'Plugin SDK', items: sourceItems(source, manifest),
    })),
    { label: 'Plugins', items: [
      { label: 'All plugins', link: '/plugins/' },
      ...groups.map((group) => ({ label: group.title, collapsed: true, items: group.ids
        .filter((id) => pluginSources.includes(`plugins/${id}`))
        .map((id) => ({ label: id, collapsed: true, items: sourceItems(`plugins/${id}`, manifest) })) }))
        .filter((group) => group.items.length),
    ] },
  ];
}

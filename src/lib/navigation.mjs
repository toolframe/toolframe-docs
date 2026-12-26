const pluginGroup = (label, entries) => ({
  label,
  collapsed: true,
  items: entries.map(([id, name]) => ({ slug: `plugins/${id}`, label: name })),
});

export const sidebar = [
  {
    label: 'Start here',
    items: [
      { slug: '', label: 'What is Toolframe?' },
      { slug: 'core/quick-start', label: 'Run your first app' },
      { slug: 'core/docker', label: 'Run with Docker' },
    ],
  },
  {
    label: 'Use Toolframe Core',
    items: [
      { slug: 'core', label: 'How an app runs' },
      { slug: 'core/operations', label: 'Manage an app' },
      { slug: 'core/watch', label: 'Watch local sources' },
    ],
  },
  {
    label: 'Develop with the SDK',
    items: [
      { slug: 'sdk', label: 'How plugins work' },
      { slug: 'sdk/authoring', label: 'Build a plugin' },
      { slug: 'testkit', label: 'Test an installed plugin' },
      { slug: 'sdk/contracts', label: 'Services and permissions' },
      { slug: 'sdk/typed-services', label: 'Typed services' },
      { slug: 'sdk/storage', label: 'Store plugin data' },
      { slug: 'sdk/mcp', label: 'MCP resources and Apps' },
    ],
  },
  {
    label: 'Plugins',
    items: [
      { slug: 'plugins', label: 'Choose a plugin' },
      { slug: 'plugins/map', label: 'Available plugins' },
      { slug: 'plugins/entry-register', label: 'Entry Register example' },
      pluginGroup('Interfaces', [
        ['web', 'Web'], ['streamlit-dashboard', 'Streamlit Dashboard'],
        ['mcp', 'Toolframe MCP'], ['fastmcp', 'FastMCP'], ['llms-txt', 'llms.txt'],
      ]),
      pluginGroup('Identity and access', [
        ['auth', 'Auth'], ['dashboard-auth', 'Dashboard Auth'],
        ['mcp-auth', 'MCP Auth'], ['oidc-auth', 'OIDC Auth'],
      ]),
      pluginGroup('Data storage', [
        ['sql-sqlite', 'SQLite'], ['sql-postgres', 'PostgreSQL'],
        ['object-store-local', 'Local object storage'], ['object-store-s3', 'S3 object storage'],
      ]),
      pluginGroup('Operations', [
        ['scheduler', 'Scheduler'], ['jobs', 'Jobs'], ['audit', 'Audit'], ['backup', 'Backup'],
      ]),
    ],
  },
  {
    label: 'Reference',
    items: [
      { slug: 'reference/versions', label: 'Package versions' },
      {
        label: 'Environment variables',
        items: [
          { slug: 'reference/environment', label: 'Launcher, Core, and SDK' },
          { slug: 'reference/environment/plugins', label: 'Plugins and providers' },
        ],
      },
    ],
  },
];

export function sidebarSlugs(items = sidebar) {
  return items.flatMap((item) => item.items ? sidebarSlugs(item.items) : item.slug ?? []);
}

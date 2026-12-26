function plugin(packageName, task) {
  return { packageName, task, repository: `https://github.com/toolframe/${packageName}` };
}

// Keys are registered plugin IDs. Package names can differ from the ID.
export const pluginMap = new Map([
  ['audit', plugin('toolframe-audit', 'Record, filter, and export audit events.')],
  ['auth', plugin('toolframe-auth', 'Manage passwords, sessions, and permissions.')],
  ['backup', plugin('toolframe-backup', 'Create, verify, and restore local backups.')],
  ['dashboard-auth', plugin('toolframe-dashboard-auth', 'Add Dashboard sign-in and manage user access.')],
  ['entry-register', plugin('toolframe-demo-entry-register', 'Try a sample app with SQL, Dashboard, and MCP.')],
  ['fastmcp', plugin('toolframe-fastmcp', 'Expose MCP tools over Streamable HTTP.')],
  ['jobs', plugin('toolframe-jobs', 'Queue background jobs and track retries.')],
  ['llms-txt', plugin('toolframe-llms-txt', 'Publish llms.txt and Markdown guides for agents.')],
  ['mcp', plugin('toolframe-mcp', 'Serve tools, resources, prompts, and MCP Apps.')],
  ['mcp-auth', plugin('toolframe-mcp-auth', 'Issue and revoke scoped bearer keys for MCP clients.')],
  ['object-store-local', plugin('toolframe-object-store-local', 'Keep files in private local object storage.')],
  ['object-store-s3', plugin('toolframe-object-store-s3', 'Use an S3-compatible bucket for object storage.')],
  ['oidc-auth', plugin('toolframe-oidc-auth', 'Enable OpenID Connect sign-in and OAuth delegation.')],
  ['scheduler', plugin('toolframe-scheduler', 'Schedule work at intervals or with time-zone-aware cron.')],
  ['sql-postgres', plugin('toolframe-sql-postgres', 'Store SQL data in a PostgreSQL schema per plugin.')],
  ['sql-sqlite', plugin('toolframe-sql-sqlite', 'Store SQL data in a local SQLite database per plugin.')],
  ['streamlit-dashboard', plugin('toolframe-streamlit-dashboard', 'Host Streamlit pages and manage plugins.')],
  ['web', plugin('toolframe-web', 'Serve HTML, Python routes, and static assets.')],
]);

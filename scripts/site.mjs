import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageSources } from './sources.mjs';
import { importContent } from './import-content.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

async function main([command, ...args]) {
  if (!['dev', 'build'].includes(command)) throw new Error('Expected dev or build.');
  const overrides = new Map();
  const astroArgs = [];
  let workspace = process.env.TOOLFRAME_REPOSITORIES || resolve(root, '..');
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--workspace') {
      if (!args[i + 1]) throw new Error('--workspace requires a repository directory.');
      workspace = resolve(args[++i]);
    } else if (arg === '--source') {
      if (command !== 'dev') throw new Error('Working-tree overrides are available with pnpm dev.');
      const spec = args[++i] || '';
      const split = spec.indexOf('=');
      if (split < 1 || split === spec.length - 1) throw new Error('Use --source <key>=<directory>.');
      overrides.set(spec.slice(0, split), resolve(spec.slice(split + 1)));
    } else if (arg !== '--') {
      astroArgs.push(arg);
    }
  }

  const sources = await stageSources({ root, destination: resolve(root, 'build/inputs'), workspace, overrides });
  await importContent({ root, sources });

  const require = createRequire(import.meta.url);
  const manifestPath = require.resolve('astro/package.json');
  const { bin } = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const cli = resolve(dirname(manifestPath), typeof bin === 'string' ? bin : bin.astro);
  const result = spawnSync(process.execPath, [cli, command, ...astroArgs], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

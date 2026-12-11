import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { importContent } from '../scripts/import-content.mjs';

const run = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));

test('a source MDX guide compiles with Starlight tabs, a local component and a shared fragment', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'toolframe-docs-mdx-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all(['src', 'astro.config.mjs', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'].map((name) =>
    cp(join(project, name), join(root, name), { recursive: true })));
  await run('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd: root, timeout: 90_000 });

  const dir = join(root, 'upstream');
  const files = {
    'README.mdx': "# Sample SDK\n\nimport Badge from './components/Badge.astro';\n\n<Badge />\n",
    'docs/guide.mdx': [
      '---',
      'title: MDX guide',
      '---',
      "import { Tabs, TabItem } from '@astrojs/starlight/components';",
      "import Badge from '../components/Badge.astro';",
      "import Shared from '../snippets/shared.mdx';",
      '',
      '<Tabs>',
      '  <TabItem label="Python">Python example</TabItem>',
      '  <TabItem label="Shell">Shell example</TabItem>',
      '</Tabs>',
      '',
      '<Badge />',
      '',
      '<Shared />',
      '',
      '![Sample diagram](../images/diagram.svg)',
      '',
    ].join('\n'),
    'components/Badge.astro': [
      '---',
      "import { Image } from 'astro:assets';",
      "import pixel from '../images/pixel.png';",
      '---',
      '<strong>Compiled local component</strong>',
      '<Image src={pixel} alt="Component image" />',
      '',
    ].join('\n'),
    'snippets/shared.mdx': 'Shared fragment text\n',
    'images/pixel.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOI9VoKAAJUAU0d1aKIAAAAAElFTkSuQmCC', 'base64'),
    'images/diagram.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle r="4" cx="4" cy="4"/></svg>\n',
  };
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  const core = join(root, 'upstream-core');
  await mkdir(core);
  await writeFile(join(core, 'README.md'), '# Sample Core\n\n## Quick start\n');
  await importContent({
    root,
    sources: [
      { key: 'sdk', repo: 'toolframe/sdk-example', defaultBranch: 'main', sha: '1'.repeat(40), dir },
      { key: 'core', repo: 'toolframe/core-example', defaultBranch: 'main', sha: '2'.repeat(40), dir: core },
    ],
  });

  const manifest = createRequire(join(root, 'package.json')).resolve('astro/package.json');
  const { bin } = JSON.parse(await readFile(manifest, 'utf8'));
  const cli = resolve(dirname(manifest), typeof bin === 'string' ? bin : bin.astro);
  await run(process.execPath, [cli, 'build'], {
    cwd: root, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, timeout: 90_000,
  });
  const html = await readFile(join(root, 'dist/sdk/guide/index.html'), 'utf8');
  assert.match(html, /role="tablist"/);
  assert.match(html, /Compiled local component/);
  assert.match(html, /Shared fragment text/);
  assert.match(html, /alt="Component image"/);
  assert.match(html, /alt="Sample diagram"/);
  const overview = await readFile(join(root, 'dist/sdk/index.html'), 'utf8');
  assert.match(overview, /Compiled local component/);
  const pages = JSON.parse(await readFile(join(root, 'build/pages.json'), 'utf8'));
  assert.deepEqual(pages.map((page) => page.id).sort(), ['core', 'sdk', 'sdk/guide']);
});

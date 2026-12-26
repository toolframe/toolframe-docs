import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sidebarSlugs } from '../src/lib/navigation.mjs';
import { pluginMap } from '../src/lib/plugin-map.mjs';
import { git, sourceDefinitions, sourceCache, hasCommit } from '../scripts/sources.mjs';
import { updateSource } from '../scripts/update-source.mjs';

test('includes a guide in the sidebar for each pinned package', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const entries = git(root, ['config', '--file', '.gitmodules', '--get-regexp', '^submodule\\..*\\.path$']);
  const slugs = new Set(sidebarSlugs());
  for (const line of entries.trim().split('\n')) {
    const [, path] = line.split(' ');
    assert.ok(slugs.has(path.slice('sources/'.length)), `Missing sidebar guide for ${path}`);
  }
});

test('lists every pinned repository once with a matching package and release tag', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const guide = await readFile(resolve(root, 'src/content/docs/reference/versions.mdx'), 'utf8');
  const releases = [...guide.matchAll(/\[(toolframe-[\w-]+) ([\d.]+)\]\((https:\/\/github\.com\/toolframe\/[\w-]+)\/tree\/v([\d.]+)\)/g)];
  const repositories = releases.map(([, name, version, repository, tag]) => {
    assert.equal(repository, `https://github.com/toolframe/${name}`);
    assert.equal(version, tag, name);
    return repository;
  });
  const pins = sourceDefinitions(root).map(({ url }) => url.replace(/\.git$/, ''));
  assert.deepEqual(repositories.sort(), pins.sort());
});

test('maps every pinned plugin ID to its package and public GitHub repository', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const pins = sourceDefinitions(root).filter(({ key }) => key.startsWith('plugins/'));
  assert.deepEqual([...pluginMap.keys()].sort(), pins.map(({ key }) => key.slice('plugins/'.length)).sort());
  for (const { key, url } of pins) {
    const id = key.slice('plugins/'.length);
    const { packageName, repository, task } = pluginMap.get(id);
    assert.equal(repository, url.replace(/\.git$/, ''), id);
    assert.ok(task.trim(), `Missing task for ${id}`);
    assert.ok(packageName.trim(), `Missing package for ${id}`);
  }
  assert.equal(pluginMap.get('entry-register').packageName, 'toolframe-demo-entry-register');
});

async function fixture(t) {
  await mkdir('build', { recursive: true });
  const base = await mkdtemp(resolve('build/sources-test-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = resolve(base, 'docs');
  const workspace = resolve(base, 'repos');
  const source = resolve(workspace, 'toolframe-core');
  for (const dir of [root, source]) {
    await mkdir(dir, { recursive: true });
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.name', 'Fixture']);
    git(dir, ['config', 'user.email', 'fixture@example.test']);
  }
  await writeFile(resolve(source, 'README.md'), '# Fixed\n');
  git(source, ['add', '.']);
  git(source, ['commit', '-qm', 'initial']);
  const sha = git(source, ['rev-parse', 'HEAD']).trim();
  git(source, ['tag', '-a', 'v1.0.0', '-m', 'release']);
  await writeFile(resolve(root, '.gitmodules'), '[submodule "core"]\n path = sources/core\n url = https://github.com/toolframe/toolframe-core.git\n branch = main\n');
  git(root, ['add', '.gitmodules']);
  git(root, ['update-index', '--add', '--cacheinfo', `160000,${sha},sources/core`]);
  git(root, ['commit', '-qm', 'sources']);
  return { root, workspace, source, sha, base };
}

test('updates a single pointer by annotated tag or full SHA and keeps staged files and dirty submodules', async (t) => {
  const f = await fixture(t);
  await writeFile(resolve(f.source, 'README.md'), '# Second');
  git(f.source, ['commit', '-qam', 'second']);
  const next = git(f.source, ['rev-parse', 'HEAD']).trim();
  git(f.source, ['tag', '-a', 'v2.0.0', '-m', 'release']);
  const checkout = resolve(f.root, 'sources/core');
  await mkdir(resolve(f.root, 'sources'), { recursive: true });
  git(f.root, ['clone', '-q', f.source, checkout]);
  git(checkout, ['checkout', '-q', f.sha]);
  await writeFile(resolve(checkout, 'README.md'), '# Keep dirty');
  await writeFile(resolve(f.root, 'other.txt'), 'staged');
  git(f.root, ['add', 'other.txt']);
  git(f.root, ['update-index', '--add', '--cacheinfo', `160000,${f.sha},sources/sdk`]);
  const otherLink = git(f.root, ['ls-files', '--stage', 'sources/sdk']);
  const staged = git(f.root, ['ls-files', '--stage', 'other.txt']);
  assert.deepEqual(await updateSource({ ...f, key: 'core', revision: 'v2.0.0' }), { key: 'core', oldSha: f.sha, newSha: next });
  assert.equal(git(f.root, ['ls-files', '--stage', 'other.txt']), staged);
  assert.equal(git(f.root, ['ls-files', '--stage', 'sources/sdk']), otherLink);
  assert.equal(git(checkout, ['rev-parse', 'HEAD']).trim(), f.sha);
  assert.equal(await readFile(resolve(checkout, 'README.md'), 'utf8'), '# Keep dirty');
  assert.deepEqual(await updateSource({ ...f, key: 'core', revision: f.sha }), { key: 'core', oldSha: next, newSha: f.sha });
  await assert.rejects(updateSource({ ...f, key: 'missing', revision: f.sha }), /Unknown source/);
  await assert.rejects(updateSource({ ...f, key: 'core', revision: '--bad' }), /Expected a tag/);
});

test('resolves a remote-only tag without fetching into source working trees', async (t) => {
  const f = await fixture(t);
  await writeFile(resolve(f.source, 'README.md'), '# Remote');
  git(f.source, ['commit', '-qam', 'remote']);
  git(f.source, ['tag', 'v3.0.0']);
  const next = git(f.source, ['rev-parse', 'HEAD']).trim();
  git(f.root, ['config', '-f', '.gitmodules', 'submodule.core.url', f.source]);
  assert.equal((await updateSource({ ...f, workspace: resolve(f.base, 'empty'), key: 'core', revision: 'v3.0.0' })).newSha, next);
  assert.equal(git(f.source, ['rev-parse', 'HEAD']).trim(), next);
  assert.equal(sourceDefinitions(f.root)[0].sha, next);
  assert.ok(hasCommit(sourceCache(f.root, { key: 'core' }), next));
});

test('failed remote updates leave the index intact', async (t) => {
  const f = await fixture(t);
  git(f.root, ['config', '-f', '.gitmodules', 'submodule.core.url', resolve(f.base, 'missing-remote')]);
  const before = git(f.root, ['ls-files', '--stage']);
  await assert.rejects(updateSource({ ...f, key: 'core', revision: 'missing-tag' }), /Cannot resolve core revision/);
  assert.equal(git(f.root, ['ls-files', '--stage']), before);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, access, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { git, stageSources } from '../scripts/sources.mjs';
import { updateSource } from '../scripts/update-source.mjs';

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
  await mkdir(resolve(source, 'docs'), { recursive: true });
  await writeFile(resolve(source, 'README.md'), '# Fixed\n');
  await writeFile(resolve(source, 'docs/image.svg'), '<svg/>');
  for (const name of ['.local', '.issues']) {
    await mkdir(resolve(source, name));
    await writeFile(resolve(source, name, 'private.md'), 'private');
  }
  git(source, ['add', '.']);
  git(source, ['commit', '-qm', 'initial']);
  const sha = git(source, ['rev-parse', 'HEAD']).trim();
  git(source, ['tag', '-a', 'v1.0.0', '-m', 'release']);
  await writeFile(resolve(root, '.gitmodules'), '[submodule "core"]\n path = sources/core\n url = https://github.com/toolframe/toolframe-core.git\n branch = main\n');
  git(root, ['add', '.gitmodules']);
  git(root, ['update-index', '--add', '--cacheinfo', `160000,${sha},sources/core`]);
  git(root, ['commit', '-qm', 'sources']);
  const destination = resolve(root, 'build/inputs');
  return { root, workspace, source, sha, destination, base };
}
const absent = async (path) => assert.rejects(access(path), { code: 'ENOENT' });

test('stages the index SHA from a checkout and ignores dirty/new content', async (t) => {
  const f = await fixture(t);
  const checkout = resolve(f.root, 'sources/core');
  await mkdir(resolve(f.root, 'sources'), { recursive: true });
  git(f.root, ['clone', '-q', f.source, checkout]);
  await writeFile(resolve(checkout, 'README.md'), '# Dirty');
  await writeFile(resolve(checkout, 'docs/new.md'), '# New');
  const [source] = await stageSources(f);
  assert.deepEqual(source, { key: 'core', repo: 'toolframe/toolframe-core', defaultBranch: 'main', sha: f.sha, dir: resolve(f.destination, 'core') });
  assert.equal(await readFile(resolve(source.dir, 'README.md'), 'utf8'), '# Fixed\n');
  for (const path of ['.git', '.local', '.issues', 'docs/new.md']) await absent(resolve(source.dir, path));
  assert.equal(await readFile(resolve(checkout, 'README.md'), 'utf8'), '# Dirty');
});

test('falls back to an adjacent repository and replaces stale output', async (t) => {
  const f = await fixture(t);
  await mkdir(resolve(f.root, 'sources/core'), { recursive: true });
  await writeFile(resolve(f.source, 'README.md'), '# Dirty sibling');
  await stageSources(f);
  await writeFile(resolve(f.destination, 'obsolete.md'), 'old');
  await stageSources(f);
  await absent(resolve(f.destination, 'obsolete.md'));
  assert.equal(await readFile(resolve(f.destination, 'core/README.md'), 'utf8'), '# Fixed\n');
});

test('uses staged gitlinks rather than HEAD and preserves old output on missing objects', async (t) => {
  const f = await fixture(t);
  await writeFile(resolve(f.source, 'README.md'), '# Second');
  git(f.source, ['commit', '-qam', 'second']);
  const sha = git(f.source, ['rev-parse', 'HEAD']).trim();
  git(f.root, ['update-index', '--cacheinfo', `160000,${sha},sources/core`]);
  assert.equal((await stageSources(f))[0].sha, sha);
  assert.equal(await readFile(resolve(f.destination, 'core/README.md'), 'utf8'), '# Second');
  git(f.root, ['update-index', '--cacheinfo', `160000,${'a'.repeat(40)},sources/core`]);
  await assert.rejects(stageSources(f), /Missing source core/);
  assert.equal(await readFile(resolve(f.destination, 'core/README.md'), 'utf8'), '# Second');
});

test('preview overrides include uncommitted documents and assets, excluding private directories', async (t) => {
  const f = await fixture(t);
  await writeFile(resolve(f.source, 'README.md'), '# Preview');
  await writeFile(resolve(f.source, 'docs/new.png'), 'new asset');
  const [source] = await stageSources({ ...f, overrides: new Map([['core', f.source]]) });
  assert.equal(source.sha, f.sha);
  assert.equal(await readFile(resolve(source.dir, 'README.md'), 'utf8'), '# Preview');
  assert.equal(await readFile(resolve(source.dir, 'docs/new.png'), 'utf8'), 'new asset');
  for (const path of ['.git', '.local', '.issues']) await absent(resolve(source.dir, path));
  await assert.rejects(stageSources({ ...f, overrides: new Map([['unknown', f.source]]) }), /Unknown source override/);
  await assert.rejects(stageSources({ ...f, overrides: new Map([['core', 'relative']]) }), /must be absolute/);
});

test('rejects source overlaps and skips unrelated external symlinks', async (t) => {
  const f = await fixture(t);
  await stageSources(f);
  await assert.rejects(stageSources({ ...f, destination: f.root }), /Unsafe source destination/);
  await assert.rejects(stageSources({ ...f, destination: resolve(f.source, 'output') }), /overlaps source/);
  await symlink('/etc', resolve(f.source, 'docs/external'));
  await stageSources({ ...f, overrides: new Map([['core', f.source]]) });
  await absent(resolve(f.destination, 'core/docs/external'));
  assert.equal(await readFile(resolve(f.destination, 'core/README.md'), 'utf8'), '# Fixed\n');
});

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
  const [staged] = await stageSources({ ...f, workspace: resolve(f.base, 'empty') });
  assert.equal(staged.sha, next);
  assert.equal(await readFile(resolve(staged.dir, 'README.md'), 'utf8'), '# Remote');
});

test('protects tracked files and symlinked ancestors of the destination', async (t) => {
  const f = await fixture(t);
  await assert.rejects(stageSources({ ...f, destination: resolve(f.root, '.gitmodules') }), /tracked files/);
  await assert.rejects(stageSources({ ...f, destination: resolve(f.root, '.git') }), /Git metadata/);
  await mkdir(resolve(f.root, 'build'), { recursive: true });
  await symlink(f.source, resolve(f.root, 'build/redirect'));
  await assert.rejects(stageSources({ ...f, destination: resolve(f.root, 'build/redirect/nested') }), /overlaps source/);
  assert.equal(await readFile(resolve(f.source, 'README.md'), 'utf8'), '# Fixed\n');
});

test('failed remote updates leave the index intact', async (t) => {
  const f = await fixture(t);
  git(f.root, ['config', '-f', '.gitmodules', 'submodule.core.url', resolve(f.base, 'missing-remote')]);
  const before = git(f.root, ['ls-files', '--stage']);
  await assert.rejects(updateSource({ ...f, key: 'core', revision: 'missing-tag' }), /Cannot resolve core revision/);
  assert.equal(git(f.root, ['ls-files', '--stage']), before);
});

test('previews a linked sibling worktree with ignored build output, environments, and unrelated symlinks', async (t) => {
  const f = await fixture(t);
  await writeFile(resolve(f.source, '.gitignore'), '/.worktrees/\n/build/\n/.venv/\n');
  git(f.source, ['add', '.gitignore']);
  git(f.source, ['commit', '-qm', 'ignore development output']);
  const worktree = resolve(f.source, '.worktrees/docs-preview');
  git(f.source, ['worktree', 'add', '-qb', 'docs-preview', worktree]);
  await writeFile(resolve(worktree, 'README.md'), '# Uncommitted preview');
  await writeFile(resolve(worktree, 'docs/new.md'), '# New guide\n![New](new.png)');
  await writeFile(resolve(worktree, 'docs/new.png'), 'new image');
  await rm(resolve(worktree, 'docs/image.svg'));
  for (const name of ['.worktrees', 'build', '.venv']) {
    await mkdir(resolve(worktree, name));
    await writeFile(resolve(worktree, name, 'private.txt'), 'ignored development data');
    await symlink('/not-present', resolve(worktree, name, 'broken'));
  }
  await symlink('/not-present', resolve(worktree, 'unrelated-broken'));
  await symlink(f.base, resolve(worktree, 'unrelated-external'));
  git(worktree, ['add', 'unrelated-external']);
  await symlink('new.png', resolve(worktree, 'docs/image-alias.png'));
  const [staged] = await stageSources({ ...f, overrides: new Map([['core', worktree]]) });
  assert.equal(await readFile(resolve(staged.dir, 'README.md'), 'utf8'), '# Uncommitted preview');
  assert.equal(await readFile(resolve(staged.dir, 'docs/new.md'), 'utf8'), '# New guide\n![New](new.png)');
  assert.equal(await readFile(resolve(staged.dir, 'docs/image-alias.png'), 'utf8'), 'new image');
  for (const path of ['.git', '.worktrees', 'build', '.venv', 'unrelated-broken', 'unrelated-external', 'docs/image.svg']) await absent(resolve(staged.dir, path));
  assert.equal(git(worktree, ['rev-parse', 'HEAD']).trim(), git(f.source, ['rev-parse', 'HEAD']).trim());
});


test('fixed snapshots resolve internal file aliases from Git and skip unrelated unusable links', async (t) => {
  const f = await fixture(t);
  for (const [path, link] of [
    ['docs/image-alias.svg', 'image.svg'],
    ['docs/chained.svg', 'image-alias.svg'],
    ['docs/readme-alias.md', '../README.md'],
    ['external', '/etc/passwd'],
    ['escape', '../../outside'],
    ['broken', 'missing-file'],
    ['private-alias', '.local/private.md'],
    ['cycle-a', 'cycle-b'],
    ['cycle-b', 'cycle-a'],
  ]) await symlink(link, resolve(f.source, path));
  git(f.source, ['add', '.']);
  git(f.source, ['commit', '-qm', 'add aliases']);
  const sha = git(f.source, ['rev-parse', 'HEAD']).trim();
  git(f.root, ['update-index', '--cacheinfo', `160000,${sha},sources/core`]);
  // Both the target bytes and the alias itself are dirty in the source checkout.
  await writeFile(resolve(f.source, 'docs/image.svg'), '<svg>dirty</svg>');
  await rm(resolve(f.source, 'docs/image-alias.svg'));
  await symlink('/etc/passwd', resolve(f.source, 'docs/image-alias.svg'));
  const [staged] = await stageSources(f);
  assert.equal(staged.sha, sha);
  for (const path of ['docs/image-alias.svg', 'docs/chained.svg']) assert.equal(await readFile(resolve(staged.dir, path), 'utf8'), '<svg/>');
  assert.equal(await readFile(resolve(staged.dir, 'docs/readme-alias.md'), 'utf8'), '# Fixed\n');
  for (const path of ['external', 'escape', 'broken', 'private-alias', 'cycle-a', 'cycle-b']) await absent(resolve(staged.dir, path));
  assert.equal(await readFile(resolve(f.source, 'docs/image.svg'), 'utf8'), '<svg>dirty</svg>');
});

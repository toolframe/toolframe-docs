import { execFileSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, posix, relative, resolve, sep } from 'node:path';

const excluded = new Set(['.git', '.local', '.issues', '.worktrees', 'node_modules', '.venv', '__pycache__']);
export function git(cwd, args, options = {}) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], ...options });
}
const inside = (parent, child) => child === parent || child.startsWith(`${parent}${sep}`);
const safePath = (path) => path && !isAbsolute(path) && path.split('/').every((part) => part && part !== '.' && part !== '..');
const included = (path) => !path.split('/').some((part) => excluded.has(part));
async function canonical(path) {
  try { return await realpath(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return resolve(await canonical(dirname(path)), basename(path));
  }
}
export const sourceCache = (root, source) => resolve(root, 'build/source-repositories', source.key);

export function sourceDefinitions(root) {
  const config = git(root, ['config', '--file', '.gitmodules', '--null', '--get-regexp', '^submodule\\..*\\.(path|url|branch)$']);
  const entries = new Map();
  for (const record of config.split('\0').filter(Boolean)) {
    const split = record.indexOf('\n');
    const match = /^submodule\.(.*)\.(path|url|branch)$/.exec(record.slice(0, split));
    const entry = entries.get(match[1]) || {};
    entry[match[2]] = record.slice(split + 1);
    entries.set(match[1], entry);
  }
  const index = git(root, ['ls-files', '--stage', '-z']);
  const links = new Map();
  for (const line of index.split('\0').filter(Boolean)) {
    const match = /^(\d+) ([a-f0-9]+) (\d)\t(.*)$/s.exec(line);
    if (match[1] === '160000') {
      if (match[3] !== '0') throw new Error(`Unmerged source: ${match[4]}`);
      links.set(match[4], match[2]);
    }
  }
  const keys = new Set();
  return [...entries.values()].map(({ path, url, branch }) => {
    if (!safePath(path) || !path.startsWith('sources/') || !url || url.startsWith('-')) throw new Error(`Invalid source configuration: ${path}`);
    const key = path.slice('sources/'.length);
    if (keys.has(key)) throw new Error(`Duplicate source: ${key}`);
    keys.add(key);
    const sha = links.get(path);
    if (!sha) throw new Error(`Missing index gitlink for ${key}`);
    const repo = url.replace(/\/$/, '').replace(/\.git$/, '').replace(/^.*github\.com[:/]/, '');
    return { key, path, url, repo, defaultBranch: branch || 'main', sha };
  });
}

export function sourceCandidates(root, workspace, source) {
  return [resolve(root, source.path), ...(workspace ? [resolve(workspace, basename(source.repo))] : []), sourceCache(root, source)];
}
export function hasCommit(dir, sha) {
  try {
    // Avoid treating an empty submodule directory as its parent repository.
    const bare = git(dir, ['rev-parse', '--is-bare-repository']).trim() === 'true';
    const location = git(dir, ['rev-parse', bare ? '--absolute-git-dir' : '--show-toplevel']).trim();
    if (resolve(location) !== resolve(dir)) return false;
    return git(dir, ['rev-parse', '--verify', `${sha}^{commit}`]).trim() === sha;
  } catch { return false; }
}

async function snapshot(repository, sha, target) {
  const tree = git(repository, ['ls-tree', '-r', '-z', sha]);
  const files = tree.split('\0').filter(Boolean).map((line) => {
    const match = /^(\d+) (\w+) ([a-f0-9]+)\t(.*)$/s.exec(line);
    return { mode: match[1], type: match[2], oid: match[3], path: match[4] };
  }).filter((entry) => included(entry.path));
  for (const file of files) {
    if (!safePath(file.path)) throw new Error(`Unsafe source path: ${file.path}`);
  }
  const blobs = files.filter((file) => file.type === 'blob');
  const data = git(repository, ['cat-file', '--batch'], { encoding: null, input: blobs.map((file) => file.oid).join('\n') + '\n' });
  let offset = 0;
  for (const file of blobs) {
    const end = data.indexOf(10, offset);
    const size = Number(data.subarray(offset, end).toString().split(' ')[2]);
    if (!Number.isSafeInteger(size)) throw new Error(`Cannot read source blob: ${file.path}`);
    file.data = data.subarray(end + 1, end + 1 + size);
    offset = end + size + 2;
  }
  const byPath = new Map(blobs.map((file) => [file.path, file]));
  function resolveBlob(path, seen = new Set()) {
    if (!safePath(path) || !included(path) || seen.has(path) || seen.size >= 40) return;
    const file = byPath.get(path);
    if (!file || file.mode !== '120000') return file;
    const link = file.data.toString('utf8');
    if (!link || posix.isAbsolute(link) || link.includes('\0')) return;
    seen.add(path);
    return resolveBlob(posix.normalize(posix.join(posix.dirname(path), link)), seen);
  }
  for (const file of blobs) {
    // Resolve aliases from this commit's blobs, never from the source checkout.
    const resolved = resolveBlob(file.path);
    if (!resolved) continue;
    const output = resolve(target, file.path);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, resolved.data, { mode: resolved.mode === '100755' ? 0o755 : 0o644 });
  }
}

async function preview(source, target) {
  source = await realpath(source);
  if (resolve(git(source, ['rev-parse', '--show-toplevel']).trim()) !== source) throw new Error(`Preview source must be a Git working tree: ${source}`);
  // Include new authoring files while respecting the source's ignore rules.
  const files = [...new Set(git(source, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0'))]
    .filter((path) => safePath(path) && included(path));
  for (const path of files) {
    const input = resolve(source, path);
    const output = resolve(target, path);
    let actual;
    let entry;
    try {
      actual = await realpath(input);
      entry = await lstat(input);
    } catch (error) {
      // Deleted tracked files and unrelated broken links are absent in previews.
      if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) continue;
      throw error;
    }
    const localTarget = relative(source, actual).split(sep).join('/');
    if (!inside(source, actual) || !included(localTarget)) continue;
    if (entry.isSymbolicLink()) {
      // Keep internal aliases inside the staged tree; never follow external links.
      if (!files.some((file) => file === localTarget || file.startsWith(`${localTarget}/`))) continue;
      await mkdir(dirname(output), { recursive: true });
      await symlink(relative(dirname(output), resolve(target, localTarget)), output);
    } else if (entry.isFile()) {
      await mkdir(dirname(output), { recursive: true });
      await cp(input, output);
    }
  }
}

/** Stage immutable index-pinned sources, or explicitly requested preview trees. */
export async function stageSources({ root, destination, workspace, overrides = new Map() }) {
  root = await canonical(resolve(root));
  destination = resolve(destination);
  const sources = sourceDefinitions(root);
  for (const key of overrides.keys()) if (!sources.some((source) => source.key === key)) throw new Error(`Unknown source override: ${key}`);
  for (const [key, path] of overrides) {
    if (!isAbsolute(path)) throw new Error(`Source override must be absolute: ${key}`);
  }
  const sourcePaths = [...sources.flatMap((source) => sourceCandidates(root, workspace, source)), ...overrides.values()];
  const protectedPaths = [root, ...(workspace ? [resolve(workspace)] : []), ...sourcePaths];
  const canonicalDestination = await canonical(destination);
  for (const path of protectedPaths) {
    if (inside(canonicalDestination, await canonical(resolve(path)))) throw new Error(`Unsafe source destination: ${destination}`);
  }
  const metadata = [resolve(root, '.git'), git(root, ['rev-parse', '--absolute-git-dir']).trim(), resolve(root, git(root, ['rev-parse', '--git-common-dir']).trim())];
  for (const path of [...sourcePaths, ...metadata]) {
    if (inside(await canonical(resolve(path)), canonicalDestination)) throw new Error(`Destination overlaps source or Git metadata: ${destination}`);
  }
  for (const path of git(root, ['ls-files', '-z']).split('\0').filter(Boolean)) {
    if (inside(canonicalDestination, resolve(root, path))) throw new Error(`Destination contains tracked files: ${destination}`);
  }
  const existing = await lstat(destination).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  if (existing?.isSymbolicLink()) throw new Error(`Source destination cannot be a symlink: ${destination}`);
  for (const source of sources) {
    const override = overrides.get(source.key);
    source.input = override || sourceCandidates(root, workspace, source).find((dir) => hasCommit(dir, source.sha));
    if (!source.input) throw new Error(`Missing source ${source.key} at ${source.sha}; initialize its submodule or provide a workspace checkout.`);
    if (inside(await canonical(resolve(source.input)), canonicalDestination)) throw new Error(`Destination overlaps source ${source.key}`);
  }
  await mkdir(dirname(destination), { recursive: true });
  const temporary = await mkdtemp(resolve(dirname(destination), '.source-stage-'));
  const backup = `${temporary}-previous`;
  try {
    for (const source of sources) {
      const target = resolve(temporary, source.key);
      await mkdir(target, { recursive: true });
      if (overrides.has(source.key)) await preview(source.input, target);
      else await snapshot(source.input, source.sha, target);
    }
    if (existing) await rename(destination, backup);
    try { await rename(temporary, destination); }
    catch (error) { if (existing) await rename(backup, destination); throw error; }
    await rm(backup, { recursive: true, force: true });
  } finally { await rm(temporary, { recursive: true, force: true }); }
  return sources.map(({ key, repo, defaultBranch, sha }) => ({ key, repo, defaultBranch, sha, dir: resolve(destination, key) }));
}

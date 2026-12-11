import { execFileSync } from 'node:child_process';
import { basename, isAbsolute, resolve } from 'node:path';

export function git(cwd, args, options = {}) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], ...options });
}
const safePath = (path) => path && !isAbsolute(path) && path.split('/').every((part) => part && part !== '.' && part !== '..');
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

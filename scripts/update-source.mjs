import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, hasCommit, sourceCache, sourceCandidates, sourceDefinitions } from './sources.mjs';

/** Update only the requested index gitlink, leaving all working trees untouched. */
export async function updateSource({ root, key, revision, workspace = process.env.TOOLFRAME_REPOSITORIES || resolve(root, '..') }) {
  if (!revision || !/^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64}|[A-Za-z0-9][A-Za-z0-9._/-]*)$/.test(revision) || revision.includes('..')) throw new Error('Expected a tag or full commit SHA.');
  const source = sourceDefinitions(root).find((entry) => entry.key === key);
  if (!source) throw new Error(`Unknown source: ${key}`);
  const fullSha = /^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/.test(revision);
  const ref = fullSha ? revision : `refs/tags/${revision}`;
  let sha;
  for (const candidate of sourceCandidates(root, workspace, source)) {
    try {
      sha = git(candidate, ['rev-parse', '--verify', `${ref}^{commit}`]).trim();
      if (!hasCommit(candidate, sha)) { sha = undefined; continue; }
      break;
    } catch { /* Try the next checkout, then the configured remote. */ }
  }
  if (!sha) {
    const cache = sourceCache(root, source);
    await mkdir(cache, { recursive: true });
    try {
      git(cache, ['init', '--bare', '--quiet']);
      git(cache, ['fetch', '--quiet', '--no-tags', '--depth=1', '--', source.url, ref]);
      sha = git(cache, ['rev-parse', '--verify', 'FETCH_HEAD^{commit}']).trim();
      git(cache, ['update-ref', `refs/snapshots/${sha}`, sha]);
      if (!fullSha) git(cache, ['update-ref', ref, sha]);
    } catch (error) { throw new Error(`Cannot resolve ${key} revision ${revision}: ${error.message}`); }
  }
  git(root, ['update-index', '--cacheinfo', `160000,${sha},${source.path}`]);
  return { key, oldSha: source.sha, newSha: sha };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [key, revision, ...extra] = process.argv.slice(2);
  if (!key || !revision || extra.length) {
    console.error('Usage: pnpm docs:update <key> <tag-or-full-sha>');
    process.exitCode = 1;
  } else {
    updateSource({ root: fileURLToPath(new URL('../', import.meta.url)), key, revision }).then(({ oldSha, newSha }) => {
      console.log(`${key}: ${oldSha} -> ${newSha}`);
    }).catch((error) => { console.error(error.message); process.exitCode = 1; });
  }
}

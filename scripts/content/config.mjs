import { readFile } from 'node:fs/promises';
import path from 'node:path';

async function optionalJson(root, file) {
  try { return JSON.parse(await readFile(path.join(root, file), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw new Error(`Cannot read ${file}: ${error.message}`); }
}
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export async function contentConfig(root, sources) {
  const manifest = await optionalJson(root, 'package.json');
  const packages = new Set(['@astrojs/starlight']);
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const name of Object.keys(manifest[field] || {})) packages.add(name);
  }
  const overrides = await optionalJson(root, 'source-overrides.json');
  if (!object(overrides)) throw new Error('source-overrides.json must contain an object.');
  const known = new Set(sources.map((source) => source.key));
  const entries = new Map();
  for (const [key, files] of Object.entries(overrides)) {
    if (!known.has(key)) throw new Error(`Unknown source in source-overrides.json: ${key}`);
    if (!object(files)) throw new Error(`Invalid source overrides for ${key}`);
    for (const [file, value] of Object.entries(files)) {
      const location = `source-overrides.json ${key}:${file}`;
      if (!/^(?:README\.mdx?|docs\/.*\.mdx?)$/i.test(file) || file.includes('\\') || file.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('_'))) throw new Error(`Invalid page path in ${location}`);
      if (!object(value) || Object.keys(value).some((field) => !['title', 'slug'].includes(field))) throw new Error(`Invalid override in ${location}`);
      if (value.title !== undefined && (typeof value.title !== 'string' || !value.title.trim())) throw new Error(`Invalid title in ${location}`);
      if (value.slug !== undefined && (typeof value.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(value.slug))) throw new Error(`Invalid slug in ${location}`);
      entries.set(`${key}:${file}`, value);
    }
  }
  return { packages, overrides: entries };
}

import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

/** Replace importer-owned outputs, restoring the previous set if promotion fails. */
export async function publishContent(stage, build) {
  const moved = [];
  try {
    for (const entry of ['content', 'public/media', 'pages.json']) {
      const destination = path.join(build, entry);
      const backup = path.join(stage, 'previous', entry);
      await mkdir(path.dirname(destination), { recursive: true });
      await mkdir(path.dirname(backup), { recursive: true });
      const item = { destination, backup, saved: false, published: false };
      moved.push(item);
      try { await rename(destination, backup); item.saved = true; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await rename(path.join(stage, entry), destination);
      item.published = true;
    }
  } catch (error) {
    for (const item of moved.reverse()) {
      if (item.published) await rename(item.destination, `${item.backup}.failed`);
      if (item.saved) await rename(item.backup, item.destination);
    }
    throw error;
  }
}

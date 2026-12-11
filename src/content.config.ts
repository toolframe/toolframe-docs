import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema';
import { i18nLoader } from '@astrojs/starlight/loaders';
import { pages } from './lib/pages.mjs';

const byEntry = new Map(pages.map((page) => [page.entry, page]));

export const collections = {
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
  docs: defineCollection({
    loader: glob({
      base: './build/content',
      // Loading the manifest's exact files prevents MDX fragments becoming routes.
      pattern: pages.map((page) => page.entry.replace(/[?*\[\]{}()!+@]/g, '\\$&')),
      generateId: ({ entry }) => {
        const page = byEntry.get(entry);
        if (!page) throw new Error(`Unlisted documentation entry: ${entry}`);
        return page.id;
      },
    }),
    schema: docsSchema(),
  }),
};

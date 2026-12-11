import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { sidebar } from './src/lib/navigation.mjs';
import { SITE_BASE } from './scripts/site-path.mjs';

export default defineConfig({
  site: 'https://toolframe.github.io',
  base: SITE_BASE,
  output: 'static',
  trailingSlash: 'always',
  // Starlight's MDX components load Sätteri's native binding during prerendering.
  vite: { ssr: { external: ['satteri'] } },
  integrations: [
    starlight({
      title: 'Toolframe Docs',
      disable404Route: true,
      description: 'Run a local Python application and build plugins for its interface, services, and storage.',
      social: [{ icon: 'github', label: 'Toolframe on GitHub', href: 'https://github.com/toolframe' }],
      sidebar,
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 6 },
      customCss: ['./src/styles/site.css'],
      components: {
        MarkdownContent: './src/components/MarkdownContent.astro',
        TableOfContents: './src/components/TableOfContents.astro',
      },
      routeMiddleware: './src/starlightRouteData.ts',
      favicon: '/favicon.png',
    }),
  ],
});

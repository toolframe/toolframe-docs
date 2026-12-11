import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { createSidebar, pages } from './src/lib/pages.mjs';

export default defineConfig({
  site: 'https://toolframe.github.io',
  base: '/toolframe-docs',
  output: 'static',
  trailingSlash: 'always',
  publicDir: './build/public',
  // Starlight's MDX components load Sätteri's native binding during prerendering.
  vite: { ssr: { external: ['satteri'] } },
  integrations: [
    // Starlight enables the MDX integration and Pagefind search by default.
    starlight({
      title: 'Toolframe Docs',
      markdown: { processedDirs: ['./build/content'] },
      description: 'Build Python applications with Toolframe Core, the plugin SDK, and composable plugins.',
      social: [{ icon: 'github', label: 'Toolframe on GitHub', href: 'https://github.com/toolframe' }],
      sidebar: createSidebar(pages),
      customCss: ['./src/styles/site.css'],
      components: {
        EditLink: './src/components/SourceLinks.astro',
        MarkdownContent: './src/components/MarkdownContent.astro',
      },
      routeMiddleware: './src/starlightRouteData.ts',
      favicon: '/favicon.svg',
    }),
  ],
});

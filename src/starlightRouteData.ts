import { defineRouteMiddleware } from '@astrojs/starlight/route-data';
import { agentDiscoveryLinks } from '../scripts/agent-documents-paths.mjs';

export const onRequest = defineRouteMiddleware(({ locals, url }, next) => {
  const route = locals.starlightRoute;
  // Pages serves this file at any missing URL, so it has no canonical route.
  if (route.id === '404') {
    route.head = route.head.filter(({ tag, attrs }) =>
      !(tag === 'link' && attrs?.rel === 'canonical') &&
      !(tag === 'meta' && attrs?.property === 'og:url')
    );
  }
  route.head.push(...agentDiscoveryLinks(url.pathname, {
    build: import.meta.env.PROD,
    draft: route.entry.data.draft,
    notFound: route.id === '404',
  }));
  return next();
});

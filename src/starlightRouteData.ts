import { defineRouteMiddleware } from '@astrojs/starlight/route-data';

export const onRequest = defineRouteMiddleware(({ locals }, next) => {
  const route = locals.starlightRoute;
  // Pages serves this file at any missing URL, so it has no canonical route.
  if (route.id === '404') {
    route.head = route.head.filter(({ tag, attrs }) =>
      !(tag === 'link' && attrs?.rel === 'canonical') &&
      !(tag === 'meta' && attrs?.property === 'og:url')
    );
  }
  return next();
});

/** Resolve only color-scheme features, preserving the rest of the media query. */
export function pictureMediaForTheme(media, theme) {
  return media.replace(/\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)/gi,
    (_, scheme) => scheme.toLowerCase() === theme ? '(min-width: 0px)' : '(width < 0px)');
}

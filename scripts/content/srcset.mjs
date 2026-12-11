/** Rewrite URL tokens while retaining srcset descriptors and formatting. */
export async function rewriteSrcset(value, rewrite) {
  const tokens = [];
  let index = 0;
  while (index < value.length) {
    while (/[\s,]/.test(value[index] || '') && index < value.length) index++;
    const start = index;
    while (index < value.length && !/\s/.test(value[index])) index++;
    let end = index;
    while (end > start && value[end - 1] === ',') end--;
    if (end > start) tokens.push({ start, end, url: value.slice(start, end) });
    if (end < index) continue;
    let parentheses = 0;
    while (index < value.length) {
      const char = value[index++];
      if (char === '(') parentheses++;
      else if (char === ')') parentheses--;
      else if (char === ',' && parentheses <= 0) break;
    }
  }
  const replacements = await Promise.all(tokens.map(async (token) => ({ ...token, value: await rewrite(token.url) })));
  for (const token of replacements.reverse()) value = value.slice(0, token.start) + token.value + value.slice(token.end);
  return value;
}

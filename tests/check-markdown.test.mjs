import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { checkMarkdownPreview } from '../scripts/check-markdown.mjs';

test('an HTTP reader discovers each article and verifies its code lines and table values', async (t) => {
  const base = '/docs/';
  const index = '# Toolframe Docs\n\n- [Home](index.md)\n';
  const guide = '# Home\n\n```sh\nfirst\n  second\n```\n\n| Name | Meaning |\n| --- | --- |\n| `X` | a \\| b |\n';
  const html = `<head><link rel="help" href="llms.txt"><link rel="alternate" type="text/markdown" href="index.md"></head>
    <main><h1>Home</h1><article class="sl-markdown-content">
    <figure><pre data-language="sh"><code>highlighted lines</code></pre><button data-code="first&#127;  second">Copy</button></figure>
    <table><tr><th>Name</th><th>Meaning</th></tr><tr><td><code>X</code></td><td>a | b</td></tr></table></article></main>`;
  const files = new Map([
    [base, ['text/html', html]],
    [base + 'llms.txt', ['text/plain', index]],
    [base + 'index.md', ['text/markdown', guide]],
  ]);
  const server = createServer((request, response) => {
    const file = files.get(request.url);
    response.writeHead(file ? 200 : 404, { 'Content-Type': file?.[0] || 'text/plain' });
    response.end(file?.[1]);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((done) => server.close(done)));
  const verify = () => checkMarkdownPreview({ origin: `http://127.0.0.1:${server.address().port}`, base, routes: [base] });
  assert.deepEqual(await verify(), { guides: 1, examples: 1, rows: 2 });

  files.set(base + 'llms.txt', ['text/plain', index + '- [Again](index.md)\n']);
  await assert.rejects(verify(), /repeats a guide/);
  files.set(base + 'llms.txt', ['text/plain', index]);
  files.set(base + 'index.md', ['text/html', html]);
  await assert.rejects(verify(), /expected text\/markdown or text\/plain over HTTP/);
  files.set(base + 'index.md', ['text/markdown', guide.replace('first\n  second', 'firstsecond')]);
  await assert.rejects(verify(), /code blocks differ/);
  files.set(base + 'index.md', ['text/markdown', guide.replace('a \\| b', 'a')]);
  await assert.rejects(verify(), /table cells differ/);
});

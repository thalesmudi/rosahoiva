import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { escapeHtml } from '../src/lib/html.js';

test('employee HTML and JavaScript payloads are rendered as escaped text', () => {
  const name = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const escaped = escapeHtml(name);
  assert.equal(escaped, '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt;');
  assert.equal(escaped.includes('<script>'), false);
  assert.equal(escaped.includes('<img'), false);
});

test('HTML permits accurate cross-origin tile referrers', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<meta name="referrer" content="strict-origin-when-cross-origin"\s*\/>/);
});

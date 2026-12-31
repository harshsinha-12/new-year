import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, readWish, validateName, wishURL } from '../wish.mjs';

test('the entire bare query is a recipient, with exact encoding round trips', () => {
  const names = ['Harsh', 'Ava Rose', '李明', 'हर्ष', 'Zoë & Léa', 'A+B', 'Sam #1?', 'O’Connor', "D'Arcy", '<img src=x onerror=alert(1)>', '✨ 🌙', '100% lovely', 'a=b&c=d', 'a/b\\c'];
  for (const name of names) {
    const url = new URL(wishURL('https://example.test/postcard/index.html#old', name));
    assert.ok(url.search.startsWith('?'));
    assert.equal(url.hash, '');
    assert.equal(url.pathname, '/postcard/index.html');
    assert.deepEqual(readWish(url.search), { name, error: '' });
  }
  assert.equal(new URL(wishURL('https://example.test/', 'Harsh')).search, '?Harsh');
  assert.equal(new URL(wishURL('https://example.test/', 'Ava Rose')).search, '?Ava%20Rose');
  assert.equal(new URL(wishURL('https://example.test/', "D'Arcy")).search, '?D%27Arcy');
});

test('literal plus signs do not turn into spaces; percent escapes decode only once', () => {
  assert.equal(readWish('?A+B').name, 'A+B');
  assert.equal(readWish('?%2520').name, '%20');
  assert.equal(readWish('?A%20B').name, 'A B');
});

test('empty, whitespace, and malformed links safely become an unnamed greeting', () => {
  for (const search of ['', '?', '?%20%20', '?%0A']) assert.deepEqual(readWish(search), { name: '', error: '' });
  for (const search of ['?%', '?%ZZ', '?%E0%A4%A', '?%ED%A0%80']) {
    assert.equal(readWish(search).name, '');
    assert.match(readWish(search).error, /link/);
  }
});

test('names normalize harmless controls and validate without silently truncating', () => {
  assert.equal(cleanName('  Harsh\nSinha  '), 'Harsh Sinha');
  assert.equal(validateName(' ').name, '');
  assert.ok(validateName(' ').error);
  assert.equal(validateName('✨'.repeat(80)).error, '');
  assert.equal(validateName('😀'.repeat(80)).error, '');
  assert.ok(validateName('✨'.repeat(81)).error);
  assert.ok(validateName('\uD800').error);
  assert.ok(readWish(`?${'a'.repeat(81)}`).error);
  assert.equal(wishURL('https://example.test/?Harsh#old', ''), 'https://example.test/');
});

const { validateCard, readCard, cardURL } = await import('../wish.mjs');
test('two-name links round trip Unicode, spaces, punctuation and literal plus exactly', () => {
  for (const to of ['Harsh Sinha', 'A+B', 'हर्ष', '李明', 'Zoë & Léa', '✨', 'to=odd&from=odd']) {
    const wish = { to, from: 'Santosh + 李明' };
    const url = new URL(cardURL('https://example.test/?old#hash', wish));
    assert.deepEqual(readCard(url.search), { ...wish, error: '' });
    assert.equal(url.hash, '');
  }
  assert.deepEqual(readCard('?Harsh%20Sinha'), { to: 'Harsh Sinha', from: '', error: '' });
  for (const search of ['?to=A&from=B&from=C', '?to=A', '?from=B', '?to=A&from=%ZZ', '?to=A&from=', '?to=A&from=B&extra=C']) assert.ok(readCard(search).error, search);
  assert.ok(validateCard({ to: 'A', from: '\uD800' }).error);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractCode } from '../tools/auth-youtube.mjs';

test('extractCode accepts the full redirect URL from the address bar', () => {
  assert.equal(extractCode('http://127.0.0.1:4311/callback?code=4/0AbC-d_E&scope=https://www.googleapis.com/auth/youtube.upload'), '4/0AbC-d_E');
});

test('extractCode accepts a percent-encoded code and surrounding quotes/spaces', () => {
  assert.equal(extractCode('  "http://127.0.0.1:4311/callback?code=4%2F0AbC&scope=x"  '), '4/0AbC');
});

test('extractCode accepts a bare code', () => {
  assert.equal(extractCode('4/0AbCdEf'), '4/0AbCdEf');
});

test('extractCode reports Google errors in the URL', () => {
  assert.throws(() => extractCode('http://127.0.0.1:4311/callback?error=access_denied'), /access_denied/);
});

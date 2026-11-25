import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildYoutubeRequest } from '../tools/upload-youtube.mjs';

const meta = { title: '제목', description: '설명 본문', tags: ['a'], lang: 'ko' };
const creator = { channel_name: '원작채널', channel_url: 'https://youtube.com/@x', credit_text: '허락받아 사용' };
const source = { url: 'https://youtube.com/watch?v=abc', channel_id: 'UCx' };

test('description includes source link, creator, and exactly one #Shorts', () => {
  const r = buildYoutubeRequest(meta, { youtube: {} }, creator, source);
  assert.match(r.snippet.description, /원본: https:\/\/youtube\.com\/watch\?v=abc/);
  assert.match(r.snippet.description, /원작자: 원작채널/);
  assert.equal((r.snippet.description.match(/#Shorts/g) ?? []).length, 1);
});

test('privacy defaults to private, category 24, kids false', () => {
  const r = buildYoutubeRequest(meta, {}, creator, source);
  assert.equal(r.status.privacyStatus, 'private');
  assert.equal(r.status.selfDeclaredMadeForKids, false);
  assert.equal(r.snippet.categoryId, '24');
  assert.equal(r.snippet.defaultLanguage, 'ko');
});

test('config overrides apply; null creator still works; #Shorts not doubled', () => {
  const r = buildYoutubeRequest({ ...meta, description: '본문\n#Shorts' }, { youtube: { privacy: 'unlisted', category_id: '22' } }, null, source);
  assert.equal(r.status.privacyStatus, 'unlisted');
  assert.equal(r.snippet.categoryId, '22');
  assert.equal((r.snippet.description.match(/#Shorts/g) ?? []).length, 1);
});

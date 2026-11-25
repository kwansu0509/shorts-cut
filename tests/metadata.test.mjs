import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDescription } from '../tools/metadata.mjs';

const creator = { channel_name: '채널', channel_url: 'https://youtube.com/channel/UCx', credit_text: '허락받고 사용했습니다' };
const source = { url: 'https://youtu.be/abc' };

test('출처 줄 추가', () => {
  const d = buildDescription({ description: '본문' }, creator, source);
  assert.equal(d, '본문\n\n원본: https://youtu.be/abc\n원작자: 채널 https://youtube.com/channel/UCx\n허락받고 사용했습니다\n#Shorts');
});
test('두 번 적용해도 한 번만', () => {
  const once = buildDescription({ description: '본문' }, creator, source);
  const twice = buildDescription({ description: once }, creator, source);
  assert.equal(twice, once);
  assert.equal(twice.split('원본:').length, 2);
});
test('credit_text 없으면 생략', () => {
  const d = buildDescription({ description: '본문' }, { ...creator, credit_text: '' }, source);
  assert.ok(!d.includes('허락받고'));
  assert.ok(d.endsWith('#Shorts'));
});

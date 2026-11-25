import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempRoot } from './helpers.mjs';
import { saveCreator, addEvidence, getCreator, listCreators, checkPermission } from '../tools/creators.mjs';

const CH = 'UC' + 'a'.repeat(22);
const base = (o = {}) => ({
  channel_id: CH, channel_name: '채널', channel_url: 'https://youtube.com/channel/' + CH,
  permitted_at: '2026-11-25', scope: 'all', video_ids: [], download_edit_permitted: true,
  evidence: ['evidence/a.png'], credit_text: '원작자: 채널', ...o,
});

test('미등록 원작자', () => {
  const r = checkPermission(null, { channel_id: CH, video_id: 'v1' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, ['등록되지 않은 원작자']);
});
test('채널 불일치', () => {
  const r = checkPermission(base(), { channel_id: 'UC' + 'b'.repeat(22), video_id: 'v1' });
  assert.ok(r.reasons.includes('영상 채널이 원작자 채널과 다름'));
});
test('증거 없음', () => {
  const r = checkPermission(base({ evidence: [] }), { channel_id: CH, video_id: 'v1' });
  assert.deepEqual(r.reasons, ['허락 증거 파일 없음']);
});
test('다운로드·편집 허락 없음', () => {
  const r = checkPermission(base({ download_edit_permitted: false }), { channel_id: CH, video_id: 'v1' });
  assert.deepEqual(r.reasons, ['다운로드·편집 허락 체크 없음']);
});
test('listed 범위 밖', () => {
  const c = base({ scope: 'listed', video_ids: ['v1'] });
  assert.deepEqual(checkPermission(c, { channel_id: CH, video_id: 'v2' }).reasons, ['허락 범위 밖 영상']);
  assert.deepEqual(checkPermission(c, { channel_id: CH, video_id: 'v1' }), { ok: true, reasons: [] });
});
test('모두 충족 / 여러 문제', () => {
  assert.deepEqual(checkPermission(base(), { channel_id: CH, video_id: 'x' }), { ok: true, reasons: [] });
  const r = checkPermission(base({ evidence: [], download_edit_permitted: false }), { channel_id: CH, video_id: 'x' });
  assert.equal(r.ok, false);
  assert.equal(r.reasons.length, 2);
});
test('저장·조회·목록·증거', () => {
  const dir = tempRoot();
  assert.equal(getCreator(CH), null);
  assert.deepEqual(listCreators(), []);
  saveCreator(base({ evidence: [] }));
  const rel = addEvidence(CH, '허락 캡처.png', Buffer.from('x'));
  assert.equal(rel, 'evidence/허락_캡처.png');
  assert.ok(fs.existsSync(path.join(dir, 'creators', CH, rel)));
  assert.deepEqual(getCreator(CH).evidence, [rel]);
  addEvidence(CH, '허락 캡처.png', Buffer.from('y'));
  assert.equal(getCreator(CH).evidence.length, 1);
  assert.equal(listCreators().length, 1);
});
test('증거 파일명이 evidence 밖으로 못 나감', () => {
  const dir = tempRoot();
  saveCreator(base({ evidence: [] }));
  for (const n of ['../x.png', '..\\x.png', '..', '.', '']) {
    const rel = addEvidence(CH, n, Buffer.from('x'));
    const abs = path.resolve(dir, 'creators', CH, rel);
    assert.ok(abs.startsWith(path.join(dir, 'creators', CH, 'evidence') + path.sep), n);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'creators', CH, 'x.png')));
});
test('잘못된 채널 ID', () => {
  tempRoot();
  assert.throws(() => saveCreator(base({ channel_id: '../evil' })), /채널 ID/);
  assert.throws(() => getCreator('a/b'), /채널 ID/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempRoot } from './helpers.mjs';
import { saveCreator, getCreator, listCreators, checkPermission } from '../tools/creators.mjs';

const CH = 'UC' + 'a'.repeat(22);
const base = (o = {}) => ({
  channel_id: CH, channel_name: '채널', channel_url: 'https://youtube.com/channel/' + CH,
  permitted_at: '2026-11-25', scope: 'all', video_ids: [], download_edit_permitted: true,
  credit_text: '원작자: 채널', ...o,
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
test('증거 파일 기능 없음: evidence가 비어 있어도 다른 조건이 맞으면 통과', () => {
  assert.deepEqual(checkPermission(base({ evidence: [] }), { channel_id: CH, video_id: 'v1' }), { ok: true, reasons: [] });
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
  const r = checkPermission(base({ download_edit_permitted: false }), { channel_id: 'UC' + 'b'.repeat(22), video_id: 'x' });
  assert.equal(r.ok, false);
  assert.equal(r.reasons.length, 2);
});
test('저장·조회·목록 (evidence는 저장하지 않음)', () => {
  tempRoot();
  assert.equal(getCreator(CH), null);
  assert.deepEqual(listCreators(), []);
  const c = saveCreator(base({ evidence: ['evidence/a.png'] }));
  assert.ok(!('evidence' in c));
  assert.ok(!('evidence' in getCreator(CH)));
  assert.equal(listCreators().length, 1);
});
test('예전 creator.json(evidence 필드 있음)도 읽고 허락 확인에 쓴다', () => {
  const dir = tempRoot();
  const f = path.join(dir, 'creators', CH, 'creator.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(base({ evidence: ['evidence/old.png'] })));
  const c = getCreator(CH);
  assert.equal(c.channel_id, CH);
  assert.ok(!('evidence' in c), '읽을 때 evidence는 버림');
  assert.ok(!('evidence' in listCreators()[0]));
  assert.deepEqual(checkPermission(c, { channel_id: CH, video_id: 'v1' }), { ok: true, reasons: [] });
  assert.equal(listCreators().length, 1);
  assert.ok(!('evidence' in saveCreator(c)), '다시 저장하면 evidence는 빠짐');
});
test('addEvidence는 더 이상 없다', async () => {
  const m = await import('../tools/creators.mjs');
  assert.equal(m.addEvidence, undefined);
});
test('잘못된 채널 ID', () => {
  tempRoot();
  assert.throws(() => saveCreator(base({ channel_id: '../evil' })), /채널 ID/);
  assert.throws(() => getCreator('a/b'), /채널 ID/);
});

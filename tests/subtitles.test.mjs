import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, buildAss } from '../tools/subtitles.mjs';

const clip = { start: 0, end: 10 };
const lines = [
  { id: 'a1', text: '첫 해설', onscreen_text: '첫 해설', at: 1, gap: { start: 1, end: 3 }, required: false, mode: 'A', rewrite_count: 0 },
  { id: 'b1', text: '정지 해설', onscreen_text: '', at: 4, gap: { start: 4, end: 4.5 }, required: true, mode: 'B', rewrite_count: 0 },
];
const plan = {
  lines: [
    { id: 'a1', mode: 'A', freeze_sec: 0, status: 'fits' },
    { id: 'b1', mode: 'B', freeze_sec: 1.5, status: 'freeze' },
  ],
  needs_rewrite: [],
};
const durations = { a1: 1.2, b1: 1.8 };

test('buildTimeline: 4초 지점 B 1.5초 → total 11.5, map(5) = 6.5', () => {
  const t = buildTimeline(clip, plan, durations, lines);
  assert.equal(t.total, 11.5);
  assert.equal(t.map(5), 6.5);
  assert.equal(t.map(2), 2);
  assert.deepEqual(t.segments.map((s) => s.kind), ['play', 'freeze', 'play']);
  assert.deepEqual(t.segments[1], { kind: 'freeze', at_src: 4, sec: 1.5, out_start: 4 });
  // 해설 음성 위치: A는 map(at), B는 정지 시작
  assert.deepEqual(t.audio, [
    { id: 'a1', out_start: 1, dur: 1.2 },
    { id: 'b1', out_start: 4, dur: 1.8 },
  ]);
});

test('buildTimeline: 클립 시작이 0이 아니어도 클립 기준 시각을 쓴다', () => {
  const t = buildTimeline({ start: 20, end: 30 }, plan, durations, lines);
  assert.equal(t.total, 11.5);
  assert.equal(t.map(25), 6.5);
  assert.equal(t.segments[1].at_src, 24);
});

test('buildAss: 이스케이프, \\N, Comment 색', () => {
  const t = buildTimeline(clip, plan, durations, lines);
  const translation = { lines: [{ start: 0.5, end: 2, source_text: 'x', ko_text: 'a{b}\\c\nd' }, { start: 50, end: 52, source_text: 'y', ko_text: '클립 밖' }] };
  const ass = buildAss(translation, { clip, lines }, t);
  assert.ok(ass.includes('a\\{b\\}'));
  assert.ok(ass.includes('\\N'));
  assert.match(ass, /Style: Comment,[^\n]*&H004DD8FF/);
  assert.match(ass, /Style: Trans,[^\n]*&H00FFFFFF/);
  assert.ok(!ass.includes('클립 밖'));
  assert.match(ass, /Dialogue: 1,0:00:01\.00,0:00:02\.50,Comment,,0,0,0,,첫 해설/);
  assert.match(ass, /Dialogue: 1,0:00:04\.00,0:00:05\.80,Comment,,0,0,0,,정지 해설/);
  assert.match(ass, /Style: Trans,Malgun Gothic,64/);
  assert.match(buildAss(translation, { clip, lines }, t, { font: 'Noto Sans KR' }), /Style: Trans,Noto Sans KR,64/);
});

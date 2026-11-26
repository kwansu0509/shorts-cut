import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempRoot, makeTestVideo } from './helpers.mjs';

process.env.SHORTS_RENDER_PRESET = 'ultrafast'; // 테스트는 빠른 인코딩

let SRC, R, P, render, st;
before(async () => {
  SRC = await makeTestVideo(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shorts-src-')), 'v.mp4'), 40);
});

const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', f]).toString());
const wav = (f, sec) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=880:sample_rate=44100:duration=${sec}`, '-ac', '1', f]);

async function setup({ clipEnd, needsRewrite = [] }) {
  R = tempRoot();
  render = await import('../tools/render.mjs?' + Math.random());
  st = await import('../tools/status.mjs?' + Math.random());
  P = path.join(R, 'projects', 'p1');
  fs.mkdirSync(path.join(P, 'source'), { recursive: true });
  fs.copyFileSync(SRC, path.join(P, 'source', 'original.mp4'));
  st.initStatus('p1', { url: 'u', creatorId: 'c' });
  const w = (f, o) => fs.writeFileSync(path.join(P, f), JSON.stringify(o));
  w('01_source.json', { file: 'source/original.mp4' });
  w('03_translation.json', { lines: [
    { start: 0.5, end: 3, source_text: 'hello', ko_text: '안녕하세요' },
    { start: 6, end: 9, source_text: 'world', ko_text: '세상 {괄호}\n둘째 줄' },
  ] });
  w('05_commentary.json', { clip: { start: 0, end: clipEnd }, lines: [
    { id: 'a1', text: '첫 해설', onscreen_text: '첫 해설', at: 2, gap: { start: 2, end: 5 }, required: false, mode: 'A', rewrite_count: 0 },
    { id: 'b1', text: '정지 해설', onscreen_text: '정지!', at: 8, gap: { start: 8, end: 8.5 }, required: true, mode: 'B', rewrite_count: 0 },
  ] });
  fs.mkdirSync(path.join(P, '06_voice'), { recursive: true });
  wav(path.join(P, '06_voice', 'a1.wav'), 1.5);
  wav(path.join(P, '06_voice', 'b1.wav'), 2.0);
  w('06_voice/voice.json', { engine: 'mock', durations: { a1: 1.5, b1: 2.0 }, plan: {
    lines: [{ id: 'a1', mode: 'A', freeze_sec: 0, status: 'fits' }, { id: 'b1', mode: 'B', freeze_sec: 1.7, status: 'freeze' }],
    needs_rewrite: needsRewrite,
  } });
}

test('40초 클립 + A/B 해설 → 1080x1920 final.mp4, 길이 ≈ 40 + 정지', async () => {
  await setup({ clipEnd: 40 });
  const r = await render.renderProject('p1');
  const out = path.join(P, '07_render', 'final.mp4');
  assert.equal(r.file, out);
  assert.ok(fs.existsSync(out));
  assert.ok(fs.existsSync(path.join(P, '07_render', 'preview.jpg')));
  assert.ok(fs.existsSync(path.join(P, '07_render', 'subs.ass')));
  const info = probe(out);
  const v = info.streams.find((s) => s.codec_type === 'video');
  assert.equal(v.width, 1080);
  assert.equal(v.height, 1920);
  assert.ok(info.streams.some((s) => s.codec_type === 'audio'));
  assert.ok(Math.abs(Number(info.format.duration) - 41.7) <= 0.2, `길이 ${info.format.duration}`);
  assert.ok(Math.abs(r.duration - 41.7) <= 0.2);
  assert.equal(st.readStatus('p1').stages.render.state, 'done');
});

test('15초 클립 → render failed, note에 30~59초', async () => {
  await setup({ clipEnd: 15 });
  await assert.rejects(render.renderProject('p1'), /30~59초/);
  const s = st.readStatus('p1').stages.render;
  assert.equal(s.state, 'failed');
  assert.match(s.note, /30~59초/);
});

test('다시 쓰기가 남아 있으면 렌더하지 않고 failed', async () => {
  await setup({ clipEnd: 40, needsRewrite: ['a1'] });
  await assert.rejects(render.renderProject('p1'), /다시 쓰기가 필요한 해설이 남아 있음/);
  assert.equal(st.readStatus('p1').stages.render.state, 'failed');
  assert.ok(!fs.existsSync(path.join(P, '07_render', 'final.mp4')));
});

test('CLI --preset은 x264 프리셋 이름만 받는다 (다른 값은 ffmpeg에 넘기지 않음)', () => {
  const run = (p) => { try { return JSON.parse(execFileSync(process.execPath, ['tools/render.mjs', 'nope1', '--preset', p], { encoding: 'utf8', env: process.env })); } catch (e) { return JSON.parse(e.stdout.trim().split('\n').pop()); } };
  const r = run('fast & calc');
  assert.equal(r.ok, false);
  assert.match(r.error, /--preset은 .*중 하나/);
});

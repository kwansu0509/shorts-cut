import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { tempRoot } from './helpers.mjs';

let R, tts, st, P;
const commentary = {
  clip: { start: 0, end: 30 },
  lines: [
    { id: 'l1', text: '짧은 해설입니다', onscreen_text: '', at: 1, gap: { start: 1, end: 6 }, required: false, mode: 'A', rewrite_count: 0 },
    { id: 'l2', text: '이 문장은 훨씬 길어서 틈에 들어가지 않을 정도로 깁니다 정말로 아주 길어요', onscreen_text: '', at: 10, gap: { start: 10, end: 11 }, required: true, mode: 'A', rewrite_count: 0 },
  ],
};
beforeEach(async () => {
  R = tempRoot();
  tts = await import('../tools/tts.mjs?' + Math.random());
  st = await import('../tools/status.mjs?' + Math.random());
  P = path.join(R, 'projects', 'p1');
  fs.mkdirSync(P, { recursive: true });
  fs.writeFileSync(path.join(P, '05_commentary.json'), JSON.stringify(commentary));
  fs.mkdirSync(path.join(R, 'config'), { recursive: true });
  st.initStatus('p1', { url: 'u', creatorId: 'c' });
});
const writeCfg = (c) => fs.writeFileSync(path.join(R, 'config', 'tts.json'), JSON.stringify(c));

test('mock: 줄마다 wav, durations, plan 저장', async () => {
  writeCfg({ engine: 'mock' });
  const r = await tts.voiceProject('p1');
  for (const l of commentary.lines) {
    assert.ok(fs.existsSync(path.join(P, '06_voice', `${l.id}.wav`)));
    assert.ok(r.durations[l.id] > 0);
  }
  const v = JSON.parse(fs.readFileSync(path.join(P, '06_voice', 'voice.json'), 'utf8'));
  assert.equal(v.engine, 'mock');
  assert.deepEqual(Object.keys(v.durations).sort(), ['l1', 'l2']);
  assert.equal(v.plan.lines.length, 2);
  assert.equal(v.projected_sec, 30, '구간 30초 + 정지 0초');
  assert.equal(st.readStatus('p1').stages.voice.state, 'done');
});

test('http ECONNREFUSED: 한국어 메시지, 2초 이내, voice failed', async () => {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  await new Promise((r) => srv.close(r));
  writeCfg({ engine: 'http', timeout_sec: 2, http: { url: `http://127.0.0.1:${port}/tts` } });
  const t0 = Date.now();
  await assert.rejects(tts.voiceProject('p1'), { message: 'Qwen3 TTS 서버가 꺼져 있습니다 — 클래식 저장소의 start-qwen3.bat을 실행해 주세요' });
  assert.ok(Date.now() - t0 < 2500);
  const s = st.readStatus('p1').stages.voice;
  assert.equal(s.state, 'failed');
  assert.match(s.note, /start-qwen3\.bat/);
});

test('replanProject: 모드를 B로 바꾸면 freeze', async () => {
  writeCfg({ engine: 'mock' });
  const r = await tts.voiceProject('p1');
  assert.equal(r.plan.lines.find((l) => l.id === 'l1').freeze_sec, 0);
  const c = JSON.parse(JSON.stringify(commentary));
  c.lines[0].mode = 'B';
  fs.writeFileSync(path.join(P, '05_commentary.json'), JSON.stringify(c));
  const plan = tts.replanProject('p1');
  const l1 = plan.lines.find((l) => l.id === 'l1');
  assert.equal(l1.status, 'freeze');
  assert.ok(l1.freeze_sec > 0);
  const v = JSON.parse(fs.readFileSync(path.join(P, '06_voice', 'voice.json'), 'utf8'));
  assert.deepEqual(v.plan, plan);
  assert.deepEqual(v.durations, r.durations);
});

test('duration 누락 시 replan은 오류', async () => {
  writeCfg({ engine: 'mock' });
  await tts.voiceProject('p1');
  const vf = path.join(P, '06_voice', 'voice.json');
  const v = JSON.parse(fs.readFileSync(vf, 'utf8'));
  delete v.durations.l2;
  fs.writeFileSync(vf, JSON.stringify(v));
  assert.throws(() => tts.replanProject('p1'), /l2/);
});

test('config/tts.json이 없으면 어떤 예시를 복사할지 한국어로 안내', async () => {
  await assert.rejects(tts.voiceProject('p1'), /config\/tts\.json이 없습니다 — .*tts\.qwen3\.example\.json.*tts\.example\.json/);
});

test('정지 화면까지 더한 예상 길이가 59초를 넘으면 voice failed + 한국어 안내', async () => {
  writeCfg({ engine: 'mock' });
  const c = JSON.parse(JSON.stringify(commentary));
  c.clip = { start: 0, end: 58 };
  c.lines[1].mode = 'B'; // 긴 문장(약 6초)을 1초 틈에 정지 화면으로
  fs.writeFileSync(path.join(P, '05_commentary.json'), JSON.stringify(c));
  await assert.rejects(tts.voiceProject('p1'), /^Error: 예상 길이 \d+(\.\d)?초: 30~59초여야 합니다 — 해설을 줄이거나 다른 구간을 고르세요$/);
  const s = st.readStatus('p1').stages.voice;
  assert.equal(s.state, 'failed');
  assert.match(s.note, /^예상 길이/);
  const v = JSON.parse(fs.readFileSync(path.join(P, '06_voice', 'voice.json'), 'utf8'));
  assert.ok(v.projected_sec > 59);
  // 길이만 다시 계산하는 replan도 같은 검사
  assert.throws(() => tts.replanProject('p1'), /예상 길이/);
});

test('projectedSec: 구간 길이 + 정지 시간 합', () => {
  assert.equal(tts.projectedSec({ start: 10, end: 50 }, { lines: [{ freeze_sec: 1.2 }, { freeze_sec: 0 }, { freeze_sec: 0.3 }] }), 41.5);
});

test('02_transcript.json이 있으면 음성 만들기 전에 해설 자리를 검사 (말과 겹치면 voice failed)', async () => {
  writeCfg({ engine: 'mock' });
  // l1 틈 1~6초인데 2~4초에 말이 있다
  fs.writeFileSync(path.join(P, '02_transcript.json'), JSON.stringify({ engine: 'mock', speech: [{ start: 2, end: 4 }, { start: 12, end: 20 }] }));
  await assert.rejects(tts.voiceProject('p1'), /해설 위치 오류: 해설 l1: 틈\(1~6초\)이 말하는 구간과 겹칩니다/);
  assert.equal(st.readStatus('p1').stages.voice.state, 'failed');
  assert.ok(!fs.existsSync(path.join(P, '06_voice', 'l1.wav')), '음성을 만들기 전에 멈춤');
  // 말이 틈 밖에만 있으면 통과
  fs.writeFileSync(path.join(P, '02_transcript.json'), JSON.stringify({ engine: 'mock', speech: [{ start: 6, end: 10 }, { start: 11, end: 20 }] }));
  await tts.voiceProject('p1');
  assert.equal(st.readStatus('p1').stages.voice.state, 'done');
});

test('해설 줄 id가 경로를 벗어나면 합성하지 않음 (06_voice 밖에 파일 없음)', async () => {
  writeCfg({ engine: 'mock' });
  const bad = { ...commentary, lines: [{ ...commentary.lines[0], id: '../../x' }] };
  fs.writeFileSync(path.join(P, '05_commentary.json'), JSON.stringify(bad));
  await assert.rejects(tts.voiceProject('p1'), /해설 줄 id/);
  assert.ok(!fs.existsSync(path.join(R, 'projects', 'x.wav')));
  assert.ok(!fs.existsSync(path.join(P, '06_voice')) || fs.readdirSync(path.join(P, '06_voice')).length === 0);
  assert.equal(st.readStatus('p1').stages.voice.state, 'failed');
});

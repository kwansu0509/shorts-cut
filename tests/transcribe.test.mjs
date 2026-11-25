import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempRoot } from './helpers.mjs';
import { REPO_DIR, writeJsonAtomic, readJson } from '../tools/lib/paths.mjs';
import { initStatus, readStatus } from '../tools/status.mjs';
import { transcribeProject, mergeSpeech } from '../tools/transcribe.mjs';

function setup(whisper) {
  const root = tempRoot();
  const id = 'proj1';
  const dir = path.join(root, 'projects', id);
  initStatus(id, { url: 'x' });
  fs.mkdirSync(path.join(dir, 'source'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=d=2:s=160x90:r=10', '-f', 'lavfi', '-i', 'sine=d=2', '-shortest', '-pix_fmt', 'yuv420p', path.join(dir, 'source', 'original.mp4')]);
  writeJsonAtomic(path.join(dir, '01_source.json'), { file: 'source/original.mp4' });
  writeJsonAtomic(path.join(root, 'config', 'whisper.json'), whisper);
  return { root, id, dir };
}

test('mock 엔진: 02_transcript.json 생성과 speech 병합', async () => {
  const { id, dir } = setup({ engine: 'mock', model: 'medium' });
  const t = await transcribeProject(id);
  const saved = readJson(path.join(dir, '02_transcript.json'));
  assert.deepEqual(saved, t);
  assert.equal(saved.engine, 'mock', '어떤 엔진으로 만들었는지 기록');
  assert.ok(saved.segments.length > 0 && saved.language);
  assert.ok(Array.isArray(saved.speech) && saved.speech.length > 0);
  // 간격이 0.3초 미만이면 하나로, 이상이면 분리
  for (let i = 1; i < saved.speech.length; i++) assert.ok(saved.speech[i].start - saved.speech[i - 1].end >= 0.3);
  assert.equal(readStatus(id).stages.transcript.state, 'done');
});

test('mergeSpeech: 0.3초 경계와 단어 없는 세그먼트', () => {
  const segs = [
    { start: 0, end: 2, text: 'a', words: [{ start: 0, end: 1, word: 'a' }, { start: 1.2, end: 2, word: 'b' }] },
    { start: 2.5, end: 3, text: 'c', words: [{ start: 2.3, end: 3, word: 'c' }] }, // 2.0->2.3 = 0.3 → 분리
    { start: 5, end: 6, text: 'd', words: [] },
  ];
  assert.deepEqual(mergeSpeech(segs), [{ start: 0, end: 2 }, { start: 2.3, end: 3 }, { start: 5, end: 6 }]);
});

test('command 엔진: 없는 프로그램이면 Whisper 실행 실패', async () => {
  const { id } = setup({ engine: 'command', model: 'tiny', command: 'no-such-whisper-program-xyz --in {infile} --out {outfile}' });
  await assert.rejects(transcribeProject(id), /Whisper 실행 실패/);
  assert.equal(readStatus(id).stages.transcript.state, 'failed');
});

test('transcribe.py 문법 검사', () => {
  try { execFileSync('python3', ['-c', 'import sys;compile(open(sys.argv[1],encoding="utf-8").read(),sys.argv[1],"exec")', path.join(REPO_DIR, 'tools', 'transcribe.py')], { stdio: 'pipe' }); }
  catch (e) { if (e.code === 'ENOENT') return; throw e; }
});

test('config/whisper.json이 없으면 어떤 예시를 복사할지 한국어로 안내', async () => {
  const { id, root } = setup({ engine: 'mock' });
  fs.rmSync(path.join(root, 'config', 'whisper.json'));
  await assert.rejects(transcribeProject(id), /config\/whisper\.json이 없습니다 — config\/whisper\.example\.json/);
  assert.equal(readStatus(id).stages.transcript.state, 'failed');
});

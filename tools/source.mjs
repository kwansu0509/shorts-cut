import fs from 'node:fs';
import path from 'node:path';
import { root, projectDir, readJson, writeJsonAtomic, cliMain } from './lib/paths.mjs';
import { spawnProgram } from './lib/proc.mjs';
import { setStage, initStatus } from './status.mjs';
import { getCreator, checkPermission } from './creators.mjs';

const ID_RE = /^[\w-]{11}$/;

/** 유튜브 링크(watch?v= / youtu.be / shorts)에서 영상 ID 추출 */
export function parseVideoId(url) {
  let u;
  try { u = new URL(String(url).trim()); } catch { throw new Error('유튜브 영상 링크가 아닙니다'); }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtube.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const m = u.pathname.match(/^\/shorts\/([^/]+)/); if (m) id = m[1]; }
  } else if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  if (!id || !ID_RE.test(id)) throw new Error('유튜브 영상 링크가 아닙니다');
  return id;
}

/**
 * yt-dlp 프로그램: config/source.json의 "ytdlp" (파일이 없으면 'yt-dlp').
 * 명령줄 옵션으로는 받지 않는다 — 허용된 명령으로 아무 프로그램이나 실행하는 우회를 막기 위해.
 */
export function ytdlpCommand() {
  const f = path.join(root(), 'config', 'source.json');
  if (!fs.existsSync(f)) return 'yt-dlp';
  const v = readJson(f).ytdlp;
  return typeof v === 'string' && v.trim() ? v : 'yt-dlp';
}

/** ytdlp 값은 인자가 붙은 명령 문자열도 허용: 공백으로 단순 분리 (경로에 공백이 있으면 안 됨) */
function splitCmd(cmd) {
  const [bin, ...lead] = String(cmd).trim().split(/\s+/);
  return { bin, lead };
}

function run(ytdlp, args) {
  const { bin, lead } = splitCmd(ytdlp);
  return new Promise((resolve, reject) => {
    const p = spawnProgram(bin, [...lead, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => reject(new Error(`yt-dlp를 실행할 수 없습니다: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`yt-dlp 실패(${code}): ${err.trim().slice(-300)}`))));
  });
}

export async function fetchInfo(url, { ytdlp = ytdlpCommand() } = {}) {
  parseVideoId(url);
  const out = await run(ytdlp, ['-J', '--no-playlist', '--', url]);
  const j = JSON.parse(out);
  return {
    video_id: j.id,
    title: j.title,
    channel_id: j.channel_id,
    channel_name: j.channel ?? j.uploader ?? '',
    duration: j.duration,
  };
}

export async function prepareSource(id, url, { ytdlp = ytdlpCommand() } = {}) {
  parseVideoId(url); // 옵션 주입 방지: 유튜브 링크가 아니면 yt-dlp를 부르지 않는다
  const dir = projectDir(id);
  if (!fs.existsSync(path.join(dir, 'status.json'))) initStatus(id, { url });
  setStage(id, 'source', 'working');
  try {
    const info = await fetchInfo(url, { ytdlp });
    let creator = null;
    try { creator = getCreator(info.channel_id); } catch { creator = null; }
    const permission = checkPermission(creator, { channel_id: info.channel_id, video_id: info.video_id });
    if (!permission.ok) throw new Error(`허락 확인 실패: ${permission.reasons.join(', ')}`);
    await run(ytdlp, ['-f', 'bv*[height<=1080]+ba/b', '--merge-output-format', 'mp4', '-o', path.join(dir, 'source', 'original.mp4'), '--no-playlist', '--', url]);
    if (!fs.existsSync(path.join(dir, 'source', 'original.mp4'))) throw new Error('다운로드한 영상 파일이 없습니다');
    const source = { url, ...info, creator_id: info.channel_id, permission, file: 'source/original.mp4' };
    writeJsonAtomic(path.join(dir, '01_source.json'), source);
    setStage(id, 'source', 'done');
    return source;
  } catch (e) {
    const note = e.message.replace(/^허락 확인 실패: /, '');
    setStage(id, 'source', 'failed', note);
    throw e;
  }
}

cliMain(import.meta.url, async ({ pos, opts }) => {
  if ('ytdlp' in opts) throw new Error('--ytdlp 옵션은 쓸 수 없습니다 — yt-dlp 위치는 config/source.json의 "ytdlp"에 적습니다');
  const extra = Object.keys(opts);
  if (extra.length) throw new Error(`알 수 없는 옵션: --${extra.join(', --')}`);
  const [id, url] = pos;
  if (!id || !url) throw new Error('사용법: source.mjs <프로젝트ID> <유튜브링크>');
  return { source: await prepareSource(id, url) };
});

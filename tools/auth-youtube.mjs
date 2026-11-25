// 유튜브 업로드 권한을 한 번 받아 config/youtube-token.json에 저장한다
//   npm run auth:youtube                       → 주소를 브라우저로 열어 로그인(이 창은 닫지 말 것)
//   node tools/auth-youtube.mjs --url "<주소>"  → "사이트에 연결할 수 없음" 화면의 주소창 주소를 붙여 넣어 마무리
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { root, readJson, writeJsonAtomic, cliMain } from './lib/paths.mjs';

const PORT = 4311;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;

/** 주소창 주소(…/callback?code=…) 또는 코드 자체에서 인증 코드를 꺼낸다 */
export function extractCode(input) {
  const s = String(input ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (!s) throw new Error('붙여 넣은 주소가 비어 있습니다');
  if (/^https?:\/\//i.test(s)) {
    const u = new URL(s);
    const err = u.searchParams.get('error');
    if (err) throw new Error(`Google 로그인 거부: ${err}`);
    const code = u.searchParams.get('code');
    if (!code) throw new Error('주소에 code= 가 없습니다. 허용을 누른 뒤 나온 화면의 주소를 그대로 복사하세요');
    return code;
  }
  return decodeURIComponent(s);
}

function waitForCode() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, REDIRECT);
      if (u.pathname !== '/callback') { res.end(); return; }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('인증 완료. 이 창을 닫고 PowerShell 창을 확인하세요.');
      srv.close();
      try { resolve(extractCode(u.href)); } catch (e) { reject(e); }
    });
    srv.on('error', (e) => reject(e.code === 'EADDRINUSE'
      ? new Error(`${PORT}번 포트를 다른 프로그램이 쓰고 있습니다. 이전에 실행한 auth:youtube 창을 닫고 다시 실행하세요`)
      : e));
    srv.listen(PORT, '127.0.0.1');
  });
}

cliMain(import.meta.url, async ({ opts }) => {
  const { google } = await import('googleapis');
  const credFile = path.join(root(), 'config/youtube-credentials.json');
  if (!fs.existsSync(credFile)) throw new Error('config/youtube-credentials.json 이 없습니다 (Google Cloud 콘솔에서 "데스크톱 앱" OAuth 클라이언트 JSON을 내려받아 이 이름으로 저장)');
  const cred = readJson(credFile);
  const c = cred.installed ?? cred.web;
  const auth = new google.auth.OAuth2(c.client_id, c.client_secret, REDIRECT);
  let code;
  if (opts.url || opts.code) {
    code = extractCode(opts.url ?? opts.code);
  } else {
    const url = auth.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: ['https://www.googleapis.com/auth/youtube.upload'] });
    process.stderr.write(`\n아래 주소를 브라우저에서 열어 로그인하세요 (이 창은 끝날 때까지 닫지 마세요):\n\n${url}\n\n`
      + `허용 후 "사이트에 연결할 수 없음"이 뜨면, 그 화면의 주소창 주소를 복사해서\n`
      + `  node tools/auth-youtube.mjs --url "복사한주소"\n로 마무리할 수 있습니다.\n\n`);
    code = await waitForCode();
  }
  const { tokens } = await auth.getToken(code);
  writeJsonAtomic(path.join(root(), 'config/youtube-token.json'), tokens);
  return { saved: 'config/youtube-token.json' };
});

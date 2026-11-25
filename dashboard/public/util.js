// 대시보드 공용 함수 (브라우저와 node 양쪽에서 사용). 사용자·에이전트 글은 textContent로만 넣는다.

/** http(s) 주소만 링크로 허용 (javascript: 등 차단) */
export function safeUrl(u) {
  const s = String(u ?? '').trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

/** 요소 만들기: h('div', {class:'x', onclick}, '글', 자식…) — 글은 항상 textContent */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'disabled' || k === 'controls' || k === 'checked') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

/** 안전한 링크. 허용되지 않는 주소는 글자로만 표시 */
export function link(u, label) {
  const s = safeUrl(u);
  return s ? h('a', { href: s, target: '_blank', rel: 'noopener' }, label ?? s) : document.createTextNode(String(label ?? u ?? ''));
}

export const STATE_LABEL = {
  running: '작업 중', waiting_choice: '구간 선택 대기', awaiting_approval: '승인 대기',
  uploading: '업로드 중', uploaded: '업로드됨', upload_failed: '업로드 실패', failed: '실패',
};
export const stateLabel = (s) => STATE_LABEL[s] ?? String(s ?? '');

/** 초 → m:ss */
export const fmtSec = (n) => { const t = Math.max(0, Math.round(Number(n) || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

/** 허락일·영상 ID 목록 같은 입력 정리 */
export const splitIds = (s) => String(s ?? '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

export const encPath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

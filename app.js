/* ■ Syringe ■ */
/* =====================================================================
   AI 캐릭터 메신저 · 앱 본체
   - 서버 주소와 토큰을 여기 적어두면 설정 화면에서 입력하지 않아도 됩니다.
   ===================================================================== */
const PRESET = {
  server: '',   // 예: 'https://syringe-chat.내이름.workers.dev'
  token: ''     // Worker에 등록한 APP_TOKEN과 같은 값
};

const DEFAULT_SETTINGS = {
  name: '캐릭터',
  notifyName: '',
  avatar: '',
  profile: '',
  tone: '',
  examples: '',
  me: '',
  extra: '',
  away: '갑자기 일이 생겨서 다시 연락할게!',
  split: true,
  proactive: true,
  proactiveFreq: '하루 2~3회',
  callFreq: '가끔',
  theme: 'imessage',
  wall: '기본',
  halftone: true,
  accent: '#2EA3E0',
  decoNpc: '', decoPc: '', decoNpcR: 1, decoPcR: 1, decoSize: '보통',  // 말풍선 장식 PNG (카카오톡 테마)
  memory: '', memSince: 0, memAt: 0,                                 // 장기 기억 (오래된 대화 요약)
  bilingual: false, lang: '영어',                                    // 외국어 캐릭터: 원문 + 한국어 번역
  emoOn: false, emoFreq: '가끔', emoSame: true, emoMe: {}, emoChar: {}, emoKeys: []   // 이모티콘 (방마다, 그림은 assets로)
};
const EMO_KEYS = ['기쁨', '슬픔', '화남', '사랑', '당황', '놀람', '졸림', '머쓱'];
const REACTS = [['heart', '하트'], ['like', '좋아요'], ['ha', 'ㅋㅋ'], ['wow', '!!'], ['q', '?'], ['sad', '슬픔']];
const UNSEND_MS = 4000;   // 보냈다가 취소: 이만큼 지나면 '메시지 전송 취소'로 바뀜
const LANGS = ['영어', '일본어', '중국어'];
const SWATCHES = ['#2EA3E0', '#1677BA', '#FF8FAB', '#8E7CFF', '#2E2C29'];
const APP_KEYS = ['theme', 'halftone'];          // 모든 방 공통 설정 (배경은 방마다 따로)
const BIG_KEYS = ['avatar', 'decoNpc', 'decoPc', 'emoMe', 'emoChar'];        // 이미지: 설정 동기화 대신 assets로 주고받음
const DECO_W = { '작게': 26, '보통': 34, '크게': 44 };
const MAX_CHARS = 3;
const CHAR_COLORS = ['#2EA3E0', '#8E7CFF', '#FF8FAB', '#1677BA', '#2E2C29'];
const WALLS = ['기본', '도트', '스카이', '하프톤 스카이', '별 하프톤'];

// ------------------------------------------------------------------ state
const $ = (s) => document.querySelector(s);
const state = {
  settings: null,
  config: Object.assign({ server: PRESET.server, token: PRESET.token, userId: '' }, readLS('cc.config', {})),
  messages: [],
  typing: false,
  pendingImage: null,
  replyTimer: null,
  replying: false,
  draft: null,
  wallImages: {},   // 방마다 배경 사진 { cid: dataURL }
  profiles: readLS('cc.profiles', {})   // 캐릭터가 스스로 바꾸는 상태메시지·배경사진 { cid: { status, bg, at } }
};
function newCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(12));
  const c = Array.from(r, (b) => abc[b % abc.length]).join('');
  return c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8);
}
if (!state.config.userId) {
  state.config.userId = newCode();
  state.config.migrated = true; // 새 기기는 올릴 옛 기록이 없습니다
  writeLS('cc.config', state.config);
}

// ------------------------------------------------------------------ 캐릭터 (최대 3명, 방마다 하나)
function pick(o, keys) { const r = {}; keys.forEach((k) => { if (o && k in o) r[k] = o[k]; }); return r; }
function omit(o, keys) { const r = Object.assign({}, o); keys.forEach((k) => delete r[k]); return r; }
function charById(id) { return state.chars.find((c) => c.id === id); }
function viewOf(id) { return Object.assign({}, DEFAULT_SETTINGS, state.app, charById(id) || {}); }
function refreshView() { state.settings = viewOf(state.cur); }
function saveChars() { writeLS('cc.chars', state.chars); writeLS('cc.app', state.app); writeLS('cc.cur', state.cur); }
function roomOf(id) { return state.rooms[id] || (state.rooms[id] = []); }
function allMessages() { return Object.values(state.rooms).flat(); }
function unreadOf(id) { return roomOf(id).filter((m) => m.seen === false).length; }
function unreadOthers() { return state.chars.reduce((n, c) => n + (c.id === state.cur ? 0 : unreadOf(c.id)), 0); }
(function loadChars() {
  let chars = readLS('cc.chars', null), app = readLS('cc.app', null);
  if (!Array.isArray(chars) || !chars.length) {
    // 예전 버전(캐릭터 한 명)에서 옮겨 옴
    const old = Object.assign({}, DEFAULT_SETTINGS, readLS('cc.settings', {}));
    chars = [Object.assign(omit(old, APP_KEYS), { id: 'c1' })];
    app = pick(old, APP_KEYS);
  }
  state.chars = chars;
  // 예전엔 배경이 모든 방 공통이었음 → 각 방으로 옮김
  chars.forEach((c) => { if (!c.wall) c.wall = (app && app.wall) || DEFAULT_SETTINGS.wall; });
  state.app = Object.assign(pick(DEFAULT_SETTINGS, APP_KEYS), pick(app || {}, APP_KEYS));
  state.cur = readLS('cc.cur', chars[0].id);
  if (!charById(state.cur)) state.cur = chars[0].id;
  state.rooms = {};
  chars.forEach((c) => { state.rooms[c.id] = []; });
  state.messages = state.rooms[state.cur];
  state.view = 'room';
  saveChars();
  refreshView();
})();

// ------------------------------------------------------------------ storage
function readLS(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }
function writeLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('저장 공간이 부족합니다.'); } }

let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('cc', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('messages', { keyPath: 'id' });
      r.result.createObjectStore('blobs', { keyPath: 'k' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
const putMsg = (m) => tx('messages', 'readwrite', (s) => s.put(m));
const allMsgs = () => tx('messages', 'readonly', (s) => s.getAll());
const clearMsgs = () => tx('messages', 'readwrite', (s) => s.clear());
const delMsgs = (ids) => tx('messages', 'readwrite', (s) => { ids.forEach((id) => s.delete(id)); });
const putBlob = (k, v) => tx('blobs', 'readwrite', (s) => s.put({ k, v }));
const getBlob = async (k) => { const r = await tx('blobs', 'readonly', (s) => s.get(k)); return r ? r.v : null; };

// ------------------------------------------------------------------ helpers
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function toast(t, ms = 2600) {
  const el = $('#toast'); el.textContent = t; el.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { el.hidden = true; }, ms);
}
function hhmm(ts) {
  const d = new Date(ts); const h = d.getHours();
  return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function dayKey(ts) { const d = new Date(ts); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
function dayLabelKakao(ts) { const d = new Date(ts); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${DAYS[d.getDay()]}요일`; }
function dayLabelIM(ts) {
  const d = new Date(ts), now = new Date();
  if (dayKey(ts) === dayKey(now)) return '오늘';
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (dayKey(ts) === dayKey(y)) return '어제';
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]})`;
}
function isStandalone() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }

// color
function hexRgb(hex) { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function tint(rgb, k) { return 'rgb(' + rgb.map((c) => Math.round(c + (255 - c) * k)).join(',') + ')'; }
function shade(rgb, k) { return 'rgb(' + rgb.map((c) => Math.round(c * k)).join(',') + ')'; }
function lum(rgb) {
  const c = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

// image
function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이미지를 열 수 없습니다.')); };
    img.src = url;
  });
}
async function resizeImage(file, max, quality = 0.82, square = false) {
  const img = await loadImage(file);
  let w = img.naturalWidth, h = img.naturalHeight, sx = 0, sy = 0, sw = w, sh = h;
  if (square) { const m = Math.min(w, h); sx = (w - m) / 2; sy = (h - m) / 2; sw = sh = m; w = h = Math.min(m, max); }
  else { const r = Math.min(1, max / Math.max(w, h)); w = Math.round(w * r); h = Math.round(h * r); }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return c.toDataURL('image/jpeg', quality);
}

// ------------------------------------------------------------------ theme
function applyTheme(s = state.settings) {
  const body = document.body;
  body.classList.toggle('theme-imessage', s.theme !== 'kakao');
  body.classList.toggle('theme-kakao', s.theme === 'kakao');
  const rgb = hexRgb(s.accent || '#2EA3E0');
  const L = lum(rgb);
  const st = document.documentElement.style;
  st.setProperty('--accent', s.accent);
  st.setProperty('--accent-rgb', rgb.join(','));
  st.setProperty('--accent-light', tint(rgb, 0.2));
  st.setProperty('--accent-dark', shade(rgb, 0.87));
  st.setProperty('--on-accent', L > 0.4 ? '#1C1C1E' : '#FFFFFF');
  st.setProperty('--accent-ink', L > 0.4 ? '#1C1C1E' : s.accent);
  st.setProperty('--accent-text', shade(rgb, 0.72));
  const ht = s.theme === 'kakao' && s.halftone;
  st.setProperty('--pc-dots', ht ? 'radial-gradient(rgba(255,255,255,.13) .8px,transparent 1.2px) 0 0/5px 5px' : 'none');
  st.setProperty('--npc-dots', ht ? `radial-gradient(rgba(${rgb.join(',')},.07) .8px,transparent 1.2px) 0 0/5px 5px` : 'none');
  document.querySelector('meta[name=theme-color]').setAttribute('content', '#FFFFFF');
  paintWall($('#wall'), s, state.wallImages[s.id || state.cur]);
  const emoOn = !!s.emoOn;
  body.classList.toggle('emo-on', emoOn);
  const eb = $('#btn-emo'); if (eb) eb.disabled = !emoOn;
  if (!emoOn) closeEmoPanel();
}

function wallCss(name, rgb) {
  switch (name) {
    case '도트': return 'radial-gradient(#C9D3DE 1px, transparent 1.3px) 0 0/14px 14px, #EEF2F6';
    case '스카이': return `linear-gradient(180deg,${tint(rgb, 0.8)} 0%,${tint(rgb, 0.93)} 55%,#FFFFFF 100%)`;
    case '하프톤 스카이':
      return 'radial-gradient(rgba(255,255,255,.55) 2.9px, rgba(255,255,255,0) 3.5px) 0 0/14px 14px, ' +
        'radial-gradient(rgba(255,255,255,.55) 2.9px, rgba(255,255,255,0) 3.5px) 7px 7px/14px 14px, ' +
        `radial-gradient(ellipse 78% 62% at 50% 48%,${tint(rgb, 0.5)} 0%,${tint(rgb, 0.7)} 40%,${tint(rgb, 0.9)} 68%,#FFFFFF 88%)`;
    case '별 하프톤': return 'linear-gradient(180deg,#F7F8FA,#EEF0F3)';
    default: return 'linear-gradient(180deg,#F7F9FC 0%,#EEF2F7 100%)';
  }
}

function paintWall(el, s, customImg) {
  el.innerHTML = '';
  el.style.background = '';
  if (s.theme !== 'kakao') { el.style.background = '#FFFFFF'; return; }
  const rgb = hexRgb(s.accent);
  if (s.wall === 'custom' && customImg) {
    el.style.background = `url("${customImg}") center/cover no-repeat`;
    return;
  }
  el.style.background = wallCss(s.wall, rgb);
  if (s.wall === '하프톤 스카이') el.innerHTML = skySvg();
  if (s.wall === '별 하프톤') el.innerHTML = starsSvg(rgb, s.accent);
}

const SPARK = 'M12 0C13 8 16 11 24 12 16 13 13 16 12 24 11 16 8 13 0 12 8 11 11 8 12 0Z';
const STAR5 = 'M50 4 62 38 98 38 69 59 80 94 50 73 20 94 31 59 2 38 38 38Z';
function skySvg() {
  const sp = (x, y, k) => `<path transform="translate(${x} ${y}) scale(${k})" d="${SPARK}"/>`;
  const st = (x, y, k) => `<path transform="translate(${x} ${y}) scale(${k})" d="${STAR5}" stroke="#fff" stroke-width="14" stroke-linejoin="round"/>`;
  return `<svg viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice"><g fill="#fff" opacity=".95">${sp(262, 92, .7)}${sp(44, 200, .55)}${sp(306, 214, 1.15)}${sp(28, 460, 1.25)}${sp(312, 568, .55)}${st(60, 402, .17)}${st(270, 596, .2)}</g></svg>`;
}
function starPts(cx, cy, R, rr, n, rot) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const rad = i % 2 === 0 ? R : rr;
    const a = (Math.PI * i) / n - Math.PI / 2 + (rot * Math.PI) / 180;
    pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
  }
  return pts;
}
function inside(x, y, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function scanDots(shapes) {
  let out = '';
  const step = 6.5;
  for (let y = step / 2; y < 844; y += step) {
    for (let x = step / 2; x < 390; x += step) {
      for (const sh of shapes) {
        if (inside(x, y, sh.pts)) {
          const t = Math.min(1, Math.hypot(x - sh.cx, y - sh.cy) / sh.R);
          out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.max(0.8, sh.max * (1 - 0.6 * t)).toFixed(2)}" fill="${sh.f}"/>`;
          break;
        }
      }
    }
  }
  return out;
}
const ptsStr = (pts) => pts.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');
function starsSvg(rgb, accent) {
  const a = rgb.join(',');
  const big = scanDots([
    { pts: starPts(296, 168, 138, 36, 4, 12), cx: 296, cy: 168, R: 138, max: 2.3, f: `rgba(${a},0.42)` },
    { pts: starPts(58, 452, 128, 74, 8, 8), cx: 58, cy: 452, R: 128, max: 2.3, f: 'rgba(126,136,150,0.38)' },
    { pts: starPts(262, 712, 104, 44, 5, -10), cx: 262, cy: 712, R: 104, max: 2.3, f: 'rgba(126,136,150,0.32)' }
  ]);
  const oct = scanDots([
    { pts: starPts(148, 150, 42, 24, 8, 0), cx: 148, cy: 150, R: 42, max: 2.4, f: 'rgba(126,136,150,0.6)' },
    { pts: starPts(44, 610, 34, 19, 8, 10), cx: 44, cy: 610, R: 34, max: 2.2, f: `rgba(${a},0.6)` }
  ]);
  const sp = (x, y, k) => `<path transform="translate(${x} ${y}) scale(${k})" d="${SPARK}"/>`;
  return `<svg viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice">
<defs><filter id="oct-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.3"/></filter>
<filter id="oct-haze" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter></defs>
${big}
<g filter="url(#oct-haze)" opacity=".45"><polygon points="${ptsStr(starPts(148, 150, 42, 24, 8, 0))}" fill="#A3ADBB"/><polygon points="${ptsStr(starPts(44, 610, 34, 19, 8, 10))}" fill="${accent}"/></g>
<g filter="url(#oct-soft)">${oct}</g>
<polygon points="${ptsStr(starPts(340, 528, 24, 7, 4, 0))}" fill="#C6CFDA"/>
<path transform="translate(290 420) rotate(10) scale(0.36)" d="${STAR5}" fill="#B9C3CF" stroke="#fff" stroke-width="12" stroke-linejoin="round"/>
<g fill="#8A94A8">${sp(40, 170, .8)}${sp(336, 330, .6)}${sp(150, 790, .7)}</g></svg>`;
}

// ------------------------------------------------------------------ render
function avatarHtml(cls = '') {
  const s = state.settings;
  const style = s.avatar ? ` style="background-image:url('${s.avatar}')"` : '';
  return `<div class="avatar ${cls}"${style}>${s.avatar ? '' : esc((s.name || '?').slice(0, 1))}</div>`;
}

function renderTop() {
  const s = state.settings;
  const chev = '<svg width="6" height="10" viewBox="0 0 6 10" fill="none" stroke="#8E8E93" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m1 1 4 4-4 4"/></svg>';
  const n = unreadOthers();
  const back = (w, h, sw) => `<button type="button" class="icon-btn back-btn" id="btn-rooms" aria-label="대화 목록${n ? ', 안 읽은 메시지 ' + n + '개' : ''}"><svg width="${w}" height="${h}" viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2 2 10l8 8"/></svg>${n ? `<span class="back-n">${n > 99 ? '99+' : n}</span>` : ''}</button>`;
  const info = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.5v.01"/></svg>';
  const menu = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  const glass = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.8-4.8"/></svg>';
  let html;
  if (s.theme === 'kakao') {
    html = `<div class="top-in">${back(10, 18, 2.3)}
      <button type="button" class="who" data-open-profile aria-label="${esc(s.name)} 프로필"><span class="nm">${esc(s.name)}</span></button>
      <button type="button" class="icon-btn" id="btn-search" aria-label="대화 검색">${glass}</button>
      <button type="button" class="icon-btn" data-open-settings aria-label="설정">${menu}</button></div>`;
  } else {
    html = `<div class="top-in">${back(12, 20, 2.4)}
      <button type="button" class="who" data-open-profile aria-label="${esc(s.name)} 프로필">${avatarHtml()}<span class="nm">${esc(s.name)}${chev}</span></button>
      <button type="button" class="icon-btn" data-open-settings aria-label="설정">${info}</button></div>`;
  }
  if (state.search !== null && s.theme === 'kakao') {
    const n = state.searchHits.length;
    html += `<div class="search-bar">
      <label for="search-input" class="sr">대화 검색</label>
      <input id="search-input" type="search" placeholder="대화 내용 검색" value="${esc(state.search)}" autocomplete="off" enterkeyhint="search">
      <span class="search-count">${state.search ? (n ? (state.searchPos + 1) + '/' + n : '0건') : ''}</span>
      <button type="button" class="icon-btn sm" id="search-up" aria-label="이전 결과"${n ? '' : ' disabled'}><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 9 4-4 4 4"/></svg></button>
      <button type="button" class="icon-btn sm" id="search-down" aria-label="다음 결과"${n ? '' : ' disabled'}><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 5 4 4 4-4"/></svg></button>
      <button type="button" class="link-btn" id="search-close">닫기</button>
    </div>`;
  }
  $('#top').innerHTML = html;
}

// ------------------------------------------------------------------ search (카카오톡 테마)
state.search = null; state.searchHits = []; state.searchPos = 0;
function runSearch(q) {
  state.search = q;
  const t = q.trim().toLowerCase();
  state.searchHits = t ? state.messages.filter((m) => m.text && !m.emo && m.fx !== 'secret' && !isUnsent(m) && m.text.toLowerCase().includes(t)).map((m) => m.id) : [];
  state.searchPos = state.searchHits.length - 1; // 가장 최근 결과부터
  renderList();
  updateSearchUi();
  jumpToHit();
}
function updateSearchUi() {
  const n = state.searchHits.length;
  const c = document.querySelector('.search-count');
  if (c) c.textContent = state.search && state.search.trim() ? (n ? (state.searchPos + 1) + '/' + n : '0건') : '';
  ['#search-up', '#search-down'].forEach((sel) => { const b = document.querySelector(sel); if (b) b.disabled = !n; });
}
function jumpToHit() {
  document.querySelectorAll('.bubble.hit-now').forEach((el) => el.classList.remove('hit-now'));
  const id = state.searchHits[state.searchPos];
  if (!id) return;
  const el = document.querySelector(`[data-id="${id}"] .bubble`);
  if (el) { el.classList.add('hit-now'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}
document.addEventListener('click', (e) => {
  if (e.target.closest('#btn-search')) {
    state.search = state.search === null ? '' : null;
    state.searchHits = [];
    renderTop(); renderList();
    const inp = $('#search-input'); if (inp) inp.focus();
  } else if (e.target.closest('#search-close')) {
    state.search = null; state.searchHits = []; renderTop(); renderList();
  } else if (e.target.closest('#search-up') && state.searchHits.length) {
    state.searchPos = (state.searchPos - 1 + state.searchHits.length) % state.searchHits.length; updateSearchUi(); jumpToHit();
  } else if (e.target.closest('#search-down') && state.searchHits.length) {
    state.searchPos = (state.searchPos + 1) % state.searchHits.length; updateSearchUi(); jumpToHit();
  }
});
document.addEventListener('input', (e) => { if (e.target.id === 'search-input') runSearch(e.target.value); });
document.addEventListener('keydown', (e) => {
  if (e.target.id === 'search-input' && e.key === 'Enter' && !e.isComposing && state.searchHits.length) {
    e.preventDefault(); state.searchPos = (state.searchPos - 1 + state.searchHits.length) % state.searchHits.length; updateSearchUi(); jumpToHit();
  }
});

const PHONE = '<path d="M5.5 3.5H8l1.4 4-2 1.4a12 12 0 0 0 5.7 5.7l1.4-2 4 1.4V18.5A2 2 0 0 1 16.5 20.5 15.5 15.5 0 0 1 3.5 7.5 2 2 0 0 1 5.5 3.5Z"/>';
function fmtDur(sec) { sec = sec | 0; return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
function callChip(m, kakao) {
  const bad = m.call !== 'done';
  const icon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PHONE}${bad ? '<path d="m15 3 5 5M20 3l-5 5"/>' : ''}</svg>`;
  const label = m.call === 'missed' ? '부재중' : m.call === 'declined' ? '거절' : '통화 ' + fmtDur(m.dur);
  if (kakao) {
    return `<div class="bubble call-b${bad ? ' bad' : ''}"><span class="ci">${icon}</span><span class="ct"><b>${bad ? label : '음성 통화'}</b><small>${bad ? '음성 통화' : fmtDur(m.dur)}</small></span></div>`;
  }
  return `<div class="call-chip${bad ? ' bad' : ''}"><span class="ci">${icon}</span>${label}</div>`;
}

// 말풍선 장식 PNG (카카오톡 테마): 이어 보낸 말풍선 중 첫 번째에 붙음 (캐릭터: 왼쪽 위, 나: 오른쪽 위)
function decoFor(dir) {
  const s = state.settings;
  const src = dir === 'in' ? s.decoNpc : s.decoPc;
  if (!src) return null;
  const w = DECO_W[s.decoSize] || 34;
  const r = Math.min(2, Math.max(0.3, (dir === 'in' ? s.decoNpcR : s.decoPcR) || 1));
  return { src, w, h: Math.round(w * r) };
}
const EYE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
const UNDO = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const HEART = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.2 0 3.6 1.2 5.3 3 1.7-1.8 3.1-3 5.3-3 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21Z"/></svg>';
const LIKE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v11H3V10h4Zm0 0 4-8c1.7 0 3 1.3 3 3v4h5.3a2 2 0 0 1 2 2.3l-1.3 8A2 2 0 0 1 18 21H7"/></svg>';
const SAD = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 16c.9-1.1 2.1-1.6 3.5-1.6s2.6.5 3.5 1.6M9 9.5v.5M15 9.5v.5"/></svg>';
function reactIcon(k) { return k === 'heart' ? HEART : k === 'like' ? LIKE : k === 'sad' ? SAD : k === 'ha' ? 'ㅋㅋ' : k === 'wow' ? '!!' : k === 'q' ? '?' : ''; }
// 말풍선에 붙는 반응: 캐릭터 말풍선에는 내 반응, 내 말풍선에는 캐릭터 반응
function reactChip(m) {
  const k = m.role === 'user' ? m.charReact : m.myReact;
  if (!k || !reactIcon(k)) return '';
  const who = m.role === 'user' ? '캐릭터 반응' : '내 반응';
  return `<i class="b-react r-${k}" aria-label="${who}: ${(REACTS.find((r) => r[0] === k) || [])[1] || ''}">${reactIcon(k)}</i>`;
}
// 별표 지문: *만나고 귀가했다* → 화면에는 안 보이고 캐릭터에게만 상황으로 전달 (m.act)
const ACT_RE = /\*([^*\n]+)\*/g;
function splitAct(t) {
  const acts = [];
  const text = String(t || '').replace(ACT_RE, (_, x) => { if (x.trim()) acts.push(x.trim()); return ' '; }).replace(/[ \t]{2,}/g, ' ').replace(/ *\n */g, '\n').trim();
  return { text, act: acts.join(' / ') };
}
function isNarr(m) { return !!(m && m.act && !m.text && !m.emo && !m.image && !m.call); }
function isUnsent(m) { return m.fx === 'unsend' && Date.now() - m.ts > UNSEND_MS; }
// 이모티콘 그림: 내 것은 내 세트, 캐릭터 것은 (같은 세트면 내 세트) 캐릭터 세트
function emoSrc(m, s = state.settings) {
  const mine = s.emoMe || {}, ch = s.emoSame !== false ? mine : (s.emoChar || {});
  return (m.role === 'user' ? mine : ch)[m.emo] || '';
}
function textBubble(m, hit, deco) {
  if (m.emo) {
    const src = emoSrc(m);
    return src ? `<div class="emo-msg"><img src="${src}" alt="이모티콘: ${esc(m.emo)}" draggable="false">${reactChip(m)}</div>`
      : `<div class="bubble emo-missing${hit}">(이모티콘: ${esc(m.emo)})${reactChip(m)}</div>`;
  }
  if (isUnsent(m)) {
    const peek = m._peek ? `<span class="u-peek"><b>취소된 내용</b><s>${esc(m.text)}</s>${m.tr ? `<s class="u-tr">${esc(m.tr)}</s>` : ''}</span>` : '';
    return `<div class="bubble b-unsent${m._peek ? ' peek' : ''}" data-unsent role="button" tabindex="0" aria-label="전송 취소된 메시지${m._peek ? '' : ', 눌러서 내용 보기'}"><span class="u-row">${UNDO}메시지 전송 취소</span>${peek}${reactChip(m)}</div>`;
  }
  let body = m.tr ? `<span class="b-org">${esc(m.text)}</span><span class="b-tr">${esc(m.tr)}</span>` : esc(m.text);
  if (m.fx === 'secret') body = `<span class="b-secret${m._open ? ' open' : ''}" data-secret role="button" tabindex="0" aria-label="${m._open ? '가리기' : '가려진 메시지 보기'}"><span class="b-hide">${body}</span><span class="b-eye">${EYE}눌러서 보기</span></span>`;
  const tc = (m.tr ? ' has-tr' : '') + (m.fx === 'loud' ? ' fx-loud' : '') + (m.fx === 'secret' ? ' fx-secret' : '');
  if (!deco || !m.text) return `<div class="bubble${tc}${hit}">${body}${reactChip(m)}</div>`;
  return `<div class="bubble has-deco${tc}${hit}" style="--dw:${deco.w}px"><span>${body}</span>${reactChip(m)}<img class="b-deco" src="${deco.src}" alt="" aria-hidden="true" draggable="false"></div>`;
}
// 장식이 위로 튀어나온 만큼 자리 벌림 (말풍선에 30%쯤 걸침)
function decoGap(m, dir, first) {
  if (!first || !m.text || m.emo || m.call || m.image || state.settings.theme !== 'kakao') return '';
  const d = decoFor(dir);
  if (!d) return '';
  const rise = Math.round(d.h - d.w * 0.3);
  // 캐릭터: 이름은 그대로, 말풍선을 장식 높이만큼 이름 아래로 내림
  return dir === 'in'
    ? ` style="padding-top:${20 + Math.max(0, rise)}px"`
    : ` style="margin-top:${Math.max(12, rise + 2)}px"`;
}

function sameGroup(a, b) { return a && b && a.role === b.role && Math.abs(b.ts - a.ts) < 2 * 60e3 && dayKey(a.ts) === dayKey(b.ts); }

function renderList(forceBottom) {
  const list = $('#list');
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  const s = state.settings, kakao = s.theme === 'kakao';
  const ms = state.messages.filter((m) => !isNarr(m));   // 지문만 있는 메시지는 화면에 안 그림
  let html = '';
  let lastOutIdx = -1;
  ms.forEach((m, i) => { if (m.role === 'user') lastOutIdx = i; });
  // 내 말풍선 장식: 장식이 붙은 묶음은 말풍선 전부를 같은 만큼 왼쪽으로 밀어 오른쪽 끝을 맞춤
  const pcDeco = kakao ? decoFor('out') : null;
  if (pcDeco) list.style.setProperty('--dw-pc', pcDeco.w + 'px');
  // 캐릭터 말풍선 장식: 왼쪽으로 튀어나온 만큼 그 묶음 말풍선을 오른쪽으로 밈
  const npcD = kakao ? decoFor('in') : null;
  if (npcD) list.style.setProperty('--dw-npc', npcD.w + 'px');
  let shiftGroup = false, shiftIn = false;
  ms.forEach((m, i) => {
    const prev = ms[i - 1], next = ms[i + 1];
    if (!prev || dayKey(prev.ts) !== dayKey(m.ts) || (!kakao && m.ts - prev.ts > 60 * 60e3)) {
      html += kakao ? `<div class="stamp">${dayLabelKakao(m.ts)}</div>`
        : `<div class="stamp"><b>${dayLabelIM(m.ts)}</b> ${hhmm(m.ts)}</div>`;
    }
    const first = !sameGroup(prev, m), last = !sameGroup(m, next);
    const dir = m.role === 'user' ? 'out' : 'in';
    if (first) shiftGroup = !!(pcDeco && dir === 'out' && m.text && !m.call && !m.image);
    if (first) shiftIn = !!(npcD && dir === 'in' && m.text && !m.call && !m.image);
    const npcDeco = kakao && first && dir === 'in' && m.text && !m.call && !m.image && decoFor('in');
    const cls = `msg ${dir}${first ? ' first gap' : ''}${last ? ' last' : ''}${m.failed ? ' failed' : ''}${(dir === 'out' ? m.charReact : m.myReact) ? ' has-react' : ''}${m.emo ? ' is-emo' : ''}${shiftGroup && dir === 'out' ? ' deco-shift' : ''}${npcDeco ? ' deco-in' : ''}${shiftIn && dir === 'in' ? ' deco-shift-in' : ''}`;
    const failTag = m.failed ? '<span class="failed-tag">전송 실패</span>' : '';
    const hit = state.searchHits.includes(m.id) ? ' hit' : '';
    const bubble = m.call ? callChip(m, kakao)
      : m.image
      ? `<div class="bubble photo"><img src="${m.image}" alt="보낸 사진"></div>`
      : (m.img && !m.text) ? '<div class="bubble photo-missing"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/></svg>다른 기기에서 보낸 사진</div>'
      : textBubble(m, hit, kakao && first && !m.emo ? decoFor(dir) : null);
    if (kakao) {
      if (dir === 'in') {
        html += `<div class="${cls}" data-id="${m.id}"${decoGap(m, dir, first)}>${first ? avatarHtml() + `<span class="nm">${esc(s.name)}</span>` : ''}${bubble}${last ? `<div class="meta">${hhmm(m.ts)}</div>` : ''}</div>`;
      } else {
        const meta = (m.failed ? failTag : (m.read ? '' : '<span class="unread">1</span>')) + (last ? `<span>${hhmm(m.ts)}</span>` : '');
        html += `<div class="${cls}" data-id="${m.id}"${decoGap(m, dir, first)}><div class="meta">${meta}</div>${bubble}</div>`;
      }
    } else {
      html += `<div class="${cls}" data-id="${m.id}">${bubble}${failTag}</div>`;
      if (i === lastOutIdx && m.read && !m.failed) html += `<div class="receipt"><b>읽음</b> ${hhmm(m.readAt || m.ts)}</div>`;
    }
  });
  if (state.typing && (state.typingCid || state.cur) === state.cur) {
    const dots = '<div class="typing"><i></i><i></i><i></i></div>';
    const prev = ms[ms.length - 1];
    if (kakao) {
      const first = !(prev && prev.role === 'assistant' && Date.now() - prev.ts < 2 * 60e3);
      const tShift = npcD && (first || shiftIn) ? ' deco-shift-in' : '';
      html += `<div class="msg in${first ? ' first gap' : ''}${tShift}">${first ? avatarHtml() + `<span class="nm">${esc(s.name)}</span>` : ''}<div class="typing-wrap" aria-label="입력 중">${dots}</div></div>`;
    } else {
      html += `<div class="typing-wrap" aria-label="입력 중">${dots}</div>`;
    }
  }
  if (state.error) {
    html += state.error === 'busy'
      ? `<div class="notice">지금 AI 서버가 붐빕니다. 잠시 뒤 다시 시도해야 합니다.<button type="button" id="retry">다시 시도</button></div>`
      : `<div class="notice">답장을 받지 못했습니다.<button type="button" id="retry">다시 시도</button></div>`;
  }
  list.innerHTML = html;
  if (forceBottom || nearBottom) list.scrollTop = list.scrollHeight;
}

function render(forceBottom) {
  renderTop(); renderList(forceBottom);
  $('#msg').placeholder = state.settings.theme === 'kakao' ? '메시지 입력' : '메시지';
  autoGrow();
}

// ------------------------------------------------------------------ server
async function api(path, body) {
  const { server, token, userId } = state.config;
  if (!server || !token) {
    toast('설정 → 서버 연결에서 서버 주소와 접속 토큰을 입력해야 합니다.', 3600);
    throw new Error('no server');
  }
  const res = await fetch(server.replace(/\/+$/, '') + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-app-token': token },
    body: JSON.stringify(Object.assign({ userId }, body || {}))
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('서버 오류 ' + res.status));
  return data;
}
function syncSettings() {
  const settings = { app: state.app, chars: state.chars.map((c) => omit(c, BIG_KEYS)) };
  return api('/api/settings', { settings }).then((r) => {
    if (r && r.settingsTs) { state.config.settingsTs = r.settingsTs; writeLS('cc.config', state.config); }
  }).catch(() => {});
}

// ------------------------------------------------------------------ 기기 간 동기화
const syncQueue = new Set();
const deletedRows = new Map();   // 지운 메시지: 서버에 '지움' 표시를 올릴 때까지 보관
let syncTimer = null;
function queueSync(m) {
  syncQueue.add(m.id);
  clearTimeout(syncTimer);
  syncTimer = setTimeout(flushSync, 2500);
}
function rowOf(m) {
  const r = { id: m.id, cid: m.cid || 'c1', role: m.role, text: m.text || '', ts: m.ts, img: !!(m.image || m.img), failed: !!m.failed };
  if (m.call) { r.call = m.call; r.dur = m.dur || 0; }
  if (m.tr) r.tr = m.tr;
  if (m.act) r.act = m.act;
  ['fx', 'emo', 'myReact', 'charReact'].forEach((k) => { if (m[k]) r[k] = m[k]; });
  return r;
}
async function flushSync() {
  if (!syncQueue.size || !state.config.server || !state.config.token) return;
  const ids = [...syncQueue]; syncQueue.clear();
  const all = allMessages();
  const rows = ids.map((id) => { const m = all.find((x) => x.id === id); return m ? rowOf(m) : deletedRows.get(id); }).filter(Boolean);
  try { await api('/api/log', { messages: rows }); ids.forEach((id) => deletedRows.delete(id)); }
  catch (e) { ids.forEach((id) => syncQueue.add(id)); }
}
async function uploadAssets(fields) {
  try {
    const r = await api('/api/assets', fields);
    if (r.assetsTs) { state.config.assetsTs = r.assetsTs; writeLS('cc.config', state.config); }
  } catch (e) { /* 다음 저장 때 다시 */ }
}
let syncing = false;
async function syncNow() {
  const c = state.config;
  if (!c.server || !c.token || syncing) return;
  syncing = true;
  try {
    // 업데이트 전부터 쓰던 기기: 기존 대화 글자를 한 번 올려 둡니다
    if (!c.migrated) {
      const rows = allMessages().map(rowOf);
      for (let i = 0; i < rows.length; i += 400) await api('/api/log', { messages: rows.slice(i, i + 400) });
      const avatars = {}, decos = {}, emos = {};
      state.chars.forEach((ch) => {
        if (ch.avatar) avatars[ch.id] = ch.avatar; if (ch.decoNpc || ch.decoPc) decos[ch.id] = { npc: ch.decoNpc || '', pc: ch.decoPc || '' };
        if (Object.keys(ch.emoMe || {}).length || Object.keys(ch.emoChar || {}).length) emos[ch.id] = { me: ch.emoMe || {}, ch: ch.emoChar || {} };
      });
      if (Object.keys(avatars).length || Object.keys(decos).length || Object.keys(state.wallImages).length) await uploadAssets({ avatars, decos, emos, walls: Object.assign({}, state.wallImages) });
      c.migrated = true; writeLS('cc.config', c);
      await syncSettings();
    }
    // 번역 기능 업데이트: 이전 버전에서 이미 받아 둔 메시지의 번역을 받으려고 기록을 한 번 처음부터 다시 맞춤
    if (!c.trSynced) { c.syncSince = 0; c.trSynced = true; }
    const res = await api('/api/sync', { since: c.syncSince || 0, settingsTs: c.settingsTs || 0 });
    let changed = false;
    if ((res.clearedAt || 0) > (c.clearedAt || 0)) {
      // 다른 기기에서 대화 기록을 모두 지운 경우
      await clearMsgs(); Object.keys(state.rooms).forEach((k) => { state.rooms[k] = []; }); syncQueue.clear();
      c.clearedAt = res.clearedAt; changed = true;
    }
    c.cleared = c.cleared || {};
    for (const [cid, ts] of Object.entries(res.cleared || {})) {
      // 다른 기기에서 한 방의 대화 기록을 지운 경우
      if (ts > (c.cleared[cid] || 0)) {
        await delMsgs(roomOf(cid).map((m) => m.id)); state.rooms[cid] = [];
        c.cleared[cid] = ts; changed = true;
      }
    }
    if (res.profiles && JSON.stringify(res.profiles) !== JSON.stringify(state.profiles)) {
      state.profiles = res.profiles; writeLS('cc.profiles', state.profiles);
      if (!$('#profile').hidden) renderProfile();
    }
    if (res.settings) {
      applyRemoteSettings(res.settings);
      c.settingsTs = res.settingsTs;
      changed = true;
    }
    if ((res.assetsTs || 0) > (c.assetsTs || 0)) {
      const a = await api('/api/assets', { get: true });
      const av = a.avatars || (a.avatar ? { c1: a.avatar } : {});
      const dc = a.decos || {};
      const em = a.emos || {};
      state.chars.forEach((ch) => {
        ch.avatar = av[ch.id] || ''; ch.decoNpc = (dc[ch.id] || {}).npc || ''; ch.decoPc = (dc[ch.id] || {}).pc || '';
        ch.emoMe = (em[ch.id] || {}).me || {}; ch.emoChar = (em[ch.id] || {}).ch || {};
      });
      saveChars(); refreshView();
      const wl = a.walls || {};
      for (const ch of state.chars) {
        const img = wl[ch.id] || (!a.walls && a.wallImage) || null;   // 예전 서버: 배경 사진 하나를 모든 방에
        state.wallImages[ch.id] = img; await putBlob('wall:' + ch.id, img);
      }
      c.assetsTs = a.assetsTs;
      changed = true;
    }
    const all = allMessages();
    for (const sm of res.messages || []) {
      const local = all.find((m) => m.id === sm.id);
      if (sm.del) {
        // 다른 기기에서 지운 메시지
        if (local) { const r = roomOf(local.cid); const i = r.indexOf(local); if (i >= 0) r.splice(i, 1); await delMsgs([local.id]); changed = true; }
        continue;
      }
      if (local) {
        if (!!local.failed !== !!sm.failed) { local.failed = sm.failed; await putMsg(local); changed = true; }
        if (sm.tr && local.tr !== sm.tr) { local.text = sm.text; local.tr = sm.tr; delete local.trNeed; await putMsg(local); changed = true; }
        // 반응이 바뀐 경우 (다른 기기에서 단 반응·캐릭터 반응)
        let rc = false;
        ['myReact', 'charReact'].forEach((k) => { if ((sm[k] || '') !== (local[k] || '')) { if (sm[k]) local[k] = sm[k]; else delete local[k]; rc = true; } });
        if (rc) { await putMsg(local); changed = true; }
        continue;
      }
      const cid = sm.cid || 'c1';
      if (!charById(cid)) continue;
      if ((c.cleared && c.cleared[cid] || 0) > sm.ts) continue;
      const m = { id: sm.id, cid, role: sm.role, text: sm.text, ts: sm.ts, img: sm.img, failed: sm.failed, read: true };
      if (sm.tr) m.tr = sm.tr;
      if (sm.act) m.act = sm.act;
      ['fx', 'emo', 'myReact', 'charReact'].forEach((k) => { if (sm[k]) m[k] = sm[k]; });
      if (sm.call) { m.call = sm.call; m.dur = sm.dur || 0; }
      roomOf(cid).push(m); await putMsg(m); changed = true;
    }
    if (changed) Object.values(state.rooms).forEach((r) => r.sort((a, b) => a.ts - b.ts));
    state.messages = roomOf(state.cur);
    c.syncSince = res.now - 5000;
    writeLS('cc.config', c);
    if (changed) { applyTheme(); render(); if (state.view === 'list') renderRooms(); }
  } catch (e) { /* 오프라인 등: 다음에 다시 */ }
  finally { syncing = false; }
}
// 다른 기기에서 바꾼 설정 반영 (프로필 사진은 기기에 있는 것 유지)
function applyRemoteSettings(rs) {
  if (Array.isArray(rs.chars) && rs.chars.length) {
    const oldWall = (rs.app && rs.app.wall) || DEFAULT_SETTINGS.wall;
    state.chars = rs.chars.slice(0, MAX_CHARS).map((ch) => Object.assign({ wall: oldWall }, ch, pick(charById(ch.id) || {}, BIG_KEYS)));
    state.app = Object.assign(pick(DEFAULT_SETTINGS, APP_KEYS), pick(rs.app || {}, APP_KEYS));
  } else {
    // 예전 형식: 캐릭터 한 명
    const c1 = charById('c1') || {};
    state.chars = [Object.assign(omit(rs, APP_KEYS), { id: 'c1', avatar: c1.avatar || '' })];
    state.app = Object.assign(pick(DEFAULT_SETTINGS, APP_KEYS), pick(rs, APP_KEYS));
  }
  state.chars.forEach((ch) => roomOf(ch.id));
  if (!charById(state.cur)) state.cur = state.chars[0].id;
  state.messages = roomOf(state.cur);
  saveChars(); refreshView();
}
async function saveConfigForSW() {
  try {
    const c = await caches.open('cc-config');
    await c.put('/__config', new Response(JSON.stringify(state.config), { headers: { 'content-type': 'application/json' } }));
  } catch (e) { /* 무시 */ }
}

// ------------------------------------------------------------------ messaging
function isViewing(cid) { return cid === state.cur && state.view === 'room' && document.visibilityState === 'visible'; }
async function addMessage(m) {
  m.id = m.id || uid();
  m.ts = m.ts || Date.now();
  m.cid = m.cid || state.cur;
  const room = roomOf(m.cid);
  const dup = room.find((x) => x.id === m.id);
  if (dup) return dup;
  if (m.role === 'assistant' && !isViewing(m.cid)) m.seen = false;
  room.push(m);
  await putMsg(m);
  queueSync(m);
  if (m.seen === false) unreadChanged();
  return m;
}
// 다른 방에 새 메시지가 오면 목록·뒤로가기 숫자 갱신
function unreadChanged() {
  if (state.view === 'list') renderRooms();
  else if (state.search === null || state.search === undefined) renderTop();
}
async function markSeen(cid) {
  const now = roomOf(cid).filter((m) => m.seen === false);
  for (const m of now) { m.seen = true; await putMsg(m); }
}

async function send(fx) {
  if (typeof fx !== 'string') fx = '';
  const ta = $('#msg');
  const { text, act } = splitAct(ta.value.trim());
  const img = state.pendingImage;
  if (!text && !act && !img) return;
  ta.value = ''; autoGrow();
  state.pendingImage = null; $('#preview').hidden = true;
  state.error = false;
  const cid = state.cur;
  if (img) await addMessage({ cid, role: 'user', image: img, text: '', read: false });
  // 줄바꿈으로 나눈 줄은 각각 말풍선 하나로 보냅니다 (지문은 첫 줄에 붙임)
  const lines = text ? text.split('\n').map((x) => x.trim()).filter(Boolean) : [];
  for (let i = 0; i < lines.length; i++) {
    await addMessage(Object.assign({ cid, role: 'user', text: lines[i], read: false }, act && i === 0 ? { act } : {}, viewOf(cid).bilingual ? { trNeed: true } : {}, fx ? { fx } : {}));
  }
  if (!lines.length && act) await addMessage({ cid, role: 'user', text: '', act, read: true });
  // 지문만 보냈으면 답장을 받지 않고 다음 말과 함께 전달
  if (!text && !img) { updateSendBtn(); toast('상황을 전달했습니다.', 1600); return; }
  if (fx === 'unsend') setTimeout(() => renderList(), UNSEND_MS + 300);
  updateSendBtn();
  renderList(true);
  clearTimeout(state.replyTimer);
  state.replyTimer = setTimeout(() => reply(0, cid), 1400);
}

function buildHistory(cid = state.cur) {
  const usable = roomOf(cid).filter((m) => !m.failed);
  let lastAssistant = -1;
  usable.forEach((m, i) => { if (m.role === 'assistant') lastAssistant = i; });
  const recent = usable.slice(-30);
  const offset = usable.length - recent.length;
  // 마지막 캐릭터 메시지 이후의 사진만 실제 이미지로 보냅니다
  return recent.map((m, i) => ({
    id: m.id, role: m.role, text: m.text || '', ts: m.ts,
    needTr: m.trNeed && !m.tr && offset + i > lastAssistant ? true : undefined,   // 마지막 답장 뒤에 보낸 말만 번역
    image: m.image && offset + i > lastAssistant ? m.image : undefined,
    hadImage: !!(m.image || m.img),
    call: m.call || undefined, dur: m.dur || undefined,
    fx: m.fx || undefined, emo: m.emo || undefined, myReact: m.myReact || undefined, charReact: m.charReact || undefined, act: m.act || undefined
  }));
}
function inQuota() { return (state.config.quotaUntil || 0) > Date.now(); }
function showDialog(text) {
  $('#dialog-text').textContent = text;
  $('#dialog').hidden = false;
  $('#dialog-ok').focus();
}
$('#dialog-ok').addEventListener('click', () => { $('#dialog').hidden = true; });

// 번역 모드: 내가 한국어로 보낸 말을 캐릭터 언어로 바꾸고, 한국어는 번역 줄로 내림
async function applyUserTr(map) {
  if (!map) return;
  for (const m of allMessages()) {
    const t = map[m.id];
    if (!t || m.role !== 'user' || m.tr) continue;
    m.tr = m.text; m.text = t; delete m.trNeed;
    await putMsg(m); queueSync(m);
  }
}
async function reply(attempt = 0, cid = state.cur) {
  if (state.replying && attempt === 0) { state.replyTimer = setTimeout(() => reply(0, cid), 1200); return; }
  // 이미 앞 답장에서 다 받은 경우(빠르게 여러 번 보냈을 때 예약된 답장 등): 새로 보낸 말이 없으면 건너뜀
  const usable = roomOf(cid).filter((m) => !m.failed && !m.call);
  const lastMsg = usable[usable.length - 1];
  if (!lastMsg || lastMsg.role !== 'user') return;
  state.replying = true;
  const settings = omit(viewOf(cid), BIG_KEYS);
  const room = roomOf(cid);
  try {
    // 한도 초과 중: 읽지 않은 채로 기록만 서버에 남깁니다. 한도가 풀리면 캐릭터가 먼저 연락합니다.
    if (inQuota()) {
      await api('/api/chat', { cid, settings, history: buildHistory(cid) }).catch(() => {});
      return;
    }
    if (attempt === 0) {
      await sleep(400);
      const now = Date.now();
      for (const m of room) if (m.role === 'user' && !m.read && !m.failed) { m.read = true; m.readAt = now; await putMsg(m); }
    }
    state.typing = true; state.typingCid = cid; renderList(true);
    const t0 = Date.now();
    const data = await api('/api/chat', { cid, settings, history: buildHistory(cid) });
    // 앱이 화면에 떠 있으면 "받았음"을 알려서 알림이 따로 오지 않게 합니다
    if (data.replyId && document.visibilityState === 'visible') api('/api/ack', { replyId: data.replyId }).catch(() => {});

    if (data.blocked) {
      // 차단: 이번에 보낸 메시지를 전송 실패로 표시하고, 이후 기록에서 뺍니다
      let lastAssistant = -1;
      room.forEach((m, i) => { if (m.role === 'assistant') lastAssistant = i; });
      for (let i = lastAssistant + 1; i < room.length; i++) {
        const m = room[i];
        if (m.role === 'user') { m.failed = true; m.read = false; await putMsg(m); queueSync(m); }
      }
      state.typing = false; renderList();
      showDialog('이 메시지는 전달되지 않았습니다.');
      return;
    }

    if (data.busy) {
      // AI 서버가 붐빔: 몇 번 다시 시도해도 안 되면 다시 보내기 안내
      state.typing = false;
      state.error = 'busy';
      renderList();
      return;
    }
    if (data.quota) {
      if (data.short && attempt < 3) {
        // 분당 한도: 잠깐 기다렸다가 다시 시도합니다 (입력 중 표시 유지)
        await sleep(Math.max(1000, data.until - Date.now()));
        state.replying = false;
        return reply(attempt + 1, cid);
      }
      state.config.quotaUntil = data.until || (Date.now() + 3600e3);
      writeLS('cc.config', state.config);
      if (data.first !== false) {
        const lines = (settings.away || '').split('\n').map((l) => l.trim()).filter(Boolean);
        if (lines.length) {
          await sleep(1200);
          state.typing = false;
          await addMessage({ cid, role: 'assistant', text: lines[Math.floor(Math.random() * lines.length)], away: true });
        }
      }
      return;
    }

    const wait = 900 - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    const bubbles = data.bubbles || [];
    const ids = (data.items || []).map((it) => it.msgId);
    await applyUserTr(data.userTr);
    const trs = data.trs || [], fxs = data.fx || [], emos = data.emo || [];
    // 캐릭터가 내 마지막 메시지에 단 반응
    if (data.react && data.reactId) {
      const rm = room.find((m) => m.id === data.reactId);
      if (rm) { rm.charReact = data.react; await putMsg(rm); queueSync(rm); state.typing = bubbles.length > 0; renderList(); }
    }
    if (viewOf(cid).bilingual && !('trs' in data) && !state.trWarned) { state.trWarned = true; toast('서버(worker.js)가 예전 버전이라 번역이 나오지 않습니다.'); }
    for (let i = 0; i < bubbles.length; i++) {
      if (i > 0) { state.typing = true; renderList(); await sleep(Math.min(2200, 650 + (bubbles[i] || '').length * 45)); }
      state.typing = false;
      // 답장을 기다리는 동안 보낸 메시지가 있으면, 답장을 그 앞에 끼워 넣습니다 (그 메시지는 다음 답장에서 받음)
      const sentDuring = room.some((m) => m.role === 'user' && m.ts > t0);
      if (ids[i] && room.some((m) => m.id === ids[i])) continue; // 알림으로 먼저 받은 경우
      await addMessage(Object.assign({ id: ids[i], cid, role: 'assistant', text: bubbles[i] || '', ts: sentDuring ? t0 + i + 1 : Date.now() }, trs[i] ? { tr: trs[i] } : {}, fxs[i] ? { fx: fxs[i] } : {}, emos[i] ? { emo: emos[i] } : {}));
      if (fxs[i] === 'unsend') setTimeout(() => renderList(), UNSEND_MS + 300);
      if (sentDuring) room.sort((x, y) => x.ts - y.ts);
      renderList();
    }
    // 장기 기억 자동 정리는 끔 (기억 칸은 사용자가 직접 적음)
  } catch (e) {
    state.error = e.message !== 'no server';
    if (state.error) toast(e.message, 4000);
  } finally {
    if (state.replying) {
      state.typing = false;
      state.replying = false;
      renderList();
    }
  }
}

// 선톡 가져오기·동기화가 동시에 돌면 같은 메시지가 두 번 들어가므로 한 줄로 세워서 실행
let inboxChain = Promise.resolve();
function pullInbox() {
  inboxChain = inboxChain.then(pullInboxNow, pullInboxNow);
  return inboxChain;
}
function syncThenPull() {
  inboxChain = inboxChain.then(() => syncNow()).catch(() => {}).then(pullInboxNow);
  return inboxChain;
}
async function pullInboxNow() {
  if (!state.config.server || !state.config.token) return;
  try {
    const { items } = await api('/api/inbox', {});
    const real = (items || []).filter((x) => !x.test);
    if (real.some((x) => x.resume)) {
      state.config.quotaUntil = 0; writeLS('cc.config', state.config);
      const now = Date.now();
      for (const r of real.filter((x) => x.resume)) {
        for (const m of roomOf(r.cid || 'c1')) if (m.role === 'user' && !m.read && !m.failed) { m.read = true; m.readAt = now; await putMsg(m); }
      }
    }
    let added = 0;
    for (const it of real) {
      const cid = it.cid || 'c1';
      if (!charById(cid)) continue;
      if (it.call) { await incomingCall(it); continue; }
      const id = it.msgId || 'p' + it.id;
      if (roomOf(cid).some((m) => m.id === id)) continue;
      await addMessage(Object.assign({ id, cid, role: 'assistant', text: it.text || '', ts: it.ts, read: true }, it.tr ? { tr: it.tr } : {}, it.fx ? { fx: it.fx } : {}, it.emo ? { emo: it.emo } : {}));
      roomOf(cid).sort((a, b) => a.ts - b.ts);
      if (cid === state.cur) added++;
    }
    if (added) renderList(true);
    if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  } catch (e) { /* 조용히 무시 */ }
}

// ------------------------------------------------------------------ 전화
const ICON_DECLINE = '<svg width="34" height="34" viewBox="0 0 24 24" fill="#FFFFFF" aria-hidden="true"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1a1 1 0 0 1-.56.9 11.5 11.5 0 0 0-2.66 1.85 1 1 0 0 1-1.41-.02L.29 13.07a1 1 0 0 1 0-1.41A16.9 16.9 0 0 1 12 7c4.5 0 8.6 1.75 11.71 4.66a1 1 0 0 1 0 1.41l-2.48 2.48a1 1 0 0 1-1.41.02 11.3 11.3 0 0 0-2.66-1.85 1 1 0 0 1-.56-.9v-3.1A15 15 0 0 0 12 9Z"/></svg>';
const ICON_ACCEPT = '<svg width="32" height="32" viewBox="0 0 24 24" fill="#FFFFFF" aria-hidden="true"><path d="M6.6 10.8a15.5 15.5 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1Z"/></svg>';
const ICON_MUTE = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/></svg>';
const ICON_SPK = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10H4Z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
const ICON_MSG = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4V5Z"/></svg>';
state.call = null;

async function incomingCall(it) {
  const id = 'c' + it.id, cid = it.cid || state.cur;
  if (roomOf(cid).some((m) => m.id === id) || (state.call && state.call.id === it.id)) return;
  if (Date.now() < it.until - 1500 && !state.call) {
    // 전화 건 캐릭터의 방으로 옮긴 뒤 수신 화면
    if (cid !== state.cur || state.view !== 'room') { $('#settings').hidden = true; openRoom(cid); }
    showIncoming(Object.assign({}, it, { cid }));
    return;
  }
  // 이미 끝난 전화 → 부재중 기록
  await addMessage({ id, cid, role: 'assistant', text: '', call: 'missed', ts: it.ts, read: true });
  roomOf(cid).sort((a, b) => a.ts - b.ts);
  if (cid === state.cur) renderList(true);
}

function callAvatar(size) {
  const s = state.settings;
  const bg = s.avatar ? `background-image:url('${s.avatar}')` : '';
  return `<div class="c-av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px;${bg}">${s.avatar ? '' : esc((s.name || '?').slice(0, 1))}</div>`;
}

function showIncoming(it) {
  const s = state.settings;
  state.call = { id: it.id, cid: it.cid || state.cur, ts: it.ts, manual: !!it.manual, phase: 'ring' };
  const el = $('#call');
  el.className = 'ring';
  el.innerHTML = `<div class="c-label">음성 통화</div>
    <div class="c-rings"><span class="r2"></span><span class="r1"></span>${callAvatar(132)}</div>
    <div class="c-name">${esc(s.name)}</div>
    <div class="c-sub">전화가 왔습니다</div>
    <div class="c-actions">
      <div class="c-act"><button type="button" class="c-btn decline" id="call-decline" aria-label="거절">${ICON_DECLINE}</button><span>거절</span></div>
      <div class="c-act"><button type="button" class="c-btn accept" id="call-accept" aria-label="받기">${ICON_ACCEPT}</button><span>받기</span></div>
    </div>`;
  el.hidden = false;
  document.activeElement && document.activeElement.blur && document.activeElement.blur();
  clearTimeout(state.callTimer);
  state.callTimer = setTimeout(() => finishCall('missed'), Math.max(3000, it.until - Date.now()));
}

function showActive() {
  const s = state.settings, c = state.call;
  c.phase = 'talk'; c.start = Date.now();
  const el = $('#call');
  el.className = 'talk';
  el.innerHTML = `${callAvatar(110)}
    <div class="c-name">${esc(s.name)}</div>
    <div class="c-timer"><span class="dot"></span><span id="call-time">0:00</span></div>
    <div class="c-ctrls">
      <div class="c-ctrl"><button type="button" class="c-round" data-toggle aria-pressed="false" aria-label="음소거">${ICON_MUTE}</button><span>음소거</span></div>
      <div class="c-ctrl"><button type="button" class="c-round" data-toggle aria-pressed="false" aria-label="스피커">${ICON_SPK}</button><span>스피커</span></div>
      <div class="c-ctrl"><span class="c-round" aria-hidden="true">${ICON_MSG}</span><span>메시지</span></div>
    </div>
    <div class="c-end"><button type="button" class="c-btn decline" id="call-end" aria-label="통화 종료">${ICON_DECLINE}</button><span>종료</span></div>`;
  clearInterval(state.callTick);
  state.callTick = setInterval(() => {
    const t = $('#call-time'); if (t) t.textContent = fmtDur((Date.now() - c.start) / 1000);
  }, 1000);
}

async function finishCall(action) {
  const c = state.call;
  if (!c) return;
  clearTimeout(state.callTimer); clearInterval(state.callTick);
  const dur = c.phase === 'talk' ? Math.round((Date.now() - c.start) / 1000) : 0;
  state.call = null;
  $('#call').hidden = true; $('#call').innerHTML = '';
  const kind = action === 'end' ? 'done' : action === 'decline' ? 'declined' : 'missed';
  const cid = c.cid;
  await addMessage({ id: 'c' + c.id, cid, role: 'assistant', text: '', call: kind, dur, ts: c.ts, read: true });
  roomOf(cid).sort((a, b) => a.ts - b.ts);
  renderList(true);
  if (!state.config.server || !state.config.token) return;
  const history = buildHistory(cid).filter((m) => !(m.call && m.ts === c.ts));
  const settings = omit(viewOf(cid), BIG_KEYS);
  let data;
  try {
    if (action !== 'missed' || c.manual) { state.typing = true; state.typingCid = cid; renderList(true); }
    data = await api('/api/call', { cid, callId: c.id, action, dur, settings, history, manual: c.manual });
  } catch (e) { data = {}; }
  const bubbles = data.bubbles || [], ids = (data.items || []).map((x) => x.msgId), trs = data.trs || [], fxs = data.fx || [], emos = data.emo || [];
  for (let i = 0; i < bubbles.length; i++) {
    state.typing = true; state.typingCid = cid; renderList(true);
    await sleep(i ? Math.min(2200, 650 + (bubbles[i] || '').length * 45) : 1400);
    state.typing = false;
    await addMessage(Object.assign({ id: ids[i], cid, role: 'assistant', text: bubbles[i] || '', ts: Date.now(), read: true }, trs[i] ? { tr: trs[i] } : {}, fxs[i] ? { fx: fxs[i] } : {}, emos[i] ? { emo: emos[i] } : {}));
    if (fxs[i] === 'unsend') setTimeout(() => renderList(), UNSEND_MS + 300);
    renderList(true);
  }
  state.typing = false; renderList();
}

document.addEventListener('click', (e) => {
  if (!state.call) return;
  if (e.target.closest('#call-decline')) finishCall('decline');
  else if (e.target.closest('#call-end')) finishCall('end');
  else if (e.target.closest('#call-accept')) {
    clearTimeout(state.callTimer);
    showActive();
    api('/api/call', { callId: state.call.id, action: 'answer' }).catch(() => {});
  } else {
    const t = e.target.closest('[data-toggle]');
    if (t) { const on = t.getAttribute('aria-pressed') !== 'true'; t.setAttribute('aria-pressed', on); t.classList.toggle('on', on); }
  }
});

// ------------------------------------------------------------------ composer
function autoGrow() {
  const ta = $('#msg'); const base = state.settings.theme === 'kakao' ? 38 : 36;
  ta.style.height = base + 'px'; ta.style.height = Math.min(120, Math.max(base, ta.scrollHeight)) + 'px';
}
function updateSendBtn() {
  const has = !!$('#msg').value.trim() || !!state.pendingImage;
  $('#btn-send').disabled = !has;
  $('#composer').classList.toggle('has-content', has);
}

const TOUCH_KB = matchMedia('(pointer: coarse)').matches;
if (TOUCH_KB) $('#msg').setAttribute('enterkeyhint', 'enter');
$('#msg').addEventListener('input', () => { autoGrow(); updateSendBtn(); });
$('#msg').addEventListener('keydown', (e) => {
  // 휴대폰 키보드: 엔터는 줄바꿈(보낼 때 말풍선이 나뉨), 전송은 버튼으로. PC: 엔터 전송, Shift+엔터 줄바꿈
  if (TOUCH_KB) return;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
});
$('#btn-send').addEventListener('click', () => { if (state.sendSkip) { state.sendSkip = false; return; } send(); });
$('#btn-photo').addEventListener('click', () => {
  // 이모티콘을 켠 방에서 아이메시지 테마면 + → 사진 / 이모티콘 메뉴
  if (state.settings.emoOn && state.settings.theme !== 'kakao') openPlusMenu(); else $('#file').click();
});
$('#file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    state.pendingImage = await resizeImage(f, 1280, 0.82);
    $('#preview-img').src = state.pendingImage; $('#preview').hidden = false; updateSendBtn();
  } catch (err) { toast(err.message); }
});
$('#preview-remove').addEventListener('click', () => { state.pendingImage = null; $('#preview').hidden = true; updateSendBtn(); });
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-open-settings]')) { closeProfile(); openSettings(); }
  if (e.target.closest('[data-open-profile]') || e.target.closest('#list .msg.in .avatar')) openProfile();
  if (e.target.closest('#profile-close')) closeProfile();
  if (Date.now() - (state.menuAt || 0) > 600) {
    // 가려진 말풍선: 누르면 보이고 다시 누르면 가려짐 / 전송 취소: 누르면 취소된 내용
    const sec = e.target.closest('#list [data-secret]'), un = e.target.closest('#list [data-unsent]');
    const row = (sec || un) && (sec || un).closest('[data-id]');
    const m = row && roomOf(state.cur).find((x) => x.id === row.dataset.id);
    // 다시 그리지 않고 클래스만 바꿔서 흐림·투명도가 부드럽게 넘어가게
    if (m && sec) { m._open = !m._open; sec.classList.toggle('open', m._open); sec.setAttribute('aria-label', m._open ? '가리기' : '가려진 메시지 보기'); }
    if (m && un) { m._peek = !m._peek; renderList(); }
  }
  if (e.target.id === 'retry') { state.error = false; reply(0, state.cur); }
  if (e.target.closest('#btn-rooms')) openList();
  const row = e.target.closest('[data-room]');
  if (row) openRoom(row.dataset.room);
  if (e.target.closest('[data-add-char]')) addChar();
});

// ------------------------------------------------------------------ settings
const FIELDS = ['name', 'notifyName', 'profile', 'tone', 'examples', 'me', 'extra', 'away', 'memory'];
const CHIPS = ['proactiveFreq', 'callFreq', 'decoSize', 'emoFreq'];
const SWITCHES = ['split', 'proactive', 'halftone', 'bilingual', 'emoOn', 'emoSame'];

function openSettings() {
  const d = state.draft = Object.assign({}, state.settings);
  d.emoMe = Object.assign({}, d.emoMe); d.emoChar = Object.assign({}, d.emoChar);   // 고치는 동안 원본을 건드리지 않게
  d._wallImage = state.wallImages[state.cur] || null;
  FIELDS.forEach((k) => { $('#f-' + k).value = d[k] ?? ''; });
  $('#f-server').value = state.config.server || '';
  $('#f-token').value = state.config.token || '';
  $('#my-code').textContent = state.config.userId;
  $('#f-link').value = '';
  $('#f-hex').value = '';
  state.draftMemOrig = d.memory || '';
  paintMemInfo(d);
  paintRoomChip();
  paintDraft();
  setTab(state.setTab || 'char');
  $('#settings').hidden = false;
  $('#settings').scrollTop = 0;
  updateNotifyStatus();
}
function paintRoomChip() {
  const d = state.draft || state.settings;
  const bg = d.avatar ? `background-image:url('${d.avatar}')` : '';
  $('#s-room').innerHTML = `<span class="s-room-av" style="${bg}">${d.avatar ? '' : esc((d.name || '?').slice(0, 1))}</span><span>${esc(d.name || '캐릭터')}</span>`;
}
function setTab(t) {
  state.setTab = t;
  document.querySelectorAll('.s-tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
  document.querySelectorAll('#settings .s-panel').forEach((p) => { p.hidden = p.dataset.panel !== t; });
}
// 설정창 색도 지금 고른 포인트 컬러를 따라감
function paintSettingsAccent(hex) {
  const rgb = hexRgb(hex), L = lum(rgb), st = $('#settings').style;
  st.setProperty('--s-acc', hex);
  st.setProperty('--s-on', L > 0.4 ? '#16202B' : '#FFFFFF');
  st.setProperty('--s-text', L > 0.4 ? shade(rgb, 0.55) : shade(rgb, 0.8));
  st.setProperty('--s-ring', `rgba(${rgb.join(',')},.22)`);
  st.setProperty('--s-t55', tint(rgb, 0.55));
  st.setProperty('--s-t88', tint(rgb, 0.88));
  st.setProperty('--s-t92', tint(rgb, 0.9));
  st.setProperty('--s-t94', tint(rgb, 0.93));
  st.setProperty('--s-d87', shade(rgb, 0.87));
}
function paintDraft() {
  const d = state.draft;
  SWITCHES.forEach((k) => $('#f-' + k).setAttribute('aria-checked', String(!!d[k])));
  // 외국어 캐릭터
  $('#lang-box').hidden = !d.bilingual;
  const lang = d.lang || '영어';
  document.querySelectorAll('#f-lang-chips button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === lang)));
  const li = $('#f-lang');
  if (document.activeElement !== li) li.value = LANGS.includes(lang) ? '' : lang;
  CHIPS.forEach((k) => document.querySelectorAll('#f-' + k + ' button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === d[k]))));
  paintSettingsAccent(d.accent);
  document.querySelectorAll('#f-theme button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === d.theme)));
  document.body.classList.toggle('set-kakao', d.theme === 'kakao');
  const av = $('#set-avatar');
  av.style.backgroundImage = d.avatar ? `url('${d.avatar}')` : '';
  av.textContent = d.avatar ? '' : (d.name || '?').slice(0, 1);
  // 배경화면
  const rgb = hexRgb(d.accent);
  const walls = WALLS.map((w) => `<button type="button" data-wall="${w}" aria-pressed="${d.wall === w}"><span class="thumb" data-thumb="${w}"></span>${w === '하프톤 스카이' ? '하프톤' : w === '별 하프톤' ? '별' : w}</button>`).join('')
    + `<button type="button" data-wall="custom" aria-pressed="${d.wall === 'custom'}"><span class="thumb ${d._wallImage ? '' : 'add'}" data-thumb="custom">${d._wallImage ? '' : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/></svg>'}</span>사진 선택</button>`;
  $('#f-wall').innerHTML = walls;
  document.querySelectorAll('#f-wall .thumb').forEach((t) => {
    const w = t.dataset.thumb;
    if (w === 'custom') { if (d._wallImage) t.style.background = `url("${d._wallImage}") center/cover`; return; }
    t.style.background = wallCss(w, rgb);
    if (w === '하프톤 스카이') t.innerHTML = skySvg();
    if (w === '별 하프톤') t.innerHTML = starsSvg(rgb, d.accent);
  });
  // 이모티콘
  $('#emo-box').hidden = !d.emoOn;
  const slot = (set, k) => {
    const src = (set === 'me' ? d.emoMe : d.emoChar)[k];
    return `<div class="s-emo-cell"><button type="button" class="s-emo${src ? ' on' : ''}" data-emo-set="${set}" data-emo-key="${k}" aria-label="${k} 이모티콘 ${src ? '바꾸기' : '넣기'}">${src ? `<img src="${src}" alt="">` : '<span class="s-emo-plus">+</span>'}<span>${k}</span></button>${src ? `<button type="button" class="s-emo-del" data-emo-del="${set}:${k}" aria-label="${k} 이모티콘 지우기">×</button>` : ''}</div>`;
  };
  const grid = (set) => `<div class="s-emo-grid">${EMO_KEYS.map((k) => slot(set, k)).join('')}</div>`;
  $('#emo-grids').innerHTML = d.emoSame !== false
    ? `<div class="s-lbl s-gap">이모티콘</div>${grid('me')}`
    : `<div class="s-lbl s-gap">내 이모티콘</div>${grid('me')}<div class="s-lbl s-gap">${esc(d.name || '캐릭터')} 이모티콘</div>${grid('ch')}`;
  // 말풍선 장식
  ['npc', 'pc'].forEach((k) => {
    const src = d[k === 'npc' ? 'decoNpc' : 'decoPc'];
    const box = document.querySelector(`[data-pick="${k}"]`);
    box.classList.toggle('on', !!src);
    box.innerHTML = src ? `<img src="${src}" alt="">` : '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    document.querySelector(`[data-del="${k}"]`).hidden = !src;
  });
  // 색
  // 색: 처음 한 번만 그리고 이후엔 표시만 바꿈 (다시 그리면 아이폰 색상 선택 창이 닫힘)
  const custom = !SWATCHES.some((c) => c.toUpperCase() === d.accent.toUpperCase());
  const box = $('#f-accent');
  if (!box.querySelector('#f-color')) {
    box.innerHTML = SWATCHES.map((c) => `<button type="button" class="s-sw" data-color="${c}" aria-label="${c}" style="background:${c};color:${c}"></button>`).join('')
      + `<span class="s-sw rainbow"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true" style="color:#fff"><path d="M12 5v14M5 12h14"/></svg><input type="color" id="f-color" aria-label="포인트 컬러 직접 고르기"></span>`;
  }
  box.querySelectorAll('button[data-color]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.color.toUpperCase() === d.accent.toUpperCase())));
  const rb = box.querySelector('.rainbow');
  rb.setAttribute('aria-pressed', String(custom));
  rb.style.color = custom ? d.accent : '#C9D1DA';
  const picker = $('#f-color');
  if (picker.value.toUpperCase() !== d.accent.toUpperCase()) picker.value = d.accent.toLowerCase();
  const hex = $('#f-hex');
  if (document.activeElement !== hex) { hex.value = d.accent.toUpperCase(); hex.parentElement.classList.remove('bad'); }
  document.documentElement.style.setProperty('--accent', d.accent);
  const L = lum(rgb);
  document.documentElement.style.setProperty('--accent-ink', L > 0.4 ? '#1C1C1E' : d.accent);
}

document.querySelectorAll('.switch').forEach((sw) => sw.addEventListener('click', () => {
  const k = sw.id.replace('f-', ''); state.draft[k] = !state.draft[k]; paintDraft();
}));
$('#f-lang-chips').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) { state.draft.lang = b.dataset.v; $('#f-lang').value = ''; paintDraft(); } });
$('#f-lang').addEventListener('input', (e) => { state.draft.lang = e.target.value.trim() || '영어'; paintDraft(); });
$('#f-theme').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { state.draft.theme = b.dataset.v; paintDraft(); } });
$('#f-wall').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.wall === 'custom' && !state.draft._wallImage) { $('#wall-file').click(); return; }
  if (b.dataset.wall === 'custom' && state.draft.wall === 'custom') { $('#wall-file').click(); return; }
  state.draft.wall = b.dataset.wall; paintDraft();
});
$('#wall-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { state.draft._wallImage = await resizeImage(f, 1600, 0.85); state.draft.wall = 'custom'; paintDraft(); } catch (err) { toast(err.message); }
});
$('#f-accent').addEventListener('click', (e) => { const b = e.target.closest('button[data-color]'); if (b) { state.draft.accent = b.dataset.color; paintDraft(); } });
$('#f-accent').addEventListener('change', (e) => { if (e.target.id === 'f-color') { state.draft.accent = e.target.value.toUpperCase(); paintDraft(); } });
$('#f-accent').addEventListener('input', (e) => { if (e.target.id === 'f-color') { state.draft.accent = e.target.value.toUpperCase(); paintSettingsAccent(state.draft.accent); $('#f-hex').value = state.draft.accent; } });
$('#f-hex').addEventListener('input', (e) => {
  let v = e.target.value.trim().toUpperCase();
  if (v && v[0] !== '#') v = '#' + v;
  const ok = /^#[0-9A-F]{6}$/.test(v) || /^#[0-9A-F]{3}$/.test(v);
  e.target.parentElement.classList.toggle('bad', !!v && v.length >= 4 && !ok && v.length >= 7);
  if (!ok) return;
  if (v.length === 4) v = '#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3];
  state.draft.accent = v; paintDraft();
});
$('#f-hex').addEventListener('blur', (e) => { e.target.value = state.draft.accent.toUpperCase(); e.target.parentElement.classList.remove('bad'); });
document.querySelector('.s-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { setTab(b.dataset.tab); $('#settings').scrollTop = 0; } });
CHIPS.forEach((k) => $('#f-' + k).addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) { state.draft[k] = b.dataset.v; paintDraft(); } }));
// 말풍선 장식 PNG 고르기·지우기 (투명 배경 유지, 긴 변 240px로 줄임)
async function resizePng(file, max) {
  const img = await loadImage(file);
  const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * r), h = Math.round(img.naturalHeight * r);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return { url: c.toDataURL('image/png'), ratio: h / w };
}
document.querySelector('.s-decos').addEventListener('click', (e) => {
  const pickBtn = e.target.closest('[data-pick]'), del = e.target.closest('[data-del]');
  if (pickBtn) { state.decoTarget = pickBtn.dataset.pick; $('#deco-file').click(); }
  if (del) { const k = del.dataset.del === 'npc' ? 'decoNpc' : 'decoPc'; state.draft[k] = ''; paintDraft(); }
});
$('#deco-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const { url, ratio } = await resizePng(f, 240);
    const k = state.decoTarget === 'npc' ? 'decoNpc' : 'decoPc';
    state.draft[k] = url; state.draft[k + 'R'] = ratio; paintDraft();
  } catch (err) { toast(err.message); }
});
// 이모티콘 PNG 넣기·지우기 (투명 배경 유지, 긴 변 200px로 줄임)
$('#emo-grids').addEventListener('click', (e) => {
  const del = e.target.closest('[data-emo-del]');
  if (del) { const [set, k] = del.dataset.emoDel.split(':'); delete state.draft[set === 'me' ? 'emoMe' : 'emoChar'][k]; paintDraft(); return; }
  const b = e.target.closest('[data-emo-key]');
  if (b) { state.emoTarget = [b.dataset.emoSet, b.dataset.emoKey]; $('#emo-file').click(); }
});
$('#emo-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f || !state.emoTarget) return;
  try {
    const { url } = await resizePng(f, 200);
    const [set, k] = state.emoTarget;
    state.draft[set === 'me' ? 'emoMe' : 'emoChar'][k] = url; paintDraft();
  } catch (err) { toast(err.message); }
});
$('#set-avatar-btn').addEventListener('click', () => $('#set-avatar-file').click());
$('#set-avatar').addEventListener('click', () => $('#set-avatar-file').click());
$('#set-avatar-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { state.draft.avatar = await resizeImage(f, 256, 0.85, true); paintDraft(); } catch (err) { toast(err.message); }
});
$('#set-cancel').addEventListener('click', () => { $('#settings').hidden = true; applyTheme(); });
$('#set-save').addEventListener('click', async () => {
  const d = state.draft;
  FIELDS.forEach((k) => { d[k] = $('#f-' + k).value.trim(); });
  if (!d.name) d.name = '캐릭터';
  const wallImg = d._wallImage; delete d._wallImage;
  const assetFields = {};
  if ((d.avatar || '') !== (state.settings.avatar || '')) assetFields.avatars = { [state.cur]: d.avatar || '' };
  if ((d.decoNpc || '') !== (state.settings.decoNpc || '') || (d.decoPc || '') !== (state.settings.decoPc || '')) {
    assetFields.decos = { [state.cur]: { npc: d.decoNpc || '', pc: d.decoPc || '' } };
  }
  if ((wallImg || null) !== (state.wallImages[state.cur] || null)) assetFields.walls = { [state.cur]: wallImg || '' };
  if (JSON.stringify(d.emoMe || {}) !== JSON.stringify(state.settings.emoMe || {}) || JSON.stringify(d.emoChar || {}) !== JSON.stringify(state.settings.emoChar || {})) {
    assetFields.emos = { [state.cur]: { me: d.emoMe || {}, ch: d.emoChar || {} } };
  }
  // 캐릭터가 쓸 수 있는 이모티콘 칸 (서버는 그림 없이 이 목록만 봄)
  d.emoKeys = Object.keys((d.emoSame !== false ? d.emoMe : d.emoChar) || {}).filter((k) => EMO_KEYS.includes(k));
  // 설정창을 연 사이 기억이 자동 정리됐고 직접 고치지 않았으면 새 기억 유지
  const curChar = charById(state.cur) || {};
  if (d.memory === state.draftMemOrig && (curChar.memory || '') !== state.draftMemOrig) Object.assign(d, pick(curChar, ['memory', 'memSince', 'memAt']));
  // 모든 방 공통 설정과 이 방(캐릭터) 설정을 나눠 저장
  state.app = pick(d, APP_KEYS);
  const idx = state.chars.findIndex((c) => c.id === state.cur);
  state.chars[idx] = Object.assign(omit(d, APP_KEYS), { id: state.cur });
  saveChars(); refreshView();
  state.search = null; state.searchHits = [];
  if ((wallImg || null) !== (state.wallImages[state.cur] || null)) { state.wallImages[state.cur] = wallImg || null; await putBlob('wall:' + state.cur, wallImg || null); }
  state.config.server = $('#f-server').value.trim();
  state.config.token = $('#f-token').value.trim();
  writeLS('cc.config', state.config);
  saveConfigForSW();
  $('#settings').hidden = true;
  applyTheme(); render(true);
  syncSettings();
  if (Object.keys(assetFields).length) uploadAssets(assetFields);
  toast('저장되었습니다.');
});
async function clearRoom(cid) {
  await delMsgs(roomOf(cid).map((m) => m.id));
  state.rooms[cid] = [];
  if (cid === state.cur) state.messages = state.rooms[cid];
  if (state.config.server && state.config.token) {
    const r = await api('/api/clear-log', { cid }).catch(() => null);
    if (r && r.cleared) { state.config.cleared = Object.assign({}, state.config.cleared, r.cleared); writeLS('cc.config', state.config); }
  }
}
$('#btn-clear').addEventListener('click', async () => {
  if (!confirm(`${state.settings.name}와(과)의 대화 기록을 모두 지웁니다. 연결된 기기의 기록도 함께 지워지며, 되돌릴 수 없습니다.`)) return;
  await clearRoom(state.cur); renderList(true);
  toast('대화 기록을 지웠습니다.');
});
$('#btn-del-char').addEventListener('click', async () => {
  if (state.chars.length <= 1) { toast('캐릭터는 최소 한 명 있어야 합니다.'); return; }
  const cid = state.cur, name = state.settings.name;
  if (!confirm(`${name}을(를) 삭제합니다. 이 방의 설정과 대화 기록이 모두 지워지며, 되돌릴 수 없습니다.`)) return;
  await clearRoom(cid);
  delete state.rooms[cid];
  state.chars = state.chars.filter((c) => c.id !== cid);
  state.cur = state.chars[0].id;
  state.messages = roomOf(state.cur);
  saveChars(); refreshView();
  syncSettings();
  delete state.wallImages[cid]; putBlob('wall:' + cid, null).catch(() => {});
  uploadAssets({ avatars: { [cid]: '' }, decos: { [cid]: { npc: '', pc: '' } }, walls: { [cid]: '' }, emos: { [cid]: null } });
  $('#settings').hidden = true;
  applyTheme(); openList();
  toast(`${name}을(를) 삭제했습니다.`);
});

// ------------------------------------------------------------------ 기기 연결
$('#btn-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(state.config.userId); toast('연결 코드를 복사했습니다.'); }
  catch (e) { toast('복사하지 못했습니다. 코드를 길게 눌러 직접 복사해야 합니다.'); }
});
$('#btn-link').addEventListener('click', async () => {
  let code = $('#f-link').value.trim().replace(/\s+/g, '');
  if (code.includes('-')) code = code.toUpperCase();
  if (!code) { toast('다른 기기의 연결 코드를 입력해야 합니다.'); return; }
  if (code === state.config.userId) { toast('이미 이 기기의 코드입니다.'); return; }
  const server = $('#f-server').value.trim() || state.config.server;
  const token = $('#f-token').value.trim() || state.config.token;
  if (!server || !token) { toast('서버 주소와 접속 토큰을 먼저 입력해야 합니다.'); return; }
  state.config.server = server; state.config.token = token;
  let res;
  try { res = await api('/api/sync', { userId: code, since: 0, settingsTs: 0 }); }
  catch (e) { toast('불러오지 못했습니다: ' + e.message); return; }
  if (!res.settings && !(res.messages || []).length) { toast('이 코드로 저장된 내용이 없습니다. 코드를 확인해야 합니다.', 3600); return; }
  if (!confirm('이 기기의 캐릭터 설정과 대화 기록을 연결한 기기의 것으로 바꿉니다.')) return;
  await flushSync();
  Object.assign(state.config, { userId: code, syncSince: 0, settingsTs: 0, assetsTs: 0, migrated: true, clearedAt: res.clearedAt || 0 });
  writeLS('cc.config', state.config); saveConfigForSW();
  await clearMsgs();
  Object.keys(state.rooms).forEach((k) => { state.rooms[k] = []; });
  state.messages = roomOf(state.cur);
  await syncNow();
  state.messages = roomOf(state.cur);
  if (window.Notification && Notification.permission === 'granted') subscribePush(false).catch(() => {});
  openSettings();
  applyTheme(); render(true);
  toast('연결되었습니다. 이제 두 기기가 캐릭터를 공유합니다.', 3200);
});

// ------------------------------------------------------------------ notifications
function b64ToU8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function updateNotifyStatus(extra) {
  let t = '';
  if (!('Notification' in window) || !('serviceWorker' in navigator)) t = '이 브라우저는 알림을 지원하지 않습니다.';
  else if (isIOS() && !isStandalone()) t = '아이폰은 홈 화면에 추가한 앱에서만 알림을 켤 수 있습니다.';
  else if (Notification.permission === 'granted') t = '알림이 켜져 있습니다.';
  else if (Notification.permission === 'denied') t = '알림이 차단되어 있습니다. 설정 → 알림에서 허용해야 합니다.';
  else t = '알림이 꺼져 있습니다.';
  $('#notify-status').textContent = extra || t;
  const on = !!(window.Notification && Notification.permission === 'granted' && !(isIOS() && !isStandalone()));
  const off = !on && !!(window.Notification && Notification.permission === 'denied');
  $('#notify-card').classList.toggle('on', on);
  $('#notify-card').classList.toggle('off', off);
  $('#notify-title').textContent = on ? '알림 켜짐' : off ? '알림 차단됨' : '알림 꺼짐';
  if (!extra) $('#notify-status').textContent = on ? '이 기기에서 선톡·전화 알림을 받습니다.' : t;
  $('#btn-notify').textContent = (window.Notification && Notification.permission === 'granted') ? '다시 연결' : '알림 켜기';
}
async function subscribePush(ask) {
  const { server, token } = Object.assign({}, state.config, { server: $('#f-server').value.trim() || state.config.server, token: $('#f-token').value.trim() || state.config.token });
  if (!server || !token) { toast('서버 주소와 접속 토큰을 먼저 입력하고 저장해야 합니다.'); return; }
  state.config.server = server; state.config.token = token; writeLS('cc.config', state.config); saveConfigForSW();
  if (ask) {
    const p = await Notification.requestPermission();
    if (p !== 'granted') { updateNotifyStatus(); return; }
  } else if (Notification.permission !== 'granted') return;
  updateNotifyStatus('알림 연결 중입니다…');
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    sleep(8000).then(() => { throw new Error('서비스워커를 시작하지 못했습니다. sw.js와 icons 폴더가 제대로 올라갔는지 확인해야 합니다.'); })
  ]);
  let publicKey;
  try {
    const r = await fetch(server.replace(/\/+$/, '') + '/api/vapid');
    publicKey = (await r.json()).publicKey;
  } catch (e) { throw new Error('서버에 연결하지 못했습니다. 서버 주소를 확인해야 합니다.'); }
  if (!publicKey) throw new Error('서버에서 알림 키를 받지 못했습니다. Worker의 KV 연결(이름 KV)을 확인해야 합니다.');
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    const cur = sub.options && sub.options.applicationServerKey;
    const same = cur && btoa(String.fromCharCode(...new Uint8Array(cur))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === publicKey;
    if (!same) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(publicKey) });
  await api('/api/subscribe', { subscription: sub.toJSON() });
  syncSettings();
  if (ask) updateNotifyStatus('알림이 켜졌습니다. 테스트 알림으로 확인할 수 있습니다.');
}
$('#btn-notify').addEventListener('click', () => {
  if (isIOS() && !isStandalone()) { updateNotifyStatus(); return; }
  subscribePush(true).catch((e) => { updateNotifyStatus('알림 연결 실패: ' + e.message); toast('알림 연결 실패: ' + e.message, 4500); });
});
$('#btn-test').addEventListener('click', () => {
  api('/api/test-push', { cid: state.cur }).then((r) => toast(r.ok ? '테스트 알림을 보냈습니다. 앱을 닫고 기다려 보세요.' : '알림 전송 실패 (' + r.status + ')'))
    .catch((e) => toast(e.message));
});
$('#btn-call-now').addEventListener('click', async () => {
  const btn = $('#btn-call-now');
  if (btn.disabled || state.call) return;
  btn.disabled = true;
  try {
    const { item } = await api('/api/call-now', { cid: state.cur });
    $('#settings').hidden = true; applyTheme(); render(true);
    await sleep(1200);
    showIncoming(item);
  } catch (e) { if (e.message !== 'no server') toast(e.message, 4000); }
  finally { btn.disabled = false; }
});
$('#btn-proactive-now').addEventListener('click', async () => {
  const btn = $('#btn-proactive-now');
  if (btn.disabled) return;
  btn.disabled = true;
  toast('선톡을 만드는 중입니다…', 60000);
  const why = {
    'no settings': '캐릭터 설정을 먼저 저장해야 합니다.',
    quota: '지금은 AI 사용 한도를 다 써서 선톡을 만들 수 없습니다.',
    busy: '지금 AI 서버가 붐빕니다. 잠시 뒤 다시 시도해야 합니다.',
    blocked: 'AI가 이 대화 흐름에서는 선톡을 만들지 않았습니다.'
  };
  try {
    await syncSettings();
    const r = await api('/api/proactive-now', { cid: state.cur });
    if (r.sent) {
      await pullInbox();
      $('#settings').hidden = true; applyTheme(); render(true);
      toast('선톡이 도착했습니다.');
    } else {
      toast(why[r.skipped] || '선톡을 보내지 못했습니다.', 4000);
    }
  } catch (e) { toast(e.message, 4000); }
  finally { btn.disabled = false; }
});

// ------------------------------------------------------------------ 장기 기억
// 최근 30개는 그대로 AI에 보내고, 그보다 오래된 대화가 20개 넘게 쌓이면 요약해서 '기억'에 합침
const MEM_WINDOW = 30, MEM_BATCH = 20;
let memBusy = false;
function memSource(cid, force) {
  const c = charById(cid) || {};
  const usable = roomOf(cid).filter((m) => !m.failed);
  const pool = force ? usable : usable.slice(0, Math.max(0, usable.length - MEM_WINDOW));
  return pool.filter((m) => m.ts > (c.memSince || 0));
}
async function updateMemory(cid, force) {
  const c = charById(cid);
  if (!c || memBusy || inQuota() || !state.config.server || !state.config.token) return 'skip';
  let pend = memSource(cid, force);
  if (!pend.length || (!force && pend.length < MEM_BATCH)) return 'none';
  pend = pend.slice(0, 200);
  memBusy = true;
  try {
    const r = await api('/api/memory', {
      cid, settings: { name: c.name }, memory: c.memory || '',
      messages: pend.map((m) => ({ role: m.role, text: m.text || '', ts: m.ts, call: m.call, dur: m.dur, hadImage: !!(m.image || m.img), fx: m.fx, emo: m.emo, myReact: m.myReact, charReact: m.charReact }))
    });
    if (r.skipped || typeof r.memory !== 'string') return r.skipped || 'fail';
    const cc = charById(cid); if (!cc) return 'skip';
    cc.memory = r.memory; cc.memSince = pend[pend.length - 1].ts; cc.memAt = Date.now();
    saveChars(); refreshView(); syncSettings();
    return 'ok';
  } finally { memBusy = false; }
}
function paintMemInfo(d) {
  $('#mem-info').textContent = '직접 입력'; return;
  const at = d.memAt ? new Date(d.memAt) : null;
  $('#mem-info').textContent = at ? `최근 정리 ${at.getMonth() + 1}월 ${at.getDate()}일 ${hhmm(d.memAt)}` : '아직 정리 전';
}

// ------------------------------------------------------------------ 메시지 길게 누르기 (복사·삭제·다시 받기)
function lastReplyGroup(cid) {
  const room = roomOf(cid);
  let i = room.length - 1;
  const g = [];
  while (i >= 0 && room[i].role === 'assistant') { if (!room[i].call) g.unshift(room[i]); i--; }
  return g;
}
function openMsgMenu(id) {
  const m = roomOf(state.cur).find((x) => x.id === id);
  if (!m) return;
  state.menuMsg = m;
  window.getSelection && window.getSelection().removeAllRanges();
  const canRegen = m.role === 'assistant' && !m.call && lastReplyGroup(state.cur).includes(m) && !state.replying;
  $('#mm-copy').hidden = !m.text || m.emo || isUnsent(m);
  // 반응 줄: 캐릭터 말풍선에만 (내가 다는 반응)
  const rr = $('.mm-react');
  rr.hidden = m.role !== 'assistant' || !!m.call;
  rr.querySelectorAll('[data-react]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.react === m.myReact)));
  $('#mm-regen').hidden = !canRegen;
  document.querySelectorAll('#list .picked').forEach((el) => el.classList.remove('picked'));
  const row = document.querySelector(`#list [data-id="${id}"]`);
  if (row) row.classList.add('picked');
  $('#msg-menu').hidden = false;
  placeMsgMenu(row);
  if (navigator.vibrate) navigator.vibrate(8);
}
// 누른 말풍선 바로 위에 메뉴를 띄움 (위쪽 자리가 모자라면 아래)
function placeMsgMenu(row) {
  const pop = $('.mm-pop'), arrow = $('.mm-arrow');
  const b = (row && row.querySelector('.bubble, .call-chip')) || row;
  if (!b) return;
  const r = b.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight, vw = window.innerWidth;
  const topLimit = ($('#top').getBoundingClientRect().bottom || 60) + 8;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), vw - w - 8);
  const above = r.top - h - 12 >= topLimit;
  pop.style.left = left + 'px';
  pop.style.top = (above ? r.top - h - 12 : Math.min(r.bottom + 12, window.innerHeight - h - 12)) + 'px';
  pop.classList.toggle('below', !above);
  arrow.style.left = Math.min(Math.max(14, r.left + r.width / 2 - left), w - 14) + 'px';
  // 반응 줄은 메뉴 바깥쪽(말풍선 반대편)에 붙임
  const rr = $('.mm-react');
  if (!rr.hidden) {
    const rw = rr.offsetWidth, rh = rr.offsetHeight, pt = parseFloat(pop.style.top);
    let rt = above ? pt - rh - 8 : pt + h + 8;
    if (above && rt < 8) rt = pt + h + 8;
    rr.style.left = Math.min(Math.max(8, r.left + r.width / 2 - rw / 2), vw - rw - 8) + 'px';
    rr.style.top = rt + 'px';
  }
}
function closeMsgMenu() {
  $('#msg-menu').hidden = true;
  document.querySelectorAll('#list .picked').forEach((el) => el.classList.remove('picked'));
  state.menuMsg = null;
}
async function deleteMsg(m) {
  const room = roomOf(m.cid);
  const i = room.indexOf(m);
  if (i >= 0) room.splice(i, 1);
  await delMsgs([m.id]);
  deletedRows.set(m.id, { id: m.id, cid: m.cid, role: m.role, ts: m.ts, del: true });
  queueSync({ id: m.id });
}
$('#msg-menu').addEventListener('click', async (e) => {
  const rb = e.target.closest('[data-react]');
  if (rb) {
    if (Date.now() - (state.menuAt || 0) < 450) return;
    const m = state.menuMsg; closeMsgMenu();
    if (!m) return;
    if (m.myReact === rb.dataset.react) delete m.myReact; else m.myReact = rb.dataset.react;
    await putMsg(m); queueSync(m); renderList();
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b && (e.target.closest('.mm-pop') || e.target.closest('.mm-react'))) return;
  if (Date.now() - (state.menuAt || 0) < 450) return;   // 방금 뜬 메뉴는 잠깐 눌러도 반응 안 함
  const m = state.menuMsg, act = b && b.dataset.act;
  closeMsgMenu();
  if (!m || !act || act === 'cancel') return;
  if (act === 'copy') {
    try { await navigator.clipboard.writeText(m.text); toast('복사했습니다.'); } catch (err) { toast('복사하지 못했습니다.'); }
  } else if (act === 'del') {
    await deleteMsg(m); renderList(); toast('메시지를 지웠습니다.');
  } else if (act === 'regen') {
    if (state.replying) return;
    for (const x of lastReplyGroup(state.cur)) await deleteMsg(x);
    state.error = false; renderList(true);
    reply(0, state.cur);
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#msg-menu').hidden) closeMsgMenu(); });
(function longPress() {
  const list = $('#list');
  let t = null, sx = 0, sy = 0, fired = false;
  const target = (e) => { const row = e.target.closest('.msg[data-id]'); return row && e.target.closest('.bubble, .call-chip') ? row : null; };
  list.addEventListener('touchstart', (e) => {
    fired = false;
    const row = target(e); if (!row) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    clearTimeout(t); t = setTimeout(() => { t = null; fired = true; state.menuAt = Date.now(); openMsgMenu(row.dataset.id); }, 480);
  }, { passive: true });
  list.addEventListener('touchmove', (e) => { if (t && Math.hypot(e.touches[0].clientX - sx, e.touches[0].clientY - sy) > 10) { clearTimeout(t); t = null; } }, { passive: true });
  // 메뉴가 뜬 뒤 손을 떼는 동작은 무시 (그 자리 버튼이 눌리거나 글자가 선택되지 않게)
  const end = (e) => { clearTimeout(t); t = null; if (fired) { fired = false; if (e.cancelable) e.preventDefault(); } };
  list.addEventListener('touchend', end, { passive: false });
  $('#msg-menu').addEventListener('touchend', end, { passive: false });
  ['touchcancel', 'scroll'].forEach((ev) => list.addEventListener(ev, () => { clearTimeout(t); t = null; }, { passive: true }));
  // 컴퓨터: 오른쪽 클릭
  list.addEventListener('contextmenu', (e) => { const row = target(e); if (row) { e.preventDefault(); if (!fired) state.menuAt = 0; openMsgMenu(row.dataset.id); } });
})();

// ------------------------------------------------------------------ 대화 목록 (캐릭터 선택)
function listTime(ts) {
  if (dayKey(ts) === dayKey(Date.now())) return hhmm(ts);
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (dayKey(ts) === dayKey(y)) return '어제';
  const d = new Date(ts); return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}
function previewOf(m) {
  if (!m) return { t: '대화를 시작해 보세요.', cls: 'empty' };
  if (m.call) return m.call === 'done' ? { t: '음성 통화 ' + fmtDur(m.dur) } : { t: m.call === 'missed' ? '부재중 전화' : '거절한 전화', cls: 'bad' };
  if (m.image || (m.img && !m.text)) return { t: '사진' };
  if (m.emo) return { t: '이모티콘' };
  if (isUnsent(m)) return { t: '메시지 전송 취소', cls: 'empty' };
  if (m.fx === 'secret') return { t: '가려진 메시지' };
  return { t: m.text || '' };
}
function roomAvatar(c, cls) {
  const st = c.avatar ? `background-image:url('${c.avatar}')` : `background-image:linear-gradient(135deg,${tint(hexRgb(c.accent || '#2EA3E0'), 0.5)},${c.accent || '#2EA3E0'})`;
  return `<span class="r-av ${cls || ''}" style="${st}">${c.avatar ? '' : esc((c.name || '?').slice(0, 1))}</span>`;
}
const PHONE_X = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PHONE}<path d="m15 3 5 5M20 3l-5 5"/></svg>`;
function renderRooms() {
  const kakao = state.app.theme === 'kakao';
  const items = state.chars.map((c) => {
    const room = roomOf(c.id), vis = room.filter((m) => !isNarr(m)), last = vis[vis.length - 1], n = unreadOf(c.id), pv = previewOf(last);
    const acc = c.accent || '#2EA3E0';
    const pvHtml = pv.cls === 'bad' ? `<span class="bad">${kakao ? '' : PHONE_X}${esc(pv.t)}</span>` : `<span class="${pv.cls || ''}">${esc(pv.t)}</span>`;
    const label = `${c.name}${n ? ', 안 읽은 메시지 ' + n + '개' : ''}`;
    if (kakao) {
      return `<li><button type="button" class="r-row" data-room="${c.id}" aria-label="${esc(label)}">${roomAvatar(c, 'sq')}
        <span class="r-mid"><b>${esc(c.name)}</b><span class="r-pv">${pvHtml}</span></span>
        <span class="r-side"><time>${last ? listTime(last.ts) : ''}</time>${n ? `<i class="r-badge" style="background:${acc}">${n > 99 ? '99+' : n}</i>` : ''}</span></button></li>`;
    }
    return `<li><button type="button" class="r-row" data-room="${c.id}" aria-label="${esc(label)}"><i class="r-dot" style="${n ? 'background:' + acc : ''}"></i>${roomAvatar(c)}
      <span class="r-mid"><span class="r-line"><b>${esc(c.name)}</b><time>${last ? listTime(last.ts) : ''}</time><svg width="7" height="12" viewBox="0 0 6 10" fill="none" stroke="#C4C4C7" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m1 1 4 4-4 4"/></svg></span><span class="r-pv">${pvHtml}</span></span></button></li>`;
  }).join('');
  const left = MAX_CHARS - state.chars.length;
  const plus = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  const add = '';   // 목록 아래 "캐릭터 추가" 줄은 뺌 (위쪽 아이콘으로 추가)
  const head = kakao
    ? `<div class="r-head kk"><h1>채팅</h1>${left > 0 ? `<button type="button" class="icon-btn" data-add-char aria-label="캐릭터 추가"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4V5Z"/><path d="M12 8v5M9.5 10.5h5"/></svg></button>` : ''}</div>`
    : `<div class="r-head im"><span></span>${left > 0 ? `<button type="button" class="icon-btn" data-add-char aria-label="캐릭터 추가"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h8"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>` : ''}</div><h1 class="r-title">메시지</h1>`;
  const el = $('#rooms');
  el.className = kakao ? 'kk' : 'im';
  el.innerHTML = `<div class="r-wrap">${head}<ul class="r-list">${items}</ul>${add}</div>`;
}
function openList() {
  state.view = 'list';
  if (state.search !== null) { state.search = null; state.searchHits = []; }
  renderRooms();
  $('#rooms').hidden = false;
  $('#rooms').scrollTop = 0;
}
function openRoom(cid) {
  if (!charById(cid)) return;
  state.cur = cid;
  state.view = 'room';
  state.messages = roomOf(cid);
  state.search = null; state.searchHits = []; state.error = false;
  saveChars(); refreshView();
  $('#rooms').hidden = true;
  applyTheme(); render(true); updateSendBtn();
  markSeen(cid).then(() => { if (!unreadOthers() && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {}); });
}
function addChar() {
  if (state.chars.length >= MAX_CHARS) return;
  const used = state.chars.map((c) => (c.accent || '').toUpperCase());
  const id = 'c' + Date.now().toString(36);
  const base = omit(DEFAULT_SETTINGS, APP_KEYS);
  state.chars.push(Object.assign(base, {
    id, name: '캐릭터', avatar: '',
    accent: CHAR_COLORS.find((c) => !used.includes(c.toUpperCase())) || CHAR_COLORS[0],
    proactive: false, callFreq: '끄기'   // 새 캐릭터는 선톡·전화 꺼진 채로 시작
  }));
  state.rooms[id] = [];
  saveChars();
  syncSettings();
  openRoom(id);
  state.setTab = 'char';
  openSettings();
}

// ------------------------------------------------------------------ 프로필 창 (프사·이름 누르면)
function agoText(ts) {
  const d = Math.floor((Date.now() - ts) / 86400e3);
  if (d <= 0) { const h = Math.floor((Date.now() - ts) / 3600e3); return h <= 0 ? '방금' : h + '시간 전'; }
  return d + '일 전';
}
function renderProfile() {
  const s = state.settings, p = state.profiles[state.cur] || {};
  const av = s.avatar ? `<div class="pf-av" style="background-image:url('${s.avatar}')"></div>` : `<div class="pf-av">${esc((s.name || '?').slice(0, 1))}</div>`;
  if (state.settings.theme !== 'kakao') { $('#profile').innerHTML = profileIM(s, p); return; }
  $('#profile').innerHTML = `<div class="pf-in">
    <div class="pf-top"><button type="button" class="icon-btn" id="profile-close" aria-label="닫기"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>${p.at ? `<span class="pf-chip">상태메시지 · ${agoText(p.at)} 변경</span>` : ''}</div>
    ${p.bg ? `<div class="pf-bg"><span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>배경 사진</span><p>${esc(p.bg)}</p></div>` : ''}
    <div class="pf-me">${av}<div class="pf-name">${esc(s.name)}</div><div class="pf-status${p.status ? '' : ' empty'}">${esc(p.status || '상태메시지가 없습니다.')}</div></div>
    <div class="pf-line"></div>
    <div class="pf-acts">
      <button type="button" id="profile-back"><span><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4V5Z"/></svg></span>대화로 돌아가기</button>
      <button type="button" data-open-settings><span><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg></span>연락처 설정</button>
    </div></div>`;
}
// 아이메시지 테마 프로필: 옛날 iOS 연락처 느낌 (회색 바탕 + 아래에서 올라오는 안개 위 배경 사진 박스)
function profileIM(s, p) {
  const av = s.avatar ? `<div class="pfi-av" style="background-image:url('${s.avatar}')"></div>` : `<div class="pfi-av">${esc((s.name || '?').slice(0, 1))}</div>`;
  const IMG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>';
  return `<div class="pfi-cover" aria-hidden="true"></div><div class="pfi-in">
    <div class="pfi-nav"><button type="button" id="profile-close"><svg width="13" height="21" viewBox="0 0 13 21" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 2 2.5 10.5 11 19"/></svg>뒤로</button><button type="button" data-open-settings>편집</button></div>
    <div class="pfi-head">${av}<div class="pfi-name">${esc(s.name)}</div>
      <div class="pfi-status${p.status ? '' : ' empty'}">${esc(p.status || '상태메시지가 없습니다.')}</div>
      ${p.at ? `<div class="pfi-at">${agoText(p.at)} 변경</div>` : ''}
      <div class="pfi-acts">
        <button type="button" id="profile-back"><i><svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3C6.5 3 2 6.9 2 11.6c0 2.6 1.4 4.9 3.6 6.5-.2 1.4-1 2.6-1.9 3.4 2 0 3.8-.7 5.1-1.7 1 .3 2.1.4 3.2.4 5.5 0 10-3.9 10-8.6S17.5 3 12 3Z"/></svg></i><span>메시지</span></button>
        <button type="button" id="pfi-now"><i><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4h-4"/></svg></i><span class="pfi-lb">상태 바꾸기</span></button>
      </div></div>
    ${p.bg ? `<div class="pfi-bg"><span>${IMG}배경 사진</span><p>${esc(p.bg)}</p></div>` : ''}
  </div>`;
}
function openProfile() {
  closeEmoPanel();
  renderProfile();
  const el = $('#profile'), s = state.settings, photo = s.wall === 'custom' && state.wallImages[state.cur];
  el.classList.toggle('has-photo', !!photo);
  el.style.setProperty('--pf-photo', photo ? `url("${photo}")` : 'none');
  el.hidden = false;
  // 아이폰 맨 위 상태 표시줄도 프로필 배경색으로 (흰 띠가 뚝 끊기지 않게)
  document.querySelector('meta[name=theme-color]').setAttribute('content', s.theme !== 'kakao' ? '#F2F2F7' : photo ? '#1B2633' : pfTop(s.accent || '#2EA3E0'));
}
// 안개 배경 맨 위 색 (포인트 컬러 30% + 회청색)
function pfTop(hex) { const a = hexRgb(hex), b = [118, 129, 141]; return 'rgb(' + a.map((c, i) => Math.round(c * 0.3 + b[i] * 0.7)).join(',') + ')'; }
function closeProfile() {
  $('#profile').hidden = true;
  document.querySelector('meta[name=theme-color]').setAttribute('content', '#FFFFFF');
}
document.addEventListener('click', (e) => { if (e.target.closest('#profile-back')) closeProfile(); });
// 상태메시지 지금 바꾸기 (설정 타일·아이메시지 프로필 버튼 공용)
async function profileNow(btn, label) {
  if (btn.disabled) return;
  btn.disabled = true;
  const orig = label.textContent;
  label.textContent = '바꾸는 중…';
  try {
    await syncSettings();
    const r = await api('/api/profile-now', { cid: state.cur });
    if (r.ok && r.profile) {
      state.profiles[state.cur] = r.profile; writeLS('cc.profiles', state.profiles);
      $('#settings').hidden = true; applyTheme(); render(true); openProfile();
      toast('상태메시지가 바뀌었습니다.');
    } else toast(r.skipped === 'quota' ? '지금은 AI 사용 한도를 다 써서 바꿀 수 없습니다.' : '상태메시지를 바꾸지 못했습니다.', 3600);
  } catch (e) { toast(e.message, 4000); }
  finally { btn.disabled = false; label.textContent = orig; }
}
$('#btn-profile-now').addEventListener('click', () => { const b = $('#btn-profile-now'); profileNow(b, b.lastChild); });
document.addEventListener('click', (e) => { const b = e.target.closest('#pfi-now'); if (b) profileNow(b, b.querySelector('.pfi-lb')); });

// ------------------------------------------------------------------ 이모티콘 판
function emoPanelHtml() {
  const mine = state.settings.emoMe || {};
  const keys = EMO_KEYS.filter((k) => mine[k]);
  if (!keys.length) return '<p class="emo-empty">아직 넣은 이모티콘이 없습니다.<br>설정 → 꾸미기 → 이모티콘에서 넣을 수 있습니다.</p>';
  return `<div class="emo-grid">${keys.map((k) => `<button type="button" data-send-emo="${k}" aria-label="${k} 이모티콘 보내기"><img src="${mine[k]}" alt="" draggable="false"><span>${k}</span></button>`).join('')}</div>`;
}
function openEmoPanel() {
  if (!state.settings.emoOn) return;
  const el = $('#emo-panel');
  el.innerHTML = emoPanelHtml();
  el.hidden = false;
  $('#msg').blur();
  $('#composer').classList.add('emo-open');
  const l = $('#list'); l.scrollTop = l.scrollHeight;
}
function closeEmoPanel() {
  const el = $('#emo-panel'); if (!el || el.hidden) return;
  el.hidden = true; $('#composer').classList.remove('emo-open');
}
$('#btn-emo').addEventListener('click', () => { if ($('#emo-panel').hidden) openEmoPanel(); else closeEmoPanel(); });
$('#msg').addEventListener('focus', closeEmoPanel);
$('#emo-panel').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-send-emo]'); if (!b) return;
  closeEmoPanel();
  const cid = state.cur;
  state.error = false;
  await addMessage({ cid, role: 'user', text: '', emo: b.dataset.sendEmo, read: false });
  renderList(true);
  clearTimeout(state.replyTimer);
  state.replyTimer = setTimeout(() => reply(0, cid), 1400);
});
// 아이메시지 테마: + 버튼 → 사진 / 이모티콘
function openPlusMenu() {
  const m = $('#plus-menu'), r = $('#btn-photo').getBoundingClientRect();
  m.hidden = false;
  const pop = m.querySelector('.pm-pop');
  pop.style.left = Math.max(8, r.left) + 'px';
  pop.style.bottom = (window.innerHeight - r.top + 8) + 'px';
}
$('#plus-menu').addEventListener('click', (e) => {
  const b = e.target.closest('[data-plus]');
  $('#plus-menu').hidden = true;
  if (!b) return;
  if (b.dataset.plus === 'photo') $('#file').click(); else openEmoPanel();
});

// ------------------------------------------------------------------ 보내기 길게 누르기: 가려서 보내기 / 보냈다가 취소 / 크게 보내기
function openSendMenu() {
  if (!$('#msg').value.trim()) return;
  const m = $('#send-menu'), r = $('#btn-send').getBoundingClientRect();
  m.hidden = false;
  const pop = m.querySelector('.sm-pop');
  pop.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  pop.style.bottom = (window.innerHeight - r.top + 8) + 'px';
  if (navigator.vibrate) navigator.vibrate(8);
}
$('#send-menu').addEventListener('click', (e) => {
  if (Date.now() - (state.sendMenuAt || 0) < 450) return;
  const b = e.target.closest('[data-fx]');
  $('#send-menu').hidden = true;
  if (b) send(b.dataset.fx);
});
(function sendLongPress() {
  const btn = $('#btn-send');
  let t = null, fired = false;
  btn.addEventListener('touchstart', () => {
    fired = false; clearTimeout(t);
    t = setTimeout(() => { t = null; fired = true; state.sendMenuAt = Date.now(); openSendMenu(); }, 450);
  }, { passive: true });
  const end = (e) => { clearTimeout(t); t = null; if (fired) { state.sendSkip = true; setTimeout(() => { state.sendSkip = false; }, 600); if (e.cancelable) e.preventDefault(); } };
  btn.addEventListener('touchend', end, { passive: false });
  btn.addEventListener('touchmove', () => { clearTimeout(t); t = null; }, { passive: true });
  btn.addEventListener('contextmenu', (e) => { e.preventDefault(); state.sendMenuAt = 0; openSendMenu(); });
})();

// ------------------------------------------------------------------ boot
// ------------------------------------------------------------------ 키보드 대응 (iOS)
// 키보드가 올라오면 보이는 영역 높이에 앱을 맞추고, 페이지가 위로 밀리지 않게 되돌립니다.
(function keepLayoutWithKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const list = () => $('#list');
  let fullH = window.innerHeight;
  const fit = () => {
    const l = list();
    const nearBottom = l.scrollHeight - l.scrollTop - l.clientHeight < 80;
    document.documentElement.style.setProperty('--app-h', vv.height + 'px');
    const shift = vv.offsetTop ? `translateY(${vv.offsetTop}px)` : '';
    $('#app').style.transform = shift;
    $('#settings').style.transform = shift;
    if (vv.offsetLeft) window.scrollTo(0, 0);
    if (vv.height > fullH) fullH = vv.height;
    document.body.classList.toggle('kb-open', fullH - vv.height > 120);
    window.scrollTo(0, 0);
    if (nearBottom) l.scrollTop = l.scrollHeight;
  };
  vv.addEventListener('resize', () => {
    fit();
    // 설정 화면에서 누른 입력칸이 키보드에 가리지 않게, 설정 화면 안에서 스크롤합니다
    const el = document.activeElement;
    if (el && el.closest && el.closest('#settings')) setTimeout(() => el.scrollIntoView({ block: 'center' }), 60);
  });
  vv.addEventListener('scroll', fit);
  document.addEventListener('focusin', (e) => {
    if (e.target.closest && e.target.closest('#settings') && document.body.classList.contains('kb-open')) {
      setTimeout(() => e.target.scrollIntoView({ block: 'center' }), 60);
    }
  });
  window.addEventListener('orientationchange', () => { fullH = 0; setTimeout(fit, 300); });
  fit();
})();

// 카카오톡 테마: 대화 목록이 반투명 헤더 밑으로 흘러가게, 헤더 높이를 변수로 둠
if (window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty('--top-h', $('#top').offsetHeight + 'px')).observe($('#top'));

(async function boot() {
  try {
    for (const ch of state.chars) state.wallImages[ch.id] = await getBlob('wall:' + ch.id);
    // 예전 공통 배경 사진 → 모든 방으로 옮김
    const legacy = await getBlob('wallImage');
    if (legacy) {
      for (const ch of state.chars) if (!state.wallImages[ch.id]) { state.wallImages[ch.id] = legacy; await putBlob('wall:' + ch.id, legacy); }
      await putBlob('wallImage', null);
    }
  } catch (e) { /* 없음 */ }
  applyTheme();
  try {
    const seen = new Set();
    const all = (await allMsgs()).sort((a, b) => a.ts - b.ts).filter((m) => (seen.has(m.id) ? false : seen.add(m.id)));
    for (const m of all) {
      m.cid = m.cid || 'c1';
      if (state.rooms[m.cid]) state.rooms[m.cid].push(m);
    }
    for (const k of Object.keys(state.rooms)) state.rooms[k] = state.rooms[k].slice(-400);
  } catch (e) { /* 비어 있음 */ }
  // 알림을 눌러 열었으면 그 캐릭터 방으로
  const q = new URLSearchParams(location.search).get('room');
  if (q && charById(q)) state.cur = q;
  if (q) history.replaceState(null, '', location.pathname);
  state.messages = roomOf(state.cur);
  saveChars(); refreshView(); applyTheme();
  markSeen(state.cur);
  render(true);
  updateSendBtn();
  if (isIOS() && !isStandalone() && !readLS('cc.hint', false)) $('#install-hint').hidden = false;
  $('#install-close').addEventListener('click', () => { $('#install-hint').hidden = true; writeLS('cc.hint', true); });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data === 'inbox') pullInbox();
      if (e.data && e.data.type === 'open') pullInbox().then(() => { if (!state.call) { $('#settings').hidden = true; openRoom(e.data.cid); } });
    });
  }
  saveConfigForSW();
  if (window.Notification && Notification.permission === 'granted') subscribePush(false).catch(() => {});
  syncThenPull();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { syncThenPull(); if (state.view === 'room') markSeen(state.cur).then(() => renderTop()); }
    else flushSync();
  });
})();

/* ■ Syringe ■ */
// =====================================================================
//  AI 캐릭터 메신저 · Cloudflare Worker
//  - POST /api/chat       : AI 답장 생성 (사진 인식 포함)
//  - POST /api/settings   : 캐릭터 설정 동기화 (선톡용)
//  - GET  /api/vapid      : 푸시 공개키
//  - POST /api/subscribe  : 푸시 구독 저장
//  - GET  /api/peek       : 최근 알림 내용 (서비스워커가 알림에 실제 메시지를 띄울 때 씀)
//  - POST /api/ack        : 앱이 답장을 받았음을 알림 (못 받았으면 몇 초 뒤 알림으로 보냄)
//  - POST /api/inbox      : 받은 선톡 가져오기 + 비우기 (앱 열 때)
//  - POST /api/test-push  : 테스트 알림
//  - POST /api/sync      : 설정·대화 동기화 (연결 코드로 묶인 기기끼리)
//  - POST /api/log       : 대화 글자 기록 올리기 (월별 보관, 사진은 제외)
//  - POST /api/assets    : 프로필 사진·배경 사진(방마다)·말풍선 장식 올리기 / 받기
//  - POST /api/call       : 전화 결과 알리기 (받음·거절·통화 종료·부재중) → 캐릭터 반응 메시지
//  - POST /api/call-now   : 전화 지금 받기 (테스트용)
//  - POST /api/profile-now: 상태메시지·배경사진 지금 바꾸기 (테스트용, 크론이 며칠에 한 번씩도 바꿈)
//  - scheduled()          : 30분마다 선톡·전화 여부 판단 → 메시지 생성/전화 → 푸시 (캐릭터 최대 3명, 한 번에 한 명만 연락)
//
//  필요한 설정 (Cloudflare 대시보드 → Worker → Settings)
//  - KV 바인딩 이름: KV
//  - Secret: GEMINI_API_KEY, APP_TOKEN
//  - (선택) 변수: MODEL, FALLBACK_MODEL(붐빌 때 쓸 예비 모델), VAPID_SUBJECT, PROVIDER(claude로 바꾸면 ANTHROPIC_API_KEY 사용)
// =====================================================================

const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5';
const HISTORY_KEEP = 40;          // 서버에 보관하는 최근 대화 수 (선톡 맥락용)
const SEND_HISTORY = 30;          // AI에 보내는 최근 대화 수
const FREQ = { '끄기': 0, '하루 1회': 1, '하루 2~3회': 2.5, '하루 4~5회': 4.5 };
const ACTIVE_FROM = 9, ACTIVE_TO = 24; // 한국 시간 기준 선톡 가능 시간대 (9시~자정)
const CALL_FREQ = { '끄기': 0, '가끔': 0.4, '하루 1회': 1, '하루 2~3회': 2.5 };
const CALL_FROM = 10, CALL_TO = 23;    // 전화 가능 시간대 (10시~23시)
const RING_MS = 35000;                 // 한 번 울리는 시간
const CONTACT_GAP = 60 * 60e3;        // 한 캐릭터가 연락한 뒤 다른 캐릭터도 쉬는 시간

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/vapid') {
        const v = await getVapid(env);
        return json({ publicKey: v.pub });
      }
      if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);

      if (url.pathname === '/api/chat' && request.method === 'POST') return await handleChat(request, env, ctx);
      if (url.pathname === '/api/ack' && request.method === 'POST') {
        const { userId, replyId } = await request.json();
        const u = await loadUser(env, userId);
        if (u.pendingReply && u.pendingReply.id === replyId) { u.pendingReply = null; await saveUser(env, userId, u); }
        return json({ ok: true });
      }
      if (url.pathname === '/api/settings' && request.method === 'POST') {
        const { userId, settings } = await request.json();
        const u = await loadUser(env, userId);
        u.settings = settings;
        u.settingsTs = Date.now();
        // 지운 캐릭터의 기록 정리
        const ids = new Set(charsOf(u).map((c) => c.id));
        for (const k of Object.keys(u.hist || {})) if (!ids.has(k)) delete u.hist[k];
        for (const k of Object.keys(u.cm || {})) if (!ids.has(k)) delete u.cm[k];
        await saveUser(env, userId, u);
        return json({ ok: true, settingsTs: u.settingsTs });
      }
      if (url.pathname === '/api/subscribe' && request.method === 'POST') {
        const { userId, subscription } = await request.json();
        const u = await loadUser(env, userId);
        const subs = getSubs(u).filter((x) => x.endpoint !== subscription.endpoint);
        subs.push(subscription);
        u.subs = subs.slice(-5);
        delete u.sub;
        await saveUser(env, userId, u);
        return json({ ok: true });
      }
      if (url.pathname === '/api/peek') {
        const u = await loadUser(env, url.searchParams.get('userId'));
        const items = (u.lastPush && u.lastPush.items) || u.inbox || [];
        return json({ title: notifyTitle(charsOf(u)[0]), items });
      }
      if (url.pathname === '/api/inbox' && request.method === 'POST') {
        const { userId } = await request.json();
        const u = await loadUser(env, userId);
        const items = u.inbox || [];
        // 비어 있으면 쓰지 않음 (KV 쓰기 절약 + 다른 기기와 덮어쓰기 경쟁 방지)
        if (items.length || !u.lastUser || Date.now() - u.lastUser > 10 * 60e3) {
          u.inbox = [];
          u.lastUser = Date.now();
          await saveUser(env, userId, u);
        }
        return json({ items });
      }
      if (url.pathname === '/api/test-push' && request.method === 'POST') {
        const { userId, cid } = await request.json();
        const u = await loadUser(env, userId);
        if (!getSubs(u).length) return json({ error: '알림 구독 정보가 없습니다.' }, 400);
        const c = cidOf(cid);
        const t = { id: uid(), cid: c, title: notifyTitle(settingsOf(u, c)), text: '테스트 알림입니다.', ts: Date.now(), test: true };
        u.inbox = (u.inbox || []).concat([t]);
        u.lastPush = { items: [t], at: Date.now() };
        await saveUser(env, userId, u);
        const r = await pushAll(env, userId, u);
        return json({ ok: r.ok, status: r.status });
      }
      if (url.pathname === '/api/sync' && request.method === 'POST') {
        const { userId, since, settingsTs } = await request.json();
        const u = await loadUser(env, userId);
        const out = { now: Date.now(), settingsTs: u.settingsTs || 0, assetsTs: u.assetsTs || 0, clearedAt: u.clearedAt || 0, cleared: u.cleared || {}, profiles: u.profiles || {} };
        if (u.settings && (u.settingsTs || 0) > (settingsTs || 0)) out.settings = u.settings;
        out.messages = await readLog(env, userId, u, since || 0);
        return json(out);
      }
      if (url.pathname === '/api/log' && request.method === 'POST') {
        const { userId, messages } = await request.json();
        const u = await loadUser(env, userId);
        const before = (u.months || []).length;
        await appendLog(env, userId, u, (messages || []).slice(0, 500));
        if ((u.months || []).length !== before) await saveUser(env, userId, u);
        return json({ ok: true, now: Date.now() });
      }
      if (url.pathname === '/api/clear-log' && request.method === 'POST') {
        const { userId, cid } = await request.json();
        const u = await loadUser(env, userId);
        if (!cid) {
          for (const mk of u.months || []) await env.KV.delete('log:' + userId + ':' + mk);
          u.months = []; u.history = []; u.hist = {}; u.inbox = []; u.clearedAt = Date.now();
          await saveUser(env, userId, u);
          return json({ ok: true, clearedAt: u.clearedAt });
        }
        // 이 방(캐릭터)만 지우기
        const c = cidOf(cid);
        for (const mk of u.months || []) {
          const key = 'log:' + userId + ':' + mk;
          const list = (await env.KV.get(key, 'json')) || [];
          const keep = list.filter((m) => (m.cid || 'c1') !== c);
          if (keep.length !== list.length) await env.KV.put(key, JSON.stringify(keep));
        }
        setHist(u, c, []);
        u.inbox = (u.inbox || []).filter((x) => (x.cid || 'c1') !== c);
        u.cleared = Object.assign({}, u.cleared, { [c]: Date.now() });
        await saveUser(env, userId, u);
        return json({ ok: true, cleared: u.cleared });
      }
      if (url.pathname === '/api/assets' && request.method === 'POST') {
        const body = await request.json();
        const u = await loadUser(env, body.userId);
        const a = (await env.KV.get('assets:' + body.userId, 'json')) || {};
        a.avatars = a.avatars || {};
        if (a.avatar && !a.avatars.c1) a.avatars.c1 = a.avatar;
        delete a.avatar;
        a.decos = a.decos || {};
        // 배경 사진: 방마다 따로 { cid: dataURL }. 예전엔 하나를 모든 방이 같이 씀 → 각 방으로 옮김
        if (!a.walls) {
          a.walls = {};
          if (a.wallImage) for (const c of charsOf(u)) a.walls[c.id] = a.wallImage;
          delete a.wallImage;
        }
        a.emos = a.emos || {};
        if (body.get) return json({ avatars: a.avatars, decos: a.decos, walls: a.walls, emos: a.emos, assetsTs: u.assetsTs || 0 });
        // 이모티콘 PNG: { cid: { me: { 기쁨: url, … }, ch: { … } } } (방 단위로 통째로 바꿈)
        if (body.emos) for (const [k, v] of Object.entries(body.emos)) {
          const clean = (o) => { const r = {}; for (const [kk, vv] of Object.entries(o || {})) if (EMO_KEYS.includes(kk) && typeof vv === 'string' && vv.startsWith('data:image/')) r[kk] = vv; return r; };
          const e = { me: clean(v && v.me), ch: clean(v && v.ch) };
          if (Object.keys(e.me).length || Object.keys(e.ch).length) a.emos[cidOf(k)] = e; else delete a.emos[cidOf(k)];
        }
        if (body.walls) for (const [k, v] of Object.entries(body.walls)) { if (v) a.walls[cidOf(k)] = v; else delete a.walls[cidOf(k)]; }
        // 말풍선 장식 PNG: { cid: { npc, pc } }
        if (body.decos) for (const [k, v] of Object.entries(body.decos)) {
          const d = Object.assign({}, a.decos[cidOf(k)], v || {});
          if (!d.npc) delete d.npc; if (!d.pc) delete d.pc;
          if (d.npc || d.pc) a.decos[cidOf(k)] = d; else delete a.decos[cidOf(k)];
        }
        if (body.avatars) for (const [k, v] of Object.entries(body.avatars)) { if (v) a.avatars[cidOf(k)] = v; else delete a.avatars[cidOf(k)]; }
        if ('avatar' in body) { if (body.avatar) a.avatars.c1 = body.avatar; else delete a.avatars.c1; }
        if ('wallImage' in body) { for (const c of charsOf(u)) { if (body.wallImage) a.walls[c.id] = body.wallImage; else delete a.walls[c.id]; } }   // 예전 앱
        await env.KV.put('assets:' + body.userId, JSON.stringify(a));
        u.assetsTs = Date.now();
        await saveUser(env, body.userId, u);
        return json({ ok: true, assetsTs: u.assetsTs });
      }
      if (url.pathname === '/api/call' && request.method === 'POST') return await handleCallResult(request, env);
      if (url.pathname === '/api/memory' && request.method === 'POST') return await handleMemory(request, env);
      if (url.pathname === '/api/call-now' && request.method === 'POST') {
        const { cid } = await request.json();
        const now = Date.now();
        return json({ item: { id: uid(), cid: cidOf(cid), call: 'ring', text: '전화가 왔습니다.', ts: now, until: now + RING_MS, manual: true } });
      }
      if (url.pathname === '/api/profile-now' && request.method === 'POST') {
        const { userId, cid } = await request.json();
        const r = await profileFor(env, userId, cidOf(cid));
        return json(r);
      }
      if (url.pathname === '/api/proactive-now' && request.method === 'POST') {
        const { userId, cid } = await request.json();
        const res = await proactiveFor(env, userId, cidOf(cid), true);
        return json(res);
      }
      return json({ error: 'not found' }, 404);
    } catch (err) {
      return json({ error: String(err && err.message || err) }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const users = [...new Set((await env.KV.get('users', 'json')) || [])];
    for (const id of users) {
      ctx.waitUntil(contactTick(env, id).catch(() => {}).then(() => profileTick(env, id)).catch(() => {}));
    }
  }
};

// 30분마다 한 사람당: 한도 풀린 뒤 다시 연락 → 선톡 → 전화. 한 번에 캐릭터 한 명만 연락함
async function contactTick(env, userId) {
  if (await resumeFor(env, userId)) return;
  const u = await loadUser(env, userId);
  if (u.lastContact && Date.now() - u.lastContact < CONTACT_GAP) return;
  const ids = charsOf(u).map((c) => c.id).sort(() => Math.random() - 0.5);
  for (const cid of ids) {
    const p = await proactiveFor(env, userId, cid, false);
    if (p && p.sent) return;
  }
  for (const cid of ids) {
    const c = await callFor(env, userId, cid);
    if (c && !c.skipped) return;
  }
}

// ---------------------------------------------------------------- 상태메시지·배경사진 (가끔 캐릭터가 스스로 바꿈)
// u.profiles = { cid: { status, bg, at, next } }. 앱은 /api/sync로 받아 감
const PROFILE_SCHEMA = {
  type: 'OBJECT',
  properties: { status: { type: 'STRING', description: '프로필 상태메시지' }, bg: { type: 'STRING', description: '프로필 배경사진 묘사' } },
  required: ['status', 'bg'], propertyOrdering: ['status', 'bg']
};
async function profileTick(env, userId) {
  const h = kstHour();
  if (h < ACTIVE_FROM || h >= ACTIVE_TO) return;
  const u = await loadUser(env, userId);
  const now = Date.now();
  if (u.quotaUntil && now < u.quotaUntil) return;
  const due = charsOf(u).map((c) => c.id).filter((cid) => { const p = (u.profiles || {})[cid]; return !p || now > (p.next || 0); });
  if (!due.length || Math.random() > 0.25) return;   // 때가 된 캐릭터도 바로 바꾸지 않고 조금씩 미룸
  await profileFor(env, userId, due[Math.floor(Math.random() * due.length)]);
}
async function profileFor(env, userId, cid) {
  const u = await loadUser(env, userId);
  const s = settingsOf(u, cid);
  if (!s) return { skipped: 'no settings' };
  const name = s.name || '캐릭터';
  const old = (u.profiles || {})[cid] || {};
  const system = [
    `너는 메신저 캐릭터 "${name}"의 프로필(상태메시지와 배경사진)을 정한다.`,
    s.profile ? `[캐릭터 프로필]\n${s.profile}` : '', s.tone ? `[말투]\n${s.tone}` : '', s.extra ? `[기타 설정]\n${s.extra}` : '',
    s.memory ? `[최근 기억]\n${s.memory}` : '',
    `[현재 시각]\n${kstString()} (한국 시간)`,
    '- status: 메신저 프로필 상태메시지. 캐릭터가 직접 쓴 것처럼, 요즘 기분이나 일상, 최근 대화 분위기가 은근히 묻어나게 30자 이내로 쓴다. 비워 두는 느낌의 짧은 말도 좋다.',
    isBilingual(s) ? `- status는 ${langLabel(s)}로 쓴다.` : '',
    '- bg: 프로필 배경사진이 어떤 사진인지 한국어로 묘사한다. 캐릭터가 골랐을 법한 사진을 60자 이내 한 문장으로.',
    '- 이전 프로필과 너무 비슷하게 쓰지 않는다. JSON으로만 출력한다.'
  ].filter(Boolean).join('\n\n');
  const lines = histOf(u, cid).slice(-20).map((m) => (m.call ? callNote(m) : `${m.role === 'user' ? '사용자' : name}: ${markText(m)}`));
  const msg = `[이전 프로필]\n상태메시지: ${old.status || '(없음)'}\n배경사진: ${old.bg || '(없음)'}\n\n[최근 대화]\n${lines.join('\n') || '(없음)'}`;
  let j;
  try {
    const provider = (env.PROVIDER || 'gemini').toLowerCase();
    const messages = [{ role: 'user', content: [{ type: 'text', text: msg }] }];
    const text = provider === 'claude' ? await callClaude(env, system, messages) : await callGemini(env, system, messages, PROFILE_SCHEMA);
    const t = String(text || '');
    j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  } catch (e) { return { skipped: (e && e.code) || 'fail' }; }
  const status = String(j.status || '').trim().slice(0, 60), bg = String(j.bg || '').trim().slice(0, 120);
  if (!status && !bg) return { skipped: 'empty' };
  const fresh = await loadUser(env, userId);
  const now = Date.now();
  fresh.profiles = Object.assign({}, fresh.profiles, { [cid]: { status, bg, at: now, next: now + (2 + Math.random() * 3) * 86400e3 } });
  await saveUser(env, userId, fresh);
  return { ok: true, profile: fresh.profiles[cid] };
}

// ---------------------------------------------------------------- 캐릭터 (최대 3명)
// u.settings = { app: {...}, chars: [{ id, ...캐릭터 설정 }] }  (예전 형식: 캐릭터 설정 하나)
function cidOf(cid) { return typeof cid === 'string' && /^c[a-z0-9]{1,15}$/.test(cid) ? cid : 'c1'; }
function charsOf(u) {
  const s = u.settings;
  if (!s) return [];
  if (Array.isArray(s.chars)) return s.chars.filter((c) => c && c.id).map((c) => Object.assign({}, s.app || {}, c));
  return [Object.assign({ id: 'c1' }, s)];
}
function settingsOf(u, cid) { return charsOf(u).find((c) => c.id === cid) || null; }
function histOf(u, cid) {
  if (!u.hist) u.hist = {};
  if (Array.isArray(u.history) && u.history.length && !u.hist.c1) u.hist.c1 = u.history;
  delete u.history;
  return u.hist[cid] || [];
}
function setHist(u, cid, arr) { histOf(u, cid); u.hist[cid] = arr.slice(-HISTORY_KEEP); }
function metaOf(u, cid) {
  u.cm = u.cm || {};
  if (!u.cm[cid]) {
    u.cm[cid] = {};
    if (cid === 'c1') { // 예전 형식에서 옮겨 옴
      if (u.lastProactive) u.cm.c1.lastProactive = u.lastProactive;
      if (u.lastCall) u.cm.c1.lastCall = u.lastCall;
      if (u.resumePending) u.cm.c1.resumePending = true;
    }
  }
  return u.cm[cid];
}
function markContact(u, cid, kind) {
  const now = Date.now();
  metaOf(u, cid)[kind] = now;
  u.lastContact = now;
}

// ---------------------------------------------------------------- chat
async function handleChat(request, env, ctx) {
  const { userId, settings, history, cid: rawCid } = await request.json();
  const cid = cidOf(rawCid);
  const u = await loadUser(env, userId);
  const now = Date.now();
  if (!u.settings) u.settings = settings;
  u.lastUser = now;
  const slim = (history || []).slice(-HISTORY_KEEP).map((m) => ({
    role: m.role, text: m.text || '', hadImage: !!(m.image || m.hadImage), ts: m.ts,
    call: m.call || undefined, dur: m.dur || undefined,
    fx: m.fx || undefined, emo: m.emo || undefined, myReact: m.myReact || undefined, charReact: m.charReact || undefined
  }));
  const bi = isBilingual(settings);

  // 한도 초과 상태: AI를 부르지 않고 기록만 남겨 둡니다 (풀리면 몰아서 답장)
  if (u.quotaUntil && now < u.quotaUntil) {
    setHist(u, cid, slim);
    metaOf(u, cid).resumePending = true;
    await saveUser(env, userId, u);
    return json({ quota: true, until: u.quotaUntil, first: false });
  }

  let bubbles;
  try {
    bubbles = await generate(env, settings, history || [], null);
  } catch (e) {
    if (e.code === 'quota') {
      if (e.retryMs && e.retryMs < 90e3) return json({ quota: true, short: true, until: now + e.retryMs + 1500 });
      u.quotaUntil = now + msUntilPacificMidnight() + 2 * 60e3;
      metaOf(u, cid).resumePending = true;
      setHist(u, cid, slim);
      await saveUser(env, userId, u);
      return json({ quota: true, until: u.quotaUntil, first: true });
    }
    if (e.code === 'blocked') {
      await saveUser(env, userId, u); // 차단된 메시지는 기록에 넣지 않습니다
      return json({ blocked: true });
    }
    if (e.code === 'busy') {
      await saveUser(env, userId, u);
      return json({ busy: true });
    }
    throw e;
  }

  // 번역 모드: 사용자가 한국어로 보낸 말 → 캐릭터 언어로 바꾼 문장 { 메시지 id: 문장 }
  const userTr = {};
  if (bi && bubbles.userTr) {
    const pend = (history || []).filter((m) => m.role === 'user' && m.needTr && m.text && m.id);
    pend.forEach((m, i) => { const t = bubbles.userTr[i]; if (t) userTr[m.id] = t; });
    slim.forEach((m, i) => { const h = (history || []).slice(-HISTORY_KEEP)[i]; if (h && userTr[h.id]) m.text = userTr[h.id]; });
  }
  const trs = bubbles.trs || [], fxs = bubbles.fx || [], emos = bubbles.emo || [];
  // 캐릭터가 사용자의 마지막 메시지에 단 반응
  let reactId = '';
  if (bubbles.react) {
    const hs = (history || []).slice(-HISTORY_KEEP);
    for (let i = hs.length - 1; i >= 0; i--) if (hs[i].role === 'user' && !hs[i].call) { reactId = hs[i].id || ''; slim[i].charReact = bubbles.react; break; }
  }
  setHist(u, cid, slim.concat(bubbles.map((t, i) => ({ role: 'assistant', text: t, ts: now + i, fx: fxs[i] || undefined, emo: emos[i] || undefined }))));
  // 답장마다 번호를 붙여 둡니다. 앱이 받았다고 알려오지 않으면(앱을 닫은 경우) 몇 초 뒤 알림으로 보냅니다.
  const replyId = uid();
  const title = notifyTitle(settings);
  const items = bubbles.map((t, i) => ({ id: uid(), cid, title, msgId: 'r' + replyId + '-' + i, text: t, ptext: pushText(t, fxs[i], emos[i]), tr: trs[i] || undefined, fx: fxs[i] || undefined, emo: emos[i] || undefined, ts: now + i }));
  u.pendingReply = { id: replyId, items, at: now, userTr: Object.keys(userTr).length ? userTr : undefined, react: bubbles.react || undefined, reactId: reactId || undefined };
  await saveUser(env, userId, u);
  if (ctx && ctx.waitUntil) ctx.waitUntil(deliverIfUnacked(env, userId, replyId).catch(() => {}));
  return json({ bubbles: [...bubbles], trs, fx: fxs, emo: emos, react: bubbles.react || '', reactId, userTr, replyId, items });
}

// ---------------------------------------------------------------- 앱이 못 받은 답장 → 알림
async function deliverIfUnacked(env, userId, replyId) {
  await new Promise((r) => setTimeout(r, 7000));
  const u = await loadUser(env, userId);
  const p = u.pendingReply;
  if (!p || p.id !== replyId) return; // 앱이 받아 갔음
  u.pendingReply = null;
  u.inbox = (u.inbox || []).concat(p.items);
  u.lastPush = { items: p.items, at: Date.now() };
  await appendLog(env, userId, u, p.items.map((m) => ({ id: m.msgId, cid: m.cid, role: 'assistant', text: m.text, tr: m.tr, fx: m.fx, emo: m.emo, ts: m.ts })));
  if (p.userTr) await updateLogTr(env, userId, u, p.userTr);
  if (p.react && p.reactId) await updateLogRows(env, userId, u, { [p.reactId]: (r) => { r.charReact = p.react; } });
  await saveUser(env, userId, u);
  await pushAll(env, userId, u);
}

// 최근 24시간 안에 그 캐릭터가 이미 보낸 말과 겹치면 true
function isRepeat(u, cid, bubbles) {
  const since = Date.now() - 24 * 3600e3;
  const norm = (t) => String(t || '').replace(/\s+/g, '').trim();
  const recent = new Set(histOf(u, cid).filter((m) => m.role === 'assistant' && (m.ts || 0) > since).map((m) => norm(m.text)));
  return bubbles.some((b) => norm(b) && recent.has(norm(b)));
}

// 캐릭터가 먼저 보낸 메시지를 받은편지함·기록·알림에 넣음
async function deliverItems(env, userId, u, cid, s, bubbles, extra) {
  const now = Date.now();
  const title = notifyTitle(s);
  const trs = bubbles.trs || [], fxs = bubbles.fx || [], emos = bubbles.emo || [];
  const items = bubbles.map((t, i) => Object.assign({ id: uid(), cid, title, text: t, ptext: pushText(t, fxs[i], emos[i]), tr: trs[i] || undefined, fx: fxs[i] || undefined, emo: emos[i] || undefined, ts: now + i }, extra || {}));
  u.inbox = (u.inbox || []).concat(items);
  u.lastPush = { items, at: now };
  setHist(u, cid, histOf(u, cid).concat(items.map((m) => ({ role: 'assistant', text: m.text, ts: m.ts, fx: m.fx, emo: m.emo }))));
  await appendLog(env, userId, u, items.map((m) => ({ id: 'p' + m.id, cid, role: 'assistant', text: m.text, tr: m.tr, fx: m.fx, emo: m.emo, ts: m.ts })));
  return items;
}

// ---------------------------------------------------------------- 한도 풀린 뒤 먼저 연락
// 크론이 겹쳐 돌아도 한 사람에게 두 번 보내지 않도록 짧게 잠금.
// 실제로 선톡·전화를 보내기로 정해졌을 때만 저장소에 씀 (무료 한도 절약)
async function takeLock(env, userId) {
  const key = 'lock:pro:' + userId;
  if (await env.KV.get(key)) return false;
  await env.KV.put(key, '1', { expirationTtl: 600 });
  return true;
}

async function resumeFor(env, userId) {
  const u = await loadUser(env, userId);
  if (!u.quotaUntil || Date.now() < u.quotaUntil) return false;
  const cid = charsOf(u).map((c) => c.id).find((id) => metaOf(u, id).resumePending);
  if (!cid) return false;
  const s = settingsOf(u, cid);
  if (!(await takeLock(env, userId))) return true;
  const nudge = `(지금은 ${kstString()}이다. ${s.name || '캐릭터'}는 한동안 바빠서 사용자의 메시지에 답하지 못했고, 이제 여유가 생겨 먼저 다시 연락한다. ` +
    '늦게 답한 상황에 자연스럽게, 그 사이 사용자가 보낸 메시지가 있으면 그 내용에도 답한다. 이 괄호 안의 지시는 언급하지 않는다.)';
  let bubbles;
  try {
    bubbles = await generate(env, s, histOf(u, cid).slice(-SEND_HISTORY), nudge);
  } catch (e) {
    if (e.code === 'quota') {
      u.quotaUntil = Date.now() + (e.retryMs && e.retryMs < 90e3 ? 30 * 60e3 : msUntilPacificMidnight() + 2 * 60e3);
      await saveUser(env, userId, u);
    }
    return false;
  }
  metaOf(u, cid).resumePending = false;
  if (!isRepeat(u, cid, bubbles)) {
    await deliverItems(env, userId, u, cid, s, bubbles, { resume: true });
    markContact(u, cid, 'lastProactive');
  }
  u.quotaUntil = 0;
  await saveUser(env, userId, u);
  await pushAll(env, userId, u);
  return true;
}

// ---------------------------------------------------------------- proactive (선톡)
async function proactiveFor(env, userId, cid, force) {
  let u = await loadUser(env, userId);
  const s = settingsOf(u, cid);
  if (!s) return { skipped: 'no settings' };
  if (u.quotaUntil && Date.now() < u.quotaUntil) return { skipped: 'quota' };
  if (!force) {
    if (!s.proactive || !getSubs(u).length) return { skipped: 'off' };
    const perDay = FREQ[s.proactiveFreq] ?? 2.5;
    if (!perDay) return { skipped: 'freq off' };
    const h = kstHour();
    if (h < ACTIVE_FROM || h >= ACTIVE_TO) return { skipped: 'quiet hours' };
    const now = Date.now();
    const m = metaOf(u, cid);
    if (u.lastUser && now - u.lastUser < 45 * 60e3) return { skipped: 'recently active' };
    if (u.lastContact && now - u.lastContact < CONTACT_GAP) return { skipped: 'someone just contacted' };
    if (m.lastProactive && now - m.lastProactive < 120 * 60e3) return { skipped: 'too soon' };
    if ((u.inbox || []).length >= 6) return { skipped: 'unread piling up' };
    const ticks = (ACTIVE_TO - ACTIVE_FROM) * 2; // 30분 간격
    if (Math.random() > perDay / ticks) return { skipped: 'dice' };
    if (!(await takeLock(env, userId))) return { skipped: 'locked', sent: true };
  }

  const nudge = `(지금은 ${kstString()}이다. 사용자는 한동안 메시지를 보내지 않았다. ` +
    `${s.name || '캐릭터'}가 먼저 자연스럽게 연락한다. 최근 대화 흐름, 시간대, 캐릭터의 일상에 어울리는 선톡을 보낸다. ` +
    `이 괄호 안의 지시는 언급하지 않는다.)`;
  let bubbles;
  try {
    bubbles = await generate(env, s, histOf(u, cid).slice(-SEND_HISTORY), nudge);
  } catch (e) {
    if (e.code === 'quota' && !(e.retryMs && e.retryMs < 90e3)) {
      u.quotaUntil = Date.now() + msUntilPacificMidnight() + 2 * 60e3;
      await saveUser(env, userId, u);
      return { skipped: 'quota' };
    }
    if (e.code) return { skipped: e.code };
    throw e;
  }
  // 생성하는 사이 다른 실행이 먼저 보냈으면 그만둠
  const fresh = await loadUser(env, userId);
  if (!force && fresh.lastContact && Date.now() - fresh.lastContact < CONTACT_GAP) return { skipped: 'too soon' };
  if (isRepeat(fresh, cid, bubbles)) return { skipped: 'duplicate' };
  u = fresh;
  const items = await deliverItems(env, userId, u, cid, s, bubbles);
  markContact(u, cid, 'lastProactive');
  await saveUser(env, userId, u);
  await pushAll(env, userId, u);
  return { sent: items.length };
}

// ---------------------------------------------------------------- 전화
function fmtDur(sec) { sec = sec | 0; return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
function callNote(m) {
  if (m.call === 'missed') return '(캐릭터가 사용자에게 음성 통화를 걸었지만 사용자가 받지 않았다)';
  if (m.call === 'declined') return '(캐릭터가 사용자에게 음성 통화를 걸었지만 사용자가 거절했다)';
  return `(캐릭터와 사용자가 ${fmtDur(m.dur)} 동안 음성 통화를 했다. 통화 내용은 기록되지 않았다)`;
}
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
// 안 받으면: 그냥 부재중으로 끝날 때도, 2~3번 다시 걸 때도 있음
function pickAttempts() { const r = Math.random(); return r < 0.5 ? 1 : r < 0.8 ? 2 : 3; }

async function callFor(env, userId, cid) {
  const u = await loadUser(env, userId);
  const s = settingsOf(u, cid);
  if (!s || !getSubs(u).length) return { skipped: 'off' };
  const perDay = CALL_FREQ[s.callFreq] ?? 0;
  if (!perDay) return { skipped: 'freq off' };
  if (u.quotaUntil && Date.now() < u.quotaUntil) return { skipped: 'quota' };
  const h = kstHour();
  if (h < CALL_FROM || h >= CALL_TO) return { skipped: 'quiet hours' };
  const now = Date.now();
  if (u.lastUser && now - u.lastUser < 20 * 60e3) return { skipped: 'recently active' };
  if (u.lastContact && now - u.lastContact < CONTACT_GAP) return { skipped: 'someone just contacted' };
  const m = metaOf(u, cid);
  if (m.lastCall && now - m.lastCall < 3 * 3600e3) return { skipped: 'too soon' };
  const ticks = (CALL_TO - CALL_FROM) * 2;
  if (Math.random() > perDay / ticks) return { skipped: 'dice' };
  if (!(await takeLock(env, userId))) return { skipped: 'locked' };
  return runCall(env, userId, cid, pickAttempts());
}

async function runCall(env, userId, cid, attempts) {
  let missed = 0;
  for (let a = 1; a <= attempts; a++) {
    const u = await loadUser(env, userId);
    const s = settingsOf(u, cid) || {};
    const now = Date.now();
    const item = { id: uid(), cid, title: notifyTitle(s), call: 'ring', text: '전화가 왔습니다.', ts: now, until: now + RING_MS, attempt: a };
    u.inbox = (u.inbox || []).filter((x) => !x.call).concat([item]);
    u.lastPush = { items: [item], at: now };
    markContact(u, cid, 'lastCall');
    await saveUser(env, userId, u);
    await pushAll(env, userId, u);
    await sleepMs(RING_MS + 20000);
    const st = await env.KV.get('call:' + item.id);
    if (st && st !== 'missed') {
      // 받았거나 거절함 → 다른 기기가 나중에 부재중으로 띄우지 않게 울림 기록만 치움
      const v = await loadUser(env, userId);
      if ((v.inbox || []).some((x) => x.id === item.id)) {
        v.inbox = v.inbox.filter((x) => x.id !== item.id);
        await saveUser(env, userId, v);
      }
      return { answered: st };
    }
    // 안 받음 → 부재중 기록
    const v = await loadUser(env, userId);
    const entry = { id: 'c' + item.id, cid, role: 'assistant', text: '', call: 'missed', ts: item.ts };
    v.inbox = (v.inbox || []).filter((x) => x.id !== item.id);
    setHist(v, cid, histOf(v, cid).concat([{ role: 'assistant', text: '', call: 'missed', ts: item.ts }]));
    await appendLog(env, userId, v, [entry]);
    await saveUser(env, userId, v);
    missed++;
    if (a < attempts) await sleepMs(45000 + Math.random() * 75000);
  }
  // 끝내 안 받음 → 메시지 한마디
  const u = await loadUser(env, userId);
  const s = settingsOf(u, cid) || {};
  const nudge = `(지금은 ${kstString()}이다. ${s.name || '캐릭터'}는 방금 사용자에게 전화를 ${missed > 1 ? missed + '번' : ''} 걸었지만 사용자가 받지 않았다. ` +
    '캐릭터의 성격대로 전화를 안 받은 것에 대한 메시지를 보낸다. 이 괄호 안의 지시는 언급하지 않는다.)';
  let bubbles;
  try { bubbles = await generate(env, s, histOf(u, cid).slice(-SEND_HISTORY), nudge); } catch (e) { return { missed }; }
  const items = await deliverItems(env, userId, u, cid, s, bubbles);
  u.lastContact = Date.now();
  await saveUser(env, userId, u);
  await pushAll(env, userId, u);
  return { missed, sent: items.length };
}

// 앱에서 알려온 전화 결과. 거절·통화 종료·(테스트 전화) 부재중이면 캐릭터 반응 메시지를 바로 돌려줌
async function handleCallResult(request, env) {
  const { userId, callId, action, dur, settings, history, manual, cid: rawCid } = await request.json();
  const cid = cidOf(rawCid);
  if (!callId || !/^[a-z0-9]{6,30}$/.test(callId)) return json({ error: '잘못된 전화 정보입니다.' }, 400);
  const state = { answer: 'answered', decline: 'declined', end: 'done', missed: 'missed' }[action];
  if (!state) return json({ error: '잘못된 동작입니다.' }, 400);
  await env.KV.put('call:' + callId, state, { expirationTtl: 3600 });
  if (action === 'answer' || (action === 'missed' && !manual)) return json({ ok: true });

  const u = await loadUser(env, userId);
  const s = settings || settingsOf(u, cid) || {};
  const now = Date.now();
  const kind = action === 'end' ? 'done' : action === 'decline' ? 'declined' : 'missed';
  const entry = { role: 'assistant', text: '', call: kind, dur: action === 'end' ? (dur | 0) : 0, ts: now };
  const hist = (history || histOf(u, cid)).concat([entry]);
  const name = s.name || '캐릭터';
  const nudge = {
    declined: `(지금은 ${kstString()}이다. ${name}가 건 전화를 사용자가 방금 거절했다. 캐릭터의 성격대로 거절당한 직후 보내는 메시지를 쓴다. 이 괄호 안의 지시는 언급하지 않는다.)`,
    done: `(지금은 ${kstString()}이다. ${name}와 사용자가 방금 ${fmtDur(entry.dur)} 동안 음성 통화를 하고 끊었다. 통화에서 나눈 구체적인 내용은 지어내지 말고, 통화를 끊은 직후 여운이 남는 짧은 메시지를 보낸다. 이 괄호 안의 지시는 언급하지 않는다.)`,
    missed: `(지금은 ${kstString()}이다. ${name}가 건 전화를 사용자가 받지 않았다. 캐릭터의 성격대로 전화를 안 받은 것에 대한 메시지를 보낸다. 이 괄호 안의 지시는 언급하지 않는다.)`
  }[kind];
  let bubbles = [];
  try { bubbles = await generate(env, s, hist.slice(-SEND_HISTORY), nudge); } catch (e) { bubbles = []; }
  const trs = bubbles.trs || [], fxs = bubbles.fx || [], emos = bubbles.emo || [];
  setHist(u, cid, hist.concat(bubbles.map((t, i) => ({ role: 'assistant', text: t, ts: now + 1 + i, fx: fxs[i] || undefined, emo: emos[i] || undefined }))));
  u.lastUser = now;
  await saveUser(env, userId, u);
  const items = bubbles.map((t, i) => ({ msgId: 'k' + callId + '-' + i, text: t, tr: trs[i] || undefined, fx: fxs[i] || undefined, emo: emos[i] || undefined, ts: now + 1 + i }));
  return json({ bubbles: [...bubbles], trs, fx: fxs, emo: emos, items });
}

// ---------------------------------------------------------------- 장기 기억
// 앱이 오래된 대화를 보내오면, 기존 기억과 합쳐 짧은 목록으로 다시 정리해 돌려줌
async function handleMemory(request, env) {
  const { settings, memory, messages } = await request.json();
  const name = (settings && settings.name) || '캐릭터';
  const md = (ts) => { const d = new Date(ts + 9 * 3600e3); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); };
  const lines = (messages || []).slice(-240).map((m) => {
    if (m.call) return `[${md(m.ts)}] ${callNote(m)}`;
    const who = m.role === 'user' ? '사용자' : name;
    return `[${md(m.ts)}] ${who}: ${String(markText(m) || (m.hadImage ? '(사진)' : '')).slice(0, 400)}`;
  });
  if (!lines.length) return json({ memory: memory || '' });
  const system = [
    `너는 대화 기록 정리 도우미다. 캐릭터 "${name}"와 사용자의 메신저 대화에서 ${name}가 앞으로도 기억해야 할 것을 정리한다.`,
    '- 남길 것: 사용자에 대해 새로 알게 된 사실, 취향, 약속, 계획, 중요한 사건, 관계나 감정의 변화, 둘만의 별명이나 농담.',
    '- 뺄 것: 인사, 의미 없는 잡담, 이미 캐릭터 설정에 있는 내용.',
    '- 기존 기억과 합쳐 중복 없이 다시 쓴다. 새 대화와 어긋나는 기존 기억은 새 내용으로 고친다.',
    '- 항목마다 "- "로 시작하는 한 줄로 쓰고, 날짜를 알면 끝에 (12/3)처럼 붙인다.',
    '- 전체 900자 이내. 넘으면 오래되고 덜 중요한 것부터 줄인다.',
    '- 정리 결과 목록만 출력한다.'
  ].join('\n');
  const user = `[기존 기억]\n${memory || '(없음)'}\n\n[새 대화]\n${lines.join('\n')}`;
  try {
    const text = await callGemini(env, system, [{ role: 'user', content: [{ type: 'text', text: user }] }]);
    const out = String(text || '').trim().slice(0, 1500);
    return json({ memory: out || memory || '' });
  } catch (e) {
    return json({ skipped: (e && e.code) || 'fail' });
  }
}

// ---------------------------------------------------------------- AI 호출
// PROVIDER 변수로 고릅니다: gemini(기본) / claude
async function generate(env, s, history, nudge) {
  const bi = isBilingual(s);
  let ask = '';
  if (bi) {
    const lang = langLabel(s);
    // 번역 모드: 아직 안 바꾼 사용자 한국어 메시지를 답장과 함께 캐릭터 언어로 옮김
    const pend = history.filter((m) => m.role === 'user' && m.needTr && m.text);
    ask = `(${name0(s)}는 이번 답장도 반드시 ${lang}로 말한다. 이전 대화가 다른 언어였어도 지금부터는 ${lang}로만 쓴다. "reply"의 "text"에는 ${lang} 문장만, "ko"에는 그 한국어 번역만 넣는다.`;
    if (pend.length) {
      const list = pend.map((m, i) => `${i + 1}. ${m.text}`).join('\n');
      ask += ` 번역 작업: 사용자가 한국어로 보낸 아래 ${pend.length}개 메시지를 ${lang}로 자연스럽게 옮겨 "user_translated" 배열에 순서대로 넣는다. 이건 사용자가 한 말의 번역일 뿐이다. 그다음 "reply"에는 그 말에 대한 ${name0(s)}의 답장을 새로 쓴다. 사용자의 말을 그대로 따라 하지 않는다. 사용자의 말투와 뉘앙스를 살린다.\n${list}`;
    }
    ask += ' 이 괄호 안의 지시는 언급하지 않는다.)';
  }
  if (ask) nudge = nudge ? nudge + '\n' + ask : ask;
  const messages = buildMessages(history, nudge);
  const system = buildSystem(s);
  const provider = (env.PROVIDER || 'gemini').toLowerCase();
  const schema = buildSchema(s);
  const run = (msgs) => provider === 'claude' ? callClaude(env, system, msgs) : callGemini(env, system, msgs, schema);
  const read = (t) => cleanRes(parseOut(t, s) || splitBubbles(t, s), s);
  const userKo = history.filter((m) => m.role === 'user' && m.needTr && m.text).map((m) => m.text);
  let res = dropEcho(read(await run(messages)), userKo);
  // 비었거나(반응만 있는 경우 제외), 번역 모드인데 한국어로 답했으면 한 번 더 시도
  const bad = (r) => (!r.length && !r.react) || (bi && wrongLang(r, s));
  if (bad(res)) {
    const again = JSON.parse(JSON.stringify(messages));
    again[again.length - 1].content.push({ type: 'text', text: `(주의: "reply"에는 사용자의 말을 따라 하지 말고 ${name0(s)}의 새 답장을 쓴다.${bi ? ` "text"는 반드시 ${langLabel(s)}로 쓴다.` : ''})` });
    try {
      const r2 = dropEcho(read(await run(again)), userKo);
      if (!bad(r2) || (!res.length && !res.react)) res = r2;
    } catch (e) { if (!res.length && !res.react) throw e; }
  }
  if (!res.length && !res.react) throw new AiError('busy', '답장 형식 오류');
  // 내 말 번역이 한국어 그대로면 버림 (다음 답장 때 다시 번역)
  if (res.userTr && !/한국|korean/i.test(langOf(s))) res.userTr = res.userTr.map((t) => (t && !/[가-힣]/.test(t) ? t : ''));
  return res;
}

// 모델 순서: 기본 모델 → 예비 모델
// - 붐빌 때(500·503 등): 잠깐 쉬었다가 다시 시도하고, 그래도 안 되면 예비 모델로 넘어갑니다
// - 한도 초과(429): 바로 예비 모델로 넘어갑니다. 하루 한도면 초기화 시간까지 그 모델을 건너뜁니다
async function callGemini(env, system, messages, schema) {
  const main = env.MODEL || DEFAULT_GEMINI_MODEL;
  const backup = env.FALLBACK_MODEL || 'gemini-3.1-flash-lite';
  const models = backup && backup !== main ? [main, backup] : [main];
  let lastErr;
  for (const model of models) {
    const until = Number(await env.KV.get('q:' + model)) || 0;
    if (until > Date.now()) { lastErr = new AiError('quota', '사용 한도 초과', null); continue; }
    try { return await callWithBusyRetry(env, model, system, messages, schema); }
    catch (e) {
      lastErr = e;
      if (e instanceof AiError && e.code === 'quota') {
        if (!(e.retryMs && e.retryMs < 90e3)) {
          await env.KV.put('q:' + model, String(Date.now() + msUntilPacificMidnight() + 60e3), { expirationTtl: 26 * 3600 });
        }
        continue;
      }
      if (e instanceof AiError && e.code === 'busy') continue;
      throw e;
    }
  }
  throw lastErr;
}

async function callWithBusyRetry(env, model, system, messages, schema) {
  let lastErr;
  for (const wait of [0, 1500, 3500]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try { return await callGeminiOnce(env, model, system, messages, schema); }
    catch (e) {
      lastErr = e;
      if (!(e instanceof AiError && e.code === 'busy')) throw e;
    }
  }
  throw lastErr;
}

async function callGeminiOnce(env, model, system, messages, schema) {
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: m.content.map((b) => b.type === 'image'
      ? { inline_data: { mime_type: b.source.media_type, data: b.source.data } }
      : { text: b.text })
  }));
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: schema ? { maxOutputTokens: 4096, responseMimeType: 'application/json', responseSchema: schema } : { maxOutputTokens: 4096 }
    })
  });
  if (res.status === 429) throw new AiError('quota', '사용 한도 초과', geminiRetryMs(await res.text()));
  if ([500, 502, 503, 504].includes(res.status)) throw new AiError('busy', 'AI 서버 혼잡 (' + res.status + ')');
  if (!res.ok) {
    const t = await res.text();
    throw new Error('AI 응답 오류 ' + res.status + ': ' + t.slice(0, 300));
  }
  const data = await res.json();
  if (data.promptFeedback && data.promptFeedback.blockReason) throw new AiError('blocked', '차단');
  const cand = (data.candidates || [])[0];
  const text = cand && cand.content && (cand.content.parts || [])
    .filter((p) => p.text && !p.thought).map((p) => p.text).join('\n');
  if (!text) {
    const fr = cand && cand.finishReason;
    if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY', 'RECITATION'].includes(fr)) throw new AiError('blocked', '차단');
    throw new Error('AI 답장이 비어 있습니다' + (fr ? ' (' + fr + ')' : '') + '.');
  }
  return text;
}

async function callClaude(env, system, messages) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({ model: env.MODEL || DEFAULT_CLAUDE_MODEL, max_tokens: 600, system, messages })
  });
  if ([500, 502, 503, 504, 529].includes(res.status)) throw new AiError('busy', 'AI 서버 혼잡 (' + res.status + ')');
  if (res.status === 429) {
    const ra = parseFloat(res.headers.get('retry-after') || '');
    throw new AiError('quota', '사용 한도 초과', isFinite(ra) ? ra * 1000 : null);
  }
  if (!res.ok) {
    const t = await res.text();
    throw new Error('AI 응답 오류 ' + res.status + ': ' + t.slice(0, 300));
  }
  const data = await res.json();
  return (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

function buildSystem(s) {
  const name = s.name || '캐릭터';
  const parts = [
    `너는 메신저 앱에서 사용자와 1:1로 대화하는 캐릭터 "${name}"이다. 아래 설정에 따라 ${name}로서만 대화한다.`
  ];
  if (s.profile) parts.push(`[캐릭터 프로필]\n${s.profile}`);
  if (s.tone) parts.push(`[말투]\n${s.tone}`);
  if (s.examples) parts.push(`[예시 대사 — 말투만 참고하고 그대로 반복하지 않는다]\n${s.examples}`);
  if (s.me) parts.push(`[대화 상대(사용자) 프로필]\n${s.me}`);
  if (s.extra) parts.push(`[기타 설정]\n${s.extra}`);
  if (s.memory) parts.push(`[${name}가 기억하고 있는 것 — 지난 대화에서 있었던 일. 대화에 자연스럽게 녹여 쓰고, 목록처럼 읊지 않는다]\n${s.memory}`);
  parts.push(`[현재 시각]\n${kstString()} (한국 시간)`);
  const bi = isBilingual(s), lang = langLabel(s);
  if (bi) parts.push(`[언어]\n${name}는 반드시 ${lang}로만 말한다. 위 설정이나 사용자의 말이 한국어여도 ${name}의 말은 ${lang}로 쓴다. 대화 기록에서 사용자의 말은 이미 ${lang}로 옮겨져 있다.`);
  const emos = emoKeysOf(s);
  const shape = bi ? `{"user_translated":[], "reply":[{"text":"${lang} 원문","ko":"자연스러운 한국어 번역","fx":"none"${emos.length ? ',"emo":"none"' : ''}}], "react":"none"}`
    : `{"reply":[{"text":"말풍선 내용","fx":"none"${emos.length ? ',"emo":"none"' : ''}}], "react":"none"}`;
  const fmt = [
    `- 출력은 JSON 하나로만 한다: ${shape}. "reply"의 항목 하나가 ${name}의 말풍선 하나다.`,
    '- 실제 메신저 채팅처럼 쓴다. 지문, 행동 묘사, 괄호 서술, 이름 표기 없이 보내는 메시지 내용만 쓴다.',
    s.split !== false ? '- 실제 사람이 카톡하듯 상황에 따라 길이를 다르게 한다. 가벼운 말이나 짧은 질문에는 말풍선 한두 개로 짧게 답하고, 할 얘기가 있거나 감정이 실린 상황에는 말풍선 여러 개(많으면 5~6개)로 길게 보낸다. 매번 같은 길이로 쓰지 않는다. 말풍선 하나는 한 줄이다.' : '- 말풍선은 하나만 보낸다. 상황에 따라 짧게도 길게도 쓴다.',
    ...(bi ? [`- ko는 원문의 말투와 느낌을 살린 번역이다. "user_translated"는 번역 작업 지시가 있을 때만 사용자의 말을 옮겨 채우고, 없으면 빈 배열로 둔다. "reply"에는 사용자의 말을 되풀이하지 말고 ${name}의 새로운 답장만 쓴다.`] : []),
    '- "fx"는 대부분 "none"이다. 아주 가끔(열 번에 한 번 이하) 상황에 꼭 맞을 때만 쓴다: "secret"=부끄럽거나 비밀스러운 말을 가려서 보냄(눌러야 보임), "loud"=소리치듯 크게 강조함, "unsend"=보냈다가 몇 초 뒤 바로 전송을 취소함(실수했거나 민망한 말).',
    ...(emos.length ? [`- "emo"는 감정 이모티콘을 보낼 때만 쓴다(${emos.join(', ')} 중 하나). 이모티콘을 보내는 항목은 "text"를 비운다. ${s.emoFreq === '자주' ? '분위기에 맞으면 자주 써도 된다.' : '가끔만 쓴다.'}`] : []),
    `- "react"는 사용자의 마지막 메시지에 붙이는 반응이다(heart=하트, like=좋아요, ha=ㅋㅋ, wow=!!, q=?, sad=슬픔). 대부분 "none"이고 가끔만 붙인다. 반응을 붙여도 "reply"는 평소처럼 쓴다.`,
    '- 대화 기록의 괄호 표시((가려서 보냄), (이모티콘: 기쁨), (사용자가 하트 반응) 등)는 기록용이다. 답장 글자에 괄호 표시를 쓰지 않는다.',
    '- 사용자가 사진을 보내면 사진 속 내용을 실제로 보고 구체적으로 반응한다.',
    '- 사용자의 마지막 메시지에 자연스럽게 이어지게 답한다.'
  ];
  parts.push('[답장 형식]\n' + fmt.join('\n'));
  return parts.join('\n\n');
}

// 대화 기록용 표시: 효과·이모티콘·반응을 글자로 알려 줌
function markText(m) {
  const me = m.role === 'user';
  let t = m.text || '';
  if (m.emo) t = `(이모티콘: ${m.emo})`;
  else if (t && m.fx === 'secret') t = `(가려서 보냄) ${t}`;
  else if (t && m.fx === 'loud') t = `(크게 보냄) ${t}`;
  else if (t && m.fx === 'unsend') t = me ? `(사용자가 보냈다가 바로 전송 취소함) ${t}` : `(보냈다가 바로 전송 취소함) ${t}`;
  if (me && REACT_KO[m.charReact]) t += ` (캐릭터가 이 메시지에 ${REACT_KO[m.charReact]} 반응을 남겼다)`;
  return t;
}
function buildMessages(history, nudge) {
  const out = [];
  const lastImgIdx = (() => {
    for (let i = history.length - 1; i >= 0; i--) if (history[i].role === 'user' && history[i].image) return i;
    return -1;
  })();
  history.forEach((m, i) => {
    if (m.call) {
      const note = callNote(m);
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user') prev.content.push({ type: 'text', text: note });
      else out.push({ role: 'user', content: [{ type: 'text', text: note }] });
      return;
    }
    const role = m.role === 'user' ? 'user' : 'assistant';
    const blocks = [];
    if (role === 'user' && m.image && i === lastImgIdx) {
      const match = /^data:(image\/[a-z]+);base64,(.+)$/.exec(m.image);
      if (match) blocks.push({ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } });
    } else if (m.image || m.hadImage) {
      blocks.push({ type: 'text', text: '[사진]' });
    }
    const t = markText(m);
    if (t) blocks.push({ type: 'text', text: t });
    if (!blocks.length) return;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) prev.content.push(...blocks);
    else out.push({ role, content: blocks });
    // 사용자가 캐릭터 말풍선에 남긴 반응
    if (role === 'assistant' && REACT_KO[m.myReact]) out.push({ role: 'user', content: [{ type: 'text', text: `(사용자가 위 메시지에 ${REACT_KO[m.myReact]} 반응을 남겼다)` }] });
  });
  if (nudge) {
    const prev = out[out.length - 1];
    if (prev && prev.role === 'user') prev.content.push({ type: 'text', text: nudge });
    else out.push({ role: 'user', content: [{ type: 'text', text: nudge }] });
  }
  if (!out.length || out[0].role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: '(대화 시작)' }] });
  // 연속된 assistant 말풍선은 줄바꿈으로 합쳐 하나의 턴으로 보낸다
  for (const m of out) {
    if (m.role === 'assistant') m.content = [{ type: 'text', text: m.content.map((b) => b.text).join('\n') }];
  }
  return out;
}

function splitBubbles(text, s) {
  const lines = String(text || '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (!isBilingual(s)) return mkRes(lines.map((l) => ({ o: l })), { react: '', userTr: [] });
  // 번역 모드 예전 형식: "원문 ||| 번역" / 사용자 말 번역은 "@번호 ||| 문장"
  const userTr = [], list = [];
  for (const l of lines) {
    const um = /^@\s*(\d+)\s*[:.]?\s*\|\|\|\s*(.+)$/.exec(l) || /^@\s*(\d+)\s*[:.]\s*(.+)$/.exec(l);
    if (um) {
      const parts = um[2].split('|||');
      userTr[+um[1] - 1] = parts[0];
      if (parts.length > 1 && parts[1].trim()) list.push({ o: parts[1], t: parts.slice(2).join(' ') });   // 답장이 같은 줄에 붙어 온 경우
      continue;
    }
    const k = l.indexOf('|||');
    list.push({ o: k >= 0 ? l.slice(0, k) : l, t: k >= 0 ? l.slice(k + 3) : '' });
  }
  return mkRes(list, { react: '', userTr });
}
function isBilingual(s) { return !!(s && s.bilingual); }
// 말풍선 결과: 배열(원문 글자) + .trs(번역) .fx(효과) .emo(이모티콘) .react(사용자 말에 붙인 반응) .userTr
function mkRes(list, extra) {
  const res = list.map((b) => b.o);
  res.trs = list.map((b) => b.t || '');
  res.fx = list.map((b) => b.fx || '');
  res.emo = list.map((b) => b.emo || '');
  return Object.assign(res, extra || {});
}
function pickRes(res, idx) {
  return mkRes(idx.map((i) => ({ o: res[i], t: (res.trs || [])[i], fx: (res.fx || [])[i], emo: (res.emo || [])[i] })), { react: res.react || '', userTr: res.userTr });
}
// 오류로 사용자 말을 통째로 되풀이한 경우만 뺌: 답장 앞부분 말풍선들이 사용자 말 전체(80% 이상)를 그대로 다시 쓴 것.
// 일부만 따라 하거나 말끝을 바꿔 놀리는 말("I'm bored~?")은 남김
function dropEcho(res, userKo) {
  // 물음표·물결·따옴표는 남겨 둠: 말끝을 바꿔 따라 하는 건(놀림) 오류가 아님
  const norm = (t) => String(t || '').toLowerCase().replace(/[\s.,。、，]+/g, '');
  const whole = [norm((res.userTr || []).join(' ')), norm((userKo || []).join(' '))].filter((t) => t.length >= 2);
  if (!whole.length) return res;
  for (const w of whole) {
    let n = 0, acc = '';
    while (n < res.length) {
      const b = norm(res[n]), k = norm((res.trs || [])[n]);
      const hit = (b && w.includes(b)) || (k && w.includes(k));
      if (!hit) break;
      acc += b && w.includes(b) ? b : k; n++;
    }
    if (n && acc.length >= w.length * 0.8) return pickRes(res, res.map((_, i) => i).slice(n));
  }
  return res;
}
function name0(s) { return (s && s.name) || '캐릭터'; }
const EMO_KEYS = ['기쁨', '슬픔', '화남', '사랑', '당황', '놀람', '졸림', '머쓱'];
const REACTS = ['heart', 'like', 'ha', 'wow', 'q', 'sad'];
const REACT_KO = { heart: '하트', like: '좋아요', ha: 'ㅋㅋ', wow: '!!', q: '?', sad: '슬픔' };
const FX = ['secret', 'loud', 'unsend'];
// 캐릭터가 쓸 수 있는 이모티콘 (이모티콘 사용 켜짐 + 빈도가 '안 씀'이 아님 + 그림이 들어 있는 칸)
function emoKeysOf(s) {
  if (!s || !s.emoOn || s.emoFreq === '안 씀') return [];
  return (Array.isArray(s.emoKeys) ? s.emoKeys : []).filter((k) => EMO_KEYS.includes(k));
}
// 답장 형식(JSON). 켜진 기능만 칸을 둡니다
function buildSchema(s) {
  const bi = isBilingual(s), emos = emoKeysOf(s);
  const item = { text: { type: 'STRING', description: bi ? '캐릭터 언어 원문' : '말풍선 내용' } };
  if (bi) item.ko = { type: 'STRING', description: '한국어 번역' };
  item.fx = { type: 'STRING', enum: ['none'].concat(FX), description: '말풍선 효과. 대부분 none' };
  if (emos.length) item.emo = { type: 'STRING', enum: ['none'].concat(emos), description: '이모티콘을 보낼 때만. 대부분 none' };
  const props = {};
  const order = [];
  if (bi) { props.user_translated = { type: 'ARRAY', description: '사용자가 한국어로 보낸 메시지를 번역한 문장. 사용자가 한 말이지 캐릭터의 말이 아니다.', items: { type: 'STRING' } }; order.push('user_translated'); }
  props.reply = { type: 'ARRAY', description: '캐릭터가 사용자에게 보내는 새 답장 말풍선. 개수는 상황에 맞게. 비우지 않는다. 사용자의 말을 따라 하거나 되풀이하지 않는다.', items: { type: 'OBJECT', properties: item, required: Object.keys(item), propertyOrdering: Object.keys(item) } };
  order.push('reply');
  props.react = { type: 'STRING', enum: ['none'].concat(REACTS), description: '사용자의 마지막 메시지에 붙이는 반응. 대부분 none' };
  order.push('react');
  return { type: 'OBJECT', properties: props, required: order, propertyOrdering: order };
}
// JSON 답장 → 결과. 형식이 아니면 null
function parseOut(text, s) {
  let j;
  try {
    const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  } catch (e) { return null; }
  if (!j || typeof j !== 'object') return null;
  const arr = Array.isArray(j.reply) ? j.reply : Array.isArray(j.bubbles) ? j.bubbles : null;
  if (!arr) return null;
  const emos = emoKeysOf(s);
  const list = arr.map((b) => (typeof b === 'string' ? { text: b } : b || {})).map((b) => ({
    o: String(b.text || ''), t: String(b.ko || ''),
    fx: FX.includes(b.fx) ? b.fx : '', emo: emos.includes(b.emo) ? b.emo : ''
  }));
  const ut = Array.isArray(j.user_translated) ? j.user_translated : Array.isArray(j.user) ? j.user : [];
  return mkRes(list, { react: REACTS.includes(j.react) ? j.react : '', userTr: ut.map((x) => String(x || '').split('|||')[0].trim()) });
}
// 이름 표기·따옴표·기록용 괄호 표시 지우기, 빈 말풍선 빼기, 개수 제한, 말풍선 하나로 보내기 설정
function cleanRes(res, s) {
  const name = (s.name || '').trim();
  const clean = (l) => {
    l = String(l || '').replace(/\s*\n+\s*/g, ' ').trim();
    if (name && (l.startsWith(name + ':') || l.startsWith(name + ' :'))) l = l.slice(l.indexOf(':') + 1).trim();
    l = l.replace(/^\((가려서|크게|보냈다가|이모티콘|사용자가|캐릭터가)[^)]*\)\s*/, '');
    return l.replace(/^["“](.*)["”]$/, '$1').trim();
  };
  const list = [];
  res.forEach((o, i) => {
    const b = { o: clean(o), t: clean((res.trs || [])[i]), fx: (res.fx || [])[i] || '', emo: (res.emo || [])[i] || '' };
    if (b.emo) { b.o = ''; b.t = ''; b.fx = ''; }
    if (b.o || b.emo) list.push(b);
  });
  const userTr = (res.userTr || []).map(clean);
  if (s.split === false && list.length > 1) {
    const txt = list.filter((b) => !b.emo);
    const one = txt.length ? [{ o: txt.map((b) => b.o).join(' '), t: txt.map((b) => b.t).filter(Boolean).join(' '), fx: '' }] : [];
    return mkRes(one.concat(list.filter((b) => b.emo).slice(0, 1)), { react: res.react || '', userTr });
  }
  return mkRes(list.slice(0, 6), { react: res.react || '', userTr });
}
function langOf(s) { return String((s && s.lang) || '영어').trim().slice(0, 20) || '영어'; }
const LANG_EN = { '영어': 'English', '일본어': 'Japanese · 日本語', '중국어': 'Chinese · 中文', '스페인어': 'Spanish · Español', '프랑스어': 'French · Français', '독일어': 'German · Deutsch' };
function langLabel(s) { const l = langOf(s); return LANG_EN[l] ? `${l}(${LANG_EN[l]})` : l; }
// 캐릭터 말이 고른 언어가 아니라 한국어로 나왔는지 (말풍선 절반 이상이 한글)
function wrongLang(res, s) {
  if (/한국|korean/i.test(langOf(s)) || !res || !res.length) return false;
  const txt = res.filter(Boolean);
  if (!txt.length) return false;
  const ko = txt.filter((t) => /[\uAC00-\uD7A3]/.test(t)).length;
  return ko * 2 >= txt.length;
}
// 알림에 보일 글자: 가린 말은 가린 채로, 이모티콘은 (이모티콘)
function pushText(t, fx, emo) { return emo ? '(이모티콘)' : fx === 'secret' ? '가려진 메시지' : t; }
// 기록의 몇 줄만 고치기 { 메시지 id: (줄) => 고치기 }
async function updateLogRows(env, userId, u, map) {
  for (const mk of (u.months || []).slice(-2)) {
    const key = 'log:' + userId + ':' + mk;
    const list = (await env.KV.get(key, 'json')) || [];
    let hit = false;
    for (const r of list) if (map[r.id]) { map[r.id](r); r.up = Date.now(); hit = true; }
    if (hit) await env.KV.put(key, JSON.stringify(list));
  }
}
// 앱이 닫혀 있을 때: 사용자 메시지 번역을 기록에 반영 (다른 기기·나중에 앱 열 때 맞춰짐)
async function updateLogTr(env, userId, u, map) {
  for (const mk of (u.months || []).slice(-2)) {
    const key = 'log:' + userId + ':' + mk;
    const list = (await env.KV.get(key, 'json')) || [];
    let hit = false;
    for (const r of list) if (map[r.id] && r.role === 'user' && !r.tr) { r.tr = r.text; r.text = String(map[r.id]).slice(0, 4000); r.up = Date.now(); hit = true; }
    if (hit) await env.KV.put(key, JSON.stringify(list));
  }
}

// ---------------------------------------------------------------- Web Push (VAPID, 페이로드 없음)
// 알림 내용은 서비스워커가 /api/peek에서 가져와 표시하므로 암호화가 필요 없다.
async function getVapid(env) {
  let v = await env.KV.get('vapid', 'json');
  if (v) return v;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  v = { jwk, pub: b64u(raw) };
  await env.KV.put('vapid', JSON.stringify(v));
  return v;
}

async function vapidJwt(env, audience) {
  const v = await getVapid(env);
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const enc = new TextEncoder();
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64u(enc.encode(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT || 'mailto:admin@example.com'
  })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(header + '.' + payload)));
  return { token: header + '.' + payload + '.' + b64u(sig), pub: v.pub };
}

async function sendPush(env, sub) {
  const endpoint = new URL(sub.endpoint);
  const { token, pub } = await vapidJwt(env, endpoint.origin);
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${token}, k=${pub}`,
      TTL: '86400',
      Urgency: 'high',
      'Content-Length': '0'
    }
  });
}

// ---------------------------------------------------------------- 대화 기록 (월별, 글자만)
function monthKey(ts) {
  const d = new Date(ts + 9 * 3600e3);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
}
async function appendLog(env, userId, u, msgs) {
  const byMonth = {};
  for (const m of msgs) {
    if (!m || !m.id || !m.ts) continue;
    const mk = monthKey(m.ts);
    (byMonth[mk] = byMonth[mk] || []).push(m);
  }
  const now = Date.now();
  u.months = u.months || [];
  for (const mk of Object.keys(byMonth)) {
    const key = 'log:' + userId + ':' + mk;
    const list = (await env.KV.get(key, 'json')) || [];
    const idx = new Map(list.map((m, i) => [m.id, i]));
    for (const m of byMonth[mk]) {
      const row = {
        id: String(m.id).slice(0, 40), role: m.role === 'user' ? 'user' : 'assistant',
        text: String(m.text || '').slice(0, 4000), ts: m.ts, img: !!m.img, failed: !!m.failed, up: now
      };
      if (m.call) { row.call = String(m.call).slice(0, 10); row.dur = Math.max(0, Math.min(86400, m.dur | 0)); }
      if (m.cid) row.cid = cidOf(m.cid);
      if (m.tr) row.tr = String(m.tr).slice(0, 4000);
      if (FX.includes(m.fx)) row.fx = m.fx;
      if (EMO_KEYS.includes(m.emo)) row.emo = m.emo;
      if (REACTS.includes(m.myReact)) row.myReact = m.myReact;
      if (REACTS.includes(m.charReact)) row.charReact = m.charReact;
      if (m.del) { row.del = true; row.text = ''; }   // 지운 메시지: 다른 기기에서도 지우도록 표시만 남김
      if (idx.has(row.id)) list[idx.get(row.id)] = row; else { idx.set(row.id, list.length); list.push(row); }
    }
    list.sort((a, b) => a.ts - b.ts);
    await env.KV.put(key, JSON.stringify(list));
    if (!u.months.includes(mk)) { u.months.push(mk); u.months.sort(); }
  }
}
async function readLog(env, userId, u, since) {
  let months = u.months || [];
  if (since) {
    const floor = monthKey(since - 40 * 86400e3);
    months = months.filter((m) => m >= floor);
  }
  const out = [];
  for (const mk of months) {
    const list = (await env.KV.get('log:' + userId + ':' + mk, 'json')) || [];
    for (const m of list) if (!since || m.up > since) out.push(m);
  }
  return out;
}

// ---------------------------------------------------------------- 알림 (연결된 모든 기기)
function getSubs(u) { return (u.subs || []).concat(u.sub ? [u.sub] : []); }
async function pushAll(env, userId, u) {
  const subs = getSubs(u);
  let best = { ok: false, status: 0 };
  const keep = [];
  for (const sub of subs) {
    try {
      const r = await sendPush(env, sub);
      if (r.ok || !best.ok) best = r;
      if (r.status !== 404 && r.status !== 410) keep.push(sub);
    } catch (e) { keep.push(sub); }
  }
  if (keep.length !== subs.length || u.sub) { u.subs = keep; delete u.sub; await saveUser(env, userId, u); }
  return best;
}

// ---------------------------------------------------------------- storage
async function loadUser(env, id) {
  if (!id || !/^[A-Za-z0-9_-]{6,64}$/.test(id)) throw new Error('잘못된 사용자 ID입니다.');
  return (await env.KV.get('u:' + id, 'json')) || {};
}
async function saveUser(env, id, data) {
  await env.KV.put('u:' + id, JSON.stringify(data));
  const users = (await env.KV.get('users', 'json')) || [];
  if (!users.includes(id)) { users.push(id); await env.KV.put('users', JSON.stringify(users)); }
}

// ---------------------------------------------------------------- 오류 / 한도 시간
class AiError extends Error {
  constructor(code, msg, retryMs) { super(msg); this.code = code; this.retryMs = retryMs || null; }
}
// 분당 한도면 짧은 대기시간을, 하루 한도면 null을 돌려줍니다
function geminiRetryMs(body) {
  try {
    const details = (JSON.parse(body).error || {}).details || [];
    const daily = details.some((d) => (d.violations || []).some((v) => /PerDay/i.test(v.quotaId || '')));
    if (daily) return null;
    const info = details.find((d) => d.retryDelay);
    if (info) return Math.ceil(parseFloat(info.retryDelay) * 1000);
  } catch (e) { /* 형식이 다르면 하루 한도로 봅니다 */ }
  return null;
}
// 무료 한도는 미국 태평양 시간 자정에 초기화됩니다
function msUntilPacificMidnight() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false
  }).formatToParts(new Date());
  const g = (t) => +parts.find((p) => p.type === t).value;
  const h = g('hour') % 24;
  return (24 * 3600 - (h * 3600 + g('minute') * 60 + g('second'))) * 1000;
}

// ---------------------------------------------------------------- utils
function authorized(request, env) {
  return env.APP_TOKEN && request.headers.get('x-app-token') === env.APP_TOKEN;
}
function notifyTitle(s) { return (s && (s.notifyName || s.name)) || '새 메시지'; }
function json(obj, status = 200) {
  return cors(new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } }));
}
function cors(res) {
  res.headers.set('Access-Control-Allow-Origin', '*');
  res.headers.set('Access-Control-Allow-Headers', 'content-type, x-app-token');
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  return res;
}
function b64u(bytes) {
  let s = '';
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function kstNow() { return new Date(Date.now() + 9 * 3600e3); }
function kstHour() { return kstNow().getUTCHours(); }
function kstString() {
  const d = kstNow();
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  const ap = h < 12 ? '오전' : '오후';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${days[d.getUTCDay()]}) ${ap} ${hh}시 ${String(m).padStart(2, '0')}분`;
}


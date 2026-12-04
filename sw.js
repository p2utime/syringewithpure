/* ■ Syringe ■ */
// =====================================================================
//  서비스워커 · 오프라인 캐시 + 푸시 알림
//  푸시는 내용 없이 오고, 여기서 서버의 /api/peek을 읽어 알림을 띄웁니다.
// =====================================================================
const CACHE = 'cc-app-v52';
const ASSETS = ['./', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  // 파일 하나가 없어도 서비스워커는 켜지도록 하나씩 저장합니다
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(ASSETS.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('cc-app-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // 네트워크 우선, 실패하면 캐시. 브라우저 캐시에 남은 예전 파일 대신 항상 서버에 새 버전이 있는지 확인
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});

async function getConfig() {
  const c = await caches.open('cc-config');
  const r = await c.match('/__config');
  return r ? r.json() : null;
}
async function getShown() {
  const c = await caches.open('cc-config');
  const r = await c.match('/__shown');
  return r ? r.json() : [];
}
async function setShown(ids) {
  const c = await caches.open('cc-config');
  await c.put('/__shown', new Response(JSON.stringify(ids.slice(-100))));
}

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let title = '새 메시지', items = [];
    try {
      const cfg = await getConfig();
      if (cfg && cfg.server) {
        const res = await fetch(cfg.server.replace(/\/+$/, '') + '/api/peek?userId=' + encodeURIComponent(cfg.userId), {
          headers: { 'x-app-token': cfg.token }
        });
        const data = await res.json();
        title = data.title || title;
        items = data.items || [];
      }
    } catch (e) { /* 아래 기본 알림으로 */ }

    const shown = await getShown();
    const fresh = items.filter((it) => !shown.includes(it.id));
    // 알림을 누르면 그 캐릭터 방으로 열림
    const opts = (it) => ({ icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { cid: (it && it.cid) || '', url: it && it.cid ? './?room=' + it.cid : './' } });
    if (!fresh.length) {
      // 알림은 반드시 하나 띄워야 합니다 (iOS 규칙)
      const lastItem = items[items.length - 1];
      await self.registration.showNotification((lastItem && lastItem.title) || title, Object.assign({ body: lastItem ? (lastItem.ptext || lastItem.text) : '메시지가 도착했습니다.', tag: 'cc-last' }, opts(lastItem)));
    } else {
      // 말풍선마다 알림 하나씩 → 잠금화면에 쌓입니다 (제목은 보낸 캐릭터 이름)
      for (const it of fresh) {
        await self.registration.showNotification(it.title || title, Object.assign({ body: it.ptext || it.text, tag: 'cc-' + it.id, timestamp: it.ts }, opts(it)));   // ptext: 가린 말·이모티콘은 알림에 내용 대신 표시
      }
      await setShown(shown.concat(fresh.map((it) => it.id)));
    }
    if (self.navigator.setAppBadge) self.navigator.setAppBadge(items.filter((i) => !i.test).length || 1).catch(() => {});
    const wins = await self.clients.matchAll({ type: 'window' });
    wins.forEach((w) => w.postMessage('inbox'));
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const d = event.notification.data || {};
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.length) { await wins[0].focus(); wins[0].postMessage(d.cid ? { type: 'open', cid: d.cid } : 'inbox'); return; }
    await self.clients.openWindow(d.url || './');
  })());
});

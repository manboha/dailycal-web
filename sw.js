// 서비스 워커. 앱 파일과 글꼴을 설치할 때 저장한다. 데이터는 앱이 따로 저장한다(store.js, 'dailycal-data'). VERSION과 BUILD는 배포 명령(tools/deploy.py)이 적는다.
const VERSION = '2026-12-17T20:45';
// 앱 파일·글꼴·데이터의 지문. 배포 명령이 VERSION과 함께 적는다.
const BUILD = '6a2f383ac497';
const CACHE = 'dailycal-' + VERSION;
const DATA = 'dailycal-data';
const FILES = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'layout.js',
  'data.js',
  'store.js',
  'fonts/dailycal-serif.woff2',
  'fonts/dailycal-sans.woff2',
  'manifest.webmanifest',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  // 브라우저 캐시(GitHub Pages는 10분)의 예전 파일이 섞이지 않게 인터넷에서 새로 받는다.
  const fresh = FILES.map((f) => new Request(f, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // 이전 판의 앱 파일만 지운다. 데이터 저장소(dailycal-data)는 그대로 둔다.
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('dailycal-') && k !== CACHE && k !== DATA).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 앱 파일은 저장해 둔 것을 먼저 쓰고, 없으면 인터넷에서 받는다. 주소 뒤의 ?값은 무시하고 찾는다.
// data/는 가로채지 않는다: 앱이 목록을 늘 새로 받고, 데이터는 따로 저장한다.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith(new URL('data/', self.registration.scope).pathname)) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true })).then((hit) => hit || fetch(req)));
});

self.addEventListener('message', (e) => {
  if (e.data === 'version') e.source.postMessage({ version: VERSION });
});

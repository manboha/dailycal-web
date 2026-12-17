// 화면: 여는 방식 알아내기, 오늘 데이터 받기, 글자 재기, SVG 그리기, 날짜 확인.
import { CARD_H, CARD_W, FACE, isRed, layout, shiftDate, swipeRange } from './layout.js';
import { loadPage } from './data.js';
import { cachedGet, DATA_CACHE, storedIndex, sync } from './store.js';

const params = new URLSearchParams(location.search);
const preview = params.has('preview');
// 윈도우 앱과 겹쳐 보기용: 화면 크기와 관계없이 420×680 카드를 왼쪽 위에 그린다.
const cardMode = params.has('card');
// 휴대폰 화면에서 큰 날짜 숫자를 뺀 글자의 배율(사용자 요청). 시험용으로 ?text=1.3처럼 바꿔 볼 수 있다.
const TEXT_SCALE = Number(params.get('text')) || 1.2;
// 휴대폰 화면에서 큰 날짜 숫자의 배율(사용자 요청). 시험용으로 ?digit=0.9처럼 바꿔 볼 수 있다.
const DIGIT_SCALE = Number(params.get('digit')) || 0.85;
// 휴대폰 화면에서 요일·음력 글자를 한 번 더 키우는 배율과, 세로 뜻 줄 사이 간격의 배율(사용자 요청).
const SMALL_SCALE = 1.2;
// 오늘이 아닌 날을 볼 때의 표시 시안(A 숫자 회색, B 속 빈 숫자, C 진행 선 위 점). ?mark=로 바꿔 볼 수 있다.
const AWAY_MARK = params.get('mark') || 'A';
const COLUMN_GAP = 0.85;
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
// 서비스 워커는 컴퓨터(localhost)에서는 켜지 않는다. 시험할 때는 ?sw를 붙인다.
const useWorker = 'serviceWorker' in navigator && (!local || params.has('sw'));

const FALLBACK = { 'DailyCal Serif': '"Noto Serif KR", "AppleMyungjo", serif', 'DailyCal Sans': '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif' };

function installed() {
  return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: fullscreen)').matches;
}

const pad = (n) => String(n).padStart(2, '0');

/** 오늘 [년, 월, 일]. 주소에 ?date=YYYY-MM-DD가 있으면 그날. */
function today() {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(params.get('date') ?? '');
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()];
}

const TIMEOUT_MS = 10 * 1000;

/** 인터넷으로 받기(브라우저 캐시를 거치지 않음). 404는 nofile, 그 밖의 실패(인터넷, 서버 오류, 10초 초과)는 fail. */
async function fetchFresh(path) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, { signal: abort.signal, cache: 'no-store' });
    if (res.status === 404) return { status: 'nofile' };
    if (!res.ok) return { status: 'fail' };
    return { status: 'ok', bytes: new Uint8Array(await res.arrayBuffer()) };
  } catch {
    return { status: 'fail' };
  } finally {
    clearTimeout(timer);
  }
}

/** 데이터 저장소(Cache API). 쓸 수 없는 브라우저에서는 열려 있는 동안만 기억한다. */
async function openStore() {
  let cache = null;
  try {
    cache = await caches.open(DATA_CACHE);
  } catch {
    cache = null;
  }
  if (!cache) {
    const m = new Map();
    return { get: async (k) => m.get(k) ?? null, put: async (k, b) => { m.set(k, b); }, keys: async () => [...m.keys()], delete: async (k) => { m.delete(k); } };
  }
  const base = new URL('./', location.href).href;
  const abs = (k) => new URL(k, base).href;
  return {
    async get(k) {
      const res = await cache.match(abs(k));
      return res ? new Uint8Array(await res.arrayBuffer()) : null;
    },
    put: (k, bytes) => cache.put(abs(k), new Response(bytes)),
    keys: async () => (await cache.keys()).map((r) => (r.url.startsWith(base) ? r.url.slice(base.length) : r.url)),
    delete: (k) => cache.delete(abs(k)),
  };
}
const storeReady = openStore();

// 글자 재기. 작은 글자의 반올림 오차를 줄이려고 8배 크기로 재서 나눈다.
const ctx = document.createElement('canvas').getContext('2d');
const ZOOM = 8;
const fontCss = (face, size) => `${face[1]} ${size}px "${face[0]}", ${FALLBACK[face[0]]}`;
const measure = {
  width(face, size, s) {
    ctx.font = fontCss(face, size * ZOOM);
    return ctx.measureText(s).width / ZOOM;
  },
  bearing(face, size, ch) {
    ctx.font = fontCss(face, size * ZOOM);
    return -ctx.measureText(ch).actualBoundingBoxLeft / ZOOM;
  },
};

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const num = (v) => Math.round(v * 100) / 100;

function svgItem(it) {
  if (it.kind === 'text') {
    const [family, weight] = it.face;
    return `<text x="${num(it.x)}" y="${num(it.y)}" font-family='"${family}", ${FALLBACK[family]}' ` +
      `font-weight="${weight}" font-size="${num(it.size)}" class="c-${it.color}"` +
      `${it.anchor === 'middle' ? ' text-anchor="middle"' : ''}>${esc(it.s)}</text>`;
  }
  if (it.kind === 'rect') {
    return `<rect x="${num(it.l)}" y="${num(it.t)}" width="${num(it.r - it.l)}" height="${num(it.b - it.t)}" class="c-${it.color}"/>`;
  }
  return `<polygon points="${it.points.map(([x, y]) => `${num(x)},${num(y)}`).join(' ')}" class="c-${it.color}"/>`;
}

/** 묶음(head·quote·edge)마다 [dx, dy]만큼 옮겨 SVG 하나로 만든다. */
function svg(items, w, h, shift = {}) {
  const groups = ['head', 'quote', 'edge'].map((g) => {
    const body = items.filter((it) => it.group === g).map(svgItem).join('');
    const [dx, dy] = shift[g] ?? [0, 0];
    return dx || dy ? `<g transform="translate(${num(dx)} ${num(dy)})">${body}</g>` : body;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(w)} ${num(h)}" preserveAspectRatio="xMidYMid meet">` +
    `<rect width="${num(w)}" height="${num(h)}" class="c-paper"/>${groups.join('')}</svg>`;
}

/** 안전 영역 [위, 오른쪽, 아래, 왼쪽](픽셀). 주소에 ?safe=59,0,34,0이 있으면 그 값(컴퓨터에서 흉내 낼 때). */
function safeArea() {
  const m = /^(\d+),(\d+),(\d+),(\d+)$/.exec(params.get('safe') ?? '');
  if (m) return m.slice(1).map(Number);
  const s = getComputedStyle(document.getElementById('safe'));
  return [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => parseFloat(v) || 0);
}

/**
 * 화면 크기에 맞는 배치(설계 「화면」).
 * 세로: 폭을 420으로 보고 늘인다. 위쪽 묶음은 위에, 문장 묶음은 아래에 붙인다.
 * 가로: 왼쪽 단(머리·숫자·낱말)과 오른쪽 단(문장)을 나란히, 두 단 840×360 이상을 안전 영역 안에 넣는다.
 * 세로인데 420×680보다 넓적하면: 카드 모양 그대로 가운데에 둔다.
 */
function arrange(page) {
  const [W, H] = [innerWidth, innerHeight];
  if (cardMode) return { w: CARD_W, h: CARD_H, items: layout(page, measure, { away: away() }) };
  const [st, sr, sb, sl] = safeArea();
  if (W > H) {
    const [aw, ah] = [W - sl - sr, H - st - sb];
    const k = Math.min(aw / 840, ah / 360);
    const [w, h, paneH] = [W / k, H / k, ah / k];
    const ox = sl / k + (aw / k - 840) / 2;
    const oy = st / k;
    const items = layout(page, measure, { width: w, height: h, top: 0, quoteTop: 40, bottom: paneH, textScale: TEXT_SCALE, digitScale: DIGIT_SCALE, smallScale: SMALL_SCALE, columnGap: COLUMN_GAP, away: away() });
    const headTop = Math.max(0, (paneH - 340) / 2);
    return { w, h, items, shift: { head: [ox, oy + headTop], quote: [ox + 420, oy] } };
  }
  if (H / W < CARD_H / CARD_W) return { w: CARD_W, h: CARD_H, items: layout(page, measure, { away: away() }) };
  const k = W / CARD_W;
  const h = H / k;
  // 윈도우 카드의 윗여백(62)에 상태 표시줄 높이를 다 더하면 머리가 낮아 보여, 30단위 덜 내린다(사용자 결정).
  const top = Math.max(0, st / k - HEAD_TUCK);
  return { w: CARD_W, h, items: layout(page, measure, { width: CARD_W, height: h, top, bottom: h - sb / k, textScale: TEXT_SCALE, digitScale: DIGIT_SCALE, smallScale: SMALL_SCALE, columnGap: COLUMN_GAP, away: away() }) };
}

/** 세로 화면에서 위쪽 묶음을 안전 영역보다 덜 내리는 거리(단위). */
const HEAD_TUCK = 30;

let page = null;

function draw() {
  if (!page) return;
  document.body.classList.toggle('red', isRed(page));
  const el = document.getElementById('cal');
  el.classList.toggle('card', cardMode);
  const { w, h, items, shift } = arrange(page);
  el.innerHTML = svg(items, w, h, shift);
}

// 쓸어서 보는 날: 오늘에서 며칠 앞·뒤인지. 다시 열거나 날짜가 바뀌면 0(오늘)으로 돌아온다.
let offset = 0;
let todayKey = '';
const away = () => (offset ? { mark: AWAY_MARK, today: today() } : null);

let shown = '';
/** 저장된 데이터로 보는 날의 장을 그린다. 보는 날이 그대로면 force일 때만 다시 읽는다. */
async function refresh(force = false) {
  const t = today();
  if (t.join('-') !== todayKey) {
    todayKey = t.join('-');
    offset = 0;
  }
  const [lo, hi] = swipeRange(t);
  offset = Math.min(hi, Math.max(lo, offset));
  const v = shiftDate(t, offset);
  const key = `${v.join('-')}/${offset}`;
  if (key === shown && !force) return;
  const store = await storeReady;
  const index = await storedIndex(store);
  if (!index) return; // 저장된 것이 없음: update()가 받은 뒤 그린다.
  shown = key;
  page = await loadPage(v, index, cachedGet(store, index));
  const WHY = { broken: '깨짐', norow: '오늘 줄 없음', fail: '받기 실패' };
  for (const [name, why] of page.errors) console.warn(`데이터 ${WHY[why] ?? why}: ${name}`);
  document.getElementById('offline').hidden = true;
  draw();
  document.body.dataset.ready = '1';
}

/**
 * 오른쪽으로 쓸면 이전 날, 왼쪽으로 쓸면 다음 날(올해 1월 1일부터 내일까지).
 * 손가락의 마지막 자리를 touchmove로 따라가고, 손을 뗄 때(touchend)뿐 아니라
 * 브라우저가 몸짓을 가져갈 때(touchcancel)도 그 자리로 판단한다.
 */
function watchSwipe() {
  let start = null;
  let last = null;
  const begin = (e) => {
    const p = e.touches[0];
    start = e.touches.length === 1 ? { x: p.clientX, y: p.clientY, t: Date.now() } : null;
    last = start && { x: start.x, y: start.y };
    debug(`터치 시작 ${Math.round(p.clientX)},${Math.round(p.clientY)}`);
  };
  const move = (e) => {
    if (!start) return;
    const p = e.touches[0];
    last = { x: p.clientX, y: p.clientY };
  };
  const finish = (e) => {
    if (!start) return;
    const p = e.changedTouches && e.changedTouches[0];
    const end = p ? { x: p.clientX, y: p.clientY } : last;
    const [dx, dy] = [end.x - start.x, end.y - start.y];
    const ms = Date.now() - start.t;
    start = null;
    const ok = ms < 1000 && Math.abs(dx) >= 40 && Math.abs(dx) >= Math.abs(dy) * 1.2;
    debug(`${e.type} dx=${Math.round(dx)} dy=${Math.round(dy)} ${ms}ms → ${ok ? (dx > 0 ? '이전 날' : '다음 날') : '넘기지 않음'}`);
    if (!ok) return;
    offset += dx > 0 ? -1 : 1;
    refresh();
  };
  document.addEventListener('touchstart', begin, { passive: true });
  document.addEventListener('touchmove', move, { passive: true });
  document.addEventListener('touchend', finish, { passive: true });
  document.addEventListener('touchcancel', finish, { passive: true });
}

// ?debug: 화면 아래에 앱 판과 마지막 터치를 보여 준다(휴대폰에서 원인을 찾을 때).
const debugging = params.has('debug');
let cacheName = '';
if (debugging && 'caches' in self) caches.keys().then((k) => { cacheName = k.filter((n) => n !== DATA_CACHE).join(','); debug('준비'); });
function debug(message) {
  if (!debugging) return;
  const el = document.getElementById('problem');
  el.textContent = `${cacheName || '저장 없음'} · 보는 날 ${offset >= 0 ? '+' : ''}${offset} · ${message}`;
  el.hidden = false;
}

/** 다시 보일 때는 오늘로 돌아온다. */
function backToToday() {
  offset = 0;
  refresh();
}

let updating = null;
/** 인터넷으로 목록을 새로 받아 바뀐 데이터를 저장하고, 바뀌었으면 다시 그린다. 앱 파일의 새 판도 확인한다. */
function update() {
  updating ??= (async () => {
    const r = await sync(await storeReady, fetchFresh, today());
    for (const path of r.failed ?? []) console.warn(`데이터 받기 실패: ${path}`);
    if (r.online && (r.changed.length || !page)) await refresh(true);
    // 처음 여는데 인터넷이 없어 그릴 것이 없으면 안내한다. 연결되면 online 이벤트로 다시 받는다.
    if (!page) document.getElementById('offline').hidden = false;
    if (useWorker) navigator.serviceWorker.getRegistration().then((reg) => reg && reg.update()).catch(() => null);
  })().finally(() => { updating = null; });
  return updating;
}

function showGuide() {
  document.getElementById('guide').hidden = false;
}

// 그리지 못했을 때 까닭을 화면 아래에 작게 보여 준다(빈 화면으로 남지 않게).
let step = '시작';
function showProblem(message) {
  const el = document.getElementById('problem');
  el.textContent = `일력을 그리지 못했습니다 (${step}): ${message}`;
  el.hidden = false;
}
addEventListener('error', (e) => showProblem(e.message || '스크립트 오류'));
addEventListener('unhandledrejection', (e) => showProblem(String(e.reason && e.reason.message || e.reason)));

/** promise가 ms 안에 끝나지 않으면 기다리지 않고 넘어간다. */
function within(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))]);
}

async function start() {
  if (!installed() && !preview) {
    showGuide();
    return;
  }
  // 글꼴은 3초까지만 기다린다. 그 뒤에는 기기 글꼴로 그리고, 글꼴이 들어오면 다시 그린다.
  step = '글꼴';
  const fonts = Promise.all(
    Object.values(FACE).map((f) => document.fonts.load(fontCss(f, 16), '가0').catch(() => null))
  );
  await within(fonts, 3000);
  fonts.then(() => draw());
  step = '데이터';
  await refresh();
  step = '받기';
  await update();
  step = '그리기 끝';
  const watchdog = document.getElementById('problem');
  const waiting = !document.getElementById('offline').hidden;
  if (!document.querySelector('#cal svg') && watchdog.hidden && !waiting) showProblem('그림이 만들어지지 않음');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => null);
  // 화면이 보일 때만 1분마다 날짜를 확인한다. 다시 보일 때는 새 데이터도 받아 본다.
  let timer = null;
  const startTimer = () => { timer ??= setInterval(refresh, 60 * 1000); };
  const stopTimer = () => { clearInterval(timer); timer = null; };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopTimer();
    else { backToToday(); update(); startTimer(); }
  });
  addEventListener('pageshow', backToToday);
  watchSwipe();
  addEventListener('online', () => update());
  addEventListener('resize', draw);
  startTimer();
}

// 10초 안에 일력이 그려지지 않으면 어디서 멈췄는지 보여 준다(인터넷 안내를 보이는 중이면 빼고).
setTimeout(() => {
  if ((installed() || preview) && !document.querySelector('#cal svg') && document.getElementById('offline').hidden) {
    showProblem('10초 안에 그리지 못함');
  }
}, 10 * 1000);

if (useWorker) {
  // 새 판의 서비스 워커가 넘겨받으면 페이지를 한 번 다시 연다(처음 설치할 때는 빼고).
  const hadWorker = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadWorker && !reloaded) {
      reloaded = true;
      location.reload();
    }
  });
  navigator.serviceWorker.register('sw.js');
}

start();

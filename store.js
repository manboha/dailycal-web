// 데이터 저장과 갱신. 화면과 떼어 두어 시험할 수 있게 한다.
//
// store는 저장소를 감싼 것이다(앱에서는 Cache API, 시험에서는 Map).
//   get(key) → Uint8Array | null, put(key, bytes), keys() → [key], delete(key)
// 데이터 파일은 'data/quotes/2027_quotes.tsv?v=지문' 이름으로, 목록은 'data/index.json' 이름으로 둔다.
// 저장해 두는 목록은 받은 목록에서, 받지 못한 파일의 지문만 이전에 저장한 것으로 되돌린 것이다.
import { nearestYear } from './data.js';

export const DATA_CACHE = 'dailycal-data';
export const INDEX = 'data/index.json';
const KINDS = ['days', 'quotes', 'words'];

const fileOf = (kind, year) => `data/${kind}/${year}_${kind}.tsv`;
const keyOf = (path, fp) => `${path}?v=${fp}`;

function listed(index, kind) {
  const files = index && index.files && index.files[kind];
  return files ? Object.keys(files).map(Number).filter(Number.isInteger) : [];
}

/**
 * 오늘 쓸 파일과 지문(Map: 경로 → 지문). 날짜 정보는 그해 것, 명문장·어휘는 그해 것이 없으면 가장 가까운 해.
 * 12월 15일부터는 다음 해 것도 고른다(ahead가 false면 오늘 쓸 것만).
 */
export function pick(index, [year, month, day], ahead = true) {
  const want = new Map();
  const years = ahead && month === 12 && day >= 15 ? [year, year + 1] : [year];
  for (const y of years) {
    for (const kind of KINDS) {
      const all = listed(index, kind);
      const use = all.includes(y) ? y : kind === 'days' ? null : nearestYear(all, y);
      if (use !== null) want.set(fileOf(kind, use), index.files[kind][use]);
    }
  }
  return want;
}

/** 파일 내용의 지문(SHA-256 앞 12자). data/index.json의 지문과 같은 방식. */
export async function fingerprint(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

function parse(bytes) {
  try {
    const index = JSON.parse(new TextDecoder().decode(bytes));
    return index && typeof index.files === 'object' ? index : null;
  } catch {
    return null;
  }
}

/** 저장된 목록에서 실제로 저장되어 있는 파일만 남긴 것. 저장된 것이 없으면 null. */
export async function storedIndex(store) {
  const bytes = await store.get(INDEX);
  const index = bytes && parse(bytes);
  if (!index) return null;
  const keys = new Set(await store.keys());
  const files = {};
  for (const kind of KINDS) {
    files[kind] = {};
    for (const [y, fp] of Object.entries(index.files[kind] ?? {})) {
      if (keys.has(keyOf(fileOf(kind, y), fp))) files[kind][y] = fp;
    }
  }
  return { ...index, files };
}

/** loadPage에 넘길 받기 함수: 저장된 파일만 읽는다. */
export function cachedGet(store, index) {
  return async (path) => {
    const m = /^data\/(\w+)\/(\d{4})_\w+\.tsv$/.exec(path);
    const fp = m && index && index.files[m[1]] && index.files[m[1]][m[2]];
    const bytes = fp ? await store.get(keyOf(path, fp)) : null;
    return bytes ? { status: 'ok', bytes } : { status: 'nofile' };
  };
}

/**
 * 인터넷으로 목록을 새로 받아, 쓸 파일 가운데 바뀌었거나 없는 것을 받아 저장하고, 쓰지 않는 파일을 지운다.
 * 오늘 쓸 파일을 한꺼번에 먼저 받고, 다음 해 파일은 그 뒤에 받는다.
 * fetch(path) → { status: 'ok', bytes } | { status: 'nofile' } | { status: 'fail' }
 *   목록은 'data/index.json', 파일은 'data/…tsv?v=지문'으로 부른다(브라우저 캐시를 피하려고 지문을 붙인다).
 * onToday(changed): 오늘 쓸 파일을 저장한 뒤, 다음 해 파일을 받거나 무엇을 지우기 전에 부른다.
 * 돌려주는 것: { online: false } (목록을 받지 못함. 아무것도 바꾸지 않는다)
 *            | { online: true, changed: [경로], failed: [경로] }
 */
export async function sync(store, fetch, date, onToday = async () => {}) {
  const got = await fetch(INDEX);
  const fresh = got.status === 'ok' ? parse(got.bytes) : null;
  if (!fresh) return { online: false };
  const old = await storedIndex(store);
  const keys = new Set(await store.keys());
  const all = pick(fresh, date);
  const now = pick(fresh, date, false);
  const split = (path) => /^data\/(\w+)\/(\d{4})_/.exec(path).slice(1);
  const before = (path) => {
    const [kind, y] = split(path);
    return (old && old.files[kind][y]) || null;
  };
  // 경로 → 저장되어 있어 지금 쓸 수 있는 지문(없으면 null). 받으면 새 지문으로 바꾼다.
  const usable = new Map([...all.keys()].map((path) => [path, before(path)]));
  const changed = [];
  const failed = [];

  const receive = async (files) => {
    const results = await Promise.all(files.map(async ([path, fp]) => {
      if (keys.has(keyOf(path, fp))) return true;
      const file = await fetch(keyOf(path, fp));
      // 받지 못했거나 지문이 다르면 저장하지 않고, 이전에 저장한 것이 있으면 그것을 쓴다.
      if (file.status !== 'ok' || (await fingerprint(file.bytes)) !== fp) return false;
      await store.put(keyOf(path, fp), file.bytes);
      return true;
    }));
    files.forEach(([path, fp], i) => {
      if (!results[i]) failed.push(path);
      else if (before(path) !== fp) changed.push(path);
      if (results[i]) usable.set(path, fp);
    });
  };

  // 목록을 저장하고, 남겨야 할 파일의 이름을 돌려준다.
  const save = async () => {
    const local = JSON.parse(JSON.stringify(fresh));
    const keep = new Set([INDEX]);
    const use = (kind, y, fp) => {
      local.files[kind][y] = fp;
      keep.add(keyOf(fileOf(kind, y), fp));
    };
    for (const [path, fp] of usable) {
      const [kind, y] = split(path);
      if (fp) use(kind, y, fp);
      else delete local.files[kind][y];
    }
    // 받지 못한 종류는 이전에 저장한 다른 해의 파일도 남겨, 다음에 제대로 받을 때까지 대신 쓴다.
    for (const kind of new Set(failed.map((path) => split(path)[0]))) {
      for (const [y, fp] of Object.entries(old ? old.files[kind] : {})) {
        if (!usable.has(fileOf(kind, y))) use(kind, y, fp);
      }
    }
    await store.put(INDEX, new TextEncoder().encode(JSON.stringify(local)));
    return keep;
  };

  await receive([...now]);
  await save();
  await onToday([...changed]);
  await receive([...all].filter(([path]) => !now.has(path)));
  const keep = await save();
  for (const key of keys) {
    if (!keep.has(key)) await store.delete(key);
  }
  return { online: true, changed, failed };
}

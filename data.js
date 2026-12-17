// TSV 읽기와 하루치 모으기. 윈도우 앱 src/data.rs와 같은 규칙(설계 「데이터와 파일」, 「예외 규칙」).
// 화면에 닿지 않는다. 파일 받기는 바깥에서 get으로 받아 node 시험에서도 돌릴 수 있다.

export const MAX_FILE = 4 * 1024 * 1024;
const DAY_COLUMNS = 10;
const QUOTE_COLUMNS = 7;
const WORD_COLUMNS = 5;

/** 바이트를 UTF-8로 푼다. 4MB를 넘거나, 비었거나, UTF-8이 아니면 null(깨짐). */
export function decode(bytes) {
  if (bytes.length === 0 || bytes.length > MAX_FILE) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** 주석(#)을 뺀 줄을 칸으로 나눈다. 칸 이름 줄도 들어 있다. 칸 값은 앞뒤 빈칸을 자른다. */
export function rows(text) {
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => !l.startsWith('#')).map((l) => l.split('\t').map((v) => v.trim()));
}

function findRow(text, key) {
  return rows(text).find((c) => c[0] === key) ?? null;
}

/** 숫자가 있는 자리와 나머지 글자가 같은지("2027-03-21"과 "2027-12-01"). */
function sameShape(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i], b[i]];
    if (x !== y && !(/\d/.test(x) && /\d/.test(y))) return false;
  }
  return true;
}

/** key 줄을 읽지 못했을 때: 파일은 멀쩡하고 그 줄만 없는지. 칸 수나 날짜 모양이 다른 줄이
 *  하나라도 있으면(엑셀이 날짜를 바꿔 저장한 경우 등) 멀쩡하지 않은 것으로 본다. */
function onlyRowMissing(text, key, columns) {
  const [header, ...rest] = rows(text).filter((c) => c.some((v) => v !== ''));
  if (!header || header.length !== columns) return false;
  return rest.every((c) => c.length === columns && sameShape(c[0], key) && c[0] !== key);
}

function flag(s) {
  return s === '0' ? false : s === '1' ? true : null;
}

function int(s, lo, hi) {
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= lo && n <= hi ? n : null;
}

/** 날짜 정보 한 줄(key: YYYY-MM-DD). 줄이 없거나 칸 수·값이 규칙과 다르면 null. */
export function parseDay(text, key) {
  const c = findRow(text, key);
  if (!c || c.length !== DAY_COLUMNS) return null;
  const day = {
    lunarMonth: int(c[1], 1, 12),
    lunarDay: int(c[2], 1, 30),
    leap: flag(c[3]),
    term: c[5],
    holiday: flag(c[6]),
    event: c[7].split('|')[0].trim(),
    moon: int(c[8], 0, 7),
  };
  return Object.values(day).includes(null) ? null : day;
}

/** 명문장 한 줄(key: MM-DD). 줄이 없거나, 칸 수가 다르거나, 문장이 비어 있으면 null. */
export function parseQuote(text, key) {
  const c = findRow(text, key);
  if (!c || c.length !== QUOTE_COLUMNS || c[1] === '') return null;
  return { text: c[1], author: c[2], book: c[3], part: c[4] };
}

/** 어휘 한 줄(key: MM-DD). 줄이 없거나, 칸 수가 다르거나, 낱말이나 뜻이 비어 있으면 null. */
export function parseWord(text, key) {
  const c = findRow(text, key);
  if (!c || c.length !== WORD_COLUMNS || c[1] === '' || c[3] === '') return null;
  return { word: c[1], hanja: c[2], meaning: c[3] };
}

/** 글에서 key 줄을 읽는다. { value } 또는 { fail: 'norow' | 'broken' } */
export function lookUp(text, key, columns, parse) {
  const value = parse(text, key);
  if (value !== null) return { value };
  return { fail: onlyRowMissing(text, key, columns) ? 'norow' : 'broken' };
}

/** 가장 가까운 해. 앞뒤로 똑같이 가까우면 지난 해. 없으면 null. */
export function nearestYear(years, year) {
  let best = null;
  for (const y of years) {
    const better = best === null || Math.abs(y - year) < Math.abs(best - year) ||
      (Math.abs(y - year) === Math.abs(best - year) && y < best);
    if (better) best = y;
  }
  return best;
}

function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

const pad = (n) => String(n).padStart(2, '0');

/** 목록 파일(data/index.json)에 있는 그 종류의 해들. 목록이 없으면 null. */
function listedYears(index, kind) {
  const files = index && index.files && index.files[kind];
  return files ? Object.keys(files).map(Number).filter(Number.isInteger) : null;
}

/**
 * 하루치 내용을 모은다.
 * date: [년, 월, 일]
 * index: data/index.json의 내용. 받지 못했으면 null(그러면 가까운 해를 찾지 못하고 그해 파일만 본다).
 * get(path): Promise<{ status: 'ok', bytes } | { status: 'nofile' } | { status: 'fail' }>
 *   nofile은 서버에 파일이 없음(404), fail은 받지 못함(인터넷, 서버 오류, 시간 초과).
 * 돌려주는 page의 errors에는 깨졌거나 받지 못한 파일이 [이름, 까닭]으로 들어간다(화면에는 나오지 않는다).
 */
export async function loadPage([year, month, day], index, get) {
  const page = { year, month, day, info: null, quote: null, word: null, errors: [] };

  // 파일 하나를 읽어 key 줄을 찾는다. { name, value } 또는 { name, fail: 'nofile'|'fail'|'norow'|'broken' }
  const read = async (kind, y, key, columns, parse) => {
    const name = `${y}_${kind}.tsv`;
    const years = listedYears(index, kind);
    if (years && !years.includes(y)) return { name, fail: 'nofile' };
    const got = await get(`data/${kind}/${name}`);
    if (got.status !== 'ok') return { name, fail: got.status };
    const text = decode(got.bytes);
    if (text === null) return { name, fail: 'broken' };
    return { name, ...lookUp(text, key, columns, parse) };
  };

  // 명문장·어휘: 그해 파일이 없을 때만 가장 가까운 해의 파일에서 찾는다.
  const readYearly = async (kind, columns, parse) => {
    const own = await read(kind, year, `${pad(month)}-${pad(day)}`, columns, parse);
    if (own.fail !== 'nofile') return own;
    const years = (listedYears(index, kind) ?? []).filter((y) => y !== year);
    const y = nearestYear(years, year);
    if (y === null) return own;
    // 2월 29일이 없는 해의 파일에서는 2월 28일 줄을 쓴다.
    const d = month === 2 && day === 29 && !isLeap(y) ? 28 : day;
    return read(kind, y, `${pad(month)}-${pad(d)}`, columns, parse);
  };

  const info = await read('days', year, `${year}-${pad(month)}-${pad(day)}`, DAY_COLUMNS, parseDay);
  if ('value' in info) page.info = info.value;
  else if (info.fail === 'broken' || info.fail === 'fail') page.errors.push([info.name, info.fail]);

  const quote = await readYearly('quotes', QUOTE_COLUMNS, parseQuote);
  if ('value' in quote) page.quote = quote.value;
  else if (quote.fail !== 'nofile') page.errors.push([quote.name, quote.fail]);

  // 공휴일에는 공휴일 이름이 그 자리에 오므로 어휘를 읽지 않는다.
  if (page.info && page.info.holiday) return page;
  const word = await readYearly('words', WORD_COLUMNS, parseWord);
  if ('value' in word) page.word = word.value;
  // 날짜 정보를 읽지 못한 날은 어휘 줄이 없어도 되는 공휴일일 수 있어 오류로 보지 않는다.
  else if (word.fail !== 'nofile' && !(word.fail === 'norow' && page.info === null)) page.errors.push([word.name, word.fail]);
  return page;
}

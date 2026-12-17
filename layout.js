// 일력 배치 계산. 윈도우 앱 D:\76_DailyCal\src\draw.rs의 build와 같은 계산을 옮긴 것이다.
// 화면에 닿지 않는 순수 함수만 둔다(글자 폭은 measure로 받는다). node 시험에서도 읽는다.

/** 카드 크기. 아래의 자리 값은 모두 이 좌표계(단위)를 기준으로 한다. */
export const CARD_W = 420;
export const CARD_H = 680;
const PAD_X = 36;

/** 글꼴 이름과 굵기(윈도우 앱 main.rs의 STYLE). */
export const FACE = {
  digit: ['DailyCal Serif', 400],
  head: ['DailyCal Serif', 600],
  text: ['DailyCal Sans', 400],
  quote: ['DailyCal Serif', 500],
};

export function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** 요일(0=일요일). */
export function weekday(year, month, day) {
  const T = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const y = month < 3 ? year - 1 : year;
  return (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + T[month - 1] + day) % 7;
}

/** [한 해의 며칠째, 그해의 날수] */
export function progress(year, month, day) {
  const BEFORE = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const leap = isLeap(year);
  return [BEFORE[month - 1] + day + (leap && month > 2 ? 1 : 0), leap ? 366 : 365];
}

/** n일 뒤(음수면 앞)의 [년, 월, 일]. */
export function shiftDate([year, month, day], n) {
  const t = new Date(Date.UTC(year, month - 1, day + n));
  return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
}

/** 쓸어서 볼 수 있는 범위(오늘에서 며칠 앞·뒤): 올해 1월 1일부터 내일까지(사용자 결정). */
export function swipeRange(today) {
  return [1 - progress(...today)[0], 1];
}

/** 토요일, 일요일, 공휴일은 붉은색. */
export function isRed(page) {
  const w = weekday(page.year, page.month, page.day);
  return w === 0 || w === 6 || Boolean(page.info && page.info.holiday);
}

/** 출처: 지은이『책』「편」. 빈 칸은 뺀다. */
export function sourceLine(author, book, part) {
  let s = author;
  if (book) s += `『${book}』`;
  if (part) s += `「${part}」`;
  return s;
}

const chars = (s) => [...s];

/** 세로로 쓸 때 글자 하나가 차지하는 길이(글자 간격의 배수). 띄어쓰기는 좁게 둔다. */
function downLen(ch) {
  return ch === ' ' ? 0.4 : 1;
}

export function fillLines(part, max, width) {
  const lines = [];
  for (const word of part.split(/\s+/).filter(Boolean)) {
    if (lines.length > 0) {
      const joined = `${lines[lines.length - 1]} ${word}`;
      if (width(joined) <= max) {
        lines[lines.length - 1] = joined;
        continue;
      }
    }
    // 한 낱말이 한 줄보다 길면 글자 단위로 자른다.
    let cur = '';
    for (const ch of chars(word)) {
      cur += ch;
      if (chars(cur).length > 1 && width(cur) > max) {
        lines.push(chars(cur).slice(0, -1).join(''));
        cur = ch;
      }
    }
    lines.push(cur);
  }
  return lines;
}

/** 문장을 줄로 나눈다. `|`에서는 반드시 바꾸고, 나머지는 띄어쓰기에서 바꾸되
 *  줄 수가 늘지 않는 한 폭을 좁혀 줄 길이를 고르게 한다. */
export function wrap(text, max, width) {
  const out = [];
  for (const part of text.split('|')) {
    let best = fillLines(part, max, width);
    let limit = max;
    while (best.length > 1 && limit > max * 0.5) {
      limit -= max * 0.02;
      const next = fillLines(part, limit, width);
      if (next.length > best.length || next.some((l) => width(l) > limit)) break;
      best = next;
    }
    out.push(...best);
  }
  return out;
}

/** 세로로 쓸 글을 줄로 나눈다. 나누는 규칙은 가로와 같다. */
export function fillDown(text, max) {
  return wrap(text, max, (s) => chars(s).reduce((a, c) => a + downLen(c), 0));
}

/** 마지막 줄의 마지막 글자를 줄임표로 바꾼다. */
function ellipsize(lines) {
  const last = chars(lines[lines.length - 1]);
  last.pop();
  lines[lines.length - 1] = last.join('') + '…';
}

/**
 * 일력 한 장의 그릴 것 목록을 만든다.
 * page: { year, month, day, info, quote, word } (info·quote·word는 없으면 null)
 * measure: { width(face, size, s), bearing(face, size, ch) } 배율 100%(단위) 값
 * frame: 그릴 영역(모두 단위). 기본은 420×680 카드.
 *   width, height: 한 해 진행 선을 그을 화면 전체의 폭과 높이
 *   top: 위쪽 묶음(머리, 숫자, 세로 낱말)을 내리는 거리
 *   quoteTop: 문장이 올라갈 수 있는 위 끝(기본 366 + top)
 *   bottom: 문장 묶음의 바닥. 출처 밑선은 bottom - 40, 마지막 줄 밑선은 bottom - 70
 *   textScale: 큰 날짜 숫자를 뺀 글자의 배율(휴대폰 화면용, 기본 1 = 윈도우 앱과 같음)
 *   digitScale: 큰 날짜 숫자의 배율(휴대폰 화면용, 기본 1). 숫자 윗선은 그대로 두고 밑선을 올린다.
 *   away: 오늘이 아닌 날을 볼 때 { mark: 'A'|'B'|'C', today: 오늘의 [년, 월, 일] }. 없으면 오늘.
 * 돌려주는 항목: {kind:'text', face, size, color, x, y, s, anchor} | {kind:'rect', l,t,r,b,color} | {kind:'poly', points, color}
 *   모든 항목에 group: 'head' | 'quote' | 'edge'가 붙는다(가로 화면에서 묶음별로 옮기기 위해).
 * color: 'accent' | 'pale' | 'ink' | 'gray' | 'paper' | 'lit'(달의 밝은 쪽)
 */
export function layout(page, measure, frame = {}) {
  const W = frame.width ?? CARD_W;
  const H = frame.height ?? CARD_H;
  const top = frame.top ?? 0;
  const bottom = frame.bottom ?? H;
  const quoteTop = frame.quoteTop ?? 366 + top;
  const S = frame.textScale ?? 1;
  const DS = frame.digitScale ?? 1;
  const SMALL = frame.smallScale ?? 1; // 요일과 음력 글자만 더 키우는 배율(휴대폰 화면용)
  const GAP = frame.columnGap ?? 1; // 세로 뜻 줄 사이 간격의 배율(휴대폰 화면용)
  const items = [];
  let group = 'head';
  const [l, r] = [PAD_X, CARD_W - PAD_X];

  const text = (face, size, color, x, y, s, anchor = 'start') =>
    items.push({ kind: 'text', face, size, color, x, y, s, anchor, group });
  const textLeft = (face, size, color, x, y, s) => {
    text(face, size, color, x, y, s);
    return x + measure.width(face, size, s);
  };
  const textDown = (face, size, color, x, y, step, s) => {
    for (const ch of chars(s)) {
      // 한글과 한자는 글자 네모의 88%가 밑선 위에 있다.
      if (ch !== ' ') text(face, size, color, x, y + size * 0.88, ch, 'middle');
      y += step * downLen(ch);
    }
    return y;
  };
  const textFit = (face, sizes, color, x, y, max, s) => {
    let size = sizes[0];
    for (const next of sizes.slice(1)) {
      if (measure.width(face, size, s) <= max) break;
      size = next;
    }
    if (measure.width(face, size, s) <= max) {
      text(face, size, color, x, y, s);
      return;
    }
    const cut = chars(s);
    while (cut.pop() !== undefined) {
      const t = `${cut.join('').trimEnd()}…`;
      if (measure.width(face, size, t) <= max) {
        text(face, size, color, x, y, t);
        return;
      }
    }
  };
  const rect = (rl, rt, rr, rb, color) => items.push({ kind: 'rect', l: rl, t: rt, r: rr, b: rb, color, group });
  // 원의 왼쪽·오른쪽 가장자리를 각각 from배, to배로 눌러 만든 도형(-1~1이면 온전한 원).
  const lens = (cx, cy, rad, from, to, color) => {
    const N = 48;
    const at = (i, side) => {
      const a = (Math.PI * i) / N;
      return [cx + side * rad * Math.sin(a), cy - rad * Math.cos(a)];
    };
    const points = [];
    for (let i = 0; i <= N; i++) points.push(at(i, to));
    for (let i = N; i >= 0; i--) points.push(at(i, from));
    items.push({ kind: 'poly', points, color, group });
  };
  // 어두운 쪽은 그날의 색으로, 밝은 쪽은 바탕색(lit, 다크 모드에서는 미색)으로 비운다. 차오를 때는 오른쪽이, 기울 때는 왼쪽이 밝다.
  const moon = (phase, cx, cy, rad) => {
    lens(cx, cy, rad, -1, 1, 'accent');
    if (phase === 0) return;
    const edge = Math.cos((phase * Math.PI) / 4);
    if (phase <= 4) lens(cx, cy, rad - 0.9, edge, 1, 'lit');
    else lens(cx, cy, rad - 0.9, -1, -edge, 'lit');
  };

  // 머리: 왼쪽에 월과 요일, 그 아래 절기. 오른쪽에 음력과 달.
  const HEAD = 62 + top;
  const x = textLeft(FACE.head, 21 * S, 'accent', l, HEAD, `${page.month}월`);
  const dow = '일월화수목금토'[weekday(page.year, page.month, page.day)];
  textLeft(FACE.quote, 14 * S * SMALL, 'ink', x + 10 * S, HEAD, `${dow}요일`);
  const d = page.info;
  if (d) {
    if (d.term) textLeft(FACE.quote, 13 * S, 'gray', l, HEAD + 22 * S, d.term);
    moon(d.moon, r - 11 * S, HEAD - 8 * S, 11 * S);
    const lunar = `음력 ${d.leap ? '윤' : ''}${d.lunarMonth}월 ${d.lunarDay}일`;
    textLeft(FACE.text, 12 * S * SMALL, 'gray', r - 30 * S - measure.width(FACE.text, 12 * S * SMALL, lunar), HEAD - 4 * S, lunar);
  }

  // 큰 날짜 숫자. 숫자의 왼쪽 끝을 다른 글의 왼쪽 끝에 맞춘다.
  const DIGIT_TOP = 154 + top;
  const DIGIT_BASE = DIGIT_TOP + 146 * DS;
  const day = String(page.day);
  const DIGIT = 196 * DS;
  const bearing = measure.bearing(FACE.digit, DIGIT, day[0]);
  // 오늘이 아닌 날: 시안 A는 숫자를 회색으로, B는 속이 빈 숫자로.
  const mark = frame.away ? frame.away.mark : '';
  const digitColor = mark === 'A' ? 'gray' : mark === 'B' ? 'outline' : 'accent';
  const digitEnd = textLeft(FACE.digit, DIGIT, digitColor, l - bearing, DIGIT_BASE, day);

  // 숫자 오른쪽에 세로로: 공휴일에는 그 이름, 다른 날에는 낱말과 뜻.
  let head = '';
  let hanja = '';
  let body = '';
  if (d && d.holiday) {
    // "대체공휴일(설날)"은 괄호 앞뒤를 나누어 쓴다.
    const i = d.event.indexOf('(');
    head = (i < 0 ? d.event : d.event.slice(0, i)).trim();
    body = i < 0 ? '' : d.event.slice(i + 1).replace(/\)+$/, '');
  } else if (page.word) {
    ({ word: head, hanja, meaning: body } = page.word);
  }
  if (head) {
    const TALL = DIGIT_BASE - DIGIT_TOP;
    const HEAD_STEP = 1.22; // 글자 크기에 대한 글자 간격
    const HANJA_STEP = 15 * S;
    const BODY_STEP = 14.6 * S;
    const COLUMN = 20 * S * GAP;
    const len = chars(head).reduce((a, c) => a + downLen(c), 0);
    const room = TALL - chars(hanja).length * HANJA_STEP;
    const size = Math.min(21 * S, Math.max(12 * S, room / (len * HEAD_STEP)));
    const hx = r - 10.5 * S;
    const y = textDown(FACE.head, size, 'accent', hx, DIGIT_TOP, size * HEAD_STEP, head);
    textDown(FACE.quote, 12 * S, 'gray', hx, y + 1, HANJA_STEP, hanja);

    // 뜻은 낱말 왼쪽으로 줄을 바꾸어 가며 쓴다. 숫자에 닿기 전까지만 쓴다.
    const first = hx - 29 * S;
    const count = Math.max(0, Math.floor((first - COLUMN / 2 - digitEnd) / COLUMN)) + 1;
    const columns = fillDown(body, TALL / BODY_STEP);
    if (columns.length > count) {
      columns.length = count;
      ellipsize(columns);
    }
    columns.forEach((column, i) =>
      textDown(FACE.quote, 12.5 * S, 'ink', first - i * COLUMN, DIGIT_TOP + 1, BODY_STEP, column)
    );
  }

  // 명문장과 출처. 아래에서부터 쌓아 숫자와의 사이를 비운다.
  group = 'quote';
  const TOP = quoteTop;
  const SOURCE = bottom - 40; // 출처의 밑선
  const LAST = SOURCE - 30 * S; // 문장 마지막 줄의 밑선
  const MARK = 20; // 첫 줄 위의 짧은 선까지
  const BASE = 17 * S;
  const MIN = 13 * S;
  const LINE = 1.7; // 글자 크기에 대한 줄 간격
  const q = page.quote;
  if (q) {
    const max = r - l;
    let size = BASE;
    let lines;
    // 폭은 크기에 비례하므로 기준 크기로만 재서 환산한다(윈도우 앱과 같은 계산).
    for (;;) {
      lines = wrap(q.text, (max * BASE) / size, (s) => measure.width(FACE.quote, BASE, s));
      const room = Math.max(0, Math.trunc((LAST - TOP - MARK - size) / (size * LINE))) + 1;
      if (lines.length <= room) break;
      if (size <= MIN) {
        // 가장 작은 글자로도 넘치면 들어가는 줄까지만 쓰고 줄임표를 붙인다.
        lines.length = room;
        ellipsize(lines);
        break;
      }
      size -= 1;
    }
    const step = size * LINE;
    let y = LAST - step * (lines.length - 1);
    const mark = y - size - MARK;
    rect(l, mark, l + 22, mark + 1.5, 'accent');
    for (const line of lines) {
      text(FACE.quote, size, 'ink', l, y, line);
      y += step;
    }
    textFit(FACE.text, [12 * S, 11 * S], 'gray', l, SOURCE, max, sourceLine(q.author, q.book, q.part));
  }

  // 맨 아래 가장자리: 한 해가 지나간 만큼.
  group = 'edge';
  const [nth, days] = progress(page.year, page.month, page.day);
  rect(0, H - 3, W, H, 'pale');
  rect(0, H - 3, (W * nth) / days, H, 'accent');
  // 시안 C: 오늘이 아닌 날에는 진행 선 위 오늘 자리에 작은 점을 찍는다.
  if (mark === 'C') {
    const [tn, tdays] = progress(...frame.away.today);
    const at = frame.away.today[0] === page.year ? (W * tn) / tdays : frame.away.today[0] > page.year ? W - 4 : 4;
    lens(Math.min(W - 4, Math.max(4, at)), H - 9, 2.5, -1, 1, 'accent');
  }
  return items;
}

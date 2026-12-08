// 순위 추적 → '키워드 입찰 조정 현황' 엑셀 (사용자 양식)
// 열: 일자 · 키워드 · (두 기기면 기기) · 기존 입찰가 · 변경 입찰가 · 기존 순위 · 변경 순위
// - 입찰가 기록 1건 = 1줄. 기존 입찰가 = 바로 앞 기록 (없으면 당시 저장 기준값)
// - 기존 순위 = 기록 직전 24시간 안의 같은 매칭 기준 관측. 변경 순위 = 기록 뒤 시작한 조회 중 당일 마지막(없으면 다음 첫 관측).
//   변경 순위는 다음 입찰가 기록·선택 종료일까지. 과거 로그에 시작 시각이나 기준이 없으면 소급해 만들어 넣지 않음.
// - '바꾸지 않은 키워드도' 켜면: 그날 확인 기록이 있는 키워드는 지금 입찰가 · 그날 마지막 순위를 넣고 변경 칸은 '-'
// - 서식: 첨부 양식(구글 시트) 그대로 — Arial 10, 제목 15 굵게, 머리글 검정 바탕 흰 글씨, 연회색 얇은 테두리, 눈금선 끔, 필터
import { zip } from './powerlink-core.mjs';

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
export const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const nextDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1); return d.getTime(); };
export const ymd = (ms, sep = '-') => { const d = new Date(ms); return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join(sep); };
export function parseDay(s) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return Number.isNaN(d.getTime()) || d.getFullYear() !== +m[1] || d.getMonth() !== +m[2]-1 || d.getDate() !== +m[3] ? null : d.getTime();
}
const serial = (ms) => { const d = new Date(ms); return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / DAY; };

// pa: [[완료시각, 순위|null, 조회 시작시각]] 시각순. 없으면 undefined, 미노출은 null.
function atOrPast(pa, at) {
  let lo = 0, hi = pa.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (pa[m][0] < at) lo = m + 1; else hi = m; }
  return lo;
}
function lastIn(pa, a, b, startedAfter = -Infinity) {
  for (let i = atOrPast(pa, b) - 1; i >= 0 && pa[i][0] >= a; i--) if (pa[i][2] > startedAfter) return pa[i][1];
  return undefined;
}
function firstAfter(pa, a, b) {
  for (let i = atOrPast(pa, a + 1); i < pa.length && pa[i][0] < b; i++) if (pa[i][2] > a) return pa[i][1];
  return undefined;
}

const bidValue = b => b.bid == null || b.bid === '' ? NaN : Number(b.bid);
const reportDevices = (t, device) => (t.devices || []).filter(d => (d === 'pc' || d === 'mo') && (!device || d === device));
const bidDevices = (b, devs) => b.dev === 'both' ? devs : devs.includes(b.dev) ? [b.dev] : [];
// 구버전은 bid0 하나를 썼어요. 전용 금액 null은 미확인이므로 공통값으로 바꾸지 않아요.
export function existingBid(it, dev, at = Infinity) {
  const entry = it?.bid0ByDevice?.[dev], prior = entry?.before?.find(([until]) => at < until);
  if (prior) return prior[1];
  return entry && Object.hasOwn(entry, 'value') ? entry.value : it?.bid0 ?? null;
}
const reportItems = t => {
  const items = (t.items || []).map(i => ({ key: i.key, kw: i.kw, bid0: i.bid0 ?? null, bid0ByDevice: i.bid0ByDevice }));
  const known = new Set(items.map(i => i.key));
  for (const b of t.bids || []) if (!known.has(b.key) && Number.isFinite(bidValue(b))) { known.add(b.key); items.push({ key: b.key, kw: b.kw || b.key, bid0: null }); }
  return items;
};
const compactKw = kw => String(kw ?? '').replace(/\s+/g, '');
// 키워드 목록은 타임라인을 만들지 않음. 선택 범위에 기록 또는 관측이 있는 키워드만 포함.
export function bidKeywordRows(t, pts, { from, to, all = true, device = '' } = {}) {
  const devs = reportDevices(t, device), keys = new Set();
  for (const b of t.bids || []) if (Number.isFinite(b.at) && b.at >= from && b.at <= to && Number.isFinite(bidValue(b)) && bidDevices(b, devs).length) keys.add(b.key);
  if (all) for (const p of pts || []) if (p[0] >= from && p[0] <= to && p[4] !== 0 && devs.includes(p[2])) keys.add(p[1]);
  return reportItems(t).filter(i => keys.has(i.key)).map(i => compactKw(i.kw || i.key)).filter(Boolean);
}
export function uniqueBidKeywords(lists) {
  const out = new Map();
  for (const words of lists) for (const kw of words) { const key = kw.toUpperCase(); if (!out.has(key)) out.set(key, kw); }
  return [...out.values()];
}

// t: 추적(tracker.json 형태), pts: [[시각, key, dev, 순위, 광고 수]] (from - 24시간부터)
export function bidReport(t, pts, { from, to, all = true, device = '', cycles = false } = {}) {
  const devs = reportDevices(t, device);
  const P = new Map(), scopes = new Map(), days = new Set();
  const add = (map, k, value) => { let a = map.get(k); if (!a) map.set(k, (a = [])); a.push(value); };
  const groupOf = (k, scope) => JSON.stringify([k, scope]);
  for (const p of pts || []) {
    if (!devs.includes(p[2]) || p[0] > to || p[4] === 0) continue;
    const k = p[1] + '|' + p[2], o = p[5];
    const sample = [p[0], p[3] ?? null, Number.isFinite(o?.checkStartedAt) ? o.checkStartedAt : p[0]];
    add(P, k, sample); add(scopes, groupOf(k, o?.scopeId || ''), sample);
    if (all && p[0] >= from) days.add(dayStart(p[0]));
  }
  for (const values of [P.values(), scopes.values()]) for (const a of values) a.sort((x, y) => x[0] - y[0]);
  const B = new Map();
  for (const [order, b] of (t.bids || []).entries()) {
    const bid = bidValue(b);
    if (!Number.isFinite(bid) || !Number.isFinite(b.at)) continue; // 메모만 있는 기록은 뺌
    for (const d of bidDevices(b, devs)) {
      const k = b.key + '|' + d;
      add(B, k, { at: b.at, bid, adjustmentId: b.adjustmentId, order, scope: b.scopes?.[d] || '' });
      if (b.at >= from && b.at <= to) days.add(dayStart(b.at));
    }
  }
  for (const a of B.values()) a.sort((x, y) => x.at - y.at);
  const items = reportItems(t);

  const rows = [];
  // 관측·입찰 기록이 있는 날짜만 처리. 오래된 시작일을 골라도 빈 날짜는 돌지 않음.
  for (const d0 of [...days].sort((a, b) => a - b)) {
    const d1 = nextDay(d0), lo = Math.max(d0, from), hi = Math.min(d1, to + 1);
    for (const it of items) for (const dev of devs) {
      const k = it.key + '|' + dev, pa = P.get(k) || [], ba = B.get(k) || [];
      let any = false;
      ba.forEach((c, i) => {
        if (c.at < lo || c.at >= hi) return;
        any = true;
        const sameScope = scopes.get(groupOf(k, c.scope)) || [], nextAt = Math.min(ba[i + 1]?.at ?? Infinity, to + 1);
        let r1 = lastIn(sameScope, c.at + 1, Math.min(nextAt, hi), c.at);
        if (r1 === undefined) r1 = firstAfter(sameScope, c.at, nextAt);
        rows.push({ day: d0, kw: it.kw, dev, bid0: i > 0 ? ba[i - 1].bid : existingBid(it, dev, c.at), bid1: c.bid, r0: lastIn(sameScope, c.at - DAY, c.at), r1, changed: true, ...(cycles ? { at: c.at, adjustmentId: c.adjustmentId, order: c.order } : {}) });
      });
      if (any || !all) continue;
      const r = lastIn(pa, lo, hi);
      if (r === undefined) continue; // 그날 이 키워드 확인 기록 없음
      let bid = existingBid(it, dev, hi - 1);
      for (const c of ba) if (c.at < hi) bid = c.bid; else break;
      rows.push({ day: d0, kw: it.kw, dev, bid0: bid, bid1: undefined, r0: r, r1: undefined, changed: false });
    }
  }
  return { two: devs.length > 1, ...(cycles ? { cycles } : {}), rows: cycles ? markCycles(rows) : rows };
}

// 날짜 회차와 입찰 조정 회차는 다름. 예전 기록은 밀리초까지 같은 저장 시각만 묶음.
function markCycles(rows) {
  const group = r => r.changed ? (r.adjustmentId ? 'id:' + r.adjustmentId : 'time:' + r.at) : '';
  const decorated = rows.map((row, index) => ({ row, index, group: group(row) }));
  const first = new Map();
  for (const d of decorated) if (d.group) first.set(d.group, Math.min(d.row.order, first.get(d.group) ?? Infinity));
  decorated.sort((a,b) => a.row.day - b.row.day || Number(b.row.changed) - Number(a.row.changed) ||
    (a.row.changed && b.row.changed ? a.row.at - b.row.at || first.get(a.group) - first.get(b.group) : 0) || a.index - b.index);
  let dayNo = 0, actionNo = 0, day = null, prevGroup = null;
  return decorated.map(({row:r,group:g}) => {
    const dayStartRow = r.day !== day;
    if (dayStartRow) { dayNo++; day = r.day; prevGroup = null; }
    const actionStartRow = g !== prevGroup;
    if (actionStartRow && g) actionNo++;
    prevGroup = g;
    return { ...r, dayNo, actionNo: g ? actionNo : null, dayStartRow, actionStartRow };
  });
}


// 엑셀·TXT가 같은 열과 행을 사용해 기기·기간·미노출/미확인 범위가 어긋나지 않음.
const cycleHeads = ['날짜 회차', '조정 회차', '기록 시각'];
const reportHead = s => ['일자', '키워드', ...(s.two ? ['기기'] : []), '기존 입찰가', '변경 입찰가', '기존 순위', '변경 순위', ...(s.cycles ? cycleHeads : [])];
const rank = r => r === undefined ? '-' : r === null ? '미노출' : r;
const money = v => v == null || !Number.isFinite(+v) ? '-' : +v;
export const clockText = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const reportRow = (s, r, date) => [date(r.day), r.kw, ...(s.two ? [r.dev === 'pc' ? 'PC' : '모바일'] : []), money(r.bid0), r.changed ? money(r.bid1) : '-', rank(r.r0), r.changed ? rank(r.r1) : '-',
  ...(s.cycles ? [r.dayNo + '회차', r.actionNo ? r.actionNo + '회차' : '확인만', r.changed ? clockText(r.at) : ''] : [])];
export function buildTextTables(sheets) {
  const line = values => values.map(x => String(x ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t');
  return '\ufeff' + sheets.map(s => [line(['[' + (s.title || s.name) + ']']), ...s.rows.map(line)].join('\r\n')).join('\r\n\r\n') + '\r\n';
}
export function buildBidText(sheets) {
  return buildTextTables(sheets.map(s => ({ ...s, rows: [reportHead(s), ...s.rows.map(r => reportRow(s, r, ymd))] })));
}

// ---------------------------------------------------------------- 엑셀
const escX = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
// 스타일 번호: 0 기본 · 1 제목 · 2 최신화(오른쪽) · 3 머리글 · 4 날짜 · 5 글자 · 6 금액 · 7 숫자
// 날짜별 엷은 파랑/민트, 날짜 첫 줄은 가장 진하게, 같은 날 새 조정 묶음의 첫 줄은 중간색.
const fills = ['F2F6FF','DFEBFC','BDD4F5','F0F9F6','D8EFE7','B7E1D4'];
const colored = fills.map((_, i) => [164, 0, 3, 0].map(n => `<xf numFmtId="${n}" fontId="0" fillId="${i + 3}" borderId="1" xfId="0" applyFill="1"${n ? ' applyNumberFormat="1"' : ''} applyAlignment="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>`).join('')).join('');
const rowStyle = (r, st) => 8 + ((r.dayNo % 2 ? 0 : 3) + (r.dayStartRow ? 2 : r.actionStartRow ? 1 : 0)) * 4 + st - 4;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
  + `<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>`
  + `<fonts count="3"><font><sz val="10"/><color rgb="FF000000"/><name val="Arial"/></font><font><b/><sz val="15"/><color rgb="FF000000"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts>`
  + `<fills count="${3+fills.length}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF000000"/><bgColor rgb="FF000000"/></patternFill></fill>${fills.map(c => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>`
  + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map((s) => `<${s} style="thin"><color rgb="FFCCCCCC"/></${s}>`).join('')}<diagonal/></border></borders>`
  + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${8+fills.length*4}">`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
  + `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="right"/></xf>`
  + `<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + `<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + colored + `</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

// 시트 이름: 엑셀이 막는 글자 빼고 31자, 겹치면 (2)
export function sheetNames(names) {
  const used = new Set();
  return names.map((n) => {
    let base = String(n || '추적').replace(/[\[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 31) || '추적', s = base, i = 2;
    while (used.has(s.toLowerCase())) { const tail = ` (${i++})`; s = base.slice(0, 31 - tail.length) + tail; }
    used.add(s.toLowerCase());
    return s;
  });
}

// sheets: [{ name, title, two, rows }]  (rows = bidReport().rows)
export function buildBidXlsx(sheets, { updated = Date.now() } = {}) {
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  if (!sheets.length) sheets = [{ name: '입찰 조정 현황', title: '키워드 입찰 조정 현황', two: false, rows: [] }];
  const names = sheetNames(sheets.map((s) => s.name));
  const files = [], defs = [];
  sheets.forEach((s, si) => {
    const head = reportHead(s);
    const last = colName(head.length); // B부터 시작 → 마지막 열
    const cell = (ci, ri, v, st) => {
      const ref = colName(ci + 1) + ri;
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${st}"><v>${v}</v></c>`;
      if (v == null || v === '') return `<c r="${ref}" s="${st}"/>`;
      return `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${escX(v)}</t></is></c>`;
    };
    const styles = [4, 5, ...(s.two ? [5] : []), 6, 6, 7, 7, ...(s.cycles ? [5, 5, 5] : [])];
    const out = [];
    out.push(`<row r="2" ht="24" customHeight="1">${cell(0, 2, s.title || `${s.name} 키워드 입찰 조정 현황`, 1)}</row>`);
    out.push(`<row r="3">${cell(head.length - 1, 3, `최신화: ${ymd(updated)}`, 2)}</row>`);
    out.push(`<row r="4">${head.map((h, ci) => cell(ci, 4, h, 3)).join('')}</row>`);
    let ri = 5;
    for (const r of s.rows) {
      out.push(`<row r="${ri}">${reportRow(s, r, serial).map((v, ci) => cell(ci, ri, v, s.cycles ? rowStyle(r, styles[ci]) : styles[ci])).join('')}</row>`);
      ri++;
    }
    if (!s.rows.length) { out.push(`<row r="5">${cell(0, 5, '이 기간에 입찰가 기록이나 확인 기록이 없어요', 0)}</row>`); }
    const endRow = Math.max(4, ri - 1), fr = `$B$4:$${last}$${s.rows.length ? endRow : 4}`;
    const widths = [4.88, 12.38, 22.38, ...(s.two ? [9] : []), 13, 12.38, 11.25, 11.25, ...(s.cycles ? [12, 12, 14] : [])];
    const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    files.push({ name: `xl/worksheets/sheet${si + 1}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${M}" xmlns:r="${R}"><dimension ref="B2:${last}${Math.max(5, endRow)}"/><sheetViews><sheetView showGridLines="0"${si === 0 ? ' tabSelected="1"' : ''} workbookViewId="0">${s.cycles ? '<pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><sheetFormatPr defaultColWidth="12.63" defaultRowHeight="15.75"/><cols>${cols}</cols><sheetData>${out.join('')}</sheetData><autoFilter ref="${fr.replace(/\$/g, '')}"/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>` });
    defs.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${si}" hidden="1">'${escX(names[si]).replace(/'/g, "''")}'!${fr}</definedName>`);
  });
  files.unshift(
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${M}" xmlns:r="${R}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${names.map((n, i) => `<sheet name="${escX(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${defs.join('')}</definedNames></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
  );
  return zip(files);
}

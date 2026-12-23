// 순위 추적의 단일 내려받기. 엑셀과 TXT는 같은 세 열과 행을 공유한다.
import { zip } from './rank-xlsx.mjs';

const HEAD = ['키워드', '기존입찰가', '순위'];
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export function downloadTime(ms) {
  const p = Object.fromEntries(clock.formatToParts(ms).map(({type, value}) => [type, value]));
  return { subtitle: `내려받은 시각: ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} (KST)`, date: p.year + p.month + p.day };
}
export function buildTrackText(sheets, subtitle) {
  const line = values => values.map(x => String(x ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t');
  return '\ufeff' + sheets.map(s => [line(['[' + s.title + ']']), line([subtitle]), line(HEAD), ...s.rows.map(line)].join('\r\n')).join('\r\n\r\n') + '\r\n';
}

const escX = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
  + `<fonts count="3"><font><sz val="10"/><color rgb="FF000000"/><name val="Arial"/></font><font><b/><sz val="15"/><color rgb="FF000000"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts>`
  + `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF000000"/><bgColor rgb="FF000000"/></patternFill></fill></fills>`
  + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map((s) => `<${s} style="thin"><color rgb="FFCCCCCC"/></${s}>`).join('')}<diagonal/></border></borders>`
  + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7">`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
  + `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="right"/></xf>`
  + `<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + `<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
  + `</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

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

// sheets: [{ name, title, rows: [[키워드, 기존입찰가, 순위]] }]
export function buildTrackXlsx(sheets, subtitle) {
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const names = sheetNames(sheets.map((s) => s.name));
  const files = [], defs = [];
  sheets.forEach((s, si) => {
    const head = HEAD;
    const last = colName(head.length); // B부터 시작 → 마지막 열
    const cell = (ci, ri, v, st) => {
      const ref = colName(ci + 1) + ri;
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${st}"><v>${v}</v></c>`;
      if (v == null || v === '') return `<c r="${ref}" s="${st}"/>`;
      return `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${escX(v)}</t></is></c>`;
    };
    const styles = [4, 5, 6];
    const out = [];
    out.push(`<row r="2" ht="24" customHeight="1">${cell(0, 2, s.title || `${s.name} 키워드 입찰 조정 현황`, 1)}</row>`);
    out.push(`<row r="3">${cell(0, 3, subtitle, 2)}</row>`);
    out.push(`<row r="4">${head.map((h, ci) => cell(ci, 4, h, 3)).join('')}</row>`);
    let ri = 5;
    for (const r of s.rows) {
      out.push(`<row r="${ri}">${r.map((v, ci) => cell(ci, ri, v, styles[ci])).join('')}</row>`);
      ri++;
    }
    const endRow = Math.max(4, ri - 1), fr = `$B$4:$${last}$${s.rows.length ? endRow : 4}`;
    const widths = [4.88, 32, 22, 25];
    const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    files.push({ name: `xl/worksheets/sheet${si + 1}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${M}" xmlns:r="${R}"><dimension ref="B2:${last}${endRow}"/><sheetViews><sheetView showGridLines="0"${si === 0 ? ' tabSelected="1"' : ''} workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultColWidth="12.63" defaultRowHeight="15.75"/><cols>${cols}</cols><sheetData>${out.join('')}</sheetData><autoFilter ref="${fr.replace(/\$/g, '')}"/><mergeCells count="2"><mergeCell ref="B2:${last}2"/><mergeCell ref="B3:${last}3"/></mergeCells><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>` });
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

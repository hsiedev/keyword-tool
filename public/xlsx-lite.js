// 외부 라이브러리 없이 엑셀(xlsx)과 CSV를 읽고, 결과를 xlsx로 저장하는 작은 모듈
(function () {
  const td = new TextDecoder('utf-8');

  // ---------------------------------------------------------------- ZIP 읽기
  async function inflateRaw(u8) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function unzip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('엑셀(xlsx) 파일 형식이 아니에요');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = {};
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
      const lnl = dv.getUint16(off + 26, true), lel = dv.getUint16(off + 28, true);
      const start = off + 30 + lnl + lel;
      const raw = u8.subarray(start, start + csize);
      files[name] = { method, raw };
      p += 46 + nlen + elen + clen;
    }
    return {
      async text(name) {
        const f = files[name];
        if (!f) return null;
        const data = f.method === 0 ? f.raw : await inflateRaw(f.raw);
        return td.decode(data);
      },
      names: Object.keys(files),
    };
  }

  // ---------------------------------------------------------------- XLSX 읽기
  const colIndex = (ref) => {
    const m = /^([A-Z]+)/.exec(ref || '');
    if (!m) return -1;
    let n = 0;
    for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  };
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const byTag = (node, tag) => [...node.getElementsByTagName('*')].filter((e) => e.localName === tag);

  async function readXlsx(buf, raw = false, rejectFormulas = false, trackFormulas = false) {
    const z = await unzip(buf);
    const wb = xml(await z.text('xl/workbook.xml'));
    const relsTxt = await z.text('xl/_rels/workbook.xml.rels');
    const rels = {};
    if (relsTxt) for (const r of byTag(xml(relsTxt), 'Relationship')) rels[r.getAttribute('Id')] = r.getAttribute('Target');
    const ssTxt = await z.text('xl/sharedStrings.xml');
    const shared = ssTxt ? byTag(xml(ssTxt), 'si').map((si) => byTag(si, 't').map((t) => t.textContent).join('')) : [];
    const sheets = [];
    for (const s of byTag(wb, 'sheet')) {
      const rid = s.getAttribute('r:id') || [...s.attributes].find((a) => a.localName === 'id')?.value;
      let target = rels[rid] || '';
      target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
      const sx = await z.text('xl/' + target);
      if (!sx) { if (raw) throw new Error('워크시트 내용을 읽지 못했어요: ' + s.getAttribute('name')); continue; }
      const rows = [], formulas = trackFormulas ? new Set() : null;
      const doc = xml(sx);
      if (doc.documentElement.localName === 'parsererror') throw new Error(`‘${s.getAttribute('name')}’ 시트가 손상됐어요. 엑셀에서 열어 새 .xlsx 파일로 저장해 주세요.`);
      for (const row of byTag(doc, 'row')) {
        const r = [], rn = Number(row.getAttribute('r') || rows.length + 1);
        if (!Number.isInteger(rn) || rn < 1 || rn > 1048576) throw new Error('엑셀 행 번호가 올바르지 않아요.');
        let auto = 0;
        for (const c of byTag(row, 'c')) {
          const hasFormula = (rejectFormulas || trackFormulas) && byTag(c, 'f').length > 0;
          if (rejectFormulas && hasFormula) throw new Error(`‘${s.getAttribute('name')}’ 시트 ${c.getAttribute('r') || ''}에 수식이 있어요. 계산한 값을 붙여넣어 저장한 뒤 넣어 주세요.`);
          let ci = colIndex(c.getAttribute('r'));
          if (ci < 0) ci = auto;
          if (ci >= 16384) throw new Error('엑셀 열 번호가 올바르지 않아요.');
          auto = ci + 1;
          if (hasFormula) formulas?.add(`${rn}:${ci}`);
          const t = c.getAttribute('t');
          let v = '';
          if (t === 's') v = shared[Number(byTag(c, 'v')[0]?.textContent)] ?? '';
          else if (t === 'inlineStr') v = byTag(c, 't').map((x) => x.textContent).join('');
          else v = byTag(c, 'v')[0]?.textContent ?? '';
          r[ci] = raw ? ((!t || t === 'n') && v !== '' && Number.isFinite(Number(v)) ? Number(v) : String(v)) : String(v).trim();
        }
        rows[rn - 1] = r;
      }
      sheets.push({ name: s.getAttribute('name'), rows: Array.from(rows, (r) => Array.from(r || [], (x) => x ?? '')), ...(formulas ? {formulas, hidden:/^hidden$|^veryHidden$/.test(s.getAttribute('state') || '')} : {}) });
    }
    return sheets;
  }

  // ---------------------------------------------------------------- CSV 읽기 (UTF-8 / EUC-KR 자동)
  function decodeText(buf) {
    const bytes = new Uint8Array(buf);
    if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(buf);
    if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\ufeff/, ''); }
    catch { return new TextDecoder('euc-kr').decode(buf); }
  }
  function parseCsv(text, raw = false, delimiter) {
    const delim = delimiter || ((text.split('\n')[0].match(/\t/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? '\t' : ',');
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(raw ? cur : cur.trim()); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(raw ? cur : cur.trim()); rows.push(row); row = []; cur = '';
      } else cur += ch;
    }
    if (cur || row.length) { row.push(raw ? cur : cur.trim()); rows.push(row); }
    return rows;
  }

  function tableText(text, { raw = false, csvHeader, delimiter: fallback } = {}) {
    if (csvHeader) {
      let best, score = 0;
      for (const delimiter of [',','\t',';']) {
        if (!text.includes(delimiter)) continue;
        const rows = parseCsv(text, raw, delimiter);
        const fit = rows.reduce((max, row) => row.length > max && row.length > 1 && csvHeader(row) ? row.length : max, 0);
        if (fit > score) { best = rows; score = fit; }
      }
      if (best) return best;
    }
    return parseCsv(text, raw, fallback);
  }

  async function readFile(file, { raw = false, buffer, csvHeader, rejectFormulas = false, trackFormulas = false } = {}) {
    const buf = buffer || await file.arrayBuffer();
    const name = file.name.toLowerCase();
    if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return readXlsx(buf, raw, rejectFormulas, trackFormulas);
    if (name.endsWith('.xls')) throw new Error('예전 .xls 형식은 읽을 수 없어요. 엑셀에서 "다른 이름으로 저장 > Excel 통합 문서(.xlsx)"로 저장해 주세요.');
    if (name.endsWith('.txt')) {
      // 메모장 파일: 줄바꿈, 쉼표, 탭 어느 것으로 구분해도 키워드 하나씩 한 열로 읽음
      const words = decodeText(buf).split(/[\r\n,\t]+/).map((s) => s.trim()).filter(Boolean);
      return [{ name: file.name, rows: words.map((w) => [w]) }];
    }
    return [{ name: file.name, rows: tableText(decodeText(buf), { raw, csvHeader }) }];
  }

  // ---------------------------------------------------------------- XLSX 쓰기 (무압축 ZIP)
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = (u8) => { let c = 0xffffffff; for (const b of u8) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

  function zipStore(files) {
    const te = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = te.encode(f.name), data = typeof f.data === 'string' ? te.encode(f.data) : f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  const colName = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const escX = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

  // sheets: [{ name, rows: [[...]], widths: [..], headerRow, secondaryHeaderFrom, filter }] (row/column options are 1-based).
  function writeXlsx(sheets) {
    const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const files = [];
    files.push({ name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` });
    files.push({ name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>` });
    files.push({ name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${M}" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${escX(s.name).slice(0, 31)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>` });
    // 스타일: 0 기본, 1 제목, 2 별도 검토용 제목, 3 정수 천 단위 표시.
    files.push({ name: 'xl/styles.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${M}"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFEDBC"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf fontId="0" fillId="0"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf fontId="1" fillId="3" applyFont="1" applyFill="1"/><xf numFmtId="3" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` });
    sheets.forEach((s, si) => {
      const cols = (s.widths || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
      const head = Number.isSafeInteger(s.headerRow) && s.headerRow > 0 ? s.headerRow : 1;
      const secondary = Number.isSafeInteger(s.secondaryHeaderFrom) && s.secondaryHeaderFrom > 0 ? s.secondaryHeaderFrom : Infinity;
      const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
        const ref = colName(ci) + (ri + 1);
        const st = ri + 1 === head ? (ci + 1 >= secondary ? ' s="2"' : ' s="1"') : ri + 1 > head && ci + 1 >= secondary && typeof v === 'number' ? ' s="3"' : '';
        if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
        if (v == null || v === '') return '';
        return `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${escX(v)}</t></is></c>`;
      }).join('')}</row>`).join('');
      const colsInHead = s.rows[head - 1]?.length;
      const filter = s.filter && colsInHead && s.rows.length > head ? `<autoFilter ref="A${head}:${colName(colsInHead - 1)}${s.rows.length}"/>` : '';
      files.push({ name: `xl/worksheets/sheet${si + 1}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${rows}</sheetData>${filter}</worksheet>` });
    });
    return zipStore(files);
  }

  // ---------------------------------------------------------------- 엑셀 표 붙여넣기
  // 엑셀에서 셀을 복사하면 클립보드에 탭으로 구분된 글(TSV)과 HTML 표가 같이 들어옴 → 행·열로 읽음. 표가 아니면 null
  function parseTsv(text, { raw = false } = {}) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"' && cur === '') q = true;
      else if (ch === '\t') { row.push(raw ? cur : cur.trim()); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(raw ? cur : cur.trim()); rows.push(row); row = []; cur = ''; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(raw ? cur : cur.trim()); rows.push(row); }
    return raw ? rows : rows.filter((r) => r.some((c) => c !== ''));
  }
  function clipRows(dt, options = {}) {
    if (!dt) return null;
    const txt = dt.getData('text/plain') || '';
    if (/\t/.test(txt)) return parseTsv(txt, options);
    const html = dt.getData('text/html') || '';
    if (/<table/i.test(html)) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const rows = [...doc.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => options.raw ? td.textContent : td.textContent.replace(/\s+/g, ' ').trim()));
      if (rows.length && rows.some((r) => r.length > 1)) return options.raw ? rows : rows.filter((r) => r.some((c) => c !== ''));
    }
    return null;
  }
  // 표에서 키워드 열 고르기: 머리글이 '키워드'(연관키워드·검색어·keyword)인 열, 없으면 숫자가 아닌 글자가 가장 많은 열
  const HEAD_RE = /^(키워드|연관\s*키워드|검색어|keyword|keywords)$/i;
  const isNum = (v) => /^[-+]?[\d,.]+\s*(%|원|회|위)?$/.test(String(v).trim()) || /^-$/.test(String(v).trim());
  function pickKeywords(rows) {
    let hi = -1, ci = -1;
    for (let r = 0; r < Math.min(rows.length, 5) && ci < 0; r++) { const c = rows[r].findIndex((x) => HEAD_RE.test(String(x).replace(/\s+/g, ''))); if (c >= 0) { hi = r; ci = c; } }
    if (ci < 0) {
      const w = Math.max(...rows.map((r) => r.length)), score = Array(w).fill(0);
      for (const r of rows) r.forEach((v, i) => { if (v && !isNum(v)) score[i]++; });
      ci = score.indexOf(Math.max(...score));
    }
    const seen = new Set(), list = [];
    for (const r of rows.slice(hi + 1)) {
      const v = String(r[ci] ?? '').trim();
      if (!v || isNum(v) || /^키워드 [\d,]+개 결과/.test(v)) continue;
      const k = v.replace(/\s+/g, '').toUpperCase();
      if (!seen.has(k)) { seen.add(k); list.push(v); }
    }
    return { list, col: hi >= 0 ? String(rows[hi][ci]) : ci + 1 + '번째 열', cols: Math.max(...rows.map((r) => r.length)) };
  }
  // 키워드 입력 칸들: 여러 열짜리 표를 붙여넣으면 키워드 열만 골라서 한 줄에 하나씩 넣음 (한 열이면 원래대로)
  const KW_BOXES = new Set(['aiPaste', 'aiExamples', 'aiNeg', 'bPaste', 'dp_new', 'dp_old', 'cpKw']);
  document.addEventListener('paste', (e) => {
    const ta = e.target;
    if (!ta || ta.tagName !== 'TEXTAREA' || !(KW_BOXES.has(ta.id) || ta.dataset.kwpaste != null)) return;
    const rows = clipRows(e.clipboardData);
    if (!rows || Math.max(...rows.map((r) => r.length)) < 2) return;
    const k = pickKeywords(rows);
    if (!k.list.length) return;
    e.preventDefault();
    const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
    const before = ta.value.slice(0, a), after = ta.value.slice(b);
    const ins = (before && !/\n$/.test(before) ? '\n' : '') + k.list.join('\n') + (after && !/^\n/.test(after) ? '\n' : '');
    ta.value = before + ins + after;
    ta.selectionStart = ta.selectionEnd = (before + ins).length;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    window.toast?.(`엑셀 표에서 '${k.col}' 열의 키워드 ${k.list.length.toLocaleString('ko-KR')}개를 넣었어요`, 'ok');
  }, true);

  window.XlsxLite = { readFile, readXlsx, parseCsv, tableText, writeXlsx, parseTsv, clipRows, pickKeywords };
})();

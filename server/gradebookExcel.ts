import ExcelJS from 'exceljs';
import type { GradebookTerm, SubjectGradebookClass, SubjectGradebookStudent } from '../src/types.ts';

function sanitizeExcelText(val: string): string {
  const s = (val ?? '').trim();
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function normalizeHeader(v: string): string {
  return v
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
}

function parseScoreCell(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw < 0 || raw > 10) return null;
    return Math.round(raw * 100) / 100;
  }
  const text = String(raw).trim().replace(',', '.');
  if (!text) return null;
  const num = Number(text);
  if (!Number.isFinite(num) || num < 0 || num > 10) return null;
  return Math.round(num * 100) / 100;
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (typeof val === 'object') {
    const obj = val as { text?: string; result?: unknown; richText?: Array<{ text?: string }> };
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((r) => r.text ?? '').join('').trim();
    }
    if (typeof obj.text === 'string') return obj.text.trim();
    if (obj.result !== undefined && obj.result !== null) return String(obj.result).trim();
  }
  return '';
}

export interface ParsedGradebookImportRow {
  studentCode: string;
  fullName: string;
  tx1: number | null;
  tx2: number | null;
  tx3: number | null;
  tx4: number | null;
  tx5: number | null;
  gk: number | null;
  ck: number | null;
  hk1Avg: number | null;
  aiComment: string;
}

function matchExplicitTxKey(norm: string): 'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5' | null {
  if (
    norm === 'tx1' ||
    norm === 'ddgtx1' ||
    norm === 'diemtx1' ||
    norm === 'thuongxuyen1' ||
    norm === 'dgtx1' ||
    norm === 'mieng' ||
    norm === '15p1' ||
    norm === 'cot1'
  ) {
    return 'tx1';
  }
  if (
    norm === 'tx2' ||
    norm === 'ddgtx2' ||
    norm === 'diemtx2' ||
    norm === 'thuongxuyen2' ||
    norm === 'dgtx2' ||
    norm === '15p2' ||
    norm === 'cot2'
  ) {
    return 'tx2';
  }
  if (
    norm === 'tx3' ||
    norm === 'ddgtx3' ||
    norm === 'diemtx3' ||
    norm === 'thuongxuyen3' ||
    norm === 'dgtx3' ||
    norm === '15p3' ||
    norm === 'cot3'
  ) {
    return 'tx3';
  }
  if (
    norm === 'tx4' ||
    norm === 'ddgtx4' ||
    norm === 'diemtx4' ||
    norm === 'thuongxuyen4' ||
    norm === 'dgtx4' ||
    norm === '15p4' ||
    norm === 'cot4'
  ) {
    return 'tx4';
  }
  if (
    norm === 'tx5' ||
    norm === 'ddgtx5' ||
    norm === 'diemtx5' ||
    norm === 'thuongxuyen5' ||
    norm === 'dgtx5' ||
    norm === '15p5' ||
    norm === 'cot5'
  ) {
    return 'tx5';
  }
  return null;
}

function isGenericTxHeader(norm: string): boolean {
  if (!norm) return false;
  if (
    norm.includes('gk') ||
    norm.includes('giuaky') ||
    norm.includes('giuaki') ||
    norm.includes('ck') ||
    norm.includes('cuoiky') ||
    norm.includes('cuoiki') ||
    norm.includes('dtb') ||
    norm.includes('trungbinh')
  ) {
    return false;
  }
  return (
    norm === 'tx' ||
    norm === 'ddgtx' ||
    norm === 'dgtx' ||
    norm.includes('ddgtx') ||
    norm.includes('thuongxuyen') ||
    norm.includes('diemtx') ||
    norm.startsWith('tx')
  );
}

export async function parseGradebookExcelFile(contentBase64: string): Promise<ParsedGradebookImportRow[]> {
  const wb = new ExcelJS.Workbook();
  const buf = Buffer.from(contentBase64, 'base64');
  await wb.xlsx.load(buf as unknown as ArrayBuffer);

  const sheet = wb.worksheets[0];
  if (!sheet) {
    throw new Error('File Excel không có trang tính hợp lệ.');
  }

  let headerRowIdx = -1;
  let dataStartRow = -1;
  const colMap: Record<string, number> = {};

  for (let r = 1; r <= Math.min(25, sheet.rowCount); r++) {
    const row = sheet.getRow(r);
    const maxCol = Math.max(sheet.columnCount, row.cellCount, 20);
    let fullNameCol = 0;

    for (let c = 1; c <= maxCol; c++) {
      const norm = normalizeHeader(cellToString(row.getCell(c).value));
      if (
        norm.includes('hovaten') ||
        norm.includes('hoten') ||
        norm === 'tenhocsinh' ||
        norm.includes('hodem') ||
        norm.includes('holot') ||
        norm === 'ho'
      ) {
        fullNameCol = c;
        break;
      }
    }

    if (!fullNameCol) continue;

    headerRowIdx = r;
    const nextRow = r + 1 <= sheet.rowCount ? sheet.getRow(r + 1) : null;

    // Detect whether row r+1 is a vnEdu sub-header row (e.g. merged "Họ và tên" + "Họ đệm"/"Tên", or sub-headers 1..5 / TX1..TX5 under merged "ĐĐGtx")
    let hasSubHeaderRow = false;
    if (nextRow) {
      const nextNameNorm = normalizeHeader(cellToString(nextRow.getCell(fullNameCol).value));
      const nextNameBlankOrRepeated =
        !nextNameNorm ||
        nextNameNorm.includes('hovaten') ||
        nextNameNorm.includes('hoten') ||
        nextNameNorm === 'tenhocsinh' ||
        nextNameNorm.includes('hodem') ||
        nextNameNorm.includes('holot') ||
        nextNameNorm === 'ho';

      if (nextNameBlankOrRepeated) {
        for (let c = 1; c <= maxCol; c++) {
          const topNorm = normalizeHeader(cellToString(row.getCell(c).value));
          const subNorm = normalizeHeader(cellToString(nextRow.getCell(c).value));
          if (
            subNorm === 'ten' ||
            subNorm === 'tenhs' ||
            matchExplicitTxKey(subNorm) ||
            (isGenericTxHeader(topNorm) && (/^[1-5]$/.test(subNorm) || subNorm.startsWith('tx'))) ||
            subNorm === 'gk' ||
            subNorm === 'ck' ||
            subNorm.includes('ddggk') ||
            subNorm.includes('ddgck')
          ) {
            hasSubHeaderRow = true;
            break;
          }
        }
      }
    }

    const candidateDataStart = hasSubHeaderRow ? headerRowIdx + 2 : headerRowIdx + 1;

    // Detect if student name is split across two columns: [Họ và tên đệm | Tên]
    let firstNameCol = 0;
    const adjCol = fullNameCol + 1;
    if (adjCol <= maxCol) {
      const fullTopNorm = normalizeHeader(cellToString(row.getCell(fullNameCol).value));
      const adjTopCell = row.getCell(adjCol);
      const adjTopNorm = normalizeHeader(cellToString(adjTopCell.value));
      const adjSubNorm =
        hasSubHeaderRow && nextRow ? normalizeHeader(cellToString(nextRow.getCell(adjCol).value)) : '';

      const isKnownNonNameHeader =
        adjTopNorm.includes('mahs') ||
        adjTopNorm.includes('mahocsinh') ||
        adjTopNorm.includes('ngaysinh') ||
        adjTopNorm.includes('namsinh') ||
        adjTopNorm.includes('gioitinh') ||
        adjTopNorm === 'nu' ||
        adjTopNorm === 'phai' ||
        Boolean(matchExplicitTxKey(adjTopNorm)) ||
        Boolean(matchExplicitTxKey(adjSubNorm)) ||
        isGenericTxHeader(adjTopNorm) ||
        isGenericTxHeader(adjSubNorm) ||
        adjTopNorm.includes('gk') ||
        adjTopNorm.includes('ck') ||
        adjTopNorm.includes('dtb') ||
        adjTopNorm.includes('nhanxet');

      if (!isKnownNonNameHeader) {
        const isExplicitTenHeader =
          adjTopNorm === 'ten' ||
          adjTopNorm === 'tenhs' ||
          adjTopNorm === 'tenhocsinh' ||
          adjSubNorm === 'ten' ||
          adjSubNorm === 'tenhs';
        const isMergedWithFullName = Boolean(
          adjTopCell.isMerged &&
            adjTopCell.master &&
            adjTopCell.master.address === row.getCell(fullNameCol).master?.address
        );
        const isLastNameOnlyHeader =
          fullTopNorm === 'ho' ||
          fullTopNorm.includes('hodem') ||
          fullTopNorm.includes('holot') ||
          fullTopNorm.includes('tendem');

        if (isExplicitTenHeader || isMergedWithFullName || isLastNameOnlyHeader) {
          firstNameCol = adjCol;
        } else if (!adjTopNorm || adjTopNorm === fullTopNorm) {
          // Inspect sample data rows in adjCol to see if they contain Vietnamese given names
          let nameLikeCount = 0;
          let otherCount = 0;
          for (let sr = candidateDataStart; sr <= Math.min(sheet.rowCount, candidateDataStart + 14); sr++) {
            const sRow = sheet.getRow(sr);
            const c2 = sRow.getCell(adjCol);
            if (
              c2.isMerged &&
              c2.master &&
              c2.master.address === sRow.getCell(fullNameCol).master?.address
            ) {
              continue;
            }
            const raw = cellToString(c2.value);
            if (!raw) continue;
            const normVal = normalizeHeader(raw);
            const isNumeric = /^[\d.,]+$/.test(raw.trim());
            const isDateLike = /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}$/.test(raw.trim());
            const isGenderFlag = normVal === 'nam' || normVal === 'nu' || normVal === 'x';
            if (isNumeric || isDateLike || isGenderFlag || raw.length > 28) {
              otherCount += 1;
            } else if (/[a-zA-ZÀ-ỹ]/.test(raw)) {
              nameLikeCount += 1;
            }
          }
          if (nameLikeCount >= 2 && nameLikeCount >= otherCount * 2) {
            firstNameCol = adjCol;
          }
        }
      }
    }

    // Fallback: look for an explicit "Tên" column anywhere if not directly adjacent
    if (!firstNameCol) {
      for (let c = 1; c <= maxCol; c++) {
        if (c === fullNameCol) continue;
        const topNorm = normalizeHeader(cellToString(row.getCell(c).value));
        const subNorm =
          hasSubHeaderRow && nextRow ? normalizeHeader(cellToString(nextRow.getCell(c).value)) : '';
        if (topNorm === 'ten' || subNorm === 'ten') {
          firstNameCol = c;
          break;
        }
      }
    }

    const tempMap: Record<string, number> = {
      fullName: fullNameCol,
      ...(firstNameCol ? { firstName: firstNameCol } : {}),
    };
    const genericTxCols: number[] = [];

    for (let c = 1; c <= maxCol; c++) {
      const topRaw = cellToString(row.getCell(c).value);
      const topNorm = normalizeHeader(topRaw);
      const subRaw = hasSubHeaderRow && nextRow ? cellToString(nextRow.getCell(c).value) : '';
      const subNorm = normalizeHeader(subRaw);
      const effectiveNorm = subNorm && subNorm !== topNorm ? subNorm : topNorm;

      if (!topNorm && !subNorm) continue;

      if (c === fullNameCol || c === firstNameCol) continue;

      if (
        !tempMap.studentCode &&
        (topNorm.includes('mahs') ||
          topNorm.includes('mahocsinh') ||
          topNorm === 'ma' ||
          subNorm.includes('mahs') ||
          subNorm.includes('mahocsinh'))
      ) {
        tempMap.studentCode = c;
        continue;
      }

      // Check explicit TX1..TX5 in subheader or top header (including vnEdu "1..5" under merged "ĐĐGtx")
      const explicitSub = matchExplicitTxKey(subNorm);
      const explicitTop = matchExplicitTxKey(topNorm);
      if (explicitSub && !tempMap[explicitSub]) {
        tempMap[explicitSub] = c;
        continue;
      }
      if (explicitTop && !tempMap[explicitTop]) {
        tempMap[explicitTop] = c;
        continue;
      }
      if (isGenericTxHeader(topNorm) && /^[1-5]$/.test(subNorm)) {
        const key = `tx${subNorm}` as 'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5';
        if (!tempMap[key]) {
          tempMap[key] = c;
          continue;
        }
      }
      if (isGenericTxHeader(topNorm) || isGenericTxHeader(subNorm)) {
        genericTxCols.push(c);
        continue;
      }

      if (
        !tempMap.gk &&
        (effectiveNorm === 'gk' ||
          effectiveNorm.startsWith('gk') ||
          effectiveNorm.includes('giuaky') ||
          effectiveNorm.includes('giuaki') ||
          effectiveNorm.includes('ddggk') ||
          effectiveNorm.includes('dggk') ||
          effectiveNorm.includes('diemgk') ||
          topNorm.startsWith('gk') ||
          topNorm.includes('ddggk') ||
          topNorm.includes('giuaky') ||
          topNorm.includes('giuaki'))
      ) {
        tempMap.gk = c;
      } else if (
        !tempMap.ck &&
        (effectiveNorm === 'ck' ||
          effectiveNorm.startsWith('ck') ||
          effectiveNorm.includes('cuoiky') ||
          effectiveNorm.includes('cuoiki') ||
          effectiveNorm.includes('ddgck') ||
          effectiveNorm.includes('dgck') ||
          effectiveNorm.includes('diemck') ||
          topNorm.startsWith('ck') ||
          topNorm.includes('ddgck') ||
          topNorm.includes('cuoiky') ||
          topNorm.includes('cuoiki'))
      ) {
        tempMap.ck = c;
      } else if (
        !tempMap.hk1Avg &&
        (effectiveNorm.includes('dtbhk1') ||
          effectiveNorm.includes('dtbmhk1') ||
          effectiveNorm.includes('dtbmhki') ||
          effectiveNorm.includes('dtbhki') ||
          effectiveNorm === 'hk1' ||
          effectiveNorm === 'tbhk1' ||
          effectiveNorm === 'tbmhk1')
      ) {
        tempMap.hk1Avg = c;
      } else if (
        !tempMap.aiComment &&
        (effectiveNorm.includes('nhanxet') ||
          effectiveNorm.includes('danhgia') ||
          effectiveNorm === 'nx' ||
          topNorm.includes('nhanxet'))
      ) {
        tempMap.aiComment = c;
      }
    }

    // Assign any generic TX columns (such as 5 merged "ĐĐGtx" cells in vnEdu) in left-to-right order into tx1..tx5
    const txSlots: Array<'tx1' | 'tx2' | 'tx3' | 'tx4' | 'tx5'> = ['tx1', 'tx2', 'tx3', 'tx4', 'tx5'];
    for (const colIdx of genericTxCols) {
      const freeSlot = txSlots.find((k) => !tempMap[k]);
      if (freeSlot) {
        tempMap[freeSlot] = colIdx;
      }
    }

    Object.assign(colMap, tempMap);
    dataStartRow = candidateDataStart;
    break;
  }

  if (headerRowIdx === -1 || !colMap.fullName) {
    throw new Error(
      'Không tìm thấy cột "Họ và tên" trong file Excel. Thầy/cô vui lòng kiểm tra lại tiêu đề cột (Họ và tên, TX1..TX5, GK, CK).'
    );
  }

  const isVnEduFooterBanner = (norm: string): boolean =>
    norm.startsWith('thongke') ||
    norm.includes('thongkehocky') ||
    norm.includes('thongkehocki') ||
    norm.includes('thongkecanam') ||
    norm.includes('bangthongke') ||
    norm.includes('tongkethocky') ||
    norm.includes('tongketnamhoc');

  const isNonStudentRowText = (norm: string): boolean => {
    if (!norm) return true;
    if (isVnEduFooterBanner(norm)) return true;
    if (
      norm.includes('sohocsinhdat') ||
      norm.includes('sohsdat') ||
      norm.includes('soluongtile') ||
      norm.includes('soluongtyle') ||
      norm.includes('tilephantram') ||
      norm.includes('tylephantram') ||
      norm.includes('tongso') ||
      norm.includes('tongcong') ||
      norm.includes('trungbinh') ||
      norm.includes('giaovien') ||
      norm.includes('hieutruong') ||
      norm.includes('kyten') ||
      norm.includes('nguoilap') ||
      norm.includes('hovaten') ||
      norm === 'hoten' ||
      norm === 'tenhocsinh' ||
      norm === 'hodemten' ||
      norm === 'hotenten'
    ) {
      return true;
    }
    return (
      norm === 'tot' ||
      norm === 'kha' ||
      norm === 'dat' ||
      norm === 'chua' ||
      norm === 'chuadat' ||
      norm === 'gioi' ||
      norm === 'yeu' ||
      norm === 'kem'
    );
  };

  const rows: ParsedGradebookImportRow[] = [];
  for (let r = dataStartRow; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const nameCell = row.getCell(colMap.fullName);
    const codeCell = colMap.studentCode ? row.getCell(colMap.studentCode) : null;

    // Check first few cells for vnEdu footer banner (even when merged from col A)
    let rowBannerDetected = false;
    for (let c = 1; c <= Math.min(sheet.columnCount || 10, colMap.fullName + 2); c++) {
      const cNorm = normalizeHeader(cellToString(row.getCell(c).value));
      if (isVnEduFooterBanner(cNorm)) {
        rowBannerDetected = true;
        break;
      }
    }
    if (rowBannerDetected) {
      if (rows.length > 0) break;
      continue;
    }

    const part1 = cellToString(nameCell.value);
    let part2 = '';
    if (colMap.firstName) {
      const cell2 = row.getCell(colMap.firstName);
      const isMergedDuplicate = Boolean(
        cell2.isMerged &&
          cell2.master &&
          cell2.master.address === nameCell.master?.address
      );
      if (!isMergedDuplicate) {
        part2 = cellToString(cell2.value);
      }
    }
    const fullName =
      part2 && normalizeHeader(part2) !== normalizeHeader(part1)
        ? `${part1} ${part2}`.replace(/\s+/g, ' ').trim()
        : part1.replace(/\s+/g, ' ').trim();

    if (!fullName || fullName.length < 2) continue;
    const normName = normalizeHeader(fullName);
    const rawCode = codeCell ? cellToString(codeCell.value).slice(0, 32) : '';
    const normCode = normalizeHeader(rawCode);

    // Detect merged banner spanning both studentCode and fullName columns
    const isMergedBannerAcrossCodeAndName = Boolean(
      codeCell &&
        codeCell.isMerged &&
        nameCell.isMerged &&
        codeCell.master?.address &&
        codeCell.master.address === nameCell.master?.address
    );

    if (
      isMergedBannerAcrossCodeAndName ||
      isNonStudentRowText(normName) ||
      (normCode && isNonStudentRowText(normCode))
    ) {
      continue;
    }

    rows.push({
      studentCode: rawCode,
      fullName: fullName.slice(0, 120),
      tx1: colMap.tx1 ? parseScoreCell(row.getCell(colMap.tx1).value) : null,
      tx2: colMap.tx2 ? parseScoreCell(row.getCell(colMap.tx2).value) : null,
      tx3: colMap.tx3 ? parseScoreCell(row.getCell(colMap.tx3).value) : null,
      tx4: colMap.tx4 ? parseScoreCell(row.getCell(colMap.tx4).value) : null,
      tx5: colMap.tx5 ? parseScoreCell(row.getCell(colMap.tx5).value) : null,
      gk: colMap.gk ? parseScoreCell(row.getCell(colMap.gk).value) : null,
      ck: colMap.ck ? parseScoreCell(row.getCell(colMap.ck).value) : null,
      hk1Avg: colMap.hk1Avg ? parseScoreCell(row.getCell(colMap.hk1Avg).value) : null,
      aiComment: colMap.aiComment ? cellToString(row.getCell(colMap.aiComment).value).slice(0, 800) : '',
    });
  }

  if (rows.length === 0) {
    throw new Error('Không đọc được dòng học sinh nào trong file Excel.');
  }

  return rows;
}

export async function exportSubjectGradebookExcel(params: {
  cls: SubjectGradebookClass;
  students: SubjectGradebookStudent[];
  term: GradebookTerm;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MATH THPT BÌNH LONG';
  wb.created = new Date();

  const isYear = params.term === 'CN';
  const termLabel =
    params.term === 'HK1' ? 'Học kỳ I' : params.term === 'HK2' ? 'Học kỳ II' : 'Cả năm';

  const sheet = wb.addWorksheet('SoDiem_GVBM');
  const lastCol = isYear ? 'N' : 'M';

  sheet.mergeCells(`A1:${lastCol}1`);
  sheet.getCell('A1').value = `SỔ ĐIỂM & NHẬN XÉT GIÁO VIÊN BỘ MÔN — MÔN ${params.cls.subjectName.toUpperCase()}`;
  sheet.getCell('A1').font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2B6B' } };
  sheet.getCell('A1').alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 28;

  sheet.mergeCells(`A2:${lastCol}2`);
  sheet.getCell('A2').value = `Trường THPT Bình Long · Lớp: ${params.cls.className} · Năm học: ${params.cls.schoolYear} · Kỳ: ${termLabel} · GVBM: ${params.cls.teacherName}`;
  sheet.getCell('A2').font = { name: 'Arial', size: 10.5, italic: true, color: { argb: 'FF1E293B' } };
  sheet.getCell('A2').alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(2).height = 22;

  const headers = isYear
    ? [
        'STT',
        'Mã HS',
        'Họ và tên',
        'TX1',
        'TX2',
        'TX3',
        'TX4',
        'TX5',
        'GK (×2)',
        'CK (×3)',
        'ĐTB HK1',
        'ĐTB Cả năm',
        'Mức (TT22)',
        'Nhận xét GVBM (AI)',
      ]
    : [
        'STT',
        'Mã HS',
        'Họ và tên',
        'TX1',
        'TX2',
        'TX3',
        'TX4',
        'TX5',
        'GK (×2)',
        'CK (×3)',
        `ĐTB ${termLabel}`,
        'Mức (TT22)',
        'Nhận xét GVBM (AI)',
      ];

  const headerRow = sheet.getRow(4);
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Arial', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
  headerRow.height = 26;

  params.students.forEach((st, idx) => {
    const row = sheet.getRow(5 + idx);
    const finalAvg = isYear ? st.yearAvg ?? st.termAvg : st.termAvg;
    const values = isYear
      ? [
          idx + 1,
          sanitizeExcelText(st.studentCode),
          sanitizeExcelText(st.fullName),
          st.tx1 ?? '',
          st.tx2 ?? '',
          st.tx3 ?? '',
          st.tx4 ?? '',
          st.tx5 ?? '',
          st.gk ?? '',
          st.ck ?? '',
          st.hk1Avg ?? '',
          finalAvg ?? '',
          st.rating ?? '',
          sanitizeExcelText(st.aiComment),
        ]
      : [
          idx + 1,
          sanitizeExcelText(st.studentCode),
          sanitizeExcelText(st.fullName),
          st.tx1 ?? '',
          st.tx2 ?? '',
          st.tx3 ?? '',
          st.tx4 ?? '',
          st.tx5 ?? '',
          st.gk ?? '',
          st.ck ?? '',
          finalAvg ?? '',
          st.rating ?? '',
          sanitizeExcelText(st.aiComment),
        ];

    values.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.font = {
        name: 'Arial',
        size: 10,
        bold: cIdx === (isYear ? 11 : 10),
        color: { argb: 'FF0F172A' },
      };
      const isLeft = cIdx === 2 || cIdx === values.length - 1;
      cell.alignment = {
        vertical: 'middle',
        horizontal: isLeft ? 'left' : 'center',
        wrapText: cIdx === values.length - 1,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
    row.height = st.aiComment.length > 90 ? 34 : 24;
  });

  const widths = isYear
    ? [6, 12, 26, 7, 7, 7, 7, 7, 9, 9, 10, 12, 12, 54]
    : [6, 12, 26, 7, 7, 7, 7, 7, 9, 9, 12, 12, 54];
  widths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

import ExcelJS from 'exceljs';
import type { HomeroomCommentType, HomeroomStudent, MoetRating } from '../src/types.ts';

function pickStudentCommentByType(
  s: HomeroomStudent,
  commentType?: HomeroomCommentType
): string {
  if (commentType === 'contact_book') return s.contactBookComment || s.notes || '';
  if (commentType === 'comprehensive_conduct') return s.comprehensiveConductComment || s.notes || '';
  if (commentType === 'transcript') return s.transcriptComment || s.notes || '';
  if (commentType === 'gradebook_tt22') return s.gradebookTt22Comment || s.notes || '';
  return s.transcriptComment || s.notes || s.contactBookComment || s.gradebookTt22Comment || '';
}

function stripDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function normalizeHeader(input: string): string {
  return stripDiacritics(String(input || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeNameKey(input: string): string {
  return stripDiacritics(String(input || ''))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCodeKey(input: string): string {
  return String(input || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((r) => r.text).join('').trim();
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('result' in value && value.result !== undefined && value.result !== null) {
      return String(value.result).trim();
    }
  }
  return '';
}

function normalizeMoetRating(raw: string, fallback: MoetRating): MoetRating {
  const n = normalizeHeader(raw);
  if (!n) return fallback;
  if (n.includes('tot') || n === 'gioi' || n === 'g' || n === 't') return 'Tốt';
  if (n.includes('kha') || n === 'k') return 'Khá';
  if (n === 'dat' || n.includes('trung binh') || n === 'tb' || n === 'd') return 'Đạt';
  if (n.includes('chua dat') || n.includes('yeu') || n.includes('kem') || n === 'cd') return 'Chưa đạt';
  return fallback;
}

export interface ImportedVnEduStudentDraft {
  studentCode: string;
  fullName: string;
  gender: 'Nam' | 'Nữ';
  parentPhone: string;
  academicLevel: MoetRating;
  conductLevel: MoetRating;
  mathAvgScore: number;
  attendanceExcused: number;
  attendanceUnexcused: number;
  merits: string;
  violations: string;
  notes: string;
}

interface DetectedColumns {
  headerRowIndex: number;
  studentCode?: number;
  fullName?: number;
  lastName?: number;
  firstName?: number;
  gender?: number;
  femaleFlag?: number;
  parentPhone?: number;
  academicLevel?: number;
  conductLevel?: number;
  mathAvgScore?: number;
  attendanceExcused?: number;
  attendanceUnexcused?: number;
  totalAttendance?: number;
  merits?: number;
  violations?: number;
  notes?: number;
}

function detectColumnsFromMatrix(
  getRowCells: (rowIdx: number) => string[],
  maxRowsToScan: number
): DetectedColumns | null {
  let best: DetectedColumns | null = null;
  let bestScore = 0;

  for (let r = 1; r <= maxRowsToScan; r++) {
    const row = getRowCells(r);
    const nextRow = r < maxRowsToScan ? getRowCells(r + 1) : [];
    const cols: DetectedColumns = { headerRowIndex: r };
    let score = 0;

    for (let c = 1; c < row.length; c++) {
      const h1 = normalizeHeader(row[c] || '');
      const h2 = normalizeHeader(nextRow[c] || '');
      const h = `${h1} ${h2}`.trim();
      if (!h) continue;

      if (
        !cols.studentCode &&
        (h.includes('ma hs') ||
          h.includes('ma hoc sinh') ||
          h.includes('ma dinh danh') ||
          h.includes('ma so') ||
          h === 'mhs' ||
          h === 'id')
      ) {
        cols.studentCode = c;
        score += 3;
        continue;
      }

      if (
        !cols.fullName &&
        (h.includes('ho va ten') || h.includes('ho ten') || h.includes('ten hoc sinh') || h === 'ten hs')
      ) {
        cols.fullName = c;
        score += 4;
        continue;
      }

      if (!cols.lastName && (h.includes('ho dem') || h.includes('ho lot') || h === 'ho')) {
        cols.lastName = c;
        score += 2;
        continue;
      }

      if (!cols.firstName && h === 'ten') {
        cols.firstName = c;
        score += 2;
        continue;
      }

      if (!cols.gender && (h.includes('gioi tinh') || h === 'phai')) {
        cols.gender = c;
        score += 1;
        continue;
      }

      if (!cols.femaleFlag && h === 'nu') {
        cols.femaleFlag = c;
        score += 1;
        continue;
      }

      if (
        !cols.parentPhone &&
        (h.includes('sdt') || h.includes('dien thoai') || h.includes('phu huynh') || h.includes('lien he'))
      ) {
        cols.parentPhone = c;
        score += 1;
        continue;
      }

      if (
        !cols.academicLevel &&
        (h.includes('hoc luc') || h.includes('ket qua hoc tap') || h === 'kqht' || h.includes('xep loai ht'))
      ) {
        cols.academicLevel = c;
        score += 2;
        continue;
      }

      if (
        !cols.conductLevel &&
        (h.includes('hanh kiem') || h.includes('ren luyen') || h.includes('ket qua ren luyen') || h === 'kqrl')
      ) {
        cols.conductLevel = c;
        score += 2;
        continue;
      }

      if (
        !cols.mathAvgScore &&
        (h.includes('tb toan') || h.includes('diem toan') || h.includes('diem tb') || h === 'toan' || h === 'dtb')
      ) {
        cols.mathAvgScore = c;
        score += 1;
        continue;
      }

      if (
        !cols.attendanceExcused &&
        (h.includes('co phep') || h.includes('nghi cp') || h === 'cp' || h === 'p')
      ) {
        cols.attendanceExcused = c;
        score += 2;
        continue;
      }

      if (
        !cols.attendanceUnexcused &&
        (h.includes('khong phep') || h.includes('nghi kp') || h === 'kp')
      ) {
        cols.attendanceUnexcused = c;
        score += 2;
        continue;
      }

      if (!cols.totalAttendance && (h.includes('tong nghi') || h.includes('tong buoi nghi') || h.includes('so ngay nghi'))) {
        cols.totalAttendance = c;
        score += 1;
        continue;
      }

      if (!cols.merits && (h.includes('khen thuong') || h.includes('danh hieu') || h.includes('thanh tich'))) {
        cols.merits = c;
        score += 1;
        continue;
      }

      if (!cols.violations && (h.includes('vi pham') || h.includes('ky luat'))) {
        cols.violations = c;
        score += 1;
        continue;
      }

      if (!cols.notes && (h.includes('nhan xet') || h.includes('ghi chu') || h.includes('danh gia'))) {
        cols.notes = c;
        score += 2;
      }
    }

    // Handle split [Họ và tên đệm | Tên] when "Họ và tên" spans 2 columns (adjacent column blank or repeated header with given-name strings)
    if (cols.fullName && !cols.firstName) {
      const adj = cols.fullName + 1;
      if (adj < row.length) {
        const adjH = normalizeHeader(`${row[adj] || ''} ${nextRow[adj] || ''}`.trim());
        const fullH = normalizeHeader(`${row[cols.fullName] || ''} ${nextRow[cols.fullName] || ''}`.trim());
        if (!adjH || adjH === fullH || adjH === 'ten') {
          let textNames = 0;
          let otherVals = 0;
          for (let sr = r + 1; sr <= Math.min(maxRowsToScan + 10, r + 15); sr++) {
            const sRow = getRowCells(sr);
            const v = (sRow[adj] || '').trim();
            if (!v) continue;
            const nv = normalizeHeader(v);
            if (nv === 'ten' || nv === 'ho va ten' || nv === 'ho ten') continue;
            if (/^[\d.,]+$/.test(v) || /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}$/.test(v) || nv === 'nam' || nv === 'nu' || nv === 'x') {
              otherVals += 1;
            } else if (/[a-zA-ZÀ-ỹ]/.test(v) && v.length <= 28) {
              textNames += 1;
            }
          }
          if (textNames >= 2 && textNames >= otherVals * 2) {
            cols.firstName = adj;
          }
        }
      }
    }

    const hasNameCol = Boolean(cols.fullName || (cols.lastName && cols.firstName));
    if (hasNameCol && score > bestScore) {
      best = cols;
      bestScore = score;
    }
  }

  return best;
}

function parseCsvLines(rawCsv: string): string[][] {
  const cleaned = rawCsv.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  return lines.map((line) => {
    const cells: string[] = ['']; // 1-indexed to match ExcelJS columns
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if ((ch === ',' || ch === ';') && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  });
}

export async function parseVnEduRosterFile(params: {
  fileName: string;
  contentBase64: string;
}): Promise<ImportedVnEduStudentDraft[]> {
  const lower = params.fileName.toLowerCase();
  if (lower.endsWith('.xls') && !lower.endsWith('.xlsx')) {
    throw new Error(
      `Tệp "${params.fileName}" đang ở định dạng Excel 97-2003 (.xls). Thầy/cô vui lòng mở trong Excel → Save As → chọn ".xlsx" hoặc ".csv" để nhập chuẩn xác nhất.`
    );
  }

  const buffer = Buffer.from(params.contentBase64, 'base64');
  let matrix: string[][] = [[]]; // 1-indexed rows & cols

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const csvRows = parseCsvLines(buffer.toString('utf-8'));
    matrix = [[], ...csvRows];
  } else {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as never);
    const sheet = workbook.worksheets.find((ws) => ws.rowCount > 0) || workbook.worksheets[0];
    if (!sheet) {
      throw new Error('Không tìm thấy trang tính nào trong file Excel.');
    }
    const maxCols = Math.max(sheet.columnCount || 20, 20);
    for (let r = 1; r <= sheet.rowCount; r++) {
      const rowObj = sheet.getRow(r);
      const rowArr: string[] = [''];
      for (let c = 1; c <= maxCols; c++) {
        rowArr.push(cellToString(rowObj.getCell(c).value));
      }
      matrix.push(rowArr);
    }
  }

  const maxScan = Math.min(matrix.length - 1, 15);
  const cols = detectColumnsFromMatrix((r) => matrix[r] || [], maxScan);
  if (!cols) {
    throw new Error(
      'Chưa nhận diện được cột "Họ và tên" hoặc "Mã học sinh" trong file Excel. Thầy/cô kiểm tra lại dòng tiêu đề của file vnEdu.'
    );
  }

  // Check if row right after headerRowIndex is a sub-header row (common in vnEdu exports)
  let startDataRow = cols.headerRowIndex + 1;
  const possibleSubHeader = (matrix[startDataRow] || []).map((v) => normalizeHeader(v)).join(' ');
  if (
    possibleSubHeader.includes('co phep') ||
    possibleSubHeader.includes('khong phep') ||
    possibleSubHeader.includes('hoc tap') ||
    possibleSubHeader.includes('ren luyen') ||
    possibleSubHeader.includes('ho dem') ||
    /\bten\b/.test(possibleSubHeader)
  ) {
    startDataRow += 1;
  }

  const students: ImportedVnEduStudentDraft[] = [];
  for (let r = startDataRow; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const rowBannerHit = row
      .slice(1, 6)
      .some((cell) => normalizeHeader(cell).startsWith('thong ke'));
    if (rowBannerHit) {
      if (students.length > 0) break;
      continue;
    }

    let rawName = '';
    if (cols.fullName && cols.firstName && cols.firstName !== cols.fullName) {
      const p1 = (row[cols.fullName] || '').trim();
      const p2 = (row[cols.firstName] || '').trim();
      rawName = p2 && normalizeNameKey(p2) !== normalizeNameKey(p1) ? `${p1} ${p2}` : p1;
    } else if (cols.fullName) {
      rawName = row[cols.fullName] || '';
    } else {
      rawName = `${row[cols.lastName || 0] || ''} ${row[cols.firstName || 0] || ''}`.trim();
    }

    const cleanName = rawName.replace(/\s+/g, ' ').trim();
    const normName = normalizeHeader(cleanName);
    if (
      !cleanName ||
      normName.startsWith('thong ke') ||
      normName.includes('so hoc sinh dat') ||
      normName.includes('so hs dat') ||
      normName.includes('so luong') ||
      normName.includes('ti le') ||
      normName.includes('ty le') ||
      normName.startsWith('tong') ||
      normName.startsWith('cong') ||
      normName.includes('giao vien') ||
      normName.includes('hieu truong') ||
      normName.includes('ky ten') ||
      normName === 'ho va ten' ||
      normName === 'ho ten' ||
      normName === 'ho dem ten' ||
      normName === 'tot' ||
      normName === 'kha' ||
      normName === 'dat' ||
      normName === 'chua' ||
      normName === 'chua dat'
    ) {
      continue;
    }

    const rawCode = cols.studentCode ? (row[cols.studentCode] || '').trim() : '';
    const genderRaw = cols.gender ? normalizeHeader(row[cols.gender] || '') : '';
    const femaleFlagRaw = cols.femaleFlag ? normalizeHeader(row[cols.femaleFlag] || '') : '';
    const isFemale =
      genderRaw === 'nu' ||
      genderRaw === 'f' ||
      genderRaw === 'female' ||
      femaleFlagRaw === 'x' ||
      femaleFlagRaw === '1' ||
      femaleFlagRaw === 'nu';

    const mathRaw = cols.mathAvgScore ? Number(String(row[cols.mathAvgScore] || '').replace(',', '.')) : NaN;
    const cpRaw = cols.attendanceExcused ? Number(row[cols.attendanceExcused] || 0) : 0;
    const kpRaw = cols.attendanceUnexcused ? Number(row[cols.attendanceUnexcused] || 0) : 0;

    students.push({
      studentCode: rawCode || `VN${String(students.length + 1).padStart(4, '0')}`,
      fullName: cleanName,
      gender: isFemale ? 'Nữ' : 'Nam',
      parentPhone: cols.parentPhone ? (row[cols.parentPhone] || '').trim() : '',
      academicLevel: cols.academicLevel ? normalizeMoetRating(row[cols.academicLevel] || '', 'Khá') : 'Khá',
      conductLevel: cols.conductLevel ? normalizeMoetRating(row[cols.conductLevel] || '', 'Tốt') : 'Tốt',
      mathAvgScore: Number.isFinite(mathRaw) ? Math.max(0, Math.min(10, Number(mathRaw.toFixed(1)))) : 7.5,
      attendanceExcused: Number.isFinite(cpRaw) ? Math.max(0, Math.round(cpRaw)) : 0,
      attendanceUnexcused: Number.isFinite(kpRaw) ? Math.max(0, Math.round(kpRaw)) : 0,
      merits: cols.merits && row[cols.merits]?.trim() ? row[cols.merits].trim() : 'Không',
      violations: cols.violations && row[cols.violations]?.trim() ? row[cols.violations].trim() : 'Không',
      notes: cols.notes ? (row[cols.notes] || '').trim() : '',
    });
  }

  if (students.length === 0) {
    throw new Error('Không đọc được dòng học sinh hợp lệ nào từ file đã tải lên.');
  }

  return students;
}

export async function exportVnEduStandardWorkbook(params: {
  className: string;
  schoolYear: string;
  teacherName: string;
  term: string;
  students: HomeroomStudent[];
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MATH THPT BÌNH LONG';
  workbook.created = new Date();

  const sheet1 = workbook.addWorksheet('DongBo_vnEdu_TT22');
  sheet1.mergeCells('A1:O1');
  sheet1.getCell('A1').value = `BẢNG TỔNG HỢP DỮ LIỆU LỚP CHỦ NHIỆM ĐỒNG BỘ VNEDU.VN (THÔNG TƯ 22)`;
  sheet1.getCell('A1').font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  sheet1.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
  sheet1.getCell('A1').alignment = { vertical: 'middle', horizontal: 'center' };
  sheet1.getRow(1).height = 28;

  sheet1.mergeCells('A2:O2');
  sheet1.getCell('A2').value = `Trường THPT Bình Long · Lớp: ${params.className} · Năm học: ${params.schoolYear} · Kỳ đồng bộ: ${params.term} · GVCN: ${params.teacherName}`;
  sheet1.getCell('A2').font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF1E3A8A' } };
  sheet1.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
  sheet1.getCell('A2').alignment = { vertical: 'middle', horizontal: 'center' };
  sheet1.getRow(2).height = 22;

  const headers = [
    'STT',
    'Mã học sinh',
    'Họ và tên',
    'Giới tính',
    'Học kỳ',
    'Điểm TB Toán',
    'Kết quả học tập',
    'Kết quả rèn luyện',
    'Nghỉ có phép',
    'Nghỉ không phép',
    'Tổng buổi nghỉ',
    'Khen thưởng / Danh hiệu',
    'Vi phạm cần lưu ý',
    'Nhận xét GVCN',
    'SĐT Phụ huynh',
  ];

  const headerRow = sheet1.getRow(4);
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
  headerRow.height = 28;

  params.students.forEach((s, idx) => {
    const row = sheet1.getRow(5 + idx);
    const totalAbs = (s.attendanceExcused || 0) + (s.attendanceUnexcused || 0);
    const values = [
      idx + 1,
      s.studentCode,
      s.fullName,
      s.gender,
      params.term,
      Number(s.mathAvgScore.toFixed(1)),
      s.academicLevel,
      s.conductLevel,
      s.attendanceExcused,
      s.attendanceUnexcused,
      totalAbs,
      s.merits,
      s.violations,
      s.notes,
      s.parentPhone,
    ];
    values.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.font = { name: 'Arial', size: 10, color: { argb: 'FF0F172A' } };
      if (idx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.alignment = {
        vertical: 'middle',
        horizontal: cIdx === 2 || cIdx >= 11 ? 'left' : 'center',
        wrapText: cIdx === 13,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
    row.height = s.notes && s.notes.length > 60 ? 34 : 22;
  });

  const colWidths = [6, 15, 24, 10, 12, 13, 17, 18, 13, 15, 14, 24, 20, 42, 15];
  colWidths.forEach((w, idx) => {
    sheet1.getColumn(idx + 1).width = w;
  });

  // Sheet 2: Attendance & Contact
  const sheet2 = workbook.addWorksheet('ChuyenCan_LienLac');
  sheet2.addRow([
    'STT',
    'Mã học sinh',
    'Họ và tên',
    'Nghỉ có phép',
    'Nghỉ không phép',
    'Tổng nghỉ',
    'SĐT Phụ huynh',
    'Ghi chú',
  ]).font = { bold: true };
  params.students.forEach((s, idx) => {
    sheet2.addRow([
      idx + 1,
      s.studentCode,
      s.fullName,
      s.attendanceExcused,
      s.attendanceUnexcused,
      (s.attendanceExcused || 0) + (s.attendanceUnexcused || 0),
      s.parentPhone,
      s.violations !== 'Không' ? s.violations : '',
    ]);
  });
  [6, 15, 24, 14, 16, 12, 16, 28].forEach((w, idx) => {
    sheet2.getColumn(idx + 1).width = w;
  });

  // Sheet 3: Summary Statistics
  const sheet3 = workbook.addWorksheet('ThongKe_TongKet');
  const total = params.students.length;
  const pct = (n: number) => (total > 0 ? `${((n / total) * 100).toFixed(1)}%` : '0.0%');
  const countAcademic = (lvl: MoetRating) => params.students.filter((s) => s.academicLevel === lvl).length;
  const countConduct = (lvl: MoetRating) => params.students.filter((s) => s.conductLevel === lvl).length;

  sheet3.addRow([`THỐNG KÊ CHẤT LƯỢNG LỚP ${params.className} (${params.term} - ${params.schoolYear})`]).font = {
    bold: true,
    size: 12,
  };
  sheet3.addRow(['Chỉ tiêu', 'Số lượng', 'Tỷ lệ']);
  sheet3.addRow(['Sĩ số toàn lớp', total, '100%']);
  (['Tốt', 'Khá', 'Đạt', 'Chưa đạt'] as const).forEach((lvl) => {
    const c = countAcademic(lvl);
    sheet3.addRow([`Học lực - ${lvl}`, c, pct(c)]);
  });
  (['Tốt', 'Khá', 'Đạt', 'Chưa đạt'] as const).forEach((lvl) => {
    const c = countConduct(lvl);
    sheet3.addRow([`Rèn luyện - ${lvl}`, c, pct(c)]);
  });
  sheet3.getColumn(1).width = 30;
  sheet3.getColumn(2).width = 14;
  sheet3.getColumn(3).width = 14;

  // Sheet 4: Full 4-Type Pedagogical Comments (TT 22)
  const sheet4 = workbook.addWorksheet('NhanXet_4Loai_TT22');
  const s4Header = sheet4.addRow([
    'STT',
    'Mã học sinh',
    'Họ và tên',
    'Học lực',
    'Rèn luyện',
    'Nhận xét Sổ liên lạc',
    'Nhận xét Kết quả rèn luyện toàn diện',
    'Nhận xét Học bạ',
    'Nhận xét Sổ điểm (TT 22)',
  ]);
  s4Header.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  s4Header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  s4Header.height = 28;

  params.students.forEach((s, idx) => {
    const r4 = sheet4.addRow([
      idx + 1,
      s.studentCode,
      s.fullName,
      s.academicLevel,
      s.conductLevel,
      s.contactBookComment || '',
      s.comprehensiveConductComment || '',
      s.transcriptComment || s.notes || '',
      s.gradebookTt22Comment || '',
    ]);
    r4.eachCell((cell, colNum) => {
      cell.font = { name: 'Arial', size: 10, color: { argb: 'FF0F172A' } };
      cell.alignment = {
        vertical: 'top',
        horizontal: colNum <= 2 || colNum === 4 || colNum === 5 ? 'center' : 'left',
        wrapText: colNum >= 6,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
    r4.height = 42;
  });
  [6, 15, 22, 11, 12, 38, 38, 38, 34].forEach((w, idx) => {
    sheet4.getColumn(idx + 1).width = w;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function fillVnEduTemplateWorkbook(params: {
  templateBase64: string;
  term: string;
  commentType?: HomeroomCommentType;
  students: HomeroomStudent[];
}): Promise<{
  buffer: Buffer;
  matchedCount: number;
  totalTemplateRows: number;
  updatedColumns: string[];
  unmatchedNames: string[];
}> {
  const buffer = Buffer.from(params.templateBase64, 'base64');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);

  const sheet = workbook.worksheets.find((ws) => ws.rowCount > 0) || workbook.worksheets[0];
  if (!sheet) {
    throw new Error('Không tìm thấy trang tính hợp lệ trong file mẫu vnEdu.');
  }

  const maxCols = Math.max(sheet.columnCount || 25, 25);
  const maxScan = Math.min(sheet.rowCount, 15);
  const cols = detectColumnsFromMatrix((r) => {
    const rowObj = sheet.getRow(r);
    const arr = [''];
    for (let c = 1; c <= maxCols; c++) {
      arr.push(cellToString(rowObj.getCell(c).value));
    }
    return arr;
  }, maxScan);

  if (!cols) {
    throw new Error(
      'Không tìm thấy cột "Mã học sinh" hoặc "Họ và tên" trong file mẫu vnEdu (.xlsx). Thầy/cô vui lòng kiểm tra đúng file xuất từ vnEdu.'
    );
  }

  let startDataRow = cols.headerRowIndex + 1;
  const subRowStr = Array.from({ length: maxCols }, (_, i) =>
    normalizeHeader(cellToString(sheet.getRow(startDataRow).getCell(i + 1).value))
  ).join(' ');
  if (
    subRowStr.includes('co phep') ||
    subRowStr.includes('khong phep') ||
    subRowStr.includes('hoc tap') ||
    subRowStr.includes('ren luyen')
  ) {
    startDataRow += 1;
  }

  const byCode = new Map<string, HomeroomStudent>();
  const byName = new Map<string, HomeroomStudent>();
  for (const s of params.students) {
    if (s.studentCode) byCode.set(normalizeCodeKey(s.studentCode), s);
    if (s.fullName) byName.set(normalizeNameKey(s.fullName), s);
  }

  const updatedColSet = new Set<string>();
  const unmatchedNames: string[] = [];
  let matchedCount = 0;
  let totalTemplateRows = 0;

  for (let r = startDataRow; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const rawCode = cols.studentCode ? cellToString(row.getCell(cols.studentCode).value) : '';
    const rawName = cols.fullName
      ? cellToString(row.getCell(cols.fullName).value)
      : `${cols.lastName ? cellToString(row.getCell(cols.lastName).value) : ''} ${
          cols.firstName ? cellToString(row.getCell(cols.firstName).value) : ''
        }`.trim();

    const normName = normalizeNameKey(rawName);
    if (
      (!rawCode && !normName) ||
      normName.startsWith('tong') ||
      normName.startsWith('cong') ||
      normName.includes('giao vien')
    ) {
      continue;
    }

    totalTemplateRows++;
    const matched =
      (rawCode ? byCode.get(normalizeCodeKey(rawCode)) : undefined) ||
      (normName ? byName.get(normName) : undefined);

    if (!matched) {
      if (rawName) unmatchedNames.push(rawName);
      continue;
    }

    matchedCount++;
    if (cols.academicLevel) {
      row.getCell(cols.academicLevel).value = matched.academicLevel;
      updatedColSet.add('Kết quả học tập');
    }
    if (cols.conductLevel) {
      row.getCell(cols.conductLevel).value = matched.conductLevel;
      updatedColSet.add('Kết quả rèn luyện');
    }
    if (cols.mathAvgScore) {
      row.getCell(cols.mathAvgScore).value = Number(matched.mathAvgScore.toFixed(1));
      updatedColSet.add('Điểm TB Toán');
    }
    if (cols.attendanceExcused) {
      row.getCell(cols.attendanceExcused).value = matched.attendanceExcused;
      updatedColSet.add('Nghỉ có phép');
    }
    if (cols.attendanceUnexcused) {
      row.getCell(cols.attendanceUnexcused).value = matched.attendanceUnexcused;
      updatedColSet.add('Nghỉ không phép');
    }
    if (cols.totalAttendance) {
      row.getCell(cols.totalAttendance).value =
        (matched.attendanceExcused || 0) + (matched.attendanceUnexcused || 0);
      updatedColSet.add('Tổng nghỉ');
    }
    if (cols.merits) {
      row.getCell(cols.merits).value = matched.merits === 'Không' ? '' : matched.merits;
      updatedColSet.add('Khen thưởng');
    }
    if (cols.violations) {
      row.getCell(cols.violations).value = matched.violations === 'Không' ? '' : matched.violations;
      updatedColSet.add('Vi phạm');
    }
    if (cols.notes) {
      row.getCell(cols.notes).value = pickStudentCommentByType(matched, params.commentType);
      updatedColSet.add('Nhận xét GVCN');
    }
    if (cols.parentPhone && !cellToString(row.getCell(cols.parentPhone).value) && matched.parentPhone) {
      row.getCell(cols.parentPhone).value = matched.parentPhone;
      updatedColSet.add('SĐT Phụ huynh');
    }
  }

  const outArrayBuffer = await workbook.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(outArrayBuffer),
    matchedCount,
    totalTemplateRows,
    updatedColumns: Array.from(updatedColSet),
    unmatchedNames: unmatchedNames.slice(0, 10),
  };
}

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { DatabaseSchema, StoredUser } from './db.ts';
import type {
  AIPersonaConfig,
  Assignment,
  DigitalMaterial,
  Exam,
  ExamAttempt,
  HomeroomClass,
  HomeroomStudent,
  OnlineExamAttempt,
  OnlineExamRoom,
  Question,
  SubjectGradebookClass,
  SubjectGradebookStudent,
  Submission,
} from '../src/types.ts';
import type { OmrExam, OmrScanResult } from '../src/lib/omrTypes.ts';

export const SUPABASE_TABLE_NAMES = [
  'app_users',
  'questions',
  'materials',
  'exams',
  'exam_attempts',
  'assignments',
  'submissions',
  'homeroom_classes',
  'homeroom_students',
  'gradebook_classes',
  'gradebook_students',
  'app_settings',
] as const;

export type SupabaseTableName = (typeof SUPABASE_TABLE_NAMES)[number];

export interface SupabaseTableStatus {
  table: SupabaseTableName;
  label: string;
  exists: boolean;
  count: number;
  error?: string;
}

export interface SupabaseStatusReport {
  configured: boolean;
  connected: boolean;
  tablesReady: boolean;
  projectHost: string;
  keyMode: 'service_role' | 'publishable' | 'none';
  tables: SupabaseTableStatus[];
  missingTables: SupabaseTableName[];
  lastSyncAt: string | null;
  lastSyncDirection: 'push' | 'pull' | 'auto' | null;
  lastSyncError: string | null;
}

const TABLE_LABELS: Record<SupabaseTableName, string> = {
  app_users: 'Tài khoản người dùng',
  questions: 'Ngân hàng câu hỏi',
  materials: 'Kho học liệu & bài giảng số',
  exams: 'Đề thi & ma trận đề',
  exam_attempts: 'Lịch sử làm bài thi thử',
  assignments: 'Bài tập giao cho lớp',
  submissions: 'Bài nộp & chấm điểm',
  homeroom_classes: 'Danh sách lớp chủ nhiệm',
  homeroom_students: 'Học sinh lớp chủ nhiệm',
  gradebook_classes: 'Danh sách lớp Sổ điểm GVBM',
  gradebook_students: 'Bảng điểm học sinh GVBM',
  app_settings: 'Cấu hình Trợ lý AI & hệ thống',
};

export const SUPABASE_SCHEMA_SQL = `-- =====================================================================
--  THPT BÌNH LONG — SCHEMA HOÀN CHỈNH + BẢO MẬT (MỘT FILE DUY NHẤT)
--  Dán thay thế file schema cũ. CHẠY LẠI NHIỀU LẦN ĐƯỢC, không mất dữ liệu.
--
--  CÁCH DÙNG (4 bước, không phải sửa code):
--   1) AI Studio > Secrets: thêm SUPABASE_SERVICE_ROLE_KEY = khoá "service_role"
--      (Supabase > Project Settings > API Keys). Rồi chạy lại / triển khai lại app.
--      Code hiện tại tự ưu tiên khoá này, không cần sửa gì.
--   2) Dán TOÀN BỘ file này vào Supabase > SQL Editor > Run (bấm xác nhận nếu hỏi).
--   3) Vào app, lưu hoặc sửa 1 mục bất kỳ (VD: sửa 1 câu hỏi), chờ ~10 giây.
--   4) Dán và Run LẠI file này lần nữa. Dòng đầu của bảng kết quả cuối phải là
--      "ĐÃ KHOÁ AN TOÀN".
--
--  File có "chốt an toàn": nó chỉ khoá Supabase khi đã THẤY server ghi bằng khoá
--  service_role. Nhờ vậy dán sớm cũng không làm app mất kết nối.
--  Dự án MỚI (chưa có app nào dùng): đổi v_force thành TRUE ở PHẦN 6 để khoá ngay.
--
--  LƯU Ý: file này chỉ bảo vệ phía Supabase. Hai lỗ hổng "tự đăng ký Giáo viên"
--  ở server và ở Firestore rules cần sửa riêng (xem ke_hoach_trien_khai.md).
-- =====================================================================


-- =====================================================================
-- PHẦN 1. CÁC BẢNG CỦA ỨNG DỤNG (giữ nguyên cấu trúc cũ)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.app_users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  school TEXT NOT NULL DEFAULT 'THPT Bình Long',
  class_name TEXT,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.questions (
  id TEXT PRIMARY KEY,
  grade TEXT NOT NULL,
  chapter TEXT NOT NULL,
  topic TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'mcq',
  content TEXT NOT NULL,
  created_by TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.materials (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  grade TEXT NOT NULL,
  chapter TEXT NOT NULL,
  category TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.exams (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  grade TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 45,
  created_by TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.exam_attempts (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  score DOUBLE PRECISION NOT NULL DEFAULT 0,
  max_score DOUBLE PRECISION NOT NULL DEFAULT 10,
  data JSONB NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.assignments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  grade TEXT NOT NULL,
  class_name TEXT NOT NULL,
  due_date TEXT NOT NULL,
  created_by TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.submissions (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  student_class TEXT NOT NULL,
  total_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_grading',
  data JSONB NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.homeroom_classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  school_year TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  teacher_name TEXT NOT NULL,
  data JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS public.homeroom_students (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  student_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  academic_level TEXT NOT NULL,
  conduct_level TEXT NOT NULL,
  math_avg_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gradebook_classes (
  id TEXT PRIMARY KEY,
  class_name TEXT NOT NULL,
  subject_name TEXT NOT NULL DEFAULT 'Toán',
  school_year TEXT NOT NULL,
  term TEXT NOT NULL DEFAULT 'HK1',
  teacher_id TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gradebook_students (
  id TEXT PRIMARY KEY,
  gradebook_class_id TEXT NOT NULL,
  student_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  term_avg DOUBLE PRECISION,
  year_avg DOUBLE PRECISION,
  rating TEXT,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Không dùng khoá ngoại (FOREIGN KEY) và không dùng CHECK điểm số: server là nơi
-- duy nhất ghi dữ liệu và đã tự kiểm tra; ràng buộc cứng ở đây có thể làm đồng bộ
-- sao lưu dừng hẳn chỉ vì một bản ghi mồ côi (VD: bài làm của đề đã bị xoá).
-- Không đặt thông tin bí mật (khoá API, mật khẩu) vào bảng app_settings.
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Chỉ mục (giữ chỉ mục cũ + bổ sung các cột hay tra cứu)
CREATE INDEX IF NOT EXISTS idx_questions_grade ON public.questions (grade);
CREATE INDEX IF NOT EXISTS idx_materials_grade ON public.materials (grade);
CREATE INDEX IF NOT EXISTS idx_exams_grade ON public.exams (grade);
CREATE INDEX IF NOT EXISTS idx_exam_attempts_student ON public.exam_attempts (student_id);
CREATE INDEX IF NOT EXISTS idx_submissions_assignment ON public.submissions (assignment_id);
CREATE INDEX IF NOT EXISTS idx_homeroom_students_class ON public.homeroom_students (class_id);
CREATE INDEX IF NOT EXISTS idx_gradebook_students_class ON public.gradebook_students (gradebook_class_id);
CREATE INDEX IF NOT EXISTS idx_questions_created_by ON public.questions (created_by);
CREATE INDEX IF NOT EXISTS idx_materials_author ON public.materials (author_id);
CREATE INDEX IF NOT EXISTS idx_exams_created_by ON public.exams (created_by);
CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam ON public.exam_attempts (exam_id);
CREATE INDEX IF NOT EXISTS idx_assignments_class ON public.assignments (class_name);
CREATE INDEX IF NOT EXISTS idx_submissions_student ON public.submissions (student_id);
CREATE INDEX IF NOT EXISTS idx_homeroom_classes_teacher ON public.homeroom_classes (teacher_id);
CREATE INDEX IF NOT EXISTS idx_gradebook_classes_teacher ON public.gradebook_classes (teacher_id);
CREATE INDEX IF NOT EXISTS idx_app_users_role ON public.app_users (role);


-- =====================================================================
-- PHẦN 2. KHU VỰC RIÊNG (schema "private"): nhật ký, kho phục hồi, chốt an toàn
--         Trình duyệt và khoá anon không thể thấy khu vực này.
-- =====================================================================

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon, authenticated;

-- Kho phục hồi: mọi dòng bị XOÁ khỏi 12 bảng đều được chép vào đây
CREATE TABLE IF NOT EXISTS private.deleted_rows_archive (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name TEXT NOT NULL,
  row_id TEXT,
  row_data JSONB NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_deleted_archive_lookup
  ON private.deleted_rows_archive (table_name, deleted_at DESC);

-- Nhật ký bảo mật: ghi lại mỗi lần có tài khoản giáo viên/admin mới hoặc đổi quyền
CREATE TABLE IF NOT EXISTS private.security_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  logged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  table_name TEXT NOT NULL,
  op TEXT NOT NULL,
  row_id TEXT,
  detail JSONB,
  actor TEXT
);

-- Chốt an toàn: ghi nhận server đang ghi bằng khoá nào (anon hay service_role)
CREATE TABLE IF NOT EXISTS private.api_role_probe (
  role TEXT PRIMARY KEY,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hits BIGINT NOT NULL DEFAULT 1
);

REVOKE ALL ON ALL TABLES IN SCHEMA private FROM PUBLIC, anon, authenticated;


-- =====================================================================
-- PHẦN 3. CÁC HÀM (mọi hàm đều "không bao giờ làm hỏng thao tác ghi của app")
-- =====================================================================

-- Xác định ai đang ghi: service_role / anon / postgres (SQL Editor)
CREATE OR REPLACE FUNCTION private.current_actor() RETURNS TEXT
LANGUAGE plpgsql STABLE SET search_path = '' AS $fn$
DECLARE
  v TEXT;
BEGIN
  BEGIN
    v := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
  EXCEPTION WHEN OTHERS THEN
    v := NULL;
  END;
  RETURN COALESCE(v, NULLIF(current_setting('request.jwt.claim.role', true), ''), session_user::text);
END
$fn$;

-- Chép dòng bị xoá vào kho phục hồi
CREATE OR REPLACE FUNCTION private.archive_deleted_row() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  BEGIN
    INSERT INTO private.deleted_rows_archive (table_name, row_id, row_data, deleted_by)
    VALUES (
      TG_TABLE_NAME,
      COALESCE(to_jsonb(OLD) ->> 'id', to_jsonb(OLD) ->> 'key'),
      to_jsonb(OLD),
      private.current_actor()
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'archive_deleted_row: %', SQLERRM;
  END;
  RETURN NULL;
END
$fn$;

-- Ghi nhật ký khi có tài khoản teacher/admin mới hoặc đổi vai trò
CREATE OR REPLACE FUNCTION private.audit_user_role() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  v_old_role TEXT := NULL;
  v_log BOOLEAN := FALSE;
BEGIN
  BEGIN
    IF TG_OP = 'UPDATE' THEN
      v_old_role := OLD.role;
    END IF;

    IF NEW.role IN ('teacher', 'admin') THEN
      IF TG_OP = 'INSERT' THEN
        v_log := TRUE;
      ELSE
        v_log := (v_old_role IS DISTINCT FROM NEW.role);
      END IF;
    END IF;

    IF v_log THEN
      INSERT INTO private.security_audit (table_name, op, row_id, detail, actor)
      VALUES (
        TG_TABLE_NAME,
        TG_OP,
        NEW.id,
        jsonb_build_object(
          'name', NEW.name,
          'email', NEW.email,
          'role', NEW.role,
          'old_role', v_old_role
        ),
        private.current_actor()
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'audit_user_role: %', SQLERRM;
  END;
  RETURN NULL;
END
$fn$;

-- Chốt an toàn: ghi nhận khoá nào vừa ghi dữ liệu
CREATE OR REPLACE FUNCTION private.probe_role() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  v_role TEXT;
BEGIN
  BEGIN
    v_role := private.current_actor();
    INSERT INTO private.api_role_probe AS p (role, last_seen, hits)
    VALUES (v_role, now(), 1)
    ON CONFLICT (role) DO UPDATE
      SET last_seen = now(), hits = p.hits + 1;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'probe_role: %', SQLERRM;
  END;
  RETURN NULL;
END
$fn$;

-- Khôi phục dòng đã bị xoá (chạy tay trong SQL Editor khi cần, xem cuối file)
CREATE OR REPLACE FUNCTION private.restore_deleted_rows(
  p_table TEXT,
  p_since TIMESTAMPTZ DEFAULT NOW() - INTERVAL '2 days'
) RETURNS BIGINT
LANGUAGE plpgsql SET search_path = '' AS $fn$
DECLARE
  v_count BIGINT;
BEGIN
  IF p_table <> ALL (ARRAY[
    'app_users','questions','materials','exams','exam_attempts','assignments',
    'submissions','homeroom_classes','homeroom_students',
    'gradebook_classes','gradebook_students','app_settings'
  ]) THEN
    RAISE EXCEPTION 'Tên bảng không hợp lệ: %', p_table;
  END IF;

  EXECUTE format(
    'INSERT INTO public.%1$I SELECT (jsonb_populate_record(NULL::public.%1$I, a.row_data)).* '
    'FROM private.deleted_rows_archive a '
    'WHERE a.table_name = %2$L AND a.deleted_at >= %3$L '
    'ON CONFLICT DO NOTHING',
    p_table, p_table, p_since
  );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END
$fn$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;


-- =====================================================================
-- PHẦN 4. GẮN BỘ THEO DÕI LÊN CÁC BẢNG
-- =====================================================================

DO $do$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'app_users','questions','materials','exams','exam_attempts','assignments',
    'submissions','homeroom_classes','homeroom_students',
    'gradebook_classes','gradebook_students','app_settings'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_archive_delete ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER trg_archive_delete AFTER DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION private.archive_deleted_row()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_probe_role ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER trg_probe_role AFTER INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION private.probe_role()', t);
  END LOOP;
END
$do$;

DROP TRIGGER IF EXISTS trg_audit_user_role ON public.app_users;
CREATE TRIGGER trg_audit_user_role
  AFTER INSERT OR UPDATE ON public.app_users
  FOR EACH ROW EXECUTE FUNCTION private.audit_user_role();


-- =====================================================================
-- PHẦN 5. MỐC NỀN: ghi lại các giáo viên/admin đang có để đối chiếu về sau
-- =====================================================================

INSERT INTO private.security_audit (table_name, op, row_id, detail, actor)
SELECT 'app_users', 'BASELINE', u.id,
       jsonb_build_object('name', u.name, 'email', u.email, 'role', u.role),
       'script'
FROM public.app_users u
WHERE u.role IN ('teacher', 'admin')
  AND NOT EXISTS (
    SELECT 1 FROM private.security_audit a
    WHERE a.table_name = 'app_users' AND a.op = 'BASELINE' AND a.row_id = u.id
  );


-- =====================================================================
-- PHẦN 6. KHOÁ SUPABASE (chỉ server dùng khoá service_role mới truy cập được)
--         Có CHỐT AN TOÀN: chỉ khoá khi đã thấy server ghi bằng service_role.
-- =====================================================================

DO $do$
DECLARE
  v_force BOOLEAN := FALSE;   -- để FALSE. Chỉ đổi TRUE cho dự án mới, chưa có app nào dùng.
  v_tables TEXT[] := ARRAY[
    'app_users','questions','materials','exams','exam_attempts','assignments',
    'submissions','homeroom_classes','homeroom_students',
    'gradebook_classes','gradebook_students','app_settings'
  ];
  v_svc TIMESTAMPTZ;
  v_anon TIMESTAMPTZ;
  v_safe BOOLEAN;
  t TEXT;
  pol RECORD;
BEGIN
  SELECT last_seen INTO v_svc  FROM private.api_role_probe WHERE role = 'service_role';
  SELECT last_seen INTO v_anon FROM private.api_role_probe WHERE role = 'anon';

  v_safe := v_force OR (v_svc IS NOT NULL AND (v_anon IS NULL OR v_svc > v_anon));

  IF NOT v_safe THEN
    -- CHƯA KHOÁ: giữ app chạy như cũ (chế độ mở tạm), đồng thời bảo đảm RLS đã bật.
    FOREACH t IN ARRAY v_tables LOOP
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t
      ) THEN
        EXECUTE format(
          'CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)',
          'allow_app_access_' || t, t);
      END IF;
    END LOOP;
    RAISE NOTICE 'CHUA KHOA: chua thay server ghi bang khoa service_role. Xem huong dan buoc 1-4.';
    RETURN;
  END IF;

  -- ĐÃ AN TOÀN: gỡ MỌI policy cũ (kể cả policy "mở toang" allow_app_access_*)
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = ANY (v_tables)
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;

  -- Bật RLS, không tạo policy nào => anon/authenticated bị từ chối hoàn toàn
  FOREACH t IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;

  -- Bảng tạo sau này cũng không tự cấp quyền cho anon/authenticated
  ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
END
$do$;


-- =====================================================================
-- PHẦN 7. BẢNG KẾT QUẢ KIỂM TRA (đọc dòng đầu tiên)
-- =====================================================================

WITH t AS (
  SELECT tablename, rowsecurity, format('public.%I', tablename) AS fq
  FROM pg_tables
  WHERE schemaname = 'public'
    AND tablename IN (
      'app_users','questions','materials','exams','exam_attempts','assignments',
      'submissions','homeroom_classes','homeroom_students',
      'gradebook_classes','gradebook_students','app_settings'
    )
), st AS (
  SELECT
    (SELECT count(*) FROM pg_policies
       WHERE schemaname = 'public' AND tablename IN (SELECT tablename FROM t)) AS n_policy,
    (SELECT count(*) FROM t
       WHERE has_table_privilege('anon', fq, 'SELECT,INSERT,UPDATE,DELETE')) AS n_anon,
    (SELECT count(*) FROM t
       WHERE has_table_privilege('authenticated', fq, 'SELECT,INSERT,UPDATE,DELETE')) AS n_auth,
    (SELECT count(*) FROM t
       WHERE NOT (has_table_privilege('service_role', fq, 'SELECT')
              AND has_table_privilege('service_role', fq, 'INSERT')
              AND has_table_privilege('service_role', fq, 'UPDATE')
              AND has_table_privilege('service_role', fq, 'DELETE'))) AS n_svc_missing,
    (SELECT count(*) FROM t WHERE rowsecurity) AS n_rls,
    (SELECT count(*) FROM t) AS n_tables
)
SELECT 1 AS thu_tu,
       'TRẠNG THÁI KHOÁ' AS kiem_tra,
       (CASE
          WHEN n_policy = 0 AND n_anon = 0 AND n_auth = 0 THEN 'ĐÃ KHOÁ AN TOÀN'
          WHEN (SELECT count(*) FROM private.api_role_probe WHERE role = 'service_role') = 0
            THEN 'CHƯA KHOÁ: chưa thấy server ghi bằng service_role. Làm bước 1 (Secret), bước 3 (lưu 1 mục trong app) rồi dán lại file.'
          ELSE 'CHƯA KHOÁ: làm bước 3 (lưu 1 mục trong app, chờ 10 giây) rồi dán lại file.'
        END)::text AS ket_qua,
       'ĐÃ KHOÁ AN TOÀN' AS mong_doi
FROM st
UNION ALL
SELECT 2, 'Số bảng đã bật RLS', n_rls::text, n_tables::text FROM st
UNION ALL
SELECT 3, 'Số policy còn lại (phải 0 khi đã khoá)', n_policy::text, '0' FROM st
UNION ALL
SELECT 4, 'Số bảng khoá anon còn quyền', n_anon::text, '0' FROM st
UNION ALL
SELECT 5, 'Số bảng authenticated còn quyền', n_auth::text, '0' FROM st
UNION ALL
SELECT 6, 'Số bảng service_role thiếu quyền', n_svc_missing::text, '0' FROM st
UNION ALL
SELECT 7, 'Khoá server đã ghi gần đây (cần có service_role)',
       COALESCE((SELECT string_agg(
                   p.role || ': lần cuối '
                   || to_char(p.last_seen AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI:SS')
                   || ' (' || p.hits::text || ' lượt)', '; ' ORDER BY p.last_seen DESC)
                 FROM private.api_role_probe p), '(chưa ghi nhận)'),
       'service_role là lần ghi mới nhất'
UNION ALL
SELECT 8, 'Tài khoản Giáo viên/Admin hiện có (kiểm tra có ai lạ không)',
       COALESCE((SELECT string_agg(u.name || ' <' || u.email || '> [' || u.role || ']', '; ' ORDER BY u.created_at)
                 FROM public.app_users u WHERE u.role IN ('teacher', 'admin')), '(không có)'),
       'chỉ có giáo viên thật'
UNION ALL
SELECT 9, 'Số dòng đang nằm trong kho phục hồi',
       (SELECT count(*) FROM private.deleted_rows_archive)::text, '(thông tin)'
ORDER BY thu_tu;


-- =====================================================================
-- PHỤ LỤC — CÁC LỆNH DÙNG KHI CẦN (bỏ dấu -- ở đầu dòng, chọn riêng lệnh đó rồi Run)
-- =====================================================================
--
-- (a) Xem dòng vừa bị xoá gần đây:
--   SELECT deleted_at, table_name, row_id, deleted_by, row_data
--   FROM private.deleted_rows_archive ORDER BY deleted_at DESC LIMIT 100;
--
-- (b) Khôi phục dòng đã bị xoá của một bảng trong 2 ngày qua (rồi khởi động lại app
--     để server nạp lại dữ liệu từ Supabase):
--   SELECT private.restore_deleted_rows('questions');
--   SELECT private.restore_deleted_rows('submissions', NOW() - INTERVAL '7 days');
--
-- (c) Xem nhật ký tài khoản giáo viên/admin mới hoặc đổi quyền:
--   SELECT logged_at, op, row_id, detail, actor
--   FROM private.security_audit ORDER BY logged_at DESC LIMIT 100;
--
-- (d) Dọn kho phục hồi cũ hơn 180 ngày (làm định kỳ):
--   DELETE FROM private.deleted_rows_archive WHERE deleted_at < NOW() - INTERVAL '180 days';
--
-- (e) CỨU CẤP — app mất kết nối sau khi khoá (VD: lỡ xoá Secret). Việc đúng là đặt lại
--     SUPABASE_SERVICE_ROLE_KEY. Chỉ khi bắt buộc mới mở tạm bằng lệnh dưới, và PHẢI dán lại
--     toàn bộ file này (khi đã sửa xong Secret) để khoá lại:
--   DO $do$ DECLARE t TEXT; BEGIN
--     FOREACH t IN ARRAY ARRAY['app_users','questions','materials','exams','exam_attempts',
--       'assignments','submissions','homeroom_classes','homeroom_students',
--       'gradebook_classes','gradebook_students','app_settings'] LOOP
--       EXECUTE format('GRANT ALL ON public.%I TO anon, authenticated', t);
--       EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)',
--                      'allow_app_access_' || t, t);
--     END LOOP; END $do$;
`;

let cachedClient: SupabaseClient | null = null;
let cachedConfigSignature = '';
let lastSyncAt: string | null = null;
let lastSyncDirection: 'push' | 'pull' | 'auto' | null = null;
let lastSyncError: string | null = null;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight = false;
let pendingSyncDb: DatabaseSchema | null = null;
let autoSyncBlockedUntil = 0;
let autoSyncFailureStreak = 0;

function getSupabaseEnv(): {
  url: string;
  key: string;
  keyMode: 'service_role' | 'publishable' | 'none';
} {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

  if (serviceKey) {
    return { url, key: serviceKey, keyMode: 'service_role' };
  }
  if (anonKey) {
    return { url, key: anonKey, keyMode: 'publishable' };
  }
  return { url, key: '', keyMode: 'none' };
}

export function getServerSupabaseClient(): SupabaseClient | null {
  const { url, key } = getSupabaseEnv();
  if (!url || !key) return null;

  const sig = `${url}::${key.length}`;
  if (cachedClient && cachedConfigSignature === sig) {
    return cachedClient;
  }

  cachedClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  cachedConfigSignature = sig;
  return cachedClient;
}

export function getSupabaseProjectHost(): string {
  const { url } = getSupabaseEnv();
  if (!url) return '';
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function isMissingTableError(errMsg: string, code?: string): boolean {
  const lower = errMsg.toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    lower.includes('could not find the table') ||
    lower.includes('does not exist') ||
    lower.includes('schema cache')
  );
}

function isTransientNetworkError(errMsg: string): boolean {
  const lower = errMsg.toLowerCase();
  return (
    lower.includes('fetch failed') ||
    lower.includes('connect tunnel') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound') ||
    lower.includes('socket hang up') ||
    lower.includes('network') ||
    lower.includes('aborted') ||
    lower.includes('cancelled') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504')
  );
}

function recordAutoSyncSuccess(): void {
  autoSyncBlockedUntil = 0;
  autoSyncFailureStreak = 0;
}

function recordAutoSyncNetworkFailure(msg: string): void {
  autoSyncFailureStreak += 1;
  const cooldownMs =
    autoSyncFailureStreak === 1
      ? 60_000
      : autoSyncFailureStreak === 2
      ? 5 * 60_000
      : 10 * 60_000;
  autoSyncBlockedUntil = Date.now() + cooldownMs;
  lastSyncError = msg;
}

function safeIso(value?: string): string {
  if (!value) return new Date().toISOString();
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? new Date().toISOString() : new Date(parsed).toISOString();
}

export async function checkSupabaseStatus(): Promise<SupabaseStatusReport> {
  const { url, key, keyMode } = getSupabaseEnv();
  const projectHost = getSupabaseProjectHost();
  const client = getServerSupabaseClient();

  if (!url || !key || !client) {
    return {
      configured: false,
      connected: false,
      tablesReady: false,
      projectHost,
      keyMode: 'none',
      tables: SUPABASE_TABLE_NAMES.map((table) => ({
        table,
        label: TABLE_LABELS[table],
        exists: false,
        count: 0,
      })),
      missingTables: [...SUPABASE_TABLE_NAMES],
      lastSyncAt,
      lastSyncDirection,
      lastSyncError,
    };
  }

  const tables: SupabaseTableStatus[] = await Promise.all(
    SUPABASE_TABLE_NAMES.map(async (table) => {
      try {
        const { count, error } = await client
          .from(table)
          .select('*', { count: 'exact' })
          .limit(1);
        if (error) {
          const msg = error.message || 'Không thể truy vấn bảng';
          return {
            table,
            label: TABLE_LABELS[table],
            exists: !isMissingTableError(msg, error.code),
            count: 0,
            error: msg,
          };
        }
        return {
          table,
          label: TABLE_LABELS[table],
          exists: true,
          count: count ?? 0,
        };
      } catch (err) {
        return {
          table,
          label: TABLE_LABELS[table],
          exists: false,
          count: 0,
          error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase',
        };
      }
    })
  );

  const missingTables = tables.filter((t) => !t.exists).map((t) => t.table);
  const anyReachable = tables.some(
    (t) => t.exists || (t.error && isMissingTableError(t.error))
  );
  const tablesReady = tables.every((t) => t.exists && !t.error);

  return {
    configured: true,
    connected: anyReachable,
    tablesReady,
    projectHost,
    keyMode,
    tables,
    missingTables,
    lastSyncAt,
    lastSyncDirection,
    lastSyncError,
  };
}

async function upsertInChunks(
  client: SupabaseClient,
  table: SupabaseTableName,
  rows: Record<string, unknown>[],
  onConflict = 'id'
): Promise<void> {
  const CHUNK_SIZE = 150;
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    const { error } = await client.from(table).upsert(chunk, { onConflict });
    if (error) {
      throw new Error(`Bảng "${table}": ${error.message}`);
    }
  }
}

async function reconcileTable(
  client: SupabaseClient,
  table: SupabaseTableName,
  rows: Record<string, unknown>[],
  idColumn = 'id'
): Promise<number> {
  if (rows.length > 0) {
    await upsertInChunks(client, table, rows, idColumn);
  }

  // Delete rows in Supabase that were deleted in local app state
  const { data: existingRows, error: fetchErr } = await client
    .from(table)
    .select(idColumn);
  if (fetchErr) {
    throw new Error(`Đọc khóa bảng "${table}": ${fetchErr.message}`);
  }

  const keepIds = new Set(rows.map((r) => String(r[idColumn])));
  const staleIds = ((existingRows ?? []) as unknown as Array<Record<string, unknown>>)
    .map((r) => String(r[idColumn]))
    .filter((id) => {
      if (keepIds.has(id)) return false;
      // Preserve per-room online exam question snapshots & OMR grading keys managed separately
      if (
        table === 'app_settings' &&
        (id.startsWith('exam_room_questions_') || id.startsWith('omr_'))
      ) {
        return false;
      }
      return true;
    });

  const DELETE_CHUNK = 150;
  for (let i = 0; i < staleIds.length; i += DELETE_CHUNK) {
    const chunk = staleIds.slice(i, i + DELETE_CHUNK);
    const { error: delErr } = await client.from(table).delete().in(idColumn, chunk);
    if (delErr) {
      throw new Error(`Xóa bản ghi cũ bảng "${table}": ${delErr.message}`);
    }
  }

  return rows.length;
}

export async function pushDbToSupabase(
  db: DatabaseSchema,
  direction: 'push' | 'auto' = 'push'
): Promise<{ syncedCounts: Record<SupabaseTableName, number>; syncedAt: string }> {
  const client = getServerSupabaseClient();
  if (!client) {
    throw new Error('Chưa cấu hình VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY.');
  }

  const sanitizedUsers = db.users.map((u) => {
    const { passwordHash, ...safe } = u;
    const storedData =
      typeof passwordHash === 'string' && passwordHash.startsWith('scrypt$')
        ? { ...safe, passwordHash }
        : safe;
    return {
      id: safe.id,
      name: safe.name,
      email: safe.email,
      role: safe.role,
      school: safe.school || 'THPT Bình Long',
      class_name: safe.className ?? null,
      data: storedData,
      created_at: safeIso(safe.createdAt),
    };
  });

  const questionRows = db.questions.map((q) => ({
    id: q.id,
    grade: q.grade,
    chapter: q.chapter || 'Chuyên đề Toán THPT',
    topic: q.topic || 'Tổng hợp',
    difficulty: q.difficulty,
    question_type: q.questionType || 'mcq',
    content: q.content,
    created_by: q.createdBy,
    data: q,
    created_at: safeIso(q.createdAt),
  }));

  const materialRows = db.materials.map((m) => ({
    id: m.id,
    title: m.title,
    grade: m.grade,
    chapter: m.chapter,
    category: m.category,
    author_id: m.authorId,
    author_name: m.authorName,
    data: m,
    created_at: safeIso(m.createdAt),
  }));

  const examRows = db.exams.map((e) => ({
    id: e.id,
    title: e.title,
    grade: e.grade,
    duration_minutes: e.durationMinutes,
    created_by: e.createdBy,
    data: e,
    created_at: safeIso(e.createdAt),
  }));

  const attemptRows = db.examAttempts.map((a) => ({
    id: a.id,
    exam_id: a.examId,
    student_id: a.studentId,
    student_name: a.studentName,
    score: a.score,
    max_score: a.maxScore,
    data: a,
    completed_at: safeIso(a.completedAt),
  }));

  const assignmentRows = db.assignments.map((a) => ({
    id: a.id,
    title: a.title,
    grade: a.grade,
    class_name: a.className,
    due_date: a.dueDate,
    created_by: a.createdBy,
    data: a,
    created_at: safeIso(a.createdAt),
  }));

  const submissionRows = db.submissions.map((s) => ({
    id: s.id,
    assignment_id: s.assignmentId,
    student_id: s.studentId,
    student_name: s.studentName,
    student_class: s.studentClass,
    total_score: s.totalScore,
    status: s.status,
    data: s,
    submitted_at: safeIso(s.submittedAt),
  }));

  const homeroomClassRows = db.homeroomClasses.map((c) => ({
    id: c.id,
    name: c.name,
    school_year: c.schoolYear,
    teacher_id: c.teacherId,
    teacher_name: c.teacherName,
    data: c,
  }));

  const homeroomStudentRows = db.homeroomStudents.map((s) => ({
    id: s.id,
    class_id: s.classId,
    student_code: s.studentCode,
    full_name: s.fullName,
    academic_level: s.academicLevel,
    conduct_level: s.conductLevel,
    math_avg_score: s.mathAvgScore,
    data: s,
    updated_at: safeIso(s.updatedAt),
  }));

  const gradebookClassRows = (db.gradebookClasses ?? []).map((c) => ({
    id: c.id,
    class_name: c.className,
    subject_name: c.subjectName || 'Toán',
    school_year: c.schoolYear,
    term: c.term || 'HK1',
    teacher_id: c.teacherId,
    data: c,
    created_at: safeIso(c.createdAt),
  }));

  const gradebookStudentRows = (db.gradebookStudents ?? []).map((s) => ({
    id: s.id,
    gradebook_class_id: s.gradebookClassId,
    student_code: s.studentCode,
    full_name: s.fullName,
    term_avg: s.termAvg,
    year_avg: s.yearAvg,
    rating: s.rating,
    data: s,
    updated_at: safeIso(s.updatedAt),
  }));

  const settingRows: Array<{ key: string; data: unknown; updated_at: string }> = [];
  if (db.aiPersona) {
    settingRows.push({
      key: 'ai_persona',
      data: db.aiPersona,
      updated_at: safeIso(db.aiPersona.updatedAt),
    });
  }
  if (Array.isArray(db.gradebookSeededTeachers) && db.gradebookSeededTeachers.length > 0) {
    settingRows.push({
      key: 'gradebook_seeded_teachers',
      data: db.gradebookSeededTeachers,
      updated_at: new Date().toISOString(),
    });
  }
  if (Array.isArray(db.onlineExamRooms)) {
    settingRows.push({
      key: 'online_exam_rooms',
      data: db.onlineExamRooms,
      updated_at: new Date().toISOString(),
    });
  }
  if (Array.isArray(db.onlineExamAttempts)) {
    settingRows.push({
      key: 'online_exam_attempts',
      data: db.onlineExamAttempts,
      updated_at: new Date().toISOString(),
    });
  }

  try {
    const syncedCounts: Record<SupabaseTableName, number> = {
      app_users: await reconcileTable(client, 'app_users', sanitizedUsers),
      questions: await reconcileTable(client, 'questions', questionRows),
      materials: await reconcileTable(client, 'materials', materialRows),
      exams: await reconcileTable(client, 'exams', examRows),
      exam_attempts: await reconcileTable(client, 'exam_attempts', attemptRows),
      assignments: await reconcileTable(client, 'assignments', assignmentRows),
      submissions: await reconcileTable(client, 'submissions', submissionRows),
      homeroom_classes: await reconcileTable(client, 'homeroom_classes', homeroomClassRows),
      homeroom_students: await reconcileTable(client, 'homeroom_students', homeroomStudentRows),
      gradebook_classes: await reconcileTable(client, 'gradebook_classes', gradebookClassRows),
      gradebook_students: await reconcileTable(client, 'gradebook_students', gradebookStudentRows),
      app_settings: await reconcileTable(client, 'app_settings', settingRows, 'key'),
    };

    const syncedAt = new Date().toISOString();
    lastSyncAt = syncedAt;
    lastSyncDirection = direction;
    lastSyncError = null;
    recordAutoSyncSuccess();
    return { syncedCounts, syncedAt };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi đồng bộ dữ liệu lên Supabase.';
    lastSyncError = msg;
    throw new Error(msg);
  }
}

async function fetchJsonDataColumn<T>(
  client: SupabaseClient,
  table: SupabaseTableName
): Promise<T[]> {
  const { data, error } = await client.from(table).select('data');
  if (error) {
    throw new Error(`Không thể đọc bảng "${table}": ${error.message}`);
  }
  return (data ?? [])
    .map((row) => (row as { data?: T }).data)
    .filter((item): item is T => Boolean(item));
}

export async function pullDbFromSupabase(
  fallbackDb: DatabaseSchema
): Promise<{ db: DatabaseSchema; totalRows: number; pulledAt: string }> {
  const client = getServerSupabaseClient();
  if (!client) {
    throw new Error('Chưa cấu hình VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY.');
  }

  try {
    const [
      usersRaw,
      questions,
      materials,
      exams,
      examAttempts,
      assignments,
      submissions,
      homeroomClasses,
      homeroomStudents,
      gradebookClasses,
      gradebookStudents,
      settingsRes,
    ] = await Promise.all([
      fetchJsonDataColumn<Omit<StoredUser, 'passwordHash'>>(client, 'app_users'),
      fetchJsonDataColumn<Question>(client, 'questions'),
      fetchJsonDataColumn<DigitalMaterial>(client, 'materials'),
      fetchJsonDataColumn<Exam>(client, 'exams'),
      fetchJsonDataColumn<ExamAttempt>(client, 'exam_attempts'),
      fetchJsonDataColumn<Assignment>(client, 'assignments'),
      fetchJsonDataColumn<Submission>(client, 'submissions'),
      fetchJsonDataColumn<HomeroomClass>(client, 'homeroom_classes'),
      fetchJsonDataColumn<HomeroomStudent>(client, 'homeroom_students'),
      fetchJsonDataColumn<SubjectGradebookClass>(client, 'gradebook_classes'),
      fetchJsonDataColumn<SubjectGradebookStudent>(client, 'gradebook_students'),
      client.from('app_settings').select('key, data'),
    ]);

    if (settingsRes.error) {
      throw new Error(`Không thể đọc bảng "app_settings": ${settingsRes.error.message}`);
    }

    const aiPersonaRow = (settingsRes.data ?? []).find(
      (r) => (r as { key?: string }).key === 'ai_persona'
    ) as { data?: AIPersonaConfig } | undefined;
    const seededTeachersRow = (settingsRes.data ?? []).find(
      (r) => (r as { key?: string }).key === 'gradebook_seeded_teachers'
    ) as { data?: string[] } | undefined;
    const onlineExamRoomsRow = (settingsRes.data ?? []).find(
      (r) => (r as { key?: string }).key === 'online_exam_rooms'
    ) as { data?: OnlineExamRoom[] } | undefined;
    const onlineExamAttemptsRow = (settingsRes.data ?? []).find(
      (r) => (r as { key?: string }).key === 'online_exam_attempts'
    ) as { data?: OnlineExamAttempt[] } | undefined;

    const totalRows =
      usersRaw.length +
      questions.length +
      materials.length +
      exams.length +
      examAttempts.length +
      assignments.length +
      submissions.length +
      homeroomClasses.length +
      homeroomStudents.length +
      gradebookClasses.length +
      gradebookStudents.length +
      (aiPersonaRow?.data ? 1 : 0) +
      (Array.isArray(onlineExamRoomsRow?.data) ? onlineExamRoomsRow.data.length : 0) +
      (Array.isArray(onlineExamAttemptsRow?.data) ? onlineExamAttemptsRow.data.length : 0);

    const existingPasswordMap = new Map(fallbackDb.users.map((u) => [u.id, u.passwordHash]));
    const users: StoredUser[] = usersRaw.map((u) => {
      const remoteHash =
        typeof (u as Partial<StoredUser>).passwordHash === 'string' &&
        (u as Partial<StoredUser>).passwordHash!.startsWith('scrypt$')
          ? (u as Partial<StoredUser>).passwordHash!
          : '';
      return {
        ...u,
        passwordHash: remoteHash || existingPasswordMap.get(u.id) || '',
      };
    });

    const nextDb: DatabaseSchema = {
      users: users.length > 0 ? users : fallbackDb.users,
      questions,
      materials,
      exams,
      examAttempts,
      assignments,
      submissions,
      homeroomClasses,
      homeroomStudents,
      gradebookClasses,
      gradebookStudents: gradebookStudents.map((st) => ({
        ...st,
        tx5: st.tx5 ?? null,
      })),
      gradebookSeededTeachers: Array.isArray(seededTeachersRow?.data)
        ? seededTeachersRow.data
        : fallbackDb.gradebookSeededTeachers ?? [],
      onlineExamRooms: Array.isArray(onlineExamRoomsRow?.data)
        ? onlineExamRoomsRow.data
        : fallbackDb.onlineExamRooms ?? [],
      onlineExamAttempts: Array.isArray(onlineExamAttemptsRow?.data)
        ? onlineExamAttemptsRow.data
        : fallbackDb.onlineExamAttempts ?? [],
      aiPersona: aiPersonaRow?.data ?? fallbackDb.aiPersona,
    };

    const pulledAt = new Date().toISOString();
    lastSyncAt = pulledAt;
    lastSyncDirection = 'pull';
    lastSyncError = null;
    recordAutoSyncSuccess();
    return { db: nextDb, totalRows, pulledAt };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi tải dữ liệu từ Supabase.';
    lastSyncError = msg;
    throw new Error(msg);
  }
}

export async function flushAutoSyncNow(dbSnapshot: DatabaseSchema): Promise<void> {
  if (!getServerSupabaseClient()) return;
  if (Date.now() < autoSyncBlockedUntil) return;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  pendingSyncDb = null;
  try {
    await pushDbToSupabase(dbSnapshot, 'auto');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isTransientNetworkError(msg)) {
      recordAutoSyncNetworkFailure(msg);
    } else if (!isMissingTableError(msg)) {
      console.warn('Supabase immediate sync warning:', msg);
    }
  }
}

export function scheduleAutoSyncToSupabase(dbSnapshot: DatabaseSchema): void {
  if (!getServerSupabaseClient()) return;
  if (Date.now() < autoSyncBlockedUntil) return;
  pendingSyncDb = JSON.parse(JSON.stringify(dbSnapshot)) as DatabaseSchema;

  if (syncTimer) {
    clearTimeout(syncTimer);
  }
  syncTimer = setTimeout(() => {
    void flushAutoSync();
  }, 1500);
}

async function flushAutoSync(): Promise<void> {
  if (syncInFlight || !pendingSyncDb) return;
  if (Date.now() < autoSyncBlockedUntil) {
    pendingSyncDb = null;
    return;
  }
  const snapshot = pendingSyncDb;
  pendingSyncDb = null;
  syncInFlight = true;

  try {
    await pushDbToSupabase(snapshot, 'auto');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isTransientNetworkError(msg)) {
      recordAutoSyncNetworkFailure(msg);
    } else if (!isMissingTableError(msg)) {
      // Do not spam logs when user has not yet created the SQL tables
      console.warn('Supabase auto-sync warning:', msg);
    }
  } finally {
    syncInFlight = false;
    if (pendingSyncDb && Date.now() >= autoSyncBlockedUntil) {
      syncTimer = setTimeout(() => {
        void flushAutoSync();
      }, 1500);
    }
  }
}

export async function hydrateDbFromSupabaseOnBoot(
  getCurrentDb: () => DatabaseSchema,
  applyHydratedDb: (nextDb: DatabaseSchema) => void
): Promise<void> {
  if (!getServerSupabaseClient()) return;
  try {
    const status = await checkSupabaseStatus();
    if (!status.connected) {
      const sampleErr = status.tables.find((t) => t.error)?.error || 'fetch failed';
      if (isTransientNetworkError(sampleErr)) {
        recordAutoSyncNetworkFailure(sampleErr);
      }
      return;
    }
    if (!status.tablesReady) return;

    const totalRemoteRows = status.tables.reduce((sum, t) => sum + t.count, 0);
    if (totalRemoteRows > 0) {
      const { db } = await pullDbFromSupabase(getCurrentDb());
      applyHydratedDb(db);
      console.log(`Supabase hydrated ${totalRemoteRows} rows from ${status.projectHost}`);
    } else {
      // Tables exist and are empty -> push initial seed so Supabase starts populated
      await pushDbToSupabase(getCurrentDb(), 'auto');
      console.log(`Supabase seeded initial data to ${status.projectHost}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isTransientNetworkError(msg)) {
      recordAutoSyncNetworkFailure(msg);
    } else if (!isMissingTableError(msg)) {
      console.warn('Supabase startup check skipped:', msg);
    }
  }
}

export async function fetchOnlineExamDataFromSupabase(): Promise<{
  rooms: OnlineExamRoom[];
  attempts: OnlineExamAttempt[];
} | null> {
  const client = getServerSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('app_settings')
      .select('key, data')
      .in('key', ['online_exam_rooms', 'online_exam_attempts']);
    if (error || !data) return null;
    const roomsRow = data.find((r) => (r as { key?: string }).key === 'online_exam_rooms') as
      | { data?: OnlineExamRoom[] }
      | undefined;
    const attemptsRow = data.find((r) => (r as { key?: string }).key === 'online_exam_attempts') as
      | { data?: OnlineExamAttempt[] }
      | undefined;
    return {
      rooms: Array.isArray(roomsRow?.data) ? roomsRow.data : [],
      attempts: Array.isArray(attemptsRow?.data) ? attemptsRow.data : [],
    };
  } catch {
    return null;
  }
}

function stripHeavyAttemptAttachments(att: OnlineExamAttempt): OnlineExamAttempt {
  if (!att.essayAttachments || Object.keys(att.essayAttachments).length === 0) {
    return att;
  }
  const compact: NonNullable<OnlineExamAttempt['essayAttachments']> = {};
  for (const [qId, list] of Object.entries(att.essayAttachments)) {
    if (!Array.isArray(list) || list.length === 0) continue;
    compact[qId] = list.map((f) => ({
      ...f,
      // Keep small thumbnails only; drop giant base64 strings so app_settings JSON never exceeds PostgREST limits
      dataUrl: typeof f.dataUrl === 'string' && f.dataUrl.length <= 40_000 ? f.dataUrl : '',
    }));
  }
  return { ...att, essayAttachments: compact };
}

export async function syncOnlineExamMutationToSupabase(
  localDb: DatabaseSchema,
  mutation: {
    upsertRoom?: OnlineExamRoom;
    deleteRoomId?: string;
    upsertAttempt?: OnlineExamAttempt;
  }
): Promise<{ saved: boolean; error?: string }> {
  const client = getServerSupabaseClient();
  if (!client) {
    return { saved: false, error: 'Chưa cấu hình biến môi trường Supabase trên máy chủ.' };
  }
  try {
    const remote = await fetchOnlineExamDataFromSupabase();
    const roomsMap = new Map<string, OnlineExamRoom>();
    for (const r of remote?.rooms ?? []) roomsMap.set(r.id, r);
    for (const r of localDb.onlineExamRooms ?? []) {
      if (!roomsMap.has(r.id)) roomsMap.set(r.id, r);
    }
    if (mutation.upsertRoom) {
      roomsMap.set(mutation.upsertRoom.id, mutation.upsertRoom);
    }
    if (mutation.deleteRoomId) {
      roomsMap.delete(mutation.deleteRoomId);
    }

    const attemptsMap = new Map<string, OnlineExamAttempt>();
    for (const a of remote?.attempts ?? []) attemptsMap.set(a.id, stripHeavyAttemptAttachments(a));
    for (const a of localDb.onlineExamAttempts ?? []) {
      if (!attemptsMap.has(a.id)) attemptsMap.set(a.id, stripHeavyAttemptAttachments(a));
    }
    if (mutation.upsertAttempt) {
      attemptsMap.set(mutation.upsertAttempt.id, stripHeavyAttemptAttachments(mutation.upsertAttempt));
    }
    if (mutation.deleteRoomId) {
      for (const [aid, att] of Array.from(attemptsMap.entries())) {
        if (att.roomId === mutation.deleteRoomId) attemptsMap.delete(aid);
      }
    }

    const mergedRooms = Array.from(roomsMap.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    const mergedAttempts = Array.from(attemptsMap.values()).sort((a, b) =>
      b.submittedAt.localeCompare(a.submittedAt)
    );

    localDb.onlineExamRooms = mergedRooms;
    localDb.onlineExamAttempts = mergedAttempts;

    const nowIso = new Date().toISOString();
    const { error } = await client.from('app_settings').upsert(
      [
        { key: 'online_exam_rooms', data: mergedRooms, updated_at: nowIso },
        { key: 'online_exam_attempts', data: mergedAttempts, updated_at: nowIso },
      ],
      { onConflict: 'key' }
    );
    if (error) {
      console.warn('Supabase online-exam sync warning:', error.message);
      return { saved: false, error: error.message };
    }
    return { saved: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('Supabase online-exam sync error:', msg);
    return { saved: false, error: msg };
  }
}

export async function syncOnlineExamBatchToSupabase(
  localDb: DatabaseSchema,
  batch: {
    rooms: OnlineExamRoom[];
    attempts: OnlineExamAttempt[];
  }
): Promise<{ roomsCount: number; attemptsCount: number; saved: boolean; error?: string }> {
  const client = getServerSupabaseClient();
  if (!client) {
    return {
      roomsCount: (localDb.onlineExamRooms ?? []).length,
      attemptsCount: (localDb.onlineExamAttempts ?? []).length,
      saved: false,
      error: 'Chưa cấu hình biến môi trường Supabase trên máy chủ.',
    };
  }
  try {
    const remote = await fetchOnlineExamDataFromSupabase();
    const roomsMap = new Map<string, OnlineExamRoom>();
    for (const r of remote?.rooms ?? []) roomsMap.set(r.id, r);
    for (const r of localDb.onlineExamRooms ?? []) {
      if (!roomsMap.has(r.id)) roomsMap.set(r.id, r);
    }
    for (const r of batch.rooms) {
      if (!r || !r.id) continue;
      if (!roomsMap.has(r.id)) {
        roomsMap.set(r.id, r);
      }
    }

    const attemptsMap = new Map<string, OnlineExamAttempt>();
    for (const a of remote?.attempts ?? []) attemptsMap.set(a.id, stripHeavyAttemptAttachments(a));
    for (const a of localDb.onlineExamAttempts ?? []) {
      if (!attemptsMap.has(a.id)) attemptsMap.set(a.id, stripHeavyAttemptAttachments(a));
    }
    for (const a of batch.attempts) {
      if (!a || !a.id || !a.roomId) continue;
      const cleanAtt = stripHeavyAttemptAttachments(a);
      const existing = attemptsMap.get(a.id);
      if (!existing || (existing.status !== 'graded' && cleanAtt.status === 'graded')) {
        attemptsMap.set(a.id, cleanAtt);
      }
    }

    const mergedRooms = Array.from(roomsMap.values()).sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    const mergedAttempts = Array.from(attemptsMap.values()).sort((a, b) =>
      String(b.submittedAt || '').localeCompare(String(a.submittedAt || ''))
    );

    localDb.onlineExamRooms = mergedRooms;
    localDb.onlineExamAttempts = mergedAttempts;

    const nowIso = new Date().toISOString();
    const { error } = await client.from('app_settings').upsert(
      [
        { key: 'online_exam_rooms', data: mergedRooms, updated_at: nowIso },
        { key: 'online_exam_attempts', data: mergedAttempts, updated_at: nowIso },
      ],
      { onConflict: 'key' }
    );
    if (error) {
      console.warn('Supabase online-exam batch sync warning:', error.message);
      return {
        roomsCount: mergedRooms.length,
        attemptsCount: mergedAttempts.length,
        saved: false,
        error: error.message,
      };
    }
    return { roomsCount: mergedRooms.length, attemptsCount: mergedAttempts.length, saved: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('Supabase online-exam batch sync error:', msg);
    return {
      roomsCount: (localDb.onlineExamRooms ?? []).length,
      attemptsCount: (localDb.onlineExamAttempts ?? []).length,
      saved: false,
      error: msg,
    };
  }
}

const ROOM_QUESTIONS_KEY_PREFIX = 'exam_room_questions_';

function getRoomQuestionsSettingKey(roomId: string): string {
  const safeId = roomId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return `${ROOM_QUESTIONS_KEY_PREFIX}${safeId}`;
}

export async function saveOnlineExamRoomQuestionsToSupabase(
  roomId: string,
  questions: Question[]
): Promise<boolean> {
  const client = getServerSupabaseClient();
  if (!client || !roomId || questions.length === 0) return false;
  try {
    const key = getRoomQuestionsSettingKey(roomId);
    const { error } = await client.from('app_settings').upsert(
      {
        key,
        data: questions,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
    if (error) {
      console.warn('Supabase room questions save warning:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(
      'Supabase room questions save error:',
      err instanceof Error ? err.message : String(err)
    );
    return false;
  }
}

export async function fetchOnlineExamRoomQuestionsFromSupabase(
  roomId: string,
  questionIds?: string[],
  examId?: string
): Promise<Question[]> {
  const client = getServerSupabaseClient();
  if (!client) return [];
  try {
    if (roomId) {
      const key = getRoomQuestionsSettingKey(roomId);
      const { data: snapRow, error: snapErr } = await client
        .from('app_settings')
        .select('data')
        .eq('key', key)
        .maybeSingle();
      if (!snapErr && snapRow && Array.isArray((snapRow as { data?: unknown }).data)) {
        const list = ((snapRow as { data: Question[] }).data || []).filter(
          (q): q is Question => Boolean(q && q.id && q.content)
        );
        if (list.length > 0) return list;
      }
    }

    let lookupIds = Array.isArray(questionIds) ? questionIds.filter(Boolean).slice(0, 120) : [];

    if (lookupIds.length > 0) {
      const { data: qRows, error: qErr } = await client
        .from('questions')
        .select('id, data')
        .in('id', lookupIds);
      if (!qErr && Array.isArray(qRows) && qRows.length > 0) {
        const map = new Map<string, Question>();
        for (const row of qRows) {
          const item = (row as { data?: Question }).data;
          if (item && item.id) map.set(item.id, item);
        }
        const ordered = lookupIds
          .map((id) => map.get(id))
          .filter((q): q is Question => Boolean(q));
        if (ordered.length > 0) return ordered;
      }
    }

    if (examId) {
      const { data: exRow, error: exErr } = await client
        .from('exams')
        .select('data')
        .eq('id', examId)
        .maybeSingle();
      if (!exErr && exRow) {
        const exam = (exRow as { data?: Exam }).data;
        const examQIds = Array.isArray(exam?.questionIds)
          ? exam.questionIds.filter(Boolean).slice(0, 120)
          : [];
        if (examQIds.length > 0) {
          lookupIds = examQIds;
          const { data: qRows, error: qErr } = await client
            .from('questions')
            .select('id, data')
            .in('id', lookupIds);
          if (!qErr && Array.isArray(qRows) && qRows.length > 0) {
            const map = new Map<string, Question>();
            for (const row of qRows) {
              const item = (row as { data?: Question }).data;
              if (item && item.id) map.set(item.id, item);
            }
            return lookupIds
              .map((id) => map.get(id))
              .filter((q): q is Question => Boolean(q));
          }
        }
      }
    }

    return [];
  } catch (err) {
    console.warn(
      'Supabase room questions fetch error:',
      err instanceof Error ? err.message : String(err)
    );
    return [];
  }
}

export async function deleteOnlineExamRoomQuestionsFromSupabase(roomId: string): Promise<void> {
  const client = getServerSupabaseClient();
  if (!client || !roomId) return;
  try {
    const key = getRoomQuestionsSettingKey(roomId);
    await client.from('app_settings').delete().eq('key', key);
  } catch {
    // Ignore cleanup errors
  }
}

const OMR_EXAMS_SETTING_KEY = 'omr_exams_v1';

function getOmrResultsSettingKey(examId: string): string {
  const safeId = String(examId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  return `omr_results_${safeId}`;
}

export async function fetchOmrExamsFromSupabase(): Promise<OmrExam[] | null> {
  const client = getServerSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('app_settings')
      .select('data')
      .eq('key', OMR_EXAMS_SETTING_KEY)
      .maybeSingle();
    if (error || !data) return [];
    const list = (data as { data?: unknown }).data;
    return Array.isArray(list) ? (list as OmrExam[]) : [];
  } catch (err) {
    console.warn('Supabase OMR exams fetch error:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

export async function saveOmrExamsToSupabase(exams: OmrExam[]): Promise<boolean> {
  const client = getServerSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client.from('app_settings').upsert(
      {
        key: OMR_EXAMS_SETTING_KEY,
        data: exams,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
    if (error) {
      console.warn('Supabase OMR exams save error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Supabase OMR exams save error:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

export async function fetchOmrResultsFromSupabase(examId: string): Promise<OmrScanResult[] | null> {
  const client = getServerSupabaseClient();
  if (!client || !examId) return null;
  try {
    const key = getOmrResultsSettingKey(examId);
    const { data, error } = await client
      .from('app_settings')
      .select('data')
      .eq('key', key)
      .maybeSingle();
    if (error || !data) return [];
    const list = (data as { data?: unknown }).data;
    return Array.isArray(list) ? (list as OmrScanResult[]) : [];
  } catch (err) {
    console.warn('Supabase OMR results fetch error:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

export async function saveOmrResultsToSupabase(
  examId: string,
  results: OmrScanResult[]
): Promise<boolean> {
  const client = getServerSupabaseClient();
  if (!client || !examId) return false;
  try {
    const key = getOmrResultsSettingKey(examId);
    const { error } = await client.from('app_settings').upsert(
      {
        key,
        data: results,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
    if (error) {
      console.warn('Supabase OMR results save error:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Supabase OMR results save error:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

export async function deleteOmrResultsFromSupabase(examId: string): Promise<void> {
  const client = getServerSupabaseClient();
  if (!client || !examId) return;
  try {
    await client.from('app_settings').delete().eq('key', getOmrResultsSettingKey(examId));
  } catch {
    // Ignore cleanup errors
  }
}


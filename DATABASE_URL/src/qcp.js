/**
 * منصة سلسلة الفارس — ملف واحد (سيرفر + صفحات + طبقة البيانات)
 */
import { neon } from '@neondatabase/serverless';
import fs from 'node:fs';

// طبقة البيانات: D1 + المخطط + العمليات المشتركة
// طبقة البيانات: Neon Postgres + المخطط + العمليات المشتركة

let _sql = null;
function conn() {
  if (!_sql) _sql = neon(String(process.env.DATABASE_URL || '').replace(/^DATABASE_URL=/, '').trim());
  return _sql;
}

function ph(text) {
  let i = 0;
  return text.replace(/\?/g, () => '$' + (++i));
}

export const q = {
  async all(sqlText, ...params) {
    return await conn().query(ph(sqlText), params);
  },
  async get(sqlText, ...params) {
    const rows = await conn().query(ph(sqlText), params);
    return rows[0] || null;
  },
  async run(sqlText, ...params) {
    let t = sqlText.trim();
    const ignore = /^insert\s+or\s+ignore/i.test(t);
    if (ignore) t = t.replace(/^insert\s+or\s+ignore/i, 'INSERT');
    else if (/^insert/i.test(t) && !/returning/i.test(t)) t += ' RETURNING *';
    if (ignore) t += ' ON CONFLICT DO NOTHING';
    const rows = await conn().query(ph(t), params);
    return { meta: { last_row_id: rows[0] ? rows[0].id : undefined, changes: rows.length } };
  },
  async batch(stmts) {
    const out = [];
    for (const s of stmts) out.push(await q.run(s.sql || s, ...(s.params || [])));
    return out;
  },
};

export function nowISO() {
  return new Date().toISOString();
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK (role IN ('teacher','student','parent')),
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  ord INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS grades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stage_id INTEGER NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ord INTEGER NOT NULL DEFAULT 0,
  UNIQUE (stage_id, name)
);
CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grade_id INTEGER NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  code TEXT NOT NULL UNIQUE,
  parent_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  joined_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grade_id INTEGER NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ord INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
  group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT,
  video_url TEXT,
  ord INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lesson_views (
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (lesson_id, student_id)
);
ALTER TABLE lesson_views ADD COLUMN IF NOT EXISTS percent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lesson_views ADD COLUMN IF NOT EXISTS completed_at TEXT;
CREATE TABLE IF NOT EXISTS class_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 60,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS attendance (
  session_id INTEGER NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
  marked_at TEXT NOT NULL,
  PRIMARY KEY (session_id, student_id)
);
CREATE TABLE IF NOT EXISTS exams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  lesson_id INTEGER REFERENCES lessons(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  opens_at TEXT,
  closes_at TEXT,
  duration_min INTEGER NOT NULL DEFAULT 20,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS question_bank (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grade_id INTEGER REFERENCES grades(id) ON DELETE SET NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
  lesson_id INTEGER REFERENCES lessons(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'mcq',
  text TEXT NOT NULL,
  options_json TEXT,
  answer TEXT,
  points INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exam_questions (
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  bank_id INTEGER REFERENCES question_bank(id) ON DELETE SET NULL,
  ord INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  options_json TEXT,
  answer TEXT,
  points INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (exam_id, ord)
);
CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  submitted_at TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open'
);
CREATE TABLE IF NOT EXISTS answers (
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  choice TEXT,
  is_correct INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (attempt_id, ord)
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS day_attendance (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  status TEXT NOT NULL,
  marked_at TEXT NOT NULL,
  marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  edited_at TEXT,
  edits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (student_id, day)
);
CREATE TABLE IF NOT EXISTS attendance_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  old_status TEXT,
  new_status TEXT NOT NULL,
  action TEXT NOT NULL,
  by_user INTEGER REFERENCES users(id) ON DELETE SET NULL,
  at TEXT NOT NULL
);
ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS auto_day TEXT;
CREATE TABLE IF NOT EXISTS login_codes (
  code TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS login_codes_user_idx ON login_codes (user_id);
CREATE TABLE IF NOT EXISTS activation_codes (
  code TEXT PRIMARY KEY,
  student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
  months INTEGER NOT NULL DEFAULT 1,
  used_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pdfs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  grade_id INTEGER REFERENCES grades(id) ON DELETE SET NULL,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
  unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
  url TEXT NOT NULL,
  pages INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pdf_views (
  pdf_id INTEGER NOT NULL REFERENCES pdfs(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  PRIMARY KEY (pdf_id, student_id)
);
CREATE TABLE IF NOT EXISTS homework (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  lesson_id INTEGER REFERENCES lessons(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  due_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS homework_submissions (
  homework_id INTEGER NOT NULL REFERENCES homework(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  photo_key TEXT,
  note TEXT,
  submitted_at TEXT,
  score INTEGER,
  feedback TEXT,
  marked_at TEXT,
  PRIMARY KEY (homework_id, student_id)
);
CREATE TABLE IF NOT EXISTS homework_photos (
  homework_id INTEGER NOT NULL REFERENCES homework(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL DEFAULT 1,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  byte_size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (homework_id, student_id, seq)
);
CREATE TABLE IF NOT EXISTS certificates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref TEXT,
  points INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_students_group ON students(group_id);
CREATE INDEX IF NOT EXISTS idx_lessons_group ON lessons(group_id);
CREATE INDEX IF NOT EXISTS idx_attempts_exam ON attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at);
`;

/* ترقيات على قاعدة موجودة — آمنة تتكرر كل مرة */
const MIGRATIONS = `
ALTER TABLE exams ADD COLUMN IF NOT EXISTS total_marks INTEGER NOT NULL DEFAULT 20;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS wa_sent_at TEXT;
ALTER TABLE attempts ADD COLUMN IF NOT EXISTS wa_sent_at TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS paid_until TEXT;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS fee INTEGER NOT NULL DEFAULT 0;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS invite_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password INTEGER NOT NULL DEFAULT 0;
ALTER TABLE students ADD COLUMN IF NOT EXISTS approved INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_invite ON groups(invite_code) WHERE invite_code IS NOT NULL;
CREATE TABLE IF NOT EXISTS payments (
  id BIGSERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'cash',
  months INTEGER NOT NULL DEFAULT 1,
  paid_at TEXT NOT NULL,
  note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_student ON payments(student_id, paid_at);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS wa_sent_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_attempts_exam_student ON attempts(exam_id, student_id);
CREATE TABLE IF NOT EXISTS outbox (
  id BIGSERIAL PRIMARY KEY,
  to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  to_address TEXT,
  subject TEXT NOT NULL,
  body TEXT,
  created_at TEXT NOT NULL
);
`;

let inited = false;
function pgSchema(text) {
  return text
    .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/gi, 'BIGSERIAL PRIMARY KEY')
    .replace(/\bREAL\b/gi, 'DOUBLE PRECISION');
}

export async function initSchema() {
  if (inited) return;
  const stmts = pgSchema(SCHEMA).split(';').map((s) => s.trim()).filter(Boolean);
  for (const stmt of stmts) {
    await conn().query(stmt);
  }
  for (const stmt of pgSchema(MIGRATIONS).split(';').map((x) => x.trim()).filter(Boolean)) {
    await conn().query(stmt);
  }
  inited = true;
}

const STAGES = [
  { name: 'ابتدائي', grades: ['الأول الابتدائي', 'الثاني الابتدائي', 'الثالث الابتدائي', 'الرابع الابتدائي', 'الخامس الابتدائي', 'السادس الابتدائي'] },
  { name: 'إعدادي', grades: ['الأول الإعدادي', 'الثاني الإعدادي', 'الثالث الإعدادي'] },
  { name: 'ثانوي', grades: ['الأول الثانوي', 'الثاني الثانوي', 'الثالث الثانوي'] },
];

export async function seedDefaults(teacherId) {
  const n = await q.get('SELECT COUNT(*)::int AS c FROM stages');
  if (n && n.c > 0) return;
  let ord = 0;
  for (const st of STAGES) {
    const r = await q.run('INSERT INTO stages (name, ord) VALUES (?, ?)', st.name, ord++);
    const stageId = r.meta.last_row_id;
    let gord = 0;
    for (const g of st.grades) {
      await q.run('INSERT INTO grades (stage_id, name, ord) VALUES (?, ?, ?)', stageId, g, gord++);
    }
  }
  await q.run("INSERT OR IGNORE INTO subjects (name) VALUES ('التاريخ')");
  await q.run("INSERT OR IGNORE INTO subjects (name) VALUES ('الدراسات الاجتماعية')");
}

export async function seedDemo({ teacherId }) {
  const c = await q.get('SELECT COUNT(*)::int AS c FROM students');
  if (c && c.c > 0) return;
  const grade = await q.get("SELECT g.id FROM grades g JOIN stages s ON s.id = g.stage_id WHERE g.name = 'الثالث الإعدادي'");
  const subject = await q.get("SELECT id FROM subjects WHERE name = 'الدراسات الاجتماعية'");
  if (!grade || !subject) return;
  const g = await q.run('INSERT INTO groups (grade_id, subject_id, teacher_id, name, created_at) VALUES (?,?,?,?,?)',
    grade.id, subject.id, teacherId, 'مجموعة أ', nowISO());
  const groupId = g.meta.last_row_id;
  const unit = await q.run('INSERT INTO units (grade_id, subject_id, name, ord) VALUES (?,?,?,?)', grade.id, subject.id, 'الوحدة الأولى — الحملة الفرنسية', 0);
  const unitId = unit.meta.last_row_id;
  await q.run('INSERT INTO lessons (unit_id, group_id, title, body, ord, created_at) VALUES (?,?,?,?,?,?)',
    unitId, groupId, 'الدرس الأول — الحملة الفرنسية على مصر', 'شرح أسباب الحملة الفرنسية ونتائجها.', 0, nowISO());
  const s = await q.run('INSERT INTO class_sessions (group_id, title, starts_at, duration_min, created_at) VALUES (?,?,?,?,?)',
    groupId, 'حصة ١ — الحملة الفرنسية', new Date(Date.now() + 86400000).toISOString(), 60, nowISO());
  return { groupId, sessionId: s.meta.last_row_id };
}



/* ---------- أدوات عرض ---------- */
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const TZ = 'Africa/Cairo';

function fmtDate(value, opts = {}) {
  const d = new Date(value);
  if (isNaN(d)) return '';
  const base = { weekday: opts.weekday ? 'long' : undefined, day: 'numeric', month: 'long', timeZone: TZ };
  if (opts.year) base.year = 'numeric';
  return new Intl.DateTimeFormat('ar-EG', base).format(d);
}
function fmtDateShort(value) {
  const d = new Date(value);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short', timeZone: TZ }).format(d);
}
function fmtTime(value) {
  const d = new Date(value);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).format(d);
}
function fmtDateTime(value) {
  const d = new Date(value);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: TZ }).format(d);
}
function relTime(value) {
  const d = new Date(value);
  if (isNaN(d)) return '';
  const diff = Date.now() - d.getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'دلوقتي';
  if (m < 60) return `من ${m} دقيقة`;
  const h = Math.round(m / 60);
  if (h < 24) return `من ${h} ساعة`;
  const days = Math.round(h / 24);
  if (days === 1) return 'إمبارح';
  if (days < 7) return `من ${days} أيام`;
  return fmtDate(value);
}
const pct = (n) => `${Math.round(n)}%`;

/** ساعة:دقيقة بتوقيت القاهرة من أي تاريخ ISO */
function hhmm(value) {
  const d = new Date(value);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(d);
}
/** يحوّل تاريخ وساعة بتوقيت القاهرة إلى ISO UTC */
function isoFromCairo(dateStr, timeStr) {
  const guess = new Date(`${dateStr}T${(timeStr || '18:00')}:00Z`);
  if (isNaN(guess)) return new Date().toISOString();
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(guess);
  const tzn = (parts.find((p) => p.type === 'timeZoneName') || {}).value || 'GMT+02:00';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(tzn);
  const off = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 120;
  return new Date(guess.getTime() - off * 60000).toISOString();
}
/** تاريخ اليوم بتوقيت القاهرة YYYY-MM-DD */
function todayCairo() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** رقم واتساب بصيغة دولية من رقم مصري محلي */
function waNumber(phone) {
  let d = String(phone || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('20')) return d;
  if (d.startsWith('0')) return '20' + d.slice(1);
  if (d.length === 10) return '20' + d;
  return d;
}
/** لينك واتساب برسالة جاهزة */
function waLink(phone, text) {
  const n = waNumber(phone);
  if (!n) return '';
  return 'https://wa.me/' + n + '?text=' + encodeURIComponent(text || '');
}

/** جمع عربي مبسّط: [مفرد، مثنى، 3-10، 11+] */
function plural(n, forms) {
  const [one, two, few, many] = forms;
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

/* ---------- أيقونات ---------- */
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/><path d="M9.5 20v-5.5h5V20"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M2.8 20c0-3.3 2.8-5.6 6.2-5.6s6.2 2.3 6.2 5.6"/><path d="M16.5 5.4a3 3 0 0 1 0 5.4"/><path d="M18 14.6c2 .7 3.3 2.4 3.3 4.6"/>',
  book: '<path d="M4 4.5h6.2A2.8 2.8 0 0 1 13 7.3V20a2.6 2.6 0 0 0-2.6-2.3H4z"/><path d="M20 4.5h-6.2A2.8 2.8 0 0 0 11 7.3V20a2.6 2.6 0 0 1 2.6-2.3H20z"/>',
  clipboard: '<rect x="6" y="4.5" width="12" height="16" rx="2.2"/><path d="M9.2 4.5V3.4h5.6v1.1"/><path d="M9 10h6M9 13.5h6M9 17h3.5"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  bell: '<path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 4 1.5 5.5 1.5 5.5H5s1.5-1.5 1.5-5.5z"/><path d="M10 18.5a2.2 2.2 0 0 0 4 0"/>',
  logout: '<path d="M14 5.5H6.5v13H14"/><path d="M11 12h9"/><path d="M17 8.5 20.5 12 17 15.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M15 5l-7 7 7 7"/>',
  video: '<rect x="3" y="6" width="12.5" height="12" rx="2.4"/><path d="M15.5 10.5 21 7.5v9l-5.5-3"/>',
  file: '<path d="M13.5 3.5H7A2 2 0 0 0 5 5.5v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z"/><path d="M13.5 3.5V9H19"/>',
  download: '<path d="M12 4v10"/><path d="M8 10.5 12 14.5l4-4"/><path d="M5 19.5h14"/>',
  edit: '<path d="M4 20h4l10-10-4-4L4 16z"/><path d="M14.5 5.5 18.5 9.5"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="15" rx="2.4"/><path d="M4 10h16M9 3.5v4M15 3.5v4"/>',
  chart: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M8.5 16.5v-5M13 16.5v-9M17.5 16.5v-3.5"/>',
  mail: '<rect x="3" y="5.5" width="18" height="13" rx="2.4"/><path d="m3.8 7 8.2 6 8.2-6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>',
  alert: '<path d="M12 4 3 19.5h18z"/><path d="M12 9.5v4.5M12 17h.01"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.4"/>',
  star: '<path d="m12 4 2.4 5 5.6.7-4 4 1 5.5-5-2.7-5 2.7 1-5.5-4-4 5.6-.7z"/>',
  sparkle: '<path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18.5l-1.8-5.9L4.5 10.8 10.2 9z"/>',
};
function icon(name, cls = '') {
  const p = ICONS[name] || '';
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
}

/* ---------- الهيكل العام ---------- */
const BRAND = { name: 'سلسلة الفارس', tag: 'منصة التعليم والمتابعة' };

function navFor(role) {
  if (role === 'teacher') return [
    { href: '/t/students', label: 'الطلبة', icon: 'users' },
    { href: '/t/sessions', label: 'الحصص', icon: 'calendar' },
    { href: '/t/money', label: 'الفلوس', icon: 'bell' },
    { href: '/t/reports', label: 'التقارير', icon: 'chart' },
    { href: '/t/settings', label: 'إعدادات', icon: 'edit' },
  ];
  if (role === 'student') return [
    { href: '/s/lessons', label: 'حصصي', icon: 'book' },
    { href: '/s/homework', label: 'واجبي', icon: 'file' },
    { href: '/s/points', label: 'نقاطي', icon: 'chart' },
    { href: '/s/certificates', label: 'شهاداتي', icon: 'check' },
  ];
  return [
    { href: '/p', label: 'أولادي', icon: 'users' },
    { href: '/p/sessions', label: 'الحصص', icon: 'calendar' },
    { href: '/p/payments', label: 'الدفع', icon: 'bell' },
    { href: '/p/certificates', label: 'الشهادات', icon: 'check' },
  ];
}

function roleLabel(role) {
  return { teacher: 'المدرس', student: 'طالب', parent: 'ولي أمر' }[role] || '';
}

function logoMark() {
  return `<img class="mark-img" src="/icons/icon-96.png" alt="${BRAND.name}">`;
}

const CRUMB_LABELS = {
  '/t/students': 'الطلبة', '/t/sessions': 'الحصص', '/t/money': 'الفلوس', '/t/reports': 'التقارير', '/t/settings': 'إعدادات',
  '/t/attendance': 'الحضور والغياب', '/t/lessons': 'الدروس', '/t/homework': 'الواجب', '/t/exams': 'الامتحانات',
  '/t/questions': 'بنك الأسئلة', '/t/payments': 'الاشتراكات', '/t/classes': 'الفصول والمواد', '/t/leaderboard': 'المتصدرين',
  '/t/watch': 'متابعة المشاهدة', '/t/certificates': 'الشهادات', '/t/notifications': 'الإشعارات',
  '/s/lessons': 'حصصي', '/s/homework': 'واجبي', '/s/exams': 'امتحاناتي', '/s/points': 'نقاطي', '/s/grades': 'درجاتي',
  '/s/attendance': 'حضوري', '/s/certificates': 'شهاداتي',
  '/p/sessions': 'الحصص', '/p/payments': 'الدفع', '/p/certificates': 'الشهادات', '/p/grades': 'الدرجات',
  '/p/attendance': 'الحضور', '/p/notifications': 'الإشعارات',
};

function crumbBar(user, active) {
  if (!user || !active) return '';
  const home = user.role === 'teacher' ? '/t' : user.role === 'student' ? '/s' : '/p';
  if (active === home) return '';
  let key = '';
  for (const k of Object.keys(CRUMB_LABELS)) {
    if ((active === k || active.startsWith(k + '/')) && k.length > key.length) key = k;
  }
  const label = CRUMB_LABELS[key];
  if (!label) return '';
  const homeLabel = user.role === 'teacher' ? 'لوحة المدرس' : 'الرئيسية';
  return `<div class="crumbs"><a href="${home}">${icon('arrow')}<span>${esc(homeLabel)}</span></a>`
    + `<span class="crumb-sep">‹</span>`
    + (active === key ? `<b>${esc(label)}</b>` : `<a href="${key}">${esc(label)}</a>`)
    + `</div>`;
}

function layout({ user, active = '', title, body, unread = 0, bodyClass = '', showNav = true, flash = null }) {
  const nav = user ? navFor(user.role) : [];
  const isActive = (href) => active === href || (href !== '/t' && href !== '/s' && href !== '/p' && active.startsWith(href));
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#3B0F3F">
<meta name="description" content="منصة سلسلة الفارس — دروس، امتحانات، حضور ومتابعة أولياء الأمور.">
<title>${esc(title || BRAND.name)} · ${BRAND.name}</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="32x32" href="/icons/icon-32.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="سلسلة الفارس">
<link rel="stylesheet" href="/style.css?v=20261223b">
</head>
<body class="${bodyClass}">
${user ? `<header class="appbar">
  <a class="brand" href="${user.role === 'teacher' ? '/t' : user.role === 'student' ? '/s' : '/p'}">
    ${logoMark('sm')}
    <span class="brand-text"><strong>${BRAND.name}</strong><small>${roleLabel(user.role)}</small></span>
  </a>
  <div class="appbar-actions">
    ${user.role === 'parent' ? `<a class="icon-btn" href="/p/notifications" aria-label="الإشعارات">${icon('bell')}${unread > 0 ? `<span class="dot-count">${unread}</span>` : ''}</a>` : ''}
    <form method="post" action="/logout" class="inline-form"><button class="icon-btn" type="submit" aria-label="خروج">${icon('logout')}</button></form>
  </div>
</header>` : ''}
<main class="app-main ${bodyClass}" style="padding-bottom:104px">
${crumbBar(user, active)}
${flash ? `<div class="flash flash-${flash.type || 'ok'}">${icon(flash.type === 'err' ? 'alert' : 'check')}<span>${esc(flash.text)}</span></div>` : ''}
${body}
</main>
${user && showNav ? `<nav class="tabbar" aria-label="التنقل">
  ${nav.map((n) => `<a class="tab ${isActive(n.href) ? 'is-active' : ''}" href="${n.href}">
      ${icon(n.icon)}<span>${n.label}</span>
      ${n.href === '/p/notifications' && unread > 0 ? `<i class="tab-badge">${unread}</i>` : ''}
    </a>`).join('')}
</nav>` : ''}
<div id="toast-host" class="toast-host" aria-live="polite"></div>
<script src="/app.js?v=20261222b" defer></script>
<script>
(function(){
  var V = '20261223a';
  var KEY = 'alfaris_healed';
  var changed = false;
  function done() {
    try { if (changed && localStorage.getItem(KEY) !== V) { localStorage.setItem(KEY, V); location.reload(); } } catch (e) {}
  }
  try {
    var jobs = [];
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) {
        return Promise.all(rs.map(function (r) {
          var u = (r.active && r.active.scriptURL) || (r.waiting && r.waiting.scriptURL) || (r.installing && r.installing.scriptURL) || '';
          if (u.indexOf('/sw4.js') === -1) { changed = true; return r.unregister(); }
        }));
      }).catch(function () {}));
    }
    if (window.caches && caches.keys) {
      jobs.push(caches.keys().then(function (ks) {
        return Promise.all(ks.map(function (k) { if (k !== 'alfaris-v4') { changed = true; return caches.delete(k); } }));
      }).catch(function () {}));
    }
    Promise.all(jobs).then(function () {
      if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw4.js').catch(function () {});
      done();
    }).catch(done);
  } catch (e) {
    try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw4.js').catch(function () {}); } catch (e2) {}
  }
})();
</script>
</body>
</html>`;
}

/* ---------- مكوّنات ---------- */
function statTile({ label, value, hint, icon: ic, tone = '' }) {
  return `<div class="stat ${tone ? 'stat-' + tone : ''}">
    ${ic ? `<span class="stat-ic">${icon(ic)}</span>` : ''}
    <span class="stat-value">${value}</span>
    <span class="stat-label">${label}</span>
    ${hint ? `<span class="stat-hint">${hint}</span>` : ''}
  </div>`;
}

function statusChip(status) {
  const map = {
    present: { t: 'حاضر', c: 'ok' },
    absent: { t: 'غايب', c: 'bad' },
    late: { t: 'متأخر', c: 'warn' },
    excused: { t: 'بعذر', c: 'muted' },
  };
  const s = map[status] || { t: status, c: 'muted' };
  return `<span class="chip chip-${s.c}">${s.t}</span>`;
}

function avatar(name, tone = '') {
  const ch = (name || '؟').trim().charAt(0);
  return `<span class="avatar ${tone}">${esc(ch)}</span>`;
}

function emptyState(text, sub) {
  return `<div class="empty"><span class="empty-ic">${icon('sparkle')}</span><p>${esc(text)}</p>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
}

function sectionHead(title, action = '') {
  return `<div class="section-head"><h2>${esc(title)}</h2>${action}</div>`;
}

function scoreRing(score, total) {
  const p = total ? Math.max(0, Math.min(1, score / total)) : 0;
  const deg = Math.round(p * 360);
  const tone = p >= 0.85 ? 'great' : p >= 0.6 ? 'good' : 'low';
  return `<span class="ring ring-${tone}" style="--deg:${deg}deg"><span>${fmtNum(score)}<i>/${fmtNum(total)}</i></span></span>`;
}
function fmtNum(n) {
  if (n == null || n === '') return '—';
  return Number.isInteger(Number(n)) ? String(Number(n)) : String(Math.round(Number(n) * 10) / 10);
}


// كلمات السر والجلسات
const enc = new TextEncoder();

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

export function randomHex(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return toHex(a);
}

const ITER = 25000;

export async function hashPassword(password, salt = randomHex(16)) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromHex(salt), iterations: ITER, hash: 'SHA-256' }, key, 256);
  return { hash: toHex(bits), salt };
}

export async function verifyPassword(password, knownHash, salt) {
  if (!knownHash || !salt) return false;
  const { hash } = await hashPassword(password, salt);
  if (hash.length !== knownHash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ knownHash.charCodeAt(i);
  return diff === 0;
}



const DEMO_USERS = [
  { role: 'المدرس (أدمن)', name: 'فارس محمد المزين', email: 'fares@alfaris.demo', initial: 'ف', tone: 'avatar-plum' },
  { role: 'طالب', name: 'مريم سيد', email: 'mariam.sayed@example.com', initial: 'م', tone: '' },
  { role: 'ولي أمر', name: 'إبراهيم حسن', email: 'ibrahim.hassan@example.com', initial: 'إ', tone: '' },
];

function loginPage({ error = '', email = '' } = {}) {
  const body = `
  <div class="login-wrap">
    <div class="login-brand">
      <img class="brand-lockup" src="/icons/brand-lockup-t.png" alt="سلسلة الفارس في التاريخ والدراسات الاجتماعية — أ / فارس المزين">
      <p>دروس · امتحانات · حضور · متابعة ولي الأمر</p>
    </div>
    <div class="login-card">
      <h2>تسجيل الدخول</h2>
      ${error ? `<div class="flash flash-err">${icon('alert')}<span>${esc(error)}</span></div>` : ''}
      <form method="post" action="/login">
        <div class="field">
          <label for="email">البريد الإلكتروني أو رقم الموبايل</label>
          <input class="input" id="email" name="email" type="text" inputmode="email" autocomplete="username"
                 value="${esc(email)}" placeholder="name@example.com أو 01xxxxxxxxx" required>
        </div>
        <div class="field">
          <label for="password">كلمة المرور</label>
          <input class="input" id="password" name="password" type="password" autocomplete="current-password"
                 placeholder="••••••••" required>
        </div>
        <button class="btn btn-primary btn-block" type="submit">دخول</button>
      </form>
      <a class="btn btn-outline btn-block mt-12" href="/activate">أول مرة؟ دخول بكود التفعيل</a>
      <p class="tiny muted mt-12 center">الطالب وولي الأمر بيدخلوا بكود التفعيل أول مرة، وبعدها بكلمة السر اللي حددوها.</p>
    </div>
    <p class="login-foot">سلسلة الفارس — منصة تعليمية لمستر فارس</p>
  </div>`;
  return layout({ user: null, title: 'تسجيل الدخول', body, bodyClass: 'login-body', showNav: false });
}




const back = (href, label) => `<a class="btn btn-outline btn-sm" href="${href}">${icon('arrow')}${esc(label)}</a>`;

function tHead(title, sub, action = '') {
  return `<div class="page-head">
    <div><div class="eyebrow">${esc(sub || '')}</div><h1>${esc(title)}</h1></div>
    ${action}
  </div>`;
}

/** شريط تبديل الصف — الهيكل بيستحمل أي عدد من الصفوف */
function classBar(classes, currentId) {
  if (!classes || !classes.length) return '';
  return `<div class="classbar" role="tablist" aria-label="الفصول">
    ${classes.map((c) => `<a class="classpill ${Number(c.id) === Number(currentId) ? 'is-on' : ''}" href="?class=${c.id}">
      ${esc(c.name)}</a>`).join('')}
    <a class="classpill classpill-add" href="/t/classes">${icon('plus')} صف/مادة</a>
  </div>`;
}

function subjectChip(name) {
  return name ? `<span class="chip chip-gold">${esc(name)}</span>` : '';
}

/* ==================== الرئيسية ==================== */
function teacherHomeView({ ctx, classes, cls, stats, nextSession, watchList, activity }) {
  const hero = nextSession ? `
    <section class="hero">
      <div class="hero-eyebrow">${icon('calendar')} الحصة القادمة${cls ? ' · ' + esc(cls.name) : ''}</div>
      <h2>${esc(nextSession.title)}</h2>
      <p>${fmtDate(nextSession.session_date, { weekday: true })} · ${esc(nextSession.start_time || '')} · ${nextSession.total} طالب${nextSession.subject_name ? ' · ' + esc(nextSession.subject_name) : ''}</p>
      <div class="hero-actions">
        <a class="btn btn-primary" href="/t/attendance/${nextSession.id}">${icon('clipboard')} سجّل الحضور</a>
        <a class="btn btn-ghost" href="/t/lessons/new">${icon('plus')} درس جديد</a>
      </div>
    </section>` : `
    <section class="hero">
      <div class="hero-eyebrow">${icon('sparkle')} جاهز للشغل</div>
      <h2>ابدأ بحصة جديدة</h2>
      <p>مفيش حصص مسجلة في الصف ده لسه. اعمل حصة الأول عشان تسجل الحضور.</p>
      <div class="hero-actions"><a class="btn btn-primary" href="/t/attendance">${icon('plus')} حصة جديدة</a></div>
    </section>`;

  const body = `
  ${tHead('أهلاً مستر فارس', fmtDate(new Date(), { weekday: true, year: true }))}
  ${classBar(classes, cls && cls.id)}
  ${hero}

  ${sectionHead('الأقسام')}
  ${bigCard({ href: '/t/students', title: 'الطلبة', desc: 'كل طلبتك بالصف، وإضافة طالب جديد', icon: 'users' })}
  ${bigCard({ href: '/t/sessions', title: 'الحصص', desc: 'الحضور والغياب والدروس والواجب والامتحانات', icon: 'clipboard' })}
  ${bigCard({ href: '/t/money', title: 'الفلوس', desc: 'مين دفع الشهر ومين متأخر، ومصاريف الفصول', icon: 'bell' })}
  ${bigCard({ href: '/t/reports', title: 'التقارير', desc: 'المتصدرين، متابعة المشاهدة، الشهادات', icon: 'chart' })}
  ${bigCard({ href: '/t/settings', title: 'إعدادات', desc: 'الفصول والمواد وإضافة الطلبة', icon: 'edit' })}

  <div class="stat-grid mt-16">
    ${statTile({ label: 'الطلبة', value: stats.students, icon: 'users' })}
    ${statTile({ label: 'نسبة الحضور', value: pct(stats.attendanceRate), icon: 'clipboard', tone: 'gold' })}
    ${statTile({ label: 'متوسط الدرجات', value: `${fmtNum(stats.avgScore)}<span class="tiny muted"> / ${fmtNum(stats.avgTotal)}</span>`, icon: 'chart' })}
    ${statTile({ label: 'إشعارات اتبعتت', value: stats.notifSent, icon: 'bell' })}
  </div>

  ${sectionHead('محتاج متابعة', '<a href="/t/students">كل الطلبة</a>')}
  ${watchList.length ? watchList.map((w) => `
    <a class="row" href="/t/students/${w.id}">
      ${avatar(w.name)}
      <div class="row-main">
        <div class="row-title">${esc(w.name)}</div>
        <div class="row-sub">${esc(w.reason)}</div>
      </div>
      <span class="chip ${w.tone}">${esc(w.tag)}</span>
    </a>`).join('') : `<div class="card center muted small">كل الطلبة منتظمين 👌</div>`}

  `;
  return layout({ user: ctx.user, active: '/t', title: 'الرئيسية', body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الصفوف والمواد ==================== */
function classesPageView({ ctx, classes, allSubjects, unassigned, cls }) {
  const body = `
  ${tHead('الفصول والمواد', `${plural(classes.length, ['صف واحد','صفان','صفوف','صف'])} · ${plural(allSubjects.length, ['مادة واحدة','مادتان','مواد','مادة'])}`, back('/t', 'الرئيسية'))}
  <p class="small muted mb-12" style="margin-top:-8px">الهيكل بيستحمل أي عدد من الفصول والمواد. ضيف فصل أو مادة من هنا من غير أي كود.</p>

  ${classes.map((c) => `
    <div class="card mb-12">
      <div class="between">
        <div>
          <div class="row-title">${esc(c.name)} ${Number(c.id) === Number(cls && cls.id) ? '<span class="chip chip-ok">الحالي</span>' : ''}</div>
          <div class="row-sub">${esc(c.stage || '')} · ${esc(c.level || '')} · ${c.students} طالب · ${c.lessons} درس · ${c.sessions} حصة</div>
        </div>
        <a class="btn btn-outline btn-sm" href="/t/class/${c.id}">فتح</a>
      </div>
      <div class="flex wrap mt-12">
        ${c.subjects.length ? c.subjects.map((s) => `<span class="chip chip-gold">${esc(s.name)}</span>`).join('') : '<span class="tiny muted">مفيش مواد للصف ده</span>'}
      </div>
      <form method="post" action="/t/classes/${c.id}/subjects" class="flex mt-12" style="gap:8px">
        <select class="input" name="subject_id" style="flex:1;min-height:38px">
          <option value="">مادة موجودة…</option>
          ${allSubjects.filter((s) => !c.subjects.some((x) => x.id === s.id)).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
        </select>
        <button class="btn btn-soft btn-sm" type="submit">أضف للصف</button>
      </form>
    </div>`).join('')}

  ${sectionHead('فصل جديد')}
  <form class="form-card" method="post" action="/t/classes">
    <div class="field">
      <label for="cname">اسم الصف / المجموعة</label>
      <input class="input" id="cname" name="name" placeholder="مثال: الثالث الثانوي — مجموعة ب" required>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="stage">المرحلة</label>
        <select id="stage" name="stage">
          <option>ابتدائي</option><option selected>إعدادي</option><option>ثانوي</option>
        </select>
      </div>
      <div class="field">
        <label for="level">الصف الدراسي</label>
        <input class="input" id="level" name="level" placeholder="مثال: الثالث الثانوي">
      </div>
    </div>
    <div class="field">
      <label for="subjects">المواد</label>
      <div class="flex wrap" style="gap:10px">
        ${allSubjects.map((s) => `<label class="flex tiny" style="gap:5px"><input type="checkbox" name="subjects" value="${s.id}"> ${esc(s.name)}</label>`).join('')}
      </div>
    </div>
    <button class="btn btn-primary btn-block" type="submit">${icon('plus')} إنشاء الصف</button>
  </form>

  ${sectionHead('مادة جديدة')}
  <form class="form-card" method="post" action="/t/subjects">
    <div class="field">
      <label for="sname">اسم المادة</label>
      <input class="input" id="sname" name="name" placeholder="مثال: علوم" required>
      <span class="hint">المادة بتتضاف لكل الصفوف وتقدر تضيفها لصف معين من كارت الصف.</span>
    </div>
    <button class="btn btn-outline btn-block" type="submit">إضافة المادة</button>
  </form>`;
  return layout({ user: ctx.user, active: '/t/classes', title: 'الفصول', body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الطلبة ==================== */
function studentsPageView({ ctx, classes, cls, students, q: search }) {
  const body = `
  ${tHead('الطلبة', `${plural(students.length, ['طالب واحد','طالبان','طلاب','طالب'])} · ${cls ? cls.name : ''}`, `<a class="btn btn-primary btn-sm" href="/t/students/new">${icon('plus')} طالب</a>`)}
  ${classBar(classes, cls && cls.id)}
  <form method="get" action="/t/students" class="mb-12">
    <div class="field" style="margin:0">
      <input class="input" name="q" value="${esc(search)}" placeholder="دوّر باسم الطالب أو الكود">
    </div>
  </form>
  ${students.length ? students.map((s) => `
    <a class="row" href="/t/students/${s.id}">
      ${avatar(s.name, s.parent_id ? 'avatar-plum' : '')}
      <div class="row-main">
        <div class="row-title">${esc(s.name)} <span class="tiny muted mono">${esc(s.code)}</span></div>
        <div class="row-sub">${s.parent_name ? `ولي الأمر: ${esc(s.parent_name)}` : 'مفيش ولي أمر مربوط'}</div>
      </div>
      <div class="center" style="min-width:56px">
        <div class="small" style="font-weight:800;color:${s.att_pct >= 80 ? 'var(--ok)' : 'var(--bad)'}">${pct(s.att_pct)}</div>
        <div class="tiny muted">حضور</div>
      </div>
    </a>`).join('') : emptyState('مفيش طلبة مطابقين للبحث', 'جرّب اسم تاني أو ضيف طالب جديد')}
  `;
  return layout({ user: ctx.user, active: '/t/students', title: 'الطلبة', body, unread: ctx.unread, flash: ctx.flash });
}

function studentFormPageView({ ctx, student, parents, classes, cls, error }) {
  const isNew = !student;
  const body = `
  ${tHead(isNew ? 'طالب جديد' : 'تعديل بيانات الطالب', isNew ? (cls ? cls.name : '') : (student.code || ''), back('/t/students', 'رجوع'))}
  ${error ? `<div class="flash flash-err">${icon('alert')}<span>${esc(error)}</span></div>` : ''}
  <form class="form-card" method="post" action="${isNew ? '/t/students' : `/t/students/${student.id}`}">
    <div class="field">
      <label for="name">اسم الطالب</label>
      <input class="input" id="name" name="name" value="${esc(student ? student.name : '')}" placeholder="مثال: أحمد محمود" required>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="phone">رقم الموبايل</label>
        <input class="input" id="phone" name="phone" value="${esc(student ? student.phone || '' : '')}" placeholder="01xxxxxxxxx" inputmode="tel">
      </div>
      <div class="field">
        <label for="code">كود الطالب</label>
        <input class="input" id="code" name="code" value="${esc(student ? student.code : '')}" placeholder="FAR-1006">
      </div>
    </div>
    <div class="field">
      <label for="email">بريد الطالب (للدخول)</label>
      <input class="input" id="email" name="email" type="email" value="${esc(student ? student.email || '' : '')}" placeholder="student@example.com">
      <span class="hint">${isNew ? 'لو سِبته فاضي هنعمل بريد تلقائي من الكود' : 'ده اللي الطالب بيدخل بيه'}</span>
    </div>
    ${isNew && classes.length > 1 ? `
    <div class="field">
      <label for="class_id">الصف</label>
      <select id="class_id" name="class_id">
        ${classes.map((c) => `<option value="${c.id}" ${cls && c.id === cls.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
      </select>
    </div>` : ''}

    <div class="field">
      <label for="parent_id">ولي الأمر</label>
      <select id="parent_id" name="parent_id" data-parent-select>
        <option value="">بدون ولي أمر</option>
        ${parents.map((p) => `<option value="${p.id}" ${student && Number(student.parent_id) === Number(p.id) ? 'selected' : ''}>${esc(p.name)} — ${esc(p.email || p.phone || '')}</option>`).join('')}
        <option value="new">➕ ولي أمر جديد</option>
      </select>
      <span class="hint">لما تربط ولي أمر، بيوصله إشعار الغياب والدرجات على طول.</span>
    </div>

    <div class="card card-tight" data-parent-new hidden style="background:#FFFDF6;margin-bottom:13px">
      <div class="small" style="font-weight:700;margin-bottom:10px">بيانات ولي الأمر الجديد</div>
      <div class="field">
        <label for="parent_name">اسم ولي الأمر</label>
        <input class="input" id="parent_name" name="parent_name" placeholder="مثال: إبراهيم حسن">
      </div>
      <div class="field-row">
        <div class="field">
          <label for="parent_email">البريد</label>
          <input class="input" id="parent_email" name="parent_email" type="email" placeholder="parent@example.com">
        </div>
        <div class="field">
          <label for="parent_phone">الموبايل</label>
          <input class="input" id="parent_phone" name="parent_phone" inputmode="tel" placeholder="01xxxxxxxxx">
        </div>
      </div>
    </div>

    <div class="form-actions">
      <a class="btn btn-outline" href="/t/students">إلغاء</a>
      <button class="btn btn-primary" type="submit">${isNew ? 'إضافة الطالب' : 'حفظ التعديلات'}</button>
    </div>
  </form>`;
  return layout({ user: ctx.user, active: '/t/students', title: 'طالب', body, unread: ctx.unread, flash: ctx.flash });
}

function studentDetailBodyView({ ctx, student, attendance, grades, stats }) {
  return `
  ${tHead(student.name, `${student.code} · ${student.class_name}`, back('/t/students', 'الطلبة'))}

  <div class="hero-mini">
    ${avatar(student.name, 'avatar-lg')}
    <div style="flex:1">
      <strong>${esc(student.name)}</strong>
      <small>${esc(student.phone || 'مفيش رقم')} · ${esc(student.email || '')}</small>
    </div>
    <a class="btn btn-ghost btn-sm" href="/t/students/${student.id}/login">${icon('user')} بيانات الدخول</a>
    <a class="btn btn-ghost btn-sm" href="/t/students/${student.id}/edit">${icon('edit')} تعديل</a>
    <form method="post" action="/t/students/${student.id}/certificate" class="inline-form"><button class="btn btn-soft btn-sm" type="submit">${icon('file')} شهادة</button></form>
  </div>

  <div class="stat-grid mt-16">
    ${statTile({ label: 'نسبة الحضور', value: pct(stats.attPct), icon: 'clipboard' })}
    ${statTile({ label: 'الغياب', value: stats.absentCount, icon: 'alert', tone: stats.absentCount ? 'bad' : '' })}
    ${statTile({ label: 'متوسط الدرجات', value: `${fmtNum(stats.avg)}<span class="tiny muted"> / ${fmtNum(stats.avgTotal)}</span>`, icon: 'chart' })}
    ${statTile({ label: 'حصص مسجلة', value: stats.sessionsCount, icon: 'calendar' })}
  </div>

  ${sectionHead('ولي الأمر')}
  <div class="card">
    ${student.parent_id ? `
      <div class="flex">
        ${avatar(student.parent_name, 'avatar-plum')}
        <div class="row-main">
          <div class="row-title">${esc(student.parent_name)}</div>
          <div class="row-sub">${esc(student.parent_email || '')} · ${esc(student.parent_phone || '')}</div>
        </div>
        <span class="chip chip-ok">${icon('check')} مربوط</span>
      </div>
      <div class="mt-12 tiny muted">بيوصل لولي الأمر إشعار فور تسجيل غياب أو رصد درجات.</div>
    ` : `
      <div class="flex">
        <span class="notif-ic bad">${icon('alert')}</span>
        <div class="row-main">
          <div class="row-title">مفيش ولي أمر مربوط</div>
          <div class="row-sub">اربط ولي أمر عشان يتابع الحضور والنتائج.</div>
        </div>
      </div>
      <a class="btn btn-primary btn-block mt-12" href="/t/students/${student.id}/edit">${icon('users')} اربط ولي أمر</a>
    `}
  </div>

  ${sectionHead('الحضور')}
  <div class="card">
    ${attendance.length ? attendance.map((a) => `
      <div class="between" style="padding:8px 0;border-bottom:1px dashed var(--line)">
        <div>
          <div class="small" style="font-weight:600">${esc(a.title)}</div>
          <div class="tiny muted">${fmtDate(a.session_date)}</div>
        </div>
        ${statusChip(a.status)}
      </div>`).join('') : `<div class="muted small center">مفيش حضور مسجل</div>`}
  </div>

  ${sectionHead('الدرجات')}
  <div class="card">
    ${grades.length ? grades.map((g) => `
      <div class="between" style="padding:8px 0;border-bottom:1px dashed var(--line)">
        <div>
          <div class="small" style="font-weight:600">${esc(g.exam_title)}</div>
          <div class="tiny muted">${fmtDate(g.exam_date)}</div>
        </div>
        ${scoreRing(g.score, g.total_marks)}
      </div>`).join('') : `<div class="muted small center">مفيش درجات لسه</div>`}
  </div>`;
}

function studentDetailPageView({ ctx, student, attendance, grades, stats }) {
  return layout({ user: ctx.user, active: '/t/students', title: student.name, body: studentDetailBody({ ctx, student, attendance, grades, stats }), unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الدروس ==================== */
function lessonsPageView({ ctx, classes, cls, lessons, subjects }) {
  const body = `
  ${tHead('الدروس', `${plural(lessons.length, ['درس واحد','درسان','دروس','درس'])} · ${cls ? cls.name : ''}`, `<a class="btn btn-primary btn-sm" href="/t/lessons/new">${icon('plus')} درس</a>`)}
  ${classBar(classes, cls && cls.id)}
  ${subjects.length ? `<div class="flex wrap mb-12">${subjects.map((s) => `<span class="chip chip-muted">${esc(s.name)} · ${lessons.filter((l) => l.subject_id === s.id).length}</span>`).join('')}</div>` : ''}
  ${lessons.length ? lessons.map((l) => `
    <a class="card card-link lesson-card mb-12" href="/t/lessons/${l.id}">
      <div class="lesson-thumb">
        ${l.poster_url ? `<img src="${esc(l.poster_url)}" alt="">` : ''}
        <div class="play"><span>${icon('video')}</span></div>
      </div>
      <div class="lesson-body">
        <h3>${esc(l.title)}</h3>
        <div class="lesson-meta">
          ${subjectChip(l.subject_name)}
          <span>${icon('clock')} ${esc(l.duration_label || '—')}</span>
          <span>${icon('file')} ${l.attachments} مرفق</span>
          <span class="badge-soft">درس ${l.order_index}</span>
        </div>
      </div>
    </a>`).join('') : emptyState('مفيش دروس في الصف ده لسه', 'ابدأ بأول درس في المنهج')}`;
  return layout({ user: ctx.user, active: '/t/lessons', title: 'الدروس', body, unread: ctx.unread, flash: ctx.flash });
}

function lessonFormPageView({ ctx, lesson, subjects, cls, error }) {
  const isNew = !lesson;
  const body = `
  ${tHead(isNew ? 'درس جديد' : 'تعديل الدرس', isNew ? (cls ? cls.name : '') : '', back('/t/lessons', 'رجوع'))}
  ${error ? `<div class="flash flash-err">${icon('alert')}<span>${esc(error)}</span></div>` : ''}
  <form class="form-card" method="post" action="${isNew ? '/t/lessons' : `/t/lessons/${lesson.id}`}" enctype="multipart/form-data">
    <div class="field">
      <label for="title">عنوان الدرس</label>
      <input class="input" id="title" name="title" value="${esc(lesson ? lesson.title : '')}" placeholder="مثال: الثورة العرابية — من المظاهرات لمواجهة الخديو" required>
    </div>
    <div class="field">
      <label for="subject_id">المادة</label>
      <select id="subject_id" name="subject_id">
        ${subjects.map((s) => `<option value="${s.id}" ${lesson && lesson.subject_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select>
    </div>
    <div class="field">
      <label for="description">وصف الدرس</label>
      <textarea id="description" name="description" placeholder="اكتب للطلبة ايه اللي هيتشرح وإيه المطلوب منهم">${esc(lesson ? lesson.description || '' : '')}</textarea>
    </div>
    <div class="field">
      <label for="video_url">رابط الفيديو</label>
      <input class="input" id="video_url" name="video_url" dir="ltr" value="${esc(lesson ? lesson.video_url || '' : '')}" placeholder="/media/lesson-1.mp4 أو رابط يوتيوب">
      <span class="hint">ممكن ترفع فيديو على المنصة (mp4) أو تحط رابط خارجي.</span>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="duration_label">المدة</label>
        <input class="input" id="duration_label" name="duration_label" value="${esc(lesson ? lesson.duration_label || '' : '')}" placeholder="مثال: ١٨ دقيقة">
      </div>
      <div class="field">
        <label for="order_index">ترتيب الدرس</label>
        <input class="input" id="order_index" name="order_index" type="number" min="1" value="${esc(lesson ? lesson.order_index : '')}" placeholder="4">
      </div>
    </div>
    <div class="field">
      <label>المرفقات</label>
      <label class="file-drop" for="files">
        <strong>${icon('file')} اضغط لاختيار ملفات</strong>
        ملخص PDF، ورقة أسئلة، صور… (أقصى 10 ميجا للملف)
      </label>
      <input id="files" name="files" type="file" multiple hidden data-file-input>
      <div class="tiny muted mt-8" data-file-list>مفيش ملفات مختارة</div>
    </div>
    <div class="form-actions">
      <a class="btn btn-outline" href="/t/lessons">إلغاء</a>
      <button class="btn btn-primary" type="submit">${isNew ? 'نشر الدرس' : 'حفظ'}</button>
    </div>
  </form>`;
  return layout({ user: ctx.user, active: '/t/lessons', title: 'درس', body, unread: ctx.unread, flash: ctx.flash });
}

function lessonDetailPageView({ ctx, lesson, attachments, watch = [] }) {
  const body = `
  ${tHead(lesson.title, `درس ${lesson.order_index}${lesson.subject_name ? ' · ' + lesson.subject_name : ''}`, back('/t/lessons', 'الدروس'))}
  <div class="video-wrap mb-12">
    <video class="player" controls poster="${esc(lesson.poster_url || '')}" preload="metadata">
      <source src="${esc(lesson.video_url || '')}" type="video/mp4">
    </video>
  </div>
  <div class="card">
    <div class="between mb-8">
      <span class="badge-soft">${icon('book')} ${esc(lesson.class_name || '')}${lesson.subject_name ? ' · ' + esc(lesson.subject_name) : ''}</span>
      <span class="tiny muted">${lesson.published_at ? 'نُشر ' + fmtDate(lesson.published_at) : 'مسودة'}</span>
    </div>
    <p class="small" style="color:var(--ink-soft);line-height:1.9">${esc(lesson.description || '')}</p>
    <div class="flex mt-12" style="gap:8px;flex-wrap:wrap">
      <a class="btn btn-outline btn-sm" href="/t/lessons/${lesson.id}/edit">${icon('edit')} تعديل الدرس</a>
      <a class="btn btn-soft btn-sm" href="/t/lessons/${lesson.id}/note">${icon('file')} مذكرة PDF باسم الطالب</a>
    </div>
  </div>

  ${sectionHead('المرفقات', `<span class="tiny muted">${attachments.length} ملف</span>`)}
  <div class="card">
    ${attachments.length ? attachments.map((f) => `
      <a class="between" href="/files/${esc(f.stored_name)}" style="padding:9px 0;border-bottom:1px dashed var(--line)">
        <div class="flex"><span class="notif-ic">${icon('file')}</span>
          <div><div class="small" style="font-weight:600">${esc(f.filename)}</div><div class="tiny muted">${Math.round((f.size || 0) / 1024)} كيلوبايت</div></div>
        </div>
        ${icon('download')}
      </a>`).join('') : `<div class="muted small center">مفيش مرفقات</div>`}

  ${(() => {
    if (!watch.length) return '';
    const opened = watch.filter((w) => w.first_at);
    const done = watch.filter((w) => w.completed_at);
    const notOpened = watch.filter((w) => !w.first_at);
    return `<div class="section-head"><h2>متابعة المشاهدة</h2><span class="tiny muted">${opened.length} فتحوا · ${done.length} خلّصوا · ${notOpened.length} ما فتحوش</span></div>
    <div class="card">
      ${watch.map((w, i) => `
        <div class="flex" style="align-items:center;padding:9px 0;${i ? 'border-top:1px dashed var(--line)' : ''}">
          <div class="row-main">
            <div class="row-title">${esc(w.name)}</div>
            <div class="row-sub">${w.first_at ? (w.last_at ? 'آخر مرة ' + esc(fmtDateTime(w.last_at)) : 'فتح الدرس') : 'ما فتحش الدرس'}</div>
          </div>
          <div style="min-width:96px;text-align:left">
            <div class="tiny" style="font-weight:700;color:var(--plum-900)">${Number(w.percent || 0)}%</div>
            <div class="tiny muted">${w.completed_at ? 'خلّص' : (w.first_at ? 'لسه' : '—')}</div>
          </div>
        </div>`).join('')}
    </div>`;
  })()}`;
  return layout({ user: ctx.user, active: '/t/lessons', title: lesson.title, body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الامتحانات ==================== */
function examsPageView({ ctx, classes, cls, exams }) {
  const body = `
  ${tHead('الامتحانات', `${plural(exams.length, ['امتحان واحد','امتحانان','امتحانات','امتحان'])} · ${cls ? cls.name : ''}`, `<a class="btn btn-primary btn-sm" href="/t/exams/new">${icon('plus')} امتحان</a>`)}
  ${classBar(classes, cls && cls.id)}
  ${exams.length ? exams.map((e) => `
    <a class="card card-link mb-12" href="/t/exams/${e.id}">
      <div class="between">
        <div>
          <div class="row-title">${esc(e.title)}</div>
          <div class="row-sub">${fmtDate(e.exam_date)} · من ${fmtNum(e.total_marks)}${e.subject_name ? ' · ' + esc(e.subject_name) : ''}</div>
        </div>
        ${icon('arrow')}
      </div>
      <div class="mt-12">
        <div class="between tiny muted mb-8"><span>${e.graded} من ${e.students} طالب اتسجلت درجاتهم</span><span>${Math.round((e.graded / Math.max(1, e.students)) * 100)}%</span></div>
        <div class="progress"><i style="width:${Math.round((e.graded / Math.max(1, e.students)) * 100)}%"></i></div>
      </div>
    </a>`).join('') : emptyState('مفيش امتحانات في الصف ده', 'اعمل امتحان وارصد الدرجات')}`;
  return layout({ user: ctx.user, active: '/t/exams', title: 'الامتحانات', body, unread: ctx.unread, flash: ctx.flash });
}

function examFormPageView({ ctx, lessons, subjects, cls, error }) {
  const body = `
  ${tHead('امتحان جديد', cls ? cls.name : 'اربط الامتحان بدرس وحدد الدرجة', back('/t/exams', 'رجوع'))}
  ${error ? `<div class="flash flash-err">${icon('alert')}<span>${esc(error)}</span></div>` : ''}
  <form class="form-card" method="post" action="/t/exams">
    <div class="field">
      <label for="title">عنوان الامتحان</label>
      <input class="input" id="title" name="title" placeholder="مثال: امتحان الوحدة الأولى" required>
    </div>
    <div class="field">
      <label for="subject_id">المادة</label>
      <select id="subject_id" name="subject_id">
        ${subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
      </select>
    </div>
    <div class="field">
      <label for="lesson_id">الدرس</label>
      <select id="lesson_id" name="lesson_id">
        <option value="">امتحان على المنهج كله</option>
        ${lessons.map((l) => `<option value="${l.id}">${esc(l.title)}</option>`).join('')}
      </select>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="total_marks">الدرجة النهائية</label>
        <input class="input" id="total_marks" name="total_marks" type="number" step="0.5" min="1" value="20" required>
      </div>
      <div class="field">
        <label for="exam_date">التاريخ</label>
        <input class="input" id="exam_date" name="exam_date" type="date" value="${new Date().toISOString().slice(0, 10)}">
      </div>
    </div>
    <div class="form-actions">
      <a class="btn btn-outline" href="/t/exams">إلغاء</a>
      <button class="btn btn-primary" type="submit">إنشاء الامتحان</button>
    </div>
  </form>`;
  return layout({ user: ctx.user, active: '/t/exams', title: 'امتحان', body, unread: ctx.unread, flash: ctx.flash });
}

function examDetailPageView({ ctx, exam, rows, attempts = [], qcount = 0 }) {
  const body = `
  ${tHead(exam.title, `${fmtDate(exam.exam_date)} · من ${fmtNum(exam.total_marks)}${exam.subject_name ? ' · ' + exam.subject_name : ''}`, back('/t/exams', 'الامتحانات'))}
  <a class="btn btn-primary btn-block mb-12" href="/t/exams/${exam.id}/questions">${icon('clipboard')} أسئلة الامتحان (${qcount}) — اختار من البنك</a>
  ${attempts.length ? `<div class="card mb-12">
    <div class="small" style="font-weight:700;margin-bottom:10px">نتائج الطلبة (تصحيح أوتوماتيك)</div>
    ${attempts.map((a) => `<div class="between" style="padding:8px 0;border-bottom:1px dashed var(--line)">
      <div class="small" style="font-weight:600">${esc(a.name)}</div>
      <div class="small" style="font-weight:800;color:var(--plum-900)">${fmtNum(a.score)} / ${fmtNum(a.total)}</div>
    </div>`).join('')}
  </div>` : ''}
  <form method="post" action="/t/exams/${exam.id}/grades">
    <div class="card mb-12">
      <div class="small" style="font-weight:700;margin-bottom:10px">رصد الدرجات</div>
      ${rows.map((r) => `
        <div class="between" style="padding:9px 0;border-bottom:1px dashed var(--line)">
          <div class="flex" style="flex:1;min-width:0">
            ${avatar(r.name)}
            <div class="row-main"><div class="small" style="font-weight:600">${esc(r.name)}</div>
            <div class="tiny muted mono">${esc(r.code)}</div></div>
          </div>
          <div class="flex" style="gap:8px;align-items:center">
            ${r.wa_sent_at ? `<span class="chip chip-ok">${icon('check')} اتبعت</span>` : (r.score != null && r.parent_phone ? (() => {
              const msg = `حضرتك، درجة ${r.name} في ${exam.title}: ${fmtNum(r.score)} من ${fmtNum(exam.total_marks)}. أ / فارس المزين`;
              return `<a class="btn btn-soft btn-sm" href="${waLink(r.parent_phone, msg)}" target="_blank" rel="noopener">${icon('bell')} واتساب</a><form method="post" action="/t/exams/${exam.id}/wa/${r.student_id}" class="inline-form"><button class="btn btn-outline btn-sm" type="submit">تم</button></form>`;
            })() : '')}
            <input class="input mono" style="width:78px;text-align:center" type="number" step="0.5" min="0" max="${exam.total_marks}"
                   name="score_${r.student_id}" value="${r.score == null ? '' : r.score}" placeholder="—">
          </div>
        </div>`).join('')}
      <label class="flex mt-12 tiny muted" style="gap:7px">
        <input type="checkbox" name="notify" value="1" checked> ابعت إشعار لولي الأمر بالدرجة
      </label>
    </div>
    <button class="btn btn-primary btn-block" type="submit">${icon('check')} حفظ الدرجات</button>
  </form>`;
  return layout({ user: ctx.user, active: '/t/exams', title: exam.title, body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الحضور ==================== */
function attendancePageView({ ctx, classes, cls, sessions, subjects, error }) {
  const body = `
  ${tHead('الحضور', `${plural(sessions.length, ['حصة واحدة','حصتان','حصص','حصة'])} · ${cls ? cls.name : ''}`, `<a class="btn btn-primary btn-sm" href="#new-session">${icon('plus')} حصة</a>`)}
  ${classBar(classes, cls && cls.id)}
  ${error ? `<div class="flash flash-err">${icon('alert')}<span>${esc(error)}</span></div>` : ''}
  ${sessions.length ? sessions.map((s) => `
    <a class="row" href="/t/attendance/${s.id}">
      <span class="avatar avatar-plum">${icon('calendar')}</span>
      <div class="row-main">
        <div class="row-title">${esc(s.title)}</div>
        <div class="row-sub">${fmtDate(s.session_date)} · ${esc(s.start_time || '')}${s.subject_name ? ' · ' + esc(s.subject_name) : ''}</div>
      </div>
      ${s.marked > 0
        ? `<span class="chip chip-ok">${s.present} حاضر</span>${s.absent ? `<span class="chip chip-bad">${s.absent} غايب</span>` : ''}`
        : `<span class="chip chip-warn">لسه مسجلش</span>`}
    </a>`).join('') : emptyState('مفيش حصص في الصف ده', 'اعمل أول حصة عشان تسجل الحضور')}

  <div id="new-session" class="mt-24">
    ${sectionHead('حصة جديدة')}
    <form class="form-card" method="post" action="/t/attendance">
      ${cls ? `<input type="hidden" name="class" value="${cls.id}">` : ''}
      <div class="field">
        <label for="title">عنوان الحصة</label>
        <input class="input" id="title" name="title" placeholder="مثال: حصة ٤ — معركة التل الكبير" required>
      </div>
      <div class="field">
        <label for="subject_id">المادة</label>
        <select id="subject_id" name="subject_id">
          ${subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
        </select>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="session_date">التاريخ</label>
          <input class="input" id="session_date" name="session_date" type="date" value="${new Date().toISOString().slice(0, 10)}" required>
        </div>
        <div class="field">
          <label for="start_time">الساعة</label>
          <input class="input" id="start_time" name="start_time" type="time" value="18:00">
        </div>
      </div>
      <div class="field">
        <label for="topic">الموضوع (اختياري)</label>
        <input class="input" id="topic" name="topic" placeholder="الوحدة الأولى">
      </div>
      <button class="btn btn-primary btn-block" type="submit">إنشاء الحصة</button>
    </form>
  </div>`;
  return layout({ user: ctx.user, active: '/t/attendance', title: 'الحضور', body, unread: ctx.unread, flash: ctx.flash });
}

function attendanceSessionPageView({ ctx, session, rows, saved }) {
  const counts = rows.reduce((a, r) => { const k = r.status || 'present'; a[k] = (a[k] || 0) + 1; return a; }, {});
  const body = `
  ${tHead(session.title, `${fmtDate(session.session_date, { weekday: true })} · ${esc(session.start_time || '')}${session.subject_name ? ' · ' + esc(session.subject_name) : ''}`, back('/t/attendance', 'الحضور'))}
  ${saved ? `<div class="flash flash-ok">${icon('check')}<span>${esc(saved)}</span></div>` : ''}
  <div class="flex wrap mb-12">
    <span class="chip chip-ok">${counts.present || 0} حاضر</span>
    <span class="chip chip-bad">${counts.absent || 0} غايب</span>
    <span class="chip chip-warn">${counts.late || 0} متأخر</span>
    <span class="chip chip-muted">${counts.excused || 0} بعذر</span>
    <span class="tiny muted">${rows.length} طالب</span>
  </div>
  <form method="post" action="/t/attendance/${session.id}">
    ${rows.map((r) => `
      <div class="att-row">
        <div class="att-top">
          ${avatar(r.name)}
          <div class="row-main">
            <div class="row-title">${esc(r.name)}</div>
            <div class="tiny muted mono">${esc(r.code)}${r.parent_name ? ` · ولي الأمر: ${esc(r.parent_name)}` : ' · مفيش ولي أمر'}</div>
          </div>
        </div>
        <div class="seg">
          <label><input type="radio" name="status_${r.student_id}" value="present" ${r.status === 'present' || !r.status ? 'checked' : ''}><span>حاضر</span></label>
          <label><input type="radio" name="status_${r.student_id}" value="absent" ${r.status === 'absent' ? 'checked' : ''}><span>غايب</span></label>
          <label><input type="radio" name="status_${r.student_id}" value="late" ${r.status === 'late' ? 'checked' : ''}><span>متأخر</span></label>
          <label><input type="radio" name="status_${r.student_id}" value="excused" ${r.status === 'excused' ? 'checked' : ''}><span>بعذر</span></label>
        </div>
        <input class="input att-note" name="note_${r.student_id}" value="${esc(r.note || '')}" placeholder="ملاحظة (اختياري)">
      </div>`).join('')}
    <button class="btn btn-primary btn-block mt-16" type="submit">${icon('check')} حفظ الحضور</button>
    <p class="tiny muted center mt-8">أي غياب بيوصل إشعار جوه حساب ولي الأمر على المنصة.</p>
  </form>

  ${(() => {
    const absent = rows.filter((r) => r.status === 'absent');
    if (!absent.length) return '';
    const pending = absent.filter((r) => !r.wa_sent_at);
    const firstPending = pending[0] || absent[0];
    return `<div class="mt-24">
      <div class="section-head"><h2>إشعارات الغياب بالصورة</h2><span class="tiny muted">${absent.length - pending.length} من ${absent.length} اتبعت</span></div>
      <p class="small muted mb-12" style="margin-top:-6px">دوس على الطالب — هتفتح صفحة كارت الغياب باسمه، منها تحفظ الصورة أو تبعت الصورة نفسها على واتساب ولي الأمر، وبعدها ارجع ودوس «تم».</p>
      ${pending.length ? `<a class="btn btn-primary btn-block mb-12" href="/t/card2/absence/${session.id}/${firstPending.student_id}">${icon('file')} ابعت صورة الغياب — ${esc(firstPending.name)} (${pending.length} متبقي)</a>` : ''}
      ${absent.map((r) => {
        return `<div class="row">
          ${avatar(r.name)}
          <div class="row-main">
            <div class="row-title">${esc(r.name)}</div>
            <div class="row-sub">${r.parent_name ? esc(r.parent_name) + ' · ' + esc(r.parent_phone || 'مفيش رقم') : 'مفيش ولي أمر مربوط'}</div>
          </div>
          <a class="btn btn-soft btn-sm" href="/t/card2/absence/${session.id}/${r.student_id}">${icon('file')} صورة الغياب</a>
          ${r.wa_sent_at ? `<span class="chip chip-ok">${icon('check')} اتبعت</span>` : `<form method="post" action="/t/attendance/${session.id}/wa/${r.student_id}" class="inline-form"><button class="btn btn-outline btn-sm" type="submit">تم</button></form>`}
        </div>`;
      }).join('')}
    </div>`;
  })()}`;
  return layout({ user: ctx.user, active: '/t/attendance', title: session.title, body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== صندوق الإيميلات ==================== */
function outboxPageView({ ctx, emails }) {
  const body = `
  ${tHead('الإيميلات المرسلة', 'صندوق تجريبي — الإيميلات بتتسجل محليًا', back('/t', 'الرئيسية'))}
  <div class="flash flash-ok" style="background:var(--info-bg);color:var(--plum-800);border-color:#E3DAE7">
    ${icon('mail')}<span>كل إشعار بيتسجل هنا بنفس النص اللي هيتبعت لولي الأمر. إرسال الإيميل الفعلي بيتوصل في تحديث جاي — دلوقتي الإشعار بيوصل جوه حساب ولي الأمر على المنصة.</span>
  </div>
  ${emails.length ? emails.map((e) => `
    <a class="card card-link mb-8" href="/t/outbox/${e.id}">
      <div class="between">
        <div class="row-main">
          <div class="row-title">${esc(e.subject)}</div>
          <div class="row-sub">إلى: ${esc(e.to_name || '')} &lt;${esc(e.to_address)}&gt;</div>
        </div>
        <span class="chip chip-ok">${icon('check')} اتبعت</span>
      </div>
      <div class="tiny muted mt-8">${fmtDateTime(e.created_at)}</div>
    </a>`).join('') : emptyState('مفيش إيميلات لسه', 'أول غياب هيتسجل هيبعت إيميل لولي الأمر')}`;
  return layout({ user: ctx.user, active: '/t/outbox', title: 'الإيميلات', body, unread: ctx.unread, flash: ctx.flash });
}

function emailDetailPageView({ ctx, email }) {
  const body = `
  ${tHead('إيميل مُرسل', fmtDateTime(email.created_at), back('/t/outbox', 'كل الإيميلات'))}
  <div class="card">
    <div class="kv"><span>إلى</span><span>${esc(email.to_name || '')} &lt;${esc(email.to_address)}&gt;</span></div>
    <div class="kv"><span>الموضوع</span><span>${esc(email.subject)}</span></div>
    <div class="kv"><span>الحالة</span><span class="chip chip-ok">${icon('check')} ${esc(email.status)}</span></div>
    <pre style="white-space:pre-wrap;font-family:inherit;font-size:13.5px;line-height:1.9;margin:14px 0 0;color:var(--ink-soft)">${esc(email.body)}</pre>
  </div>`;
  return layout({ user: ctx.user, active: '/t/outbox', title: 'إيميل', body, unread: ctx.unread, flash: ctx.flash });
}

function studentEditHeadView(student) {
  return `<div class="page-head">
    <div><div class="eyebrow">${esc(student.code)}</div><h1>تعديل بيانات ${esc(student.name)}</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/students/${student.id}">${icon('arrow')}رجوع</a>
  </div>`;
}




function sHead(title, sub, action = '') {
  return `<div class="page-head">
    <div><div class="eyebrow">${esc(sub || '')}</div><h1>${esc(title)}</h1></div>${action}
  </div>`;
}

function studentHomeView({ ctx, me, stats, nextLesson, grades, attendance, lessons, sub }) {
  const body = `
  ${sHead(`أهلاً ${me.name.split(' ')[0]}`, `${me.class_name} · ${me.code}`)}
  ${sub && sub.expired ? `<div class="flash flash-err">${icon('alert')}<span>اشتراكك منتهي — كلم أ / فارس المزين عشان تجدد، والدروس والامتحانات هتفتح تاني.</span></div>` : (sub && sub.days != null && sub.days <= 5 ? `<div class="flash flash-ok" style="background:#FFF7E6;color:#7A5A00;border-color:#F0D9A0">${icon('clock')}<span>اشتراكك باقي فيه ${sub.days} يوم.</span></div>` : '')}
  ${sectionHead('الأقسام')}
  ${bigCard({ href: '/s/lessons', title: 'حصصي', desc: 'كل الدروس المنزلة والملازم', icon: 'book' })}
  ${bigCard({ href: '/s/homework', title: 'واجبي', desc: 'الواجبات المطلوبة ورفع صور الحل', icon: 'file' })}
  ${bigCard({ href: '/s/exams', title: 'امتحاناتي', desc: 'امتحن أونلاين وشوف نتيجتك فورًا', icon: 'chart' })}
  ${bigCard({ href: '/s/points', title: 'نقاطي', desc: 'نقاطك وترتيبك في الفصل', icon: 'star' })}
  ${bigCard({ href: '/s/grades', title: 'درجاتي', desc: 'درجات كل امتحان ومتوسطك', icon: 'clipboard' })}
  ${bigCard({ href: '/s/attendance', title: 'حضوري', desc: 'حضورك وغيابك حصة بحصة', icon: 'check' })}
  ${bigCard({ href: '/s/certificates', title: 'شهاداتي', desc: 'شهادات الإتمام بكود تحقق', icon: 'target' })}

  ${nextLesson ? `
    <section class="hero">
      <div class="hero-eyebrow">${icon('video')} آخر درس نزل</div>
      <h2>${esc(nextLesson.title)}</h2>
      <p>${esc(nextLesson.duration_label || '')} · ${fmtDate(nextLesson.published_at || nextLesson.created_at)}</p>
      <div class="hero-actions">
        <a class="btn btn-primary" href="/s/lessons/${nextLesson.id}">${icon('video')} اتفرج على الدرس</a>
      </div>
    </section>` : ''}

  <div class="stat-grid mt-16">
    ${statTile({ label: 'نسبة حضوري', value: pct(stats.attPct), icon: 'clipboard', tone: 'gold' })}
    ${statTile({ label: 'متوسط درجاتي', value: `${fmtNum(stats.avg)}<span class="tiny muted"> / ${fmtNum(stats.avgTotal)}</span>`, icon: 'chart' })}
    ${statTile({ label: 'دروسي', value: stats.lessonsCount, icon: 'book' })}
    ${statTile({ label: 'مرات الغياب', value: stats.absentCount, icon: 'alert', tone: stats.absentCount ? 'bad' : '' })}
  </div>

  ${sectionHead('دروسي', '<a href="/s/lessons">كل الدروس</a>')}
  ${lessons.slice(0, 2).map((l) => `
    <a class="card card-link lesson-card mb-12" href="/s/lessons/${l.id}">
      <div class="lesson-thumb">${l.poster_url ? `<img src="${esc(l.poster_url)}" alt="">` : ''}<div class="play"><span>${icon('video')}</span></div></div>
      <div class="lesson-body">
        <h3>${esc(l.title)}</h3>
        <div class="lesson-meta"><span>${icon('clock')} ${esc(l.duration_label || '')}</span><span>${icon('file')} ${l.attachments} مرفق</span></div>
      </div>
    </a>`).join('')}

  ${sectionHead('آخر درجة', '<a href="/s/grades">درجاتي</a>')}
  ${grades.length ? grades.slice(0, 1).map((g) => `
    <div class="card">
      <div class="flex">
        ${scoreRing(g.score, g.total_marks)}
        <div class="row-main">
          <div class="row-title">${esc(g.exam_title)}</div>
          <div class="row-sub">${fmtDate(g.exam_date)}</div>
        </div>
      </div>
    </div>`).join('') : `<div class="card muted small center">مفيش درجات لسه</div>`}

  ${sectionHead('حضوري', '<a href="/s/attendance">التفاصيل</a>')}
  <div class="card">
    <div class="flex wrap">
      ${attendance.length ? attendance.slice(0, 6).map((a) => `
        <span class="chip ${a.status === 'present' ? 'chip-ok' : a.status === 'absent' ? 'chip-bad' : a.status === 'late' ? 'chip-warn' : 'chip-muted'}">
          ${fmtDate(a.session_date).replace(/ \d{4}$/, '')}
        </span>`).join('') : `<span class="muted small">مفيش حضور مسجل</span>`}
    </div>
  </div>`;
  return layout({ user: ctx.user, active: '/s', title: 'الرئيسية', body, unread: ctx.unread, flash: ctx.flash });
}

function studentLessonsPageView({ ctx, lessons }) {
  const body = `
  ${sHead('الدروس', `${plural(lessons.length, ['درس واحد متاح','درسان متاحان','دروس متاحة','درس متاح'])}`)}
  ${lessons.length ? lessons.map((l) => `
    <a class="card card-link lesson-card mb-12" href="/s/lessons/${l.id}">
      <div class="lesson-thumb">${l.poster_url ? `<img src="${esc(l.poster_url)}" alt="">` : ''}<div class="play"><span>${icon('video')}</span></div></div>
      <div class="lesson-body">
        <h3>${esc(l.title)}</h3>
        <div class="lesson-meta">
          ${l.subject_name ? `<span class="chip chip-gold">${esc(l.subject_name)}</span>` : ''}
          <span class="badge-soft">درس ${l.order_index}</span>
          <span>${icon('clock')} ${esc(l.duration_label || '')}</span>
          <span>${icon('file')} ${l.attachments} مرفق</span>
        </div>
      </div>
    </a>`).join('') : emptyState('مفيش دروس لسه', 'المدرس هينشر الدروس قريب')}`;
  return layout({ user: ctx.user, active: '/s/lessons', title: 'الدروس', body, unread: ctx.unread, flash: ctx.flash });
}

function studentLessonPageView({ ctx, lesson, attachments }) {
  const body = `
  <a class="btn btn-outline btn-sm mb-12" href="/s/lessons">${icon('arrow')} الدروس</a>
  <div class="video-wrap mb-12">
    <video class="player" controls playsinline poster="${esc(lesson.poster_url || '')}" preload="metadata">
      <source src="${esc(lesson.video_url || '')}" type="video/mp4">
    </video>
  </div>
  <div class="card">
    <h2 style="font-family:'Amiri',serif;font-size:20px;margin-bottom:6px">${esc(lesson.title)}</h2>
    <div class="lesson-meta mb-12">
      ${lesson.subject_name ? `<span class="chip chip-gold">${esc(lesson.subject_name)}</span>` : ''}
      <span class="badge-soft">درس ${lesson.order_index}</span>
      <span>${icon('clock')} ${esc(lesson.duration_label || '')}</span>
    </div>
    <p class="small" style="color:var(--ink-soft);line-height:1.95">${esc(lesson.description || '')}</p>
    <a class="btn btn-outline btn-sm mt-12" href="/s/lessons/${lesson.id}/note">${icon('file')} مذكرة الدرس PDF باسمي</a>
  </div>
  ${sectionHead('مرفقات الدرس')}
  <div class="card">
    ${attachments.length ? attachments.map((f) => `
      <a class="between" href="/files/${esc(f.stored_name)}" style="padding:9px 0;border-bottom:1px dashed var(--line)">
        <div class="flex"><span class="notif-ic">${icon('file')}</span>
          <div><div class="small" style="font-weight:600">${esc(f.filename)}</div><div class="tiny muted">${Math.round((f.size || 0) / 1024)} كيلوبايت</div></div>
        </div>
        ${icon('download')}
      </a>`).join('') : `<div class="muted small center">مفيش مرفقات للدرس ده</div>`}
  </div>
  <script>
  (function(){
    var v = document.querySelector('video.player');
    if (!v) return;
    var sent = 0, last = 0;
    function push(force) {
      var d = v.duration || 0;
      var pct = d ? Math.round((v.currentTime / d) * 100) : 0;
      var secs = Math.round(v.currentTime || 0);
      if (!force && (Date.now() - last < 10000) && pct < 90) return;
      if (pct <= sent && !force) return;
      last = Date.now(); sent = Math.max(sent, pct);
      fetch('/s/lessons/${lesson.id}/progress', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seconds: secs, percent: pct })
      }).catch(function(){});
    }
    v.addEventListener('timeupdate', function(){ push(false); });
    v.addEventListener('pause', function(){ push(true); });
    v.addEventListener('ended', function(){ push(true); });
  })();
  </script>`;
  return layout({ user: ctx.user, active: '/s/lessons', title: lesson.title, body, unread: ctx.unread, flash: ctx.flash });
}

function studentGradesPageView({ ctx, grades, stats }) {
  const body = `
  ${sHead('درجاتي', `${plural(grades.length, ['امتحان واحد','امتحانان','امتحانات','امتحان'])}`)}
  <div class="card mb-12">
    <div class="flex">
      <span class="notif-ic good">${icon('chart')}</span>
      <div class="row-main"><div class="row-title">المتوسط العام</div><div class="row-sub">على كل الامتحانات</div></div>
      <div style="font-size:22px;font-weight:900;color:var(--plum-900)">${fmtNum(stats.avg)}<span class="tiny muted"> / ${fmtNum(stats.avgTotal)}</span></div>
    </div>
  </div>
  ${grades.length ? grades.map((g) => `
    <div class="card mb-8">
      <div class="between">
        <div class="row-main">
          <div class="row-title">${esc(g.exam_title)}</div>
          <div class="row-sub">${fmtDate(g.exam_date)}</div>
        </div>
        ${scoreRing(g.score, g.total_marks)}
      </div>
    </div>`).join('') : emptyState('مفيش درجات لسه', 'الدرجات بتظهر أول ما المدرس يرصدها')}`;
  return layout({ user: ctx.user, active: '/s/grades', title: 'درجاتي', body, unread: ctx.unread, flash: ctx.flash });
}

function studentAttendancePageView({ ctx, rows, stats }) {
  const body = `
  ${sHead('حضوري', `${plural(stats.sessionsCount, ['حصة واحدة مسجلة','حصتان مسجلتان','حصص مسجلة','حصة مسجلة'])}`)}
  <div class="stat-grid mb-12">
    ${statTile({ label: 'نسبة الحضور', value: pct(stats.attPct), icon: 'clipboard', tone: 'gold' })}
    ${statTile({ label: 'حاضر', value: stats.presentCount, icon: 'check' })}
    ${statTile({ label: 'غايب', value: stats.absentCount, icon: 'alert', tone: stats.absentCount ? 'bad' : '' })}
    ${statTile({ label: 'متأخر', value: stats.lateCount, icon: 'clock' })}
  </div>
  <div class="card">
    ${rows.length ? rows.map((a) => `
      <div class="between" style="padding:9px 0;border-bottom:1px dashed var(--line)">
        <div>
          <div class="small" style="font-weight:600">${esc(a.title)}</div>
          <div class="tiny muted">${fmtDate(a.session_date, { weekday: true })}</div>
        </div>
        ${statusChip(a.status)}
      </div>`).join('') : `<div class="muted small center">مفيش حضور مسجل</div>`}
  </div>`;
  return layout({ user: ctx.user, active: '/s/attendance', title: 'حضوري', body, unread: ctx.unread, flash: ctx.flash });
}




function pHead(title, sub, action = '') {
  return `<div class="page-head">
    <div><div class="eyebrow">${esc(sub || '')}</div><h1>${esc(title)}</h1></div>${action}
  </div>`;
}

function childSwitcher(children, activeId) {
  if (children.length <= 1) return '';
  return `<form method="get" class="mb-12">
    <select class="input" name="child" onchange="this.form.submit()">
      ${children.map((c) => `<option value="${c.id}" ${Number(c.id) === Number(activeId) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select>
  </form>`;
}

function notifItem(n) {
  const tone = n.kind === 'absence' ? 'bad' : n.kind === 'grade' ? 'good' : '';
  const ic = n.kind === 'absence' ? 'alert' : n.kind === 'grade' ? 'chart' : 'bell';
  return `<div class="notif ${n.read_at ? '' : 'unread'}">
    <span class="notif-ic ${tone}">${icon(ic)}</span>
    <div class="notif-body">
      <strong>${esc(n.title)}</strong>
      <p>${esc(n.body)}</p>
      <div class="notif-time mt-8">${relTime(n.created_at)}${n.email_id ? ' · اتبعت إيميل' : ''}</div>
    </div>
  </div>`;
}

function parentHomeView({ ctx, me, children, child, stats, notifications, grades, attendance, latestAbsence }) {
  const body = `
  ${pHead(`أهلاً أستاذ ${me.name.split(' ')[0]}`, 'متابعة ابنك على منصة سلسلة الفارس')}
  ${childSwitcher(children, child.id)}

  ${latestAbsence ? `
    <div class="card mb-12" style="border-color:rgba(175,42,34,.45);background:linear-gradient(180deg,#FFF7F6,#FFFDFC)">
      <div class="flex">
        <span class="notif-ic bad">${icon('alert')}</span>
        <div class="row-main">
          <div class="row-title" style="color:var(--bad)">${esc(latestAbsence.title)}</div>
          <div class="row-sub">${esc(latestAbsence.body)}</div>
        </div>
      </div>
      <div class="tiny muted mt-8">${fmtDateTime(latestAbsence.created_at)}${latestAbsence.email_id ? ' · الإيميل اتبعت لـ ' + esc(me.email) : ''}</div>
    </div>` : ''}

  ${sectionHead('الأقسام')}
  ${bigCard({ href: '/p/sessions', title: 'الحصص والحضور', desc: 'حضور وغياب ابنك ودرجاته', icon: 'calendar' })}
  ${bigCard({ href: '/p/payments', title: 'الدفع', desc: 'المدفوع والمتأخر وإيصالات الشهر', icon: 'bell' })}
  ${bigCard({ href: '/p/certificates', title: 'الشهادات', desc: 'شهادات إتمام ابنك', icon: 'check' })}
  ${bigCard({ href: '/p/grades', title: 'الدرجات', desc: 'درجات كل امتحان بالتفصيل', icon: 'chart' })}
  ${bigCard({ href: '/p/notifications', title: 'الإشعارات', desc: 'غياب ودرجات ورسائل المدرس', icon: 'mail' })}

  <div class="hero-mini">
    ${avatar(child.name, 'avatar-lg')}
    <div style="flex:1">
      <strong>${esc(child.name)}</strong>
      <small>${esc(child.class_name)} · كود ${esc(child.code)}</small>
    </div>
    <span class="chip chip-gold">${icon('user')} ابني</span>
  </div>

  <div class="stat-grid mt-16">
    ${statTile({ label: 'نسبة الحضور', value: pct(stats.attPct), icon: 'clipboard', tone: 'gold' })}
    ${statTile({ label: 'مرات الغياب', value: stats.absentCount, icon: 'alert', tone: stats.absentCount ? 'bad' : '' })}
    ${statTile({ label: 'متوسط الدرجات', value: `${fmtNum(stats.avg)}<span class="tiny muted"> / ${fmtNum(stats.avgTotal)}</span>`, icon: 'chart' })}
    ${statTile({ label: 'إشعارات جديدة', value: stats.unread, icon: 'bell' })}
  </div>

  ${sectionHead('آخر الإشعارات', '<a href="/p/notifications">الكل</a>')}
  ${notifications.length ? notifications.slice(0, 3).map(notifItem).join('') : `<div class="card muted small center">مفيش إشعارات</div>`}

  ${sectionHead('آخر الدرجات', '<a href="/p/grades">الدرجات</a>')}
  ${grades.length ? grades.slice(0, 2).map((g) => `
    <div class="card mb-8">
      <div class="between">
        <div class="row-main"><div class="row-title">${esc(g.exam_title)}</div><div class="row-sub">${fmtDate(g.exam_date)}</div></div>
        ${scoreRing(g.score, g.total_marks)}
      </div>
    </div>`).join('') : `<div class="card muted small center">مفيش درجات لسه</div>`}

  ${sectionHead('آخر الحضور', '<a href="/p/attendance">السجل</a>')}
  <div class="card">
    ${attendance.length ? attendance.slice(0, 4).map((a) => `
      <div class="between" style="padding:8px 0;border-bottom:1px dashed var(--line)">
        <div><div class="small" style="font-weight:600">${esc(a.title)}</div><div class="tiny muted">${fmtDate(a.session_date)}</div></div>
        ${statusChip(a.status)}
      </div>`).join('') : `<div class="muted small center">مفيش حضور مسجل</div>`}
  </div>`;
  return layout({ user: ctx.user, active: '/p', title: 'الرئيسية', body, unread: ctx.unread, flash: ctx.flash });
}

function parentAttendancePageView({ ctx, children, child, rows, stats }) {
  const body = `
  ${pHead('سجل الحضور', child.name)}
  ${childSwitcher(children, child.id)}
  <div class="stat-grid mb-12">
    ${statTile({ label: 'نسبة الحضور', value: pct(stats.attPct), icon: 'clipboard', tone: 'gold' })}
    ${statTile({ label: 'حاضر', value: stats.presentCount, icon: 'check' })}
    ${statTile({ label: 'غايب', value: stats.absentCount, icon: 'alert', tone: stats.absentCount ? 'bad' : '' })}
    ${statTile({ label: 'متأخر', value: stats.lateCount, icon: 'clock' })}
  </div>
  <div class="card">
    ${rows.length ? rows.map((a) => `
      <div class="between" style="padding:10px 0;border-bottom:1px dashed var(--line)">
        <div>
          <div class="small" style="font-weight:600">${esc(a.title)}</div>
          <div class="tiny muted">${fmtDate(a.session_date, { weekday: true })}</div>
        </div>
        ${statusChip(a.status)}
      </div>`).join('') : `<div class="muted small center">مفيش حضور مسجل</div>`}
  </div>
  <p class="tiny muted center mt-12">إشعار الغياب بيوصل على الإيميل ${esc(ctx.user.email)} أول ما المدرس يسجل الغياب.</p>`;
  return layout({ user: ctx.user, active: '/p/attendance', title: 'الحضور', body, unread: ctx.unread, flash: ctx.flash });
}

function parentGradesPageView({ ctx, children, child, grades, stats }) {
  const body = `
  ${pHead('الدرجات', child.name)}
  ${childSwitcher(children, child.id)}
  <div class="card mb-12">
    <div class="flex">
      <span class="notif-ic good">${icon('chart')}</span>
      <div class="row-main"><div class="row-title">المتوسط العام</div><div class="row-sub">${plural(grades.length, ['امتحان واحد','امتحانان','امتحانات','امتحان'])}</div></div>
      <div style="font-size:22px;font-weight:900;color:var(--plum-900)">${fmtNum(stats.avg)}<span class="tiny muted"> / ${fmtNum(stats.avgTotal)}</span></div>
    </div>
  </div>
  ${grades.length ? grades.map((g) => `
    <div class="card mb-8">
      <div class="between">
        <div class="row-main"><div class="row-title">${esc(g.exam_title)}</div><div class="row-sub">${fmtDate(g.exam_date)}</div></div>
        ${scoreRing(g.score, g.total_marks)}
      </div>
    </div>`).join('') : emptyState('مفيش درجات لسه', 'هيظهر هنا أول ما المدرس يرصد الدرجات')}`;
  return layout({ user: ctx.user, active: '/p/grades', title: 'الدرجات', body, unread: ctx.unread, flash: ctx.flash });
}

function parentNotificationsPageView({ ctx, notifications }) {
  const body = `
  ${pHead('الإشعارات', (() => { const u = notifications.filter((n) => !n.read_at).length; return u ? `${u} جديد` : 'كل الإشعارات مقروءة'; })())}
  ${notifications.length ? `
    <form method="post" action="/p/notifications/read" class="mb-12">
      <button class="btn btn-outline btn-sm" type="submit">${icon('check')} علّم الكل كمقروء</button>
    </form>
    ${notifications.map(notifItem).join('')}` : emptyState('مفيش إشعارات', 'هيوصلك هنا أي غياب أو درجة جديدة')}`;
  return layout({ user: ctx.user, active: '/p/notifications', title: 'الإشعارات', body, unread: ctx.unread, flash: ctx.flash });
}


/**
 * منصة سلسلة الفارس — سيرفر Node + Neon Postgres
 * HTML من السيرفر + جلسات بكوكيز
 */

const SESSION_COOKIE = 'alfaris_sid';

/* ---------------- أكواد التفعيل ---------------- */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newLoginCode() {
  const h = randomHex(16);
  let out = '';
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[parseInt(h.slice(i * 2, i * 2 + 2), 16) % CODE_ALPHABET.length];
  return out.slice(0, 4) + '-' + out.slice(4);
}
function normCode(v) {
  return String(v || '').trim().toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9-]/g, '');
}
async function issueLoginCode(userId, createdBy) {
  for (let i = 0; i < 8; i++) {
    const code = newLoginCode();
    const clash = await q.get('SELECT code FROM login_codes WHERE code = ?', code);
    if (clash) continue;
    await q.run('INSERT INTO login_codes (code, user_id, created_by, created_at) VALUES (?,?,?,?)', code, userId, createdBy || null, nowISO());
    return code;
  }
  throw new Error('مش قادر أعمل كود جديد');
}
async function freshLoginCode(userId, createdBy) {
  await q.run('DELETE FROM login_codes WHERE user_id = ? AND used_at IS NULL', userId);
  return await issueLoginCode(userId, createdBy);
}
async function latestCode(userId) {
  return await q.get('SELECT code, used_at, created_at FROM login_codes WHERE user_id = ? ORDER BY created_at DESC LIMIT 1', userId);
}
function confirmAttr(text) {
  const t = String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;').replace(/[\r\n]+/g, ' ');
  return `onsubmit="return confirm('${t}')"`;
}

/* ---------------- أدوات الطلب ---------------- */
function parseCookies(request) {
  const raw = request.headers.get('Cookie') || '';
  const out = {};
  raw.split(';').forEach((c) => {
    const i = c.indexOf('=');
    if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}

function send(body, status = 200, headers = {}) {
  const h = new Headers(headers);
  if (!h.has('Content-Type')) h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  return new Response(body, { status, headers: h });
}
const html = (body, status = 200, headers = {}) => send(body, status, headers);
const BUILD = 'twa-2026-12-23-0504';
/** يمرّر Response زي ما هو، ويلفّ النصوص في صفحة */
const page = (x) => (x instanceof Response ? x : html(x));
const redirect = (location, extra = {}) => {
  const h = new Headers({ Location: location });
  for (const [k, v] of Object.entries(extra)) h.append('Set-Cookie', v);
  return new Response('', { status: 303, headers: h });
};

let SECURE_COOKIES = true;
function cookie(name, value, { maxAge = 60 * 60 * 24 * 30, httpOnly = true } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `Max-Age=${maxAge}`, 'SameSite=Lax'];
  if (SECURE_COOKIES) parts.push('Secure');
  if (httpOnly) parts.push('HttpOnly');
  return parts.join('; ');
}

async function formBody(request) {
  const ct = request.headers.get('Content-Type') || '';
  if (ct.includes('application/json')) return await request.json();
  const fd = await request.formData();
  const out = {};
  for (const [k, v] of fd.entries()) {
    const val = typeof v === 'string' ? v : '';
    if (Object.prototype.hasOwnProperty.call(out, k)) {
      out[k] = Array.isArray(out[k]) ? [...out[k], val] : [out[k], val];
    } else out[k] = val;
  }
  return out;
}

/* ---------------- الجلسة ---------------- */
async function currentUser(request) {
  const sid = parseCookies(request)[SESSION_COOKIE];
  if (!sid) return null;
  return await q.get(
    `SELECT u.* FROM auth_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ?`, sid, nowISO());
}

async function unreadCount(user) {
  if (!user || user.role !== 'parent') return 0;
  const r = await q.get('SELECT COUNT(*)::int AS c FROM notifications WHERE user_id = ? AND read_at IS NULL', user.id);
  return r ? r.c : 0;
}

async function ctxFor(request, user, flash = null) {
  return { user, unread: await unreadCount(user), flash };
}

function homeFor(user) {
  return user.role === 'teacher' ? '/t' : user.role === 'student' ? '/s' : '/p';
}

/* ---------------- الصفوف (المجموعات) ---------------- */
async function teacherClasses(userId) {
  return await q.all(`
    SELECT g.id, g.name, g.grade_id, g.subject_id, g.fee, g.invite_code, gr.name AS level, st.name AS stage, s.name AS subject_name
    FROM groups g
    JOIN grades gr ON gr.id = g.grade_id
    JOIN stages st ON st.id = gr.stage_id
    JOIN subjects s ON s.id = g.subject_id
    WHERE g.teacher_id = ? ORDER BY g.id DESC`, userId);
}

/** لو المدرس لسه معملش صف، نعمل صف افتراضي عشان مفيش شاشة توقف */
async function ensureClass(user) {
  let classes = await teacherClasses(user.id);
  if (classes.length) return classes;
  let grade = await q.get('SELECT id FROM grades ORDER BY id LIMIT 1');
  if (!grade) {
    await seedDefaults(user.id);
    grade = await q.get('SELECT id FROM grades ORDER BY id LIMIT 1');
  }
  let subj = await q.get("SELECT id FROM subjects WHERE name = 'الدراسات الاجتماعية'");
  if (!subj) subj = await q.get('SELECT id FROM subjects ORDER BY id LIMIT 1');
  if (grade && subj) {
    await q.run('INSERT INTO groups (grade_id, subject_id, teacher_id, name, created_at) VALUES (?,?,?,?,?)',
      grade.id, subj.id, user.id, 'مجموعة أ', nowISO());
    classes = await teacherClasses(user.id);
  }
  return classes;
}

async function classFromForm(user, b) {
  const classes = await ensureClass(user);
  const want = Number((b && b.class) || 0);
  return { classes, cls: classes.find((c) => Number(c.id) === want) || classes[0] || null };
}

async function classCtx(user, url) {
  const classes = await ensureClass(user);
  const want = Number((url && url.searchParams.get('class')) || 0);
  const cls = classes.find((c) => Number(c.id) === want) || classes[0] || null;
  return { classes, cls };
}

/* ---------------- الإعداد الأول ---------------- */
async function setupPage(error = '') {
  const body = `
  <div class="login-wrap">
    <div class="login-brand">
      <img class="brand-lockup" src="/brand-lockup-t.png" alt="سلسلة الفارس">
      <h1 style="font-size:22px">إعداد المنصة</h1>
      <p>أول مرة بس — اعمل حساب المدرس</p>
    </div>
    <div class="login-card">
      ${error ? `<div class="flash flash-err">${icon('alert')}<span>${esc(error)}</span></div>` : ''}
      <form method="post" action="/setup">
        <div class="field"><label for="name">اسم المدرس</label>
          <input class="input" id="name" name="name" placeholder="أ / فارس المزين" required></div>
        <div class="field"><label for="email">البريد الإلكتروني</label>
          <input class="input" id="email" name="email" type="email" placeholder="name@example.com" required></div>
        <div class="field"><label for="phone">رقم الموبايل</label>
          <input class="input" id="phone" name="phone" inputmode="tel" placeholder="01xxxxxxxxx"></div>
        <div class="field"><label for="password">كلمة السر</label>
          <input class="input" id="password" name="password" type="password" minlength="6" required></div>
        <button class="btn btn-primary btn-block" type="submit">إنشاء الحساب</button>
      </form>
    </div>
  </div>`;
  return layout({ user: null, active: '', title: 'إعداد المنصة', body, showNav: false });
}

/* ---------------- لوحة المدرس ---------------- */
async function teacherHomePage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const { classes, cls } = await classCtx(user, url);
  const stats = { students: 0, attendanceRate: 0, avgScore: 0, avgTotal: 20, notifSent: 0 };
  let watchList = [];
  let nextSession = null;
  let activity = [];
  if (cls) {
    const st = await q.get('SELECT COUNT(*)::int AS c FROM students WHERE group_id = ?', cls.id);
    stats.students = st ? st.c : 0;
    const att = await q.get(`
      SELECT COALESCE(SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END),0)::int AS present, COUNT(*)::int AS total
      FROM attendance a JOIN class_sessions s ON s.id = a.session_id WHERE s.group_id = ?`, cls.id);
    stats.attendanceRate = att && att.total ? Math.round((att.present / att.total) * 100) : 0;
    const g = await q.get(`SELECT COALESCE(AVG(a.score),0) AS avg, COALESCE(AVG(NULLIF(e.total_marks,0)),20) AS total
      FROM attempts a JOIN exams e ON e.id = a.exam_id WHERE a.student_id IN (SELECT id FROM students WHERE group_id = ?)`, cls.id);
    stats.avgScore = Math.round(Number(g ? g.avg : 0) * 10) / 10;
    stats.avgTotal = Math.round(Number(g && g.total ? g.total : 20) * 10) / 10;
    const ns = await q.get(`SELECT s.*, (SELECT COUNT(*)::int FROM students WHERE group_id = s.group_id) AS total
      FROM class_sessions s WHERE s.group_id = ? AND s.auto_day IS NULL AND s.starts_at >= ? ORDER BY s.starts_at LIMIT 1`, cls.id, new Date(Date.now() - 6 * 3600000).toISOString());
    if (ns) nextSession = { ...ns, session_date: ns.starts_at, start_time: hhmm(ns.starts_at), subject_name: cls.subject_name };
    const rows = await q.all(`
      SELECT st.id, u.name,
        (SELECT COUNT(*)::int FROM attendance a JOIN class_sessions s ON s.id = a.session_id
          WHERE a.student_id = st.id AND a.status = 'absent') AS absences
      FROM students st JOIN users u ON u.id = st.user_id WHERE st.group_id = ?`, cls.id);
    watchList = rows.filter((r) => Number(r.absences) > 0).map((r) => ({ id: r.id, name: r.name, reason: `غياب ${r.absences} حصة`, tag: 'متابعة', tone: 'chip-bad' }));
    const notifs = await q.get('SELECT COUNT(*)::int AS c FROM notifications');
    stats.notifSent = notifs ? notifs.c : 0;
    const acts = await q.all(`SELECT a.marked_at AS at, a.status, u.name FROM attendance a
      JOIN students st ON st.id = a.student_id JOIN users u ON u.id = st.user_id
      JOIN class_sessions s ON s.id = a.session_id WHERE s.group_id = ? ORDER BY a.marked_at DESC LIMIT 5`, cls.id);
    activity = acts.map((a) => ({ text: `${a.name} — ${a.status === 'absent' ? 'غياب' : a.status === 'late' ? 'تأخير' : 'حضور'}`, at: a.at, icon: a.status === 'absent' ? 'bell' : 'check' }));
  }
  return teacherHomeView({ ctx, classes, cls, stats, nextSession, watchList, activity });
}

/* ---------------- الطلبة ---------------- */
async function studentsPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const { classes, cls } = await classCtx(user, url);
  const search = url.searchParams.get('q') || '';
  const like = `%${search}%`;
  const rows = await q.all(`
    SELECT st.id, st.code, st.parent_id, u.name, pu.name AS parent_name,
      (SELECT COUNT(*)::int FROM attendance a WHERE a.student_id = st.id AND a.status = 'present') AS present,
      (SELECT COUNT(*)::int FROM attendance a WHERE a.student_id = st.id) AS total
    FROM students st JOIN users u ON u.id = st.user_id
    JOIN groups g ON g.id = st.group_id
    LEFT JOIN users pu ON pu.id = st.parent_id
    WHERE g.teacher_id = ? AND (? = '' OR u.name LIKE ? OR st.code LIKE ?)
    ORDER BY st.id`, user.id, search, like, like);
  const students = rows.map((r) => ({ ...r, att_pct: Number(r.total) ? Math.round((Number(r.present) / Number(r.total)) * 100) : 0 }));
  const pending = await q.all(`
    SELECT st.id, st.code, u.name, u.phone, g.name AS class_name
    FROM students st JOIN users u ON u.id = st.user_id JOIN groups g ON g.id = st.group_id
    WHERE g.teacher_id = ? AND st.approved = 0 ORDER BY st.id`, user.id);
  const added = url.searchParams.get('ok');
  const n = url.searchParams.get('n') || '';
  const flash = added ? { type: 'ok', text: n ? `اتضاف ${added} — الإجمالي في الجلسة ${n}` : `اتضاف ${added}` } : null;
  return page(studentsPageView({ ctx: { ...ctx, flash }, classes, cls, students, q: search }) + pendingBlock(pending));
}

async function newStudentPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const { classes, cls } = await classCtx(user, url);
  const stages = await q.all('SELECT * FROM stages ORDER BY ord, id');
  const grades = await q.all('SELECT * FROM grades ORDER BY stage_id, ord, id');
  const groups = classes.map((c) => ({ id: c.id, name: `${c.name} — ${c.subject_name}`, grade_id: c.grade_id }));
  const parents = await q.all("SELECT id, name, email, phone FROM users WHERE role = 'parent' ORDER BY name");
  const err = url.searchParams.get('err');
  const n = Number(url.searchParams.get('n') || 0);

  const body = `
  <div class="page-head">
    <div><div class="eyebrow">${n ? `اتضاف ${n} في الجلسة` : 'طلبة جدد'}</div><h1>إضافة طالب</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/students">رجوع</a>
  </div>
  ${err ? `<div class="flash flash-err">${icon('alert')}<span>${esc(err)}</span></div>` : ''}
  <form class="form-card" method="post" action="/t/students">
    <input type="hidden" name="n" value="${n}">
    <div class="field"><label for="name">اسم الطالب</label>
      <input class="input" id="name" name="name" placeholder="مثال: أحمد محمود" required autofocus></div>
    <div class="field"><label for="phone">رقم الموبايل</label>
      <input class="input" id="phone" name="phone" inputmode="tel" placeholder="01xxxxxxxxx">
      <span class="hint">الطالب بيدخل بكود تفعيل لمرة واحدة هيتعمله، وبعدها يحدد كلمة السر بتاعته.</span></div>

    <div class="field"><label for="stage_id">المرحلة</label>
      <select id="stage_id" name="stage_id" required data-stage>
        <option value="">اختر المرحلة</option>
        ${stages.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
      </select></div>

    <div class="field"><label for="grade_id">الصف</label>
      <select id="grade_id" name="grade_id" required data-grade>
        <option value="">اختر المرحلة الأول</option>
      </select></div>

    <div class="field"><label for="group_id">المجموعة</label>
      <select id="group_id" name="group_id" data-group>
        <option value="">أول مجموعة في الصف</option>
        ${groups.map((g) => `<option value="${g.id}" data-grade="${g.grade_id}">${esc(g.name)}</option>`).join('')}
      </select></div>

    <div class="field"><label for="parent_id">ولي الأمر</label>
      <select id="parent_id" name="parent_id" data-parent-select>
        <option value="">بدون ولي أمر</option>
        ${parents.map((p) => `<option value="${p.id}">${esc(p.name)} — ${esc(p.phone || p.email || '')}</option>`).join('')}
        <option value="new">➕ ولي أمر جديد</option>
      </select>
      <span class="hint">لما تربط ولي أمر، بيوصله إشعار الغياب والدرجة جوه حسابه على المنصة.</span></div>

    <div class="card card-tight" data-parent-new hidden style="background:#FFFDF6;margin-bottom:13px">
      <div class="small" style="font-weight:700;margin-bottom:10px">بيانات ولي الأمر</div>
      <div class="field"><label for="parent_name">الاسم</label>
        <input class="input" id="parent_name" name="parent_name" placeholder="مثال: إبراهيم حسن"></div>
      <div class="field"><label for="parent_phone">الموبايل</label>
        <input class="input" id="parent_phone" name="parent_phone" inputmode="tel" placeholder="01xxxxxxxxx">
        <span class="hint">ولي الأمر بياخد كود تفعيل لمرة واحدة على الرقم ده، وبعدها يحدد كلمة السر بتاعته.</span></div>
    </div>

    <div class="form-actions">
      <button class="btn btn-outline" type="submit" name="next" value="1">حفظ وإضافة تالي</button>
      <button class="btn btn-primary" type="submit">حفظ</button>
    </div>
  </form>
  <script>
  (function(){
    const grades = ${JSON.stringify(grades.map((g) => ({ id: g.id, name: g.name, stage_id: g.stage_id })))};
    const stage = document.querySelector('[data-stage]');
    const grade = document.querySelector('[data-grade]');
    const group = document.querySelector('[data-group]');
    function fillGrades(){
      const sid = Number(stage.value);
      grade.innerHTML = '<option value="">اختر الصف</option>' + grades.filter(g => g.stage_id === sid)
        .map(g => '<option value="'+g.id+'">'+g.name+'</option>').join('');
      fillGroups();
    }
    function fillGroups(){
      const gid = Number(grade.value);
      [...group.options].forEach(o => { if (o.dataset.grade) o.hidden = gid && Number(o.dataset.grade) !== gid; });
      if (gid && group.selectedOptions[0] && group.selectedOptions[0].hidden) group.value = '';
    }
    stage.addEventListener('change', fillGrades);
    grade.addEventListener('change', fillGroups);
    const sel = document.querySelector('[data-parent-select]');
    const box = document.querySelector('[data-parent-new]');
    sel.addEventListener('change', () => { box.hidden = sel.value !== 'new'; });
  })();
  </script>`;
  return layout({ user, active: '/t/students', title: 'إضافة طالب', body, unread: ctx.unread });
}

async function createStudent(request, user) {
  const b = await formBody(request);
  const name = (b.name || '').trim();
  const n = Number(b.n || 0);
  if (!name) return redirect(`/t/students/new?err=${encodeURIComponent('اكتب اسم الطالب')}&n=${n}`);
  if (!b.grade_id) return redirect(`/t/students/new?err=${encodeURIComponent('اختر المرحلة والصف')}&n=${n}`);

  let groupId = b.group_id ? Number(b.group_id) : null;
  if (!groupId) {
    const g = await q.get('SELECT id FROM groups WHERE grade_id = ? AND teacher_id = ? LIMIT 1', Number(b.grade_id), user.id);
    if (g) groupId = g.id;
    else {
      const subj = await q.get("SELECT id FROM subjects WHERE name = 'الدراسات الاجتماعية'") || await q.get('SELECT id FROM subjects ORDER BY id LIMIT 1');
      const ins = await q.run('INSERT INTO groups (grade_id, subject_id, teacher_id, name, created_at) VALUES (?,?,?,?,?)',
        Number(b.grade_id), subj.id, user.id, 'مجموعة أ', nowISO());
      groupId = ins.meta.last_row_id;
    }
  }

  let parentId = b.parent_id && b.parent_id !== 'new' ? Number(b.parent_id) : null;
  if (b.parent_id === 'new' && (b.parent_name || '').trim()) {
    const phone = (b.parent_phone || '').trim() || null;
    const existing = phone ? await q.get("SELECT id FROM users WHERE role = 'parent' AND phone = ?", phone) : null;
    if (existing) parentId = existing.id;
    else {
      const pw = await hashPassword(randomHex(18));
      const ins = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at,must_change_password) VALUES (?,?,?,?,?,?,?,?)',
        'parent', b.parent_name.trim(), null, phone, pw.hash, pw.salt, nowISO(), 1);
      parentId = ins.meta.last_row_id;
      await issueLoginCode(parentId, user.id);
    }
  }

  const last = await q.get("SELECT code FROM students WHERE code LIKE 'FAR-%' ORDER BY id DESC LIMIT 1");
  const nextNum = last && /(\d+)$/.test(last.code) ? Number(/(\d+)$/.exec(last.code)[1]) + 1 : 1001;
  const code = `FAR-${nextNum}`;
  const pw = await hashPassword(randomHex(18));
  const u = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at,must_change_password) VALUES (?,?,?,?,?,?,?,?)',
    'student', name, `${code.toLowerCase()}@alfaris.demo`, (b.phone || '').trim() || null, pw.hash, pw.salt, nowISO(), 1);
  const stIns = await q.run('INSERT INTO students (user_id, group_id, code, parent_id, joined_at) VALUES (?,?,?,?,?)',
    u.meta.last_row_id, groupId, code, parentId, nowISO());
  await issueLoginCode(u.meta.last_row_id, user.id);

  const count = n + 1;
  if (b.next) return redirect(`/t/students/${stIns.meta.last_row_id}/login?new=1&n=${count}`);
  return redirect(`/t/students/${stIns.meta.last_row_id}/login?new=1`);
}

async function studentDetailPage(request, user, id) {
  const ctx = await ctxFor(request, user);
  const student = await q.get(`
    SELECT st.id, st.code, st.parent_id, st.paid_until, u.name, u.email, u.phone,
      g.name AS class_name, gr.name AS level, pu.name AS parent_name, pu.email AS parent_email, pu.phone AS parent_phone
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN groups g ON g.id = st.group_id AND g.teacher_id = ?
    LEFT JOIN grades gr ON gr.id = g.grade_id
    LEFT JOIN users pu ON pu.id = st.parent_id
    WHERE st.id = ?`, user.id, id);
  if (!student) return notFound(user);
  const attendance = await q.all(`
    SELECT cs.title, cs.starts_at AS session_date, a.status FROM attendance a
    JOIN class_sessions cs ON cs.id = a.session_id WHERE a.student_id = ?
    ORDER BY cs.starts_at DESC LIMIT 20`, id);
  const grades = await q.all(`
    SELECT e.title AS exam_title, COALESCE(e.opens_at, e.created_at) AS exam_date, a.score,
      COALESCE(NULLIF(e.total_marks,0), a.total) AS total_marks
    FROM attempts a JOIN exams e ON e.id = a.exam_id WHERE a.student_id = ? AND a.status = 'graded'
    ORDER BY COALESCE(e.opens_at, e.created_at) DESC`, id);
  const payRows = await q.all('SELECT id, amount, method, months, paid_at, wa_sent_at FROM payments WHERE student_id = ? ORDER BY id DESC LIMIT 5', id);
  const sub = subState(student.paid_until);
  const st = await attendanceStats(id);
  const stats = {
    attPct: st.attPct, absentCount: st.absent, sessionsCount: st.total,
    avg: grades.length ? Math.round((grades.reduce((s2, g) => s2 + Number(g.score), 0) / grades.length) * 10) / 10 : 0,
    avgTotal: grades.length ? Math.round(Number(grades[0].total_marks || 20)) : 20,
  };
  return layout({
    user, active: '/t/students', title: student.name, unread: ctx.unread,
    body: subscriptionCard({ student, sub, payRows }) + studentDetailBodyView({ ctx, student: { ...student, class_name: student.class_name || 'بدون صف' }, attendance, grades, stats }),
  });
}

async function studentEditPage(request, user, id, url) {
  const ctx = await ctxFor(request, user);
  const student = await q.get(`
    SELECT st.id, st.code, st.parent_id, u.name, u.phone, u.email
    FROM students st JOIN users u ON u.id = st.user_id
    JOIN groups g ON g.id = st.group_id AND g.teacher_id = ? WHERE st.id = ?`, user.id, id);
  if (!student) return notFound(user);
  const parents = await q.all("SELECT id, name, email, phone FROM users WHERE role = 'parent' ORDER BY name");
  const err = url.searchParams.get('err');
  const body = `
  ${studentEditHeadView(student)}
  ${err ? `<div class="flash flash-err">${icon('alert')}<span>${esc(err)}</span></div>` : ''}
  <form class="form-card" method="post" action="/t/students/${student.id}">
    <div class="field"><label for="name">اسم الطالب</label>
      <input class="input" id="name" name="name" value="${esc(student.name)}" required></div>
    <div class="field"><label for="phone">الموبايل</label>
      <input class="input" id="phone" name="phone" inputmode="tel" value="${esc(student.phone || '')}" placeholder="01xxxxxxxxx"></div>
    <div class="field"><label for="parent_id">ولي الأمر</label>
      <select id="parent_id" name="parent_id" data-parent-select>
        <option value="">بدون ولي أمر</option>
        ${parents.map((p) => `<option value="${p.id}" ${Number(student.parent_id) === Number(p.id) ? 'selected' : ''}>${esc(p.name)} — ${esc(p.phone || p.email || '')}</option>`).join('')}
        <option value="new">➕ ولي أمر جديد</option>
      </select></div>
    <div class="card card-tight" data-parent-new hidden style="background:#FFFDF6;margin-bottom:13px">
      <div class="small" style="font-weight:700;margin-bottom:10px">بيانات ولي الأمر الجديد</div>
      <div class="field"><label for="parent_name">الاسم</label>
        <input class="input" id="parent_name" name="parent_name" placeholder="مثال: إبراهيم حسن"></div>
      <div class="field"><label for="parent_phone">الموبايل</label>
        <input class="input" id="parent_phone" name="parent_phone" inputmode="tel" placeholder="01xxxxxxxxx"></div>
    </div>
    <div class="form-actions">
      <a class="btn btn-outline" href="/t/students/${student.id}">إلغاء</a>
      <button class="btn btn-primary" type="submit">حفظ</button>
    </div>
  </form>
  <script>
  (function(){const s=document.querySelector('[data-parent-select]'),b=document.querySelector('[data-parent-new]');
  s.addEventListener('change',()=>{b.hidden=s.value!=='new';});})();
  </script>`;
  return layout({ user, active: '/t/students', title: 'تعديل طالب', body, unread: ctx.unread });
}

async function updateStudent(request, user, id) {
  const b = await formBody(request);
  const student = await q.get(`SELECT st.id, st.user_id FROM students st JOIN groups g ON g.id = st.group_id
    WHERE st.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!student) return notFound(user);
  await q.run('UPDATE users SET name = ?, phone = ? WHERE id = ?', (b.name || '').trim(), (b.phone || '').trim() || null, student.user_id);
  let parentId = b.parent_id && b.parent_id !== 'new' ? Number(b.parent_id) : null;
  if (b.parent_id === 'new' && (b.parent_name || '').trim()) {
    const phone = (b.parent_phone || '').trim() || null;
    const existing = phone ? await q.get("SELECT id FROM users WHERE role = 'parent' AND phone = ?", phone) : null;
    if (existing) parentId = existing.id;
    else {
      const pw = await hashPassword(randomHex(18));
      const ins = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at,must_change_password) VALUES (?,?,?,?,?,?,?,?)',
        'parent', b.parent_name.trim(), null, phone, pw.hash, pw.salt, nowISO(), 1);
      parentId = ins.meta.last_row_id;
      await issueLoginCode(parentId, user.id);
    }
  }
  await q.run('UPDATE students SET parent_id = ? WHERE id = ?', parentId, id);
  return redirect(`/t/students/${id}`);
}

/* ---------------- الصفوف والمواد ---------------- */
async function classesPage(request, user, url) {
  const ctx = await ctxFor(request, user, url.searchParams.get('ok') ? { type: 'ok', text: 'اتعمل الصف' } : null);
  const classes = await ensureInvite(await ensureClass(user));
  const grades = await q.all(`SELECT gr.id, gr.name, st.name AS stage FROM grades gr JOIN stages st ON st.id = gr.stage_id ORDER BY st.ord, gr.ord`);
  const subjects = await q.all('SELECT * FROM subjects ORDER BY id');
  const counts = {};
  for (const c of classes) {
    const r = await q.get(`SELECT
      (SELECT COUNT(*)::int FROM students WHERE group_id = ?) AS students,
      (SELECT COUNT(*)::int FROM lessons WHERE group_id = ?) AS lessons,
      (SELECT COUNT(*)::int FROM class_sessions WHERE group_id = ?) AS sessions`, c.id, c.id, c.id);
    counts[c.id] = r;
  }
  const body = `
  <div class="page-head">
    <div><div class="eyebrow">${plural(classes.length, ['فصل واحد', 'فصلان', 'فصول', 'فصل'])} · ${plural(subjects.length, ['مادة واحدة', 'مادتان', 'مواد', 'مادة'])}</div><h1>الفصول والمواد</h1></div>
    <a class="btn btn-outline btn-sm" href="/t">${icon('arrow')}الرئيسية</a>
  </div>
  <p class="small muted mb-12" style="margin-top:-8px">كل صف = مادة في مرحلة معينة. تقدر تعمل كذا صف وتنقّل بينهم من الشريط فوق.</p>
  ${classes.map((c) => `
    <div class="card mb-12">
      <div class="between">
        <div>
          <div class="row-title">${esc(c.name)}</div>
          <div class="row-sub">${esc(c.stage)} · ${esc(c.level)} · ${esc(c.subject_name)}</div>
        </div>
        <a class="btn btn-outline btn-sm" href="/t/students?class=${c.id}">الطلبة</a>
      </div>
      <div class="flex wrap mt-12">
        <span class="chip chip-gold">${counts[c.id].students} طالب</span>
        <span class="chip chip-muted">${counts[c.id].lessons} درس</span>
        <span class="chip chip-muted">${counts[c.id].sessions} حصة</span>
      </div>
      ${c.invite_code ? `<div class="card card-tight mt-12" style="background:#FFFDF6">
        <div class="tiny muted" style="font-weight:700;margin-bottom:6px">لينك تسجيل الطلبة</div>
        <div class="tiny mono" dir="ltr" style="word-break:break-all">${BASE_URL}/join/${esc(c.invite_code)}</div>
        <div class="flex mt-8" style="gap:8px">
          <a class="btn btn-soft btn-sm" href="${waLink('', '') || '#'}" onclick="navigator.clipboard&&navigator.clipboard.writeText('${BASE_URL}/join/${esc(c.invite_code)}');return false;">نسخ</a>
          <span class="tiny muted">انشر اللينك في جروب الطلبة — الطالب يسجل والطلب يستنى موافقتك.</span>
        </div>
      </div>` : ''}
      <form method="post" action="/t/classes/${c.id}/fee" class="flex mt-12" style="gap:8px;align-items:flex-end">
        <div class="field" style="margin:0;flex:1">
          <label for="fee${c.id}">مصاريف الشهر (ج)</label>
          <input class="input" id="fee${c.id}" name="fee" type="number" min="0" step="10" value="${Number(c.fee) || 0}">
        </div>
        <button class="btn btn-outline btn-sm" type="submit">حفظ</button>
        <a class="btn btn-soft btn-sm" href="/t/payments?class=${c.id}">الاشتراكات</a>
      </form>
    </div>`).join('')}
  ${sectionHead('فصل جديد')}
  <form class="form-card" method="post" action="/t/classes">
    <div class="field"><label for="cname">اسم الصف / المجموعة</label>
      <input class="input" id="cname" name="name" placeholder="مثال: الثالث الإعدادي — مجموعة ب" required></div>
    <div class="field"><label for="grade_id">الصف الدراسي</label>
      <select id="grade_id" name="grade_id" required>
        ${grades.map((g) => `<option value="${g.id}">${esc(g.stage)} — ${esc(g.name)}</option>`).join('')}
      </select></div>
    <div class="field"><label for="subject_id">المادة</label>
      <select id="subject_id" name="subject_id" required>
        ${subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
      </select></div>
    <button class="btn btn-primary btn-block" type="submit">${icon('plus')} إنشاء الصف</button>
  </form>`;
  return layout({ user, active: '/t/classes', title: 'الفصول', body, unread: ctx.unread, flash: ctx.flash });
}

async function setClassFee(request, user, id) {
  const b = await formBody(request);
  await q.run('UPDATE groups SET fee = ? WHERE id = ? AND teacher_id = ?', Math.max(0, Number(b.fee) || 0), id, user.id);
  return redirect('/t/classes?ok=' + encodeURIComponent('اتحفظت مصاريف الشهر'));
}

async function createClass(request, user) {
  const b = await formBody(request);
  const name = (b.name || '').trim();
  const gradeId = Number(b.grade_id || 0);
  const subjectId = Number(b.subject_id || 0);
  if (!name || !gradeId || !subjectId) return redirect('/t/classes?err=1');
  await q.run('INSERT INTO groups (grade_id, subject_id, teacher_id, name, created_at) VALUES (?,?,?,?,?)',
    gradeId, subjectId, user.id, name, nowISO());
  return redirect('/t/classes?ok=1');
}

/* ---------------- الدروس ---------------- */
async function lessonsPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const { classes, cls } = await classCtx(user, url);
  const lessons = cls ? await q.all(`
    SELECT l.id, l.title, l.ord AS order_index, l.created_at AS published_at, l.video_url
    FROM lessons l WHERE l.group_id = ? ORDER BY l.ord, l.id`, cls.id) : [];
  const mapped = lessons.map((l) => ({
    ...l, subject_name: cls ? cls.subject_name : '', poster_url: '', duration_label: '', attachments: 0,
  }));
  return lessonsPageView({ ctx, classes, cls, lessons: mapped, subjects: [] });
}

function lessonFormBody({ lesson, cls, error }) {
  const isNew = !lesson;
  return `
  <div class="page-head">
    <div><div class="eyebrow">${esc(cls ? `${cls.name} · ${cls.subject_name}` : '')}</div><h1>${isNew ? 'درس جديد' : 'تعديل الدرس'}</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/lessons">${icon('arrow')}رجوع</a>
  </div>
  ${error ? `<div class="flash flash-err">${icon('alert')}<span>${esc(error)}</span></div>` : ''}
  <form class="form-card" method="post" action="${isNew ? '/t/lessons' : `/t/lessons/${lesson.id}`}">
    ${isNew && cls ? `<input type="hidden" name="class" value="${cls.id}">` : ''}
    <div class="field"><label for="title">عنوان الدرس</label>
      <input class="input" id="title" name="title" value="${esc(lesson ? lesson.title : '')}" placeholder="مثال: الحملة الفرنسية على مصر" required autofocus></div>
    <div class="field"><label for="body">شرح الدرس</label>
      <textarea id="body" name="body" placeholder="اكتب للطلبة أهم النقاط والمطلوب منهم">${esc(lesson ? lesson.body || '' : '')}</textarea></div>
    <div class="field"><label for="video_url">رابط الفيديو (اختياري)</label>
      <input class="input" id="video_url" name="video_url" dir="ltr" value="${esc(lesson ? lesson.video_url || '' : '')}" placeholder="/media/lesson-1.mp4">
      <span class="hint">سيب المكان فاضي لو الدرس مكتوب بس. فيه فيديو تجريبي على <span dir="ltr">/media/lesson-1.mp4</span>.</span></div>
    <div class="field"><label for="ord">ترتيب الدرس</label>
      <input class="input" id="ord" name="ord" type="number" min="1" value="${esc(lesson ? lesson.ord : '')}" placeholder="1"></div>
    <div class="form-actions">
      <a class="btn btn-outline" href="/t/lessons">إلغاء</a>
      <button class="btn btn-primary" type="submit">${isNew ? 'نشر الدرس' : 'حفظ'}</button>
    </div>
  </form>`;
}

async function lessonNewPage(request, user) {
  const ctx = await ctxFor(request, user);
  const { cls } = await classCtx(user, null);
  return layout({ user, active: '/t/lessons', title: 'درس جديد', body: lessonFormBody({ lesson: null, cls }), unread: ctx.unread });
}

async function createLesson(request, user) {
  const b = await formBody(request);
  const title = (b.title || '').trim();
  if (!title) return redirect('/t/lessons/new?err=' + encodeURIComponent('اكتب عنوان الدرس'));
  const { cls } = await classFromForm(user, b);
  if (!cls) return redirect('/t/classes');
  const nextOrd = await q.get('SELECT COALESCE(MAX(ord),0)::int AS m FROM lessons WHERE group_id = ?', cls.id);
  await q.run('INSERT INTO lessons (group_id, title, body, video_url, ord, published, created_at) VALUES (?,?,?,?,?,?,?)',
    cls.id, title, (b.body || '').trim() || null, (b.video_url || '').trim() || null,
    Number(b.ord || 0) || Number(nextOrd.m) + 1, 1, nowISO());
  return redirect(`/t/lessons?class=${cls.id}&ok=` + encodeURIComponent('الدرس اتنشر'));
}

async function lessonDetailPage(request, user, id) {
  const ctx = await ctxFor(request, user);
  const lesson = await q.get(`
    SELECT l.*, l.ord AS order_index, l.created_at AS published_at, l.body AS description,
      s.name AS subject_name, g.name AS class_name
    FROM lessons l JOIN groups g ON g.id = l.group_id JOIN subjects s ON s.id = g.subject_id
    WHERE l.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!lesson) return notFound(user);
  const watch = await q.all(`SELECT st.id, u.name, st.code, lv.first_at, lv.last_at, lv.percent, lv.completed_at
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN lesson_views lv ON lv.lesson_id = ? AND lv.student_id = st.id
    WHERE st.group_id = ? ORDER BY u.name`, id, lesson.group_id);
  return lessonDetailPageView({ ctx, lesson: { ...lesson, poster_url: '' }, attachments: [], watch });
}

async function lessonEditPage(request, user, id, url) {
  const ctx = await ctxFor(request, user);
  const lesson = await q.get(`SELECT l.* FROM lessons l JOIN groups g ON g.id = l.group_id WHERE l.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!lesson) return notFound(user);
  const { cls } = await classCtx(user, null);
  return layout({ user, active: '/t/lessons', title: 'تعديل درس', body: lessonFormBody({ lesson, cls, error: url.searchParams.get('err') }), unread: ctx.unread });
}

async function updateLesson(request, user, id) {
  const b = await formBody(request);
  const lesson = await q.get(`SELECT l.id FROM lessons l JOIN groups g ON g.id = l.group_id WHERE l.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!lesson) return notFound(user);
  await q.run('UPDATE lessons SET title = ?, body = ?, video_url = ?, ord = ? WHERE id = ?',
    (b.title || '').trim(), (b.body || '').trim() || null, (b.video_url || '').trim() || null, Number(b.ord || 1), id);
  return redirect(`/t/lessons/${id}`);
}

/* ---------------- الحضور ---------------- */
async function attendanceStats(studentId) {
  const r = await q.get(`SELECT COUNT(*)::int AS total,
    COALESCE(SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END),0)::int AS present,
    COALESCE(SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END),0)::int AS absent,
    COALESCE(SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END),0)::int AS late,
    COALESCE(SUM(CASE WHEN status = 'excused' THEN 1 ELSE 0 END),0)::int AS excused
    FROM attendance WHERE student_id = ?`, studentId);
  const total = r ? Number(r.total) : 0;
  const present = r ? Number(r.present) : 0;
  const late = r ? Number(r.late) : 0;
  return {
    total, present, absent: r ? Number(r.absent) : 0, late, excused: r ? Number(r.excused) : 0,
    attPct: total ? Math.round(((present + late) / total) * 100) : 0,
  };
}

async function attendancePage(request, user, url) {
  const ctx = await ctxFor(request, user, url.searchParams.get('ok') ? { type: 'ok', text: url.searchParams.get('ok') } : null);
  const { classes, cls } = await classCtx(user, url);
  const sessions = cls ? await q.all(`
    SELECT cs.id, cs.title, cs.starts_at,
      (SELECT COUNT(*)::int FROM attendance a WHERE a.session_id = cs.id) AS marked,
      (SELECT COUNT(*)::int FROM attendance a WHERE a.session_id = cs.id AND a.status = 'present') AS present,
      (SELECT COUNT(*)::int FROM attendance a WHERE a.session_id = cs.id AND a.status = 'absent') AS absent
    FROM class_sessions cs WHERE cs.group_id = ? AND cs.auto_day IS NULL ORDER BY cs.starts_at DESC`, cls.id) : [];
  const mapped = sessions.map((s) => ({ ...s, session_date: s.starts_at, start_time: hhmm(s.starts_at), subject_name: cls ? cls.subject_name : '' }));
  return attendancePageView({ ctx, classes, cls, sessions: mapped, subjects: [], error: url.searchParams.get('err') });
}

async function createSession(request, user) {
  const b = await formBody(request);
  const { cls } = await classFromForm(user, b);
  if (!cls) return redirect('/t/classes');
  const title = (b.title || '').trim() || 'حصة';
  const date = b.session_date || todayCairo();
  const startsAt = isoFromCairo(date, b.start_time || '18:00');
  await q.run('INSERT INTO class_sessions (group_id, title, starts_at, duration_min, created_at) VALUES (?,?,?,?,?)',
    cls.id, title, startsAt, Number(b.duration_min || 60), nowISO());
  return redirect(`/t/attendance?class=${cls.id}&ok=` + encodeURIComponent('الحصة اتعملت — دوس عليها عشان تسجل الحضور'));
}

async function attendanceSessionPage(request, user, id, url) {
  const ctx = await ctxFor(request, user);
  const session = await q.get(`
    SELECT cs.*, g.name AS class_name, s.name AS subject_name
    FROM class_sessions cs JOIN groups g ON g.id = cs.group_id JOIN subjects s ON s.id = g.subject_id
    WHERE cs.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!session) return notFound(user);
  const rows = await q.all(`
    SELECT st.id AS student_id, st.code, u.name, pu.name AS parent_name, pu.phone AS parent_phone, a.status, a.note, a.wa_sent_at
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN users pu ON pu.id = st.parent_id
    LEFT JOIN attendance a ON a.session_id = ? AND a.student_id = st.id
    WHERE st.group_id = ? ORDER BY u.name`, id, session.group_id);
  const saved = url.searchParams.get('ok');
  return attendanceSessionPageView({
    ctx, rows,
    session: { ...session, session_date: session.starts_at, start_time: hhmm(session.starts_at) },
    saved,
  });
}

async function saveAttendance(request, user, id) {
  const b = await formBody(request);
  const session = await q.get(`
    SELECT cs.*, g.name AS class_name, s.name AS subject_name
    FROM class_sessions cs JOIN groups g ON g.id = cs.group_id JOIN subjects s ON s.id = g.subject_id
    WHERE cs.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!session) return notFound(user);
  const rows = await q.all(`
    SELECT st.id AS student_id, u.name, st.parent_id, a.status AS old_status
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN attendance a ON a.session_id = ? AND a.student_id = st.id
    WHERE st.group_id = ?`, id, session.group_id);
  let absentCount = 0;
  let notified = 0;
  for (const r of rows) {
    const status = b[`status_${r.student_id}`];
    if (!status) continue;
    const note = (b[`note_${r.student_id}`] || '').trim() || null;
    await q.run(`INSERT INTO attendance (session_id, student_id, status, marked_at, note) VALUES (?,?,?,?,?)
      ON CONFLICT (session_id, student_id) DO UPDATE SET status = EXCLUDED.status, marked_at = EXCLUDED.marked_at, note = EXCLUDED.note`,
      id, r.student_id, status, nowISO(), note);
    if (status === 'absent') {
      absentCount++;
      if (r.old_status !== 'absent' && r.parent_id) {
        const when = fmtDate(session.starts_at, { weekday: true });
        const title = `غياب ${r.name}`;
        const bodyText = `سجل المدرس غياب ${r.name} في ${session.title} — ${when}، ${session.class_name} (${session.subject_name}).`;
        await q.run('INSERT INTO notifications (user_id, kind, title, body, created_at) VALUES (?,?,?,?,?)',
          r.parent_id, 'absence', title, bodyText, nowISO());
        const parent = await q.get('SELECT email, phone FROM users WHERE id = ?', r.parent_id);
        await q.run('INSERT INTO outbox (to_user_id, to_address, subject, body, created_at) VALUES (?,?,?,?,?)',
          r.parent_id, (parent && (parent.email || parent.phone)) || null, `سلسلة الفارس — ${title}`, bodyText, nowISO());
        notified++;
      }
    }
  }
  const msg = absentCount
    ? `اتحفظ الحضور — ${absentCount} غياب${notified ? ` و${notified} إشعار لولي الأمر` : ''}`
    : 'اتحفظ الحضور — كل الطلبة حضور';
  return redirect(`/t/attendance/${id}?ok=${encodeURIComponent(msg)}`);
}

/* ---------------- الامتحانات ---------------- */
async function examsPage(request, user, url) {
  const ctx = await ctxFor(request, user, url.searchParams.get('ok') ? { type: 'ok', text: url.searchParams.get('ok') } : null);
  const { classes, cls } = await classCtx(user, url);
  const exams = cls ? await q.all(`
    SELECT e.id, e.title, e.total_marks, COALESCE(e.opens_at, e.created_at) AS exam_date,
      (SELECT COUNT(*)::int FROM attempts a WHERE a.exam_id = e.id AND a.status = 'graded') AS graded,
      (SELECT COUNT(*)::int FROM students st WHERE st.group_id = e.group_id) AS students
    FROM exams e WHERE e.group_id = ? ORDER BY COALESCE(e.opens_at, e.created_at) DESC`, cls.id) : [];
  const mapped = exams.map((e) => ({ ...e, subject_name: cls ? cls.subject_name : '' }));
  return examsPageView({ ctx, classes, cls, exams: mapped });
}

async function examNewPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const { classes, cls } = await classCtx(user, url);
  const lessons = cls ? await q.all('SELECT id, title FROM lessons WHERE group_id = ? ORDER BY ord, id', cls.id) : [];
  const body = `
  <div class="page-head">
    <div><div class="eyebrow">${esc(cls ? `${cls.name} · ${cls.subject_name}` : '')}</div><h1>امتحان جديد</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/exams">${icon('arrow')}رجوع</a>
  </div>
  <form class="form-card" method="post" action="/t/exams">
    ${cls ? `<input type="hidden" name="class" value="${cls.id}">` : ''}
    <div class="field"><label for="title">عنوان الامتحان</label>
      <input class="input" id="title" name="title" placeholder="مثال: امتحان الوحدة الأولى" required autofocus></div>
    <div class="field"><label for="lesson_id">الدرس</label>
      <select id="lesson_id" name="lesson_id">
        <option value="">المنهج كله</option>
        ${lessons.map((l) => `<option value="${l.id}">${esc(l.title)}</option>`).join('')}
      </select></div>
    <div class="field-row">
      <div class="field"><label for="total_marks">الدرجة النهائية</label>
        <input class="input" id="total_marks" name="total_marks" type="number" step="0.5" min="1" value="20" required></div>
      <div class="field"><label for="exam_date">التاريخ</label>
        <input class="input" id="exam_date" name="exam_date" type="date" value="${todayCairo()}"></div>
    </div>
    <div class="form-actions">
      <a class="btn btn-outline" href="/t/exams">إلغاء</a>
      <button class="btn btn-primary" type="submit">إنشاء الامتحان</button>
    </div>
  </form>`;
  return layout({ user, active: '/t/exams', title: 'امتحان جديد', body, unread: ctx.unread });
}

async function createExam(request, user) {
  const b = await formBody(request);
  const title = (b.title || '').trim();
  if (!title) return redirect('/t/exams/new?err=' + encodeURIComponent('اكتب عنوان الامتحان'));
  const { cls } = await classFromForm(user, b);
  if (!cls) return redirect('/t/classes');
  const opensAt = b.exam_date ? isoFromCairo(b.exam_date, '09:00') : nowISO();
  await q.run('INSERT INTO exams (group_id, lesson_id, title, opens_at, duration_min, published, total_marks, created_at) VALUES (?,?,?,?,?,?,?,?)',
    cls.id, b.lesson_id ? Number(b.lesson_id) : null, title, opensAt, Number(b.duration_min || 20), 1, Number(b.total_marks || 20), nowISO());
  return redirect(`/t/exams?class=${cls.id}&ok=` + encodeURIComponent('الامتحان اتعمل — دوس عليه وارصد الدرجات'));
}

async function examDetailPage(request, user, id, url) {
  const ctx = await ctxFor(request, user, url.searchParams.get('ok') ? { type: 'ok', text: url.searchParams.get('ok') } : null);
  const exam = await q.get(`
    SELECT e.*, COALESCE(e.opens_at, e.created_at) AS exam_date, s.name AS subject_name
    FROM exams e JOIN groups g ON g.id = e.group_id JOIN subjects s ON s.id = g.subject_id
    WHERE e.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!exam) return notFound(user);
  const rows = await q.all(`
    SELECT st.id AS student_id, st.code, u.name, a.score, a.wa_sent_at, pu.phone AS parent_phone
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN users pu ON pu.id = st.parent_id
    LEFT JOIN attempts a ON a.exam_id = ? AND a.student_id = st.id
    WHERE st.group_id = ? ORDER BY u.name`, id, exam.group_id);
  const attempts = await q.all(`SELECT u.name, a.score, a.total FROM attempts a
    JOIN students st ON st.id = a.student_id JOIN users u ON u.id = st.user_id
    WHERE a.exam_id = ? AND a.status = 'graded' ORDER BY a.score DESC`, id);
  return examDetailPageView({ ctx, exam, rows, attempts, qcount: (await q.get('SELECT COUNT(*)::int AS c FROM exam_questions WHERE exam_id = ?', id)).c });
}

async function saveExamGrades(request, user, id) {
  const b = await formBody(request);
  const exam = await q.get(`SELECT e.* FROM exams e JOIN groups g ON g.id = e.group_id WHERE e.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!exam) return notFound(user);
  const rows = await q.all(`
    SELECT st.id AS student_id, st.parent_id, u.name, a.score AS old_score
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN attempts a ON a.exam_id = ? AND a.student_id = st.id
    WHERE st.group_id = ?`, id, exam.group_id);
  let saved = 0;
  let notified = 0;
  for (const r of rows) {
    const raw = (b[`score_${r.student_id}`] || '').trim();
    if (raw === '') {
      if (r.old_score != null) await q.run('DELETE FROM attempts WHERE exam_id = ? AND student_id = ?', id, r.student_id);
      continue;
    }
    const score = Number(raw);
    if (isNaN(score)) continue;
    await q.run(`INSERT INTO attempts (exam_id, student_id, started_at, submitted_at, score, total, status) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT (exam_id, student_id) DO UPDATE SET score = EXCLUDED.score, total = EXCLUDED.total, status = 'graded', submitted_at = EXCLUDED.submitted_at`,
      id, r.student_id, nowISO(), nowISO(), score, Number(exam.total_marks || 20), 'graded');
    saved++;
    if (b.notify && r.old_score !== score && r.parent_id) {
      const title = `درجة ${exam.title}`;
      const bodyText = `رصد المدرس درجة ${r.name} في ${exam.title}: ${score} من ${exam.total_marks}.`;
      await q.run('INSERT INTO notifications (user_id, kind, title, body, created_at) VALUES (?,?,?,?,?)',
        r.parent_id, 'grade', title, bodyText, nowISO());
      await q.run('INSERT INTO outbox (to_user_id, to_address, subject, body, created_at) VALUES (?,?,?,?,?)',
        r.parent_id, null, `سلسلة الفارس — ${title}`, bodyText, nowISO());
      notified++;
    }
  }
  const msg = `اتحفظت ${saved} درجة${notified ? ` و${notified} إشعار` : ''}`;
  return redirect(`/t/exams/${id}?ok=${encodeURIComponent(msg)}`);
}

/* ---------------- صندوق الإشعارات المرسلة ---------------- */
async function outboxPage(request, user) {
  const ctx = await ctxFor(request, user);
  const emails = await q.all(`SELECT o.id, o.subject, o.to_address, o.created_at, o.body, u.name AS to_name
    FROM outbox o LEFT JOIN users u ON u.id = o.to_user_id ORDER BY o.id DESC LIMIT 60`);
  return outboxPageView({ ctx, emails: emails.map((e) => ({ ...e, status: 'مسجل' })) });
}

async function outboxDetailPage(request, user, id) {
  const ctx = await ctxFor(request, user);
  const email = await q.get(`SELECT o.*, u.name AS to_name FROM outbox o LEFT JOIN users u ON u.id = o.to_user_id WHERE o.id = ?`, id);
  if (!email) return notFound(user);
  return emailDetailPageView({ ctx, email: { ...email, status: 'مسجل' } });
}

/* ---------------- الطالب ---------------- */
async function myStudent(userId) {
  return await q.get(`SELECT st.id, st.code, st.group_id, st.paid_until, u.name, g.name AS class_name, s.name AS subject_name
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN groups g ON g.id = st.group_id LEFT JOIN subjects s ON s.id = g.subject_id
    WHERE st.user_id = ?`, userId);
}

async function studentGrades(studentId) {
  return await q.all(`SELECT e.title AS exam_title, COALESCE(e.opens_at, e.created_at) AS exam_date,
    a.score, COALESCE(NULLIF(e.total_marks,0), a.total, 20) AS total_marks
    FROM attempts a JOIN exams e ON e.id = a.exam_id
    WHERE a.student_id = ? AND a.status = 'graded' ORDER BY COALESCE(e.opens_at, e.created_at) DESC`, studentId);
}

async function studentAttendanceRows(studentId) {
  return await q.all(`SELECT cs.title, cs.starts_at AS session_date, a.status FROM attendance a
    JOIN class_sessions cs ON cs.id = a.session_id WHERE a.student_id = ? ORDER BY cs.starts_at DESC`, studentId);
}

function lockedPage(user, ctx, me) {
  return layout({
    user, active: '', title: 'الاشتراك', unread: ctx.unread,
    body: `<div class="empty"><span class="empty-ic">${icon('alert')}</span>
      <p>اشتراكك منتهي</p>
      <small>كلم أ / فارس المزين عشان تجدد الاشتراك، وبعدها الدروس والامتحانات هتفتح تاني.</small></div>`,
  });
}

async function studentHomePage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const sub = subState(me.paid_until);
  const lessons = await q.all(`SELECT l.id, l.title, l.ord AS order_index, l.created_at AS published_at, l.video_url,
    (SELECT name FROM subjects WHERE id = (SELECT subject_id FROM groups WHERE id = l.group_id)) AS subject_name
    FROM lessons l WHERE l.group_id = ? AND l.published = 1 ORDER BY l.ord DESC`, me.group_id);
  const mapped = lessons.map((l) => ({ ...l, poster_url: '', duration_label: '', attachments: 0 }));
  const grades = await studentGrades(me.id);
  const attendance = await studentAttendanceRows(me.id);
  const st = await attendanceStats(me.id);
  const stats = {
    attPct: st.attPct, absentCount: st.absent, lessonsCount: mapped.length,
    avg: grades.length ? Math.round((grades.reduce((s2, g) => s2 + Number(g.score), 0) / grades.length) * 10) / 10 : 0,
    avgTotal: grades.length ? Math.round(Number(grades[0].total_marks || 20)) : 20,
  };
  return studentHomeView({ ctx, me, stats, nextLesson: mapped[0] || null, grades, attendance, lessons: mapped, sub });
}

async function studentLessonsPage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const lessons = await q.all(`SELECT l.id, l.title, l.ord AS order_index, l.video_url,
    (SELECT name FROM subjects WHERE id = (SELECT subject_id FROM groups WHERE id = l.group_id)) AS subject_name
    FROM lessons l WHERE l.group_id = ? AND l.published = 1 ORDER BY l.ord`, me.group_id);
  const mapped = lessons.map((l) => ({ ...l, poster_url: '', duration_label: '', attachments: 0 }));
  return studentLessonsPageView({ ctx, lessons: mapped });
}

async function studentLessonPage(request, user, id) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  if (subState(me.paid_until).expired) return lockedPage(user, ctx, me);
  const lesson = await q.get(`SELECT l.*, l.ord AS order_index, l.body AS description,
    (SELECT name FROM subjects WHERE id = (SELECT subject_id FROM groups WHERE id = l.group_id)) AS subject_name
    FROM lessons l WHERE l.id = ? AND l.group_id = ? AND l.published = 1`, id, me.group_id);
  if (!lesson) return notFound(user);
  await q.run(`INSERT INTO lesson_views (lesson_id, student_id, first_at, last_at, seconds) VALUES (?,?,?,?,0)
    ON CONFLICT (lesson_id, student_id) DO UPDATE SET last_at = EXCLUDED.last_at`, id, me.id, nowISO(), nowISO());
  return studentLessonPageView({ ctx, lesson: { ...lesson, poster_url: '' }, attachments: [] });
}

async function studentGradesPage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const grades = await studentGrades(me.id);
  const stats = {
    avg: grades.length ? Math.round((grades.reduce((s2, g) => s2 + Number(g.score), 0) / grades.length) * 10) / 10 : 0,
    avgTotal: grades.length ? Math.round(Number(grades[0].total_marks || 20)) : 20,
  };
  return studentGradesPageView({ ctx, grades, stats });
}

async function studentAttendancePage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const rows = await studentAttendanceRows(me.id);
  const st = await attendanceStats(me.id);
  const stats = { attPct: st.attPct, presentCount: st.present, absentCount: st.absent, lateCount: st.late, sessionsCount: st.total };
  return studentAttendancePageView({ ctx, rows, stats });
}

/* ---------------- ولي الأمر ---------------- */
async function myChildren(userId) {
  return await q.all(`SELECT st.id, st.code, u.name, g.name AS class_name, s.name AS subject_name
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN groups g ON g.id = st.group_id LEFT JOIN subjects s ON s.id = g.subject_id
    WHERE st.parent_id = ? ORDER BY st.id`, userId);
}

function pickChild(children, url) {
  const want = Number((url && url.searchParams.get('child')) || 0);
  return children.find((c) => c.id === want) || children[0] || null;
}

async function parentStats(user, child) {
  if (!child) return { attPct: 0, absentCount: 0, avg: 0, avgTotal: 20, unread: await unreadCount(user) };
  const st = await attendanceStats(child.id);
  const grades = await studentGrades(child.id);
  return {
    attPct: st.attPct, absentCount: st.absent, unread: await unreadCount(user),
    avg: grades.length ? Math.round((grades.reduce((s2, g) => s2 + Number(g.score), 0) / grades.length) * 10) / 10 : 0,
    avgTotal: grades.length ? Math.round(Number(grades[0].total_marks || 20)) : 20,
  };
}

async function parentHomePage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const children = await myChildren(user.id);
  const child = pickChild(children, url);
  const notifications = await q.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 10', user.id);
  const grades = child ? await studentGrades(child.id) : [];
  const attendance = child ? await studentAttendanceRows(child.id) : [];
  const latestAbsence = notifications.find((n) => n.kind === 'absence') || null;
  const stats = await parentStats(user, child);
  if (!child) {
    return layout({
      user, active: '/p', title: 'الرئيسية', unread: ctx.unread,
      body: `<div class="page-head"><div><div class="eyebrow">متابعة ابنك</div><h1>أهلاً ${esc(user.name.split(' ')[0])}</h1></div></div>
        ${emptyState('مفيش طالب مربوط بحسابك', 'اطلب من المدرس يربط حسابك بابنك من صفحة الطالب')}`,
    });
  }
  return parentHomeView({ ctx, me: user, children, child, stats, notifications, grades, attendance, latestAbsence });
}

async function parentAttendancePage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const children = await myChildren(user.id);
  const child = pickChild(children, url);
  if (!child) return redirect('/p');
  const rows = await studentAttendanceRows(child.id);
  const st = await attendanceStats(child.id);
  const stats = { attPct: st.attPct, presentCount: st.present, absentCount: st.absent, lateCount: st.late };
  return parentAttendancePageView({ ctx, children, child, rows, stats });
}

async function parentGradesPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const children = await myChildren(user.id);
  const child = pickChild(children, url);
  if (!child) return redirect('/p');
  const grades = await studentGrades(child.id);
  const stats = await parentStats(user, child);
  return parentGradesPageView({ ctx, children, child, grades, stats });
}

async function parentNotificationsPage(request, user) {
  const ctx = await ctxFor(request, user);
  const notifications = await q.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60', user.id);
  return parentNotificationsPageView({ ctx, notifications });
}


/* ==================== بنك الأسئلة ==================== */
const OPTION_LETTERS = ['أ', 'ب', 'ج', 'د'];

function parseOptions(raw) {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

async function questionsPage(request, user, url) {
  const ctx = await ctxFor(request, user, url.searchParams.get('ok') ? { type: 'ok', text: url.searchParams.get('ok') } : null);
  const { classes, cls } = await classCtx(user, url);
  const lessons = cls ? await q.all('SELECT id, title FROM lessons WHERE group_id = ? ORDER BY ord, id', cls.id) : [];
  const rows = await q.all(`
    SELECT qb.*, l.title AS lesson_title FROM question_bank qb
    LEFT JOIN lessons l ON l.id = qb.lesson_id
    WHERE qb.created_by = ? ORDER BY qb.id DESC`, user.id);
  const body = `
  <div class="page-head">
    <div><div class="eyebrow">${plural(rows.length, ['سؤال واحد', 'سؤالان', 'أسئلة', 'سؤال'])}</div><h1>بنك الأسئلة</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/exams">${icon('arrow')}الامتحانات</a>
  </div>
  <p class="small muted mb-12" style="margin-top:-8px">اكتب أسئلة الاختيار من متعدد مرة واحدة، واستخدمها في أي امتحان. التصحيح بيتعمل أوتوماتيك.</p>
  ${rows.length ? rows.map((r) => {
    const opts = parseOptions(r.options_json);
    return `<div class="card mb-12">
      <div class="between">
        <div class="row-main">
          <div class="row-title">${esc(r.text)}</div>
          <div class="row-sub">${r.lesson_title ? esc(r.lesson_title) + ' · ' : ''}${r.points} درجة</div>
        </div>
        <form method="post" action="/t/questions/${r.id}/delete" class="inline-form" ${confirmAttr(`هتحذف السؤال نهائي: "${String(r.text || '').slice(0, 60)}". متأكد؟`)}><button class="btn btn-outline btn-sm" type="submit">حذف</button></form>
      </div>
      <div class="mt-12">
        ${opts.map((o, i) => `<div class="small" style="padding:5px 0;${String(i) === String(r.answer) ? 'color:var(--ok);font-weight:800' : 'color:var(--ink-soft)'}">${OPTION_LETTERS[i] || i}) ${esc(o)}${String(i) === String(r.answer) ? ' ✓' : ''}</div>`).join('')}
      </div>
    </div>`;
  }).join('') : emptyState('مفيش أسئلة لسه', 'ابدأ بإضافة أول سؤال من الفورم تحت')}

  ${sectionHead('سؤال جديد')}
  <form class="form-card" method="post" action="/t/questions">
    ${cls ? `<input type="hidden" name="class" value="${cls.id}">` : ''}
    <div class="field"><label for="text">نص السؤال</label>
      <textarea id="text" name="text" placeholder="مثال: في أي سنة قامت الحملة الفرنسية على مصر؟" required></textarea></div>
    ${[0, 1, 2, 3].map((i) => `<div class="field"><label for="opt${i}">الاختيار ${OPTION_LETTERS[i]}</label>
      <input class="input" id="opt${i}" name="opt${i}" placeholder="اكتب الاختيار" ${i < 2 ? 'required' : ''}></div>`).join('')}
    <div class="field-row">
      <div class="field"><label for="answer">الإجابة الصحيحة</label>
        <select id="answer" name="answer">
          ${OPTION_LETTERS.map((l, i) => `<option value="${i}">${l}</option>`).join('')}
        </select></div>
      <div class="field"><label for="points">الدرجة</label>
        <input class="input" id="points" name="points" type="number" min="1" value="1"></div>
    </div>
    <div class="field"><label for="lesson_id">الدرس (اختياري)</label>
      <select id="lesson_id" name="lesson_id">
        <option value="">بدون درس</option>
        ${lessons.map((l) => `<option value="${l.id}">${esc(l.title)}</option>`).join('')}
      </select></div>
    <button class="btn btn-primary btn-block" type="submit">${icon('plus')} إضافة السؤال</button>
  </form>`;
  return layout({ user, active: '/t/exams', title: 'بنك الأسئلة', body, unread: ctx.unread, flash: ctx.flash });
}

async function createQuestion(request, user) {
  const b = await formBody(request);
  const text = (b.text || '').trim();
  if (!text) return redirect('/t/questions?err=' + encodeURIComponent('اكتب نص السؤال'));
  const opts = [0, 1, 2, 3].map((i) => (b[`opt${i}`] || '').trim()).filter((x) => x !== '');
  if (opts.length < 2) return redirect('/t/questions?err=' + encodeURIComponent('لازم اختيارين على الأقل'));
  const answer = String(Math.min(Number(b.answer || 0), opts.length - 1));
  await q.run('INSERT INTO question_bank (type, text, options_json, answer, points, lesson_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
    'mcq', text, JSON.stringify(opts), answer, Number(b.points || 1), b.lesson_id ? Number(b.lesson_id) : null, user.id, nowISO());
  return redirect('/t/questions?ok=' + encodeURIComponent('السؤال اتضاف'));
}

async function deleteQuestion(request, user, id) {
  await q.run('DELETE FROM question_bank WHERE id = ? AND created_by = ?', id, user.id);
  return redirect('/t/questions?ok=' + encodeURIComponent('السؤال اتحذف'));
}

/* ==================== تركيب الامتحان ==================== */
async function examQuestionsPage(request, user, id, url) {
  const ctx = await ctxFor(request, user, url.searchParams.get('ok') ? { type: 'ok', text: url.searchParams.get('ok') } : null);
  const exam = await q.get(`SELECT e.* FROM exams e JOIN groups g ON g.id = e.group_id WHERE e.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!exam) return notFound(user);
  const chosen = await q.all('SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY ord', id);
  const bank = await q.all('SELECT * FROM question_bank WHERE created_by = ? ORDER BY id DESC', user.id);
  const chosenIds = new Set(chosen.map((c) => Number(c.bank_id)));
  const total = chosen.reduce((a, c) => a + Number(c.points), 0);
  const body = `
  <div class="page-head">
    <div><div class="eyebrow">${plural(chosen.length, ['سؤال واحد', 'سؤالعان', 'أسئلة', 'سؤال'])} · ${fmtNum(total)} درجة</div><h1>${esc(exam.title)}</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/exams/${exam.id}">${icon('arrow')}الامتحان</a>
  </div>
  ${chosen.length ? `<div class="card mb-12">
    <div class="small" style="font-weight:700;margin-bottom:10px">أسئلة الامتحان</div>
    ${chosen.map((c, i) => {
      const opts = parseOptions(c.options_json);
      return `<div class="between" style="padding:9px 0;border-bottom:1px dashed var(--line)">
        <div class="row-main">
          <div class="small" style="font-weight:600">${i + 1}. ${esc(c.text)}</div>
          <div class="tiny muted">الإجابة: ${esc(opts[Number(c.answer)] || '')} · ${c.points} درجة</div>
        </div>
        <form method="post" action="/t/exams/${exam.id}/questions/${c.ord}/delete" class="inline-form" ${confirmAttr(`هتشيل السؤال رقم ${c.ord} من الامتحان: "${String(c.text || '').slice(0, 60)}". متأكد؟`)}>
          <button class="btn btn-outline btn-sm" type="submit">حذف</button>
        </form>
      </div>`;
    }).join('')}
  </div>` : emptyState('الامتحان لسه من غير أسئلة', 'اختار أسئلة من البنك تحت')}

  ${sectionHead('أضف من البنك')}
  ${bank.length ? `<form class="form-card" method="post" action="/t/exams/${exam.id}/questions">
    ${bank.map((q2) => `<label class="flex" style="gap:9px;padding:8px 0;border-bottom:1px dashed var(--line);align-items:flex-start">
      <input type="checkbox" name="q" value="${q2.id}" ${chosenIds.has(Number(q2.id)) ? 'disabled' : ''}>
      <span class="row-main">
        <span class="small" style="font-weight:600">${esc(q2.text)}</span>
        <span class="tiny muted">${q2.points} درجة${chosenIds.has(Number(q2.id)) ? ' · مضاف' : ''}</span>
      </span>
    </label>`).join('')}
    <button class="btn btn-primary btn-block mt-12" type="submit">${icon('plus')} ضيف المختار للامتحان</button>
  </form>` : `<div class="card center"><a class="btn btn-outline" href="/t/questions">${icon('plus')} اكتب سؤال في البنك الأول</a></div>`}`;
  return layout({ user, active: '/t/exams', title: exam.title, body, unread: ctx.unread, flash: ctx.flash });
}

async function addExamQuestions(request, user, id) {
  const b = await formBody(request);
  const exam = await q.get(`SELECT e.* FROM exams e JOIN groups g ON g.id = e.group_id WHERE e.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!exam) return notFound(user);
  let ids = b.q;
  if (!ids) return redirect(`/t/exams/${id}/questions`);
  if (!Array.isArray(ids)) ids = [ids];
  const last = await q.get('SELECT COALESCE(MAX(ord),0)::int AS m FROM exam_questions WHERE exam_id = ?', id);
  let ord = Number(last.m);
  for (const qid of ids) {
    const qb = await q.get('SELECT * FROM question_bank WHERE id = ? AND created_by = ?', Number(qid), user.id);
    if (!qb) continue;
    ord += 1;
    await q.run('INSERT INTO exam_questions (exam_id, bank_id, ord, text, options_json, answer, points) VALUES (?,?,?,?,?,?,?)',
      id, qb.id, ord, qb.text, qb.options_json, qb.answer, qb.points);
  }
  const total = await q.get('SELECT COALESCE(SUM(points),0)::int AS t FROM exam_questions WHERE exam_id = ?', id);
  await q.run('UPDATE exams SET total_marks = ? WHERE id = ?', Number(total.t) || 1, id);
  return redirect(`/t/exams/${id}/questions?ok=` + encodeURIComponent('اتضافت الأسئلة'));
}

async function removeExamQuestion(request, user, id, ord) {
  const exam = await q.get(`SELECT e.id FROM exams e JOIN groups g ON g.id = e.group_id WHERE e.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!exam) return notFound(user);
  await q.run('DELETE FROM exam_questions WHERE exam_id = ? AND ord = ?', id, ord);
  const total = await q.get('SELECT COALESCE(SUM(points),0)::int AS t FROM exam_questions WHERE exam_id = ?', id);
  await q.run('UPDATE exams SET total_marks = ? WHERE id = ?', Number(total.t) || 1, id);
  return redirect(`/t/exams/${id}/questions?ok=` + encodeURIComponent('السؤال اتشال'));
}

/* ==================== الطالب: أداء الامتحان ==================== */
async function studentExamsPage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const rows = await q.all(`
    SELECT e.id, e.title, e.total_marks, e.created_at,
      (SELECT COUNT(*)::int FROM exam_questions eq WHERE eq.exam_id = e.id) AS qcount,
      a.score, a.status
    FROM exams e LEFT JOIN attempts a ON a.exam_id = e.id AND a.student_id = ?
    WHERE e.group_id = ? AND e.published = 1 ORDER BY e.created_at DESC`, me.id, me.group_id);
  const body = `
  <div class="page-head"><div><div class="eyebrow">${plural(rows.length, ['امتحان واحد', 'امتحانان', 'امتحانات', 'امتحان'])}</div><h1>الامتحانات</h1></div></div>
  ${rows.length ? rows.map((r) => `
    <a class="card card-link mb-12" href="${r.status === 'graded' ? `/s/exams/${r.id}/result` : `/s/exams/${r.id}`}">
      <div class="between">
        <div class="row-main">
          <div class="row-title">${esc(r.title)}</div>
          <div class="row-sub">${r.qcount} سؤال · من ${fmtNum(r.total_marks)}</div>
        </div>
        ${r.status === 'graded' ? `<span class="chip chip-ok">${fmtNum(r.score)} / ${fmtNum(r.total_marks)}</span>` : (Number(r.qcount) ? `<span class="chip chip-gold">ابدأ</span>` : `<span class="chip chip-muted">لسه</span>`)}
      </div>
    </a>`).join('') : emptyState('مفيش امتحانات لسه', 'المدرس هينشر الامتحانات هنا')}`;
  return layout({ user, active: '/s/grades', title: 'الامتحانات', body, unread: ctx.unread, flash: ctx.flash });
}

async function studentExamPage(request, user, id, url) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  if (subState(me.paid_until).expired) return lockedPage(user, ctx, me);
  const exam = await q.get('SELECT * FROM exams WHERE id = ? AND group_id = ? AND published = 1', id, me.group_id);
  if (!exam) return notFound(user);
  const done = await q.get("SELECT * FROM attempts WHERE exam_id = ? AND student_id = ? AND status = 'graded'", id, me.id);
  if (done) return redirect(`/s/exams/${id}/result`);
  const qs = await q.all('SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY ord', id);
  if (!qs.length) return redirect('/s/exams');
  const body = `
  <div class="page-head"><div><div class="eyebrow">${qs.length} سؤال · من ${fmtNum(exam.total_marks)}</div><h1>${esc(exam.title)}</h1></div>
    <a class="btn btn-outline btn-sm" href="/s/exams">${icon('arrow')}رجوع</a></div>
  <form method="post" action="/s/exams/${exam.id}">
    ${qs.map((qq, i) => {
      const opts = parseOptions(qq.options_json);
      return `<div class="card mb-12">
        <div class="small" style="font-weight:800;margin-bottom:10px">${i + 1}. ${esc(qq.text)} <span class="tiny muted">(${qq.points} درجة)</span></div>
        ${opts.map((o, oi) => `<label class="flex" style="gap:9px;padding:7px 0;align-items:center">
          <input type="radio" name="q_${qq.ord}" value="${oi}" required>
          <span class="small">${OPTION_LETTERS[oi] || oi}) ${esc(o)}</span>
        </label>`).join('')}
      </div>`;
    }).join('')}
    <button class="btn btn-primary btn-block" type="submit">${icon('check')} سلّم الامتحان</button>
  </form>`;
  return layout({ user, active: '/s/grades', title: exam.title, body, unread: ctx.unread, flash: ctx.flash });
}

async function submitExam(request, user, id) {
  const b = await formBody(request);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const exam = await q.get('SELECT * FROM exams WHERE id = ? AND group_id = ? AND published = 1', id, me.group_id);
  if (!exam) return notFound(user);
  const existing = await q.get("SELECT id FROM attempts WHERE exam_id = ? AND student_id = ? AND status = 'graded'", id, me.id);
  if (existing) return redirect(`/s/exams/${id}/result`);
  const qs = await q.all('SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY ord', id);
  if (!qs.length) return redirect('/s/exams');
  let score = 0;
  let total = 0;
  const graded = [];
  for (const qq of qs) {
    const choice = b[`q_${qq.ord}`];
    const correct = String(choice) === String(qq.answer) ? 1 : 0;
    const pts = correct ? Number(qq.points) : 0;
    score += pts;
    total += Number(qq.points);
    graded.push({ ord: qq.ord, choice: choice == null ? null : String(choice), correct, pts });
  }
  const ins = await q.run(`INSERT INTO attempts (exam_id, student_id, started_at, submitted_at, score, total, status)
    VALUES (?,?,?,?,?,?,?) ON CONFLICT (exam_id, student_id) DO UPDATE SET score = EXCLUDED.score, total = EXCLUDED.total,
    submitted_at = EXCLUDED.submitted_at, status = 'graded' RETURNING id`,
    id, me.id, nowISO(), nowISO(), score, total, 'graded');
  const attemptId = ins.meta.last_row_id || (await q.get('SELECT id FROM attempts WHERE exam_id = ? AND student_id = ?', id, me.id)).id;
  for (const g of graded) {
    await q.run(`INSERT INTO answers (attempt_id, ord, choice, is_correct, points) VALUES (?,?,?,?,?)
      ON CONFLICT (attempt_id, ord) DO UPDATE SET choice = EXCLUDED.choice, is_correct = EXCLUDED.is_correct, points = EXCLUDED.points`,
      attemptId, g.ord, g.choice, g.correct, g.pts);
  }
  const parent = await q.get('SELECT parent_id FROM students WHERE id = ?', me.id);
  if (parent && parent.parent_id) {
    const title = `نتيجة ${exam.title}`;
    const bodyText = `سلّم ${me.name} ${exam.title} وجاب ${score} من ${total}.`;
    await q.run('INSERT INTO notifications (user_id, kind, title, body, created_at) VALUES (?,?,?,?,?)',
      parent.parent_id, 'grade', title, bodyText, nowISO());
  }
  return redirect(`/s/exams/${id}/result`);
}

async function studentExamResult(request, user, id) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const exam = await q.get('SELECT * FROM exams WHERE id = ? AND group_id = ?', id, me.group_id);
  if (!exam) return notFound(user);
  const attempt = await q.get("SELECT * FROM attempts WHERE exam_id = ? AND student_id = ? AND status = 'graded'", id, me.id);
  if (!attempt) return redirect(`/s/exams/${id}`);
  const qs = await q.all('SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY ord', id);
  const ans = await q.all('SELECT * FROM answers WHERE attempt_id = ?', attempt.id);
  const byOrd = {};
  ans.forEach((a) => { byOrd[a.ord] = a; });
  const pctv = Number(attempt.total) ? Math.round((Number(attempt.score) / Number(attempt.total)) * 100) : 0;
  const body = `
  <div class="page-head"><div><div class="eyebrow">${esc(exam.title)}</div><h1>نتيجتك</h1></div>
    <a class="btn btn-outline btn-sm" href="/s/exams">${icon('arrow')}رجوع</a></div>
  <div class="card mb-12 center">
    ${scoreRing(Number(attempt.score), Number(attempt.total))}
    <div class="row-title mt-12">${fmtNum(attempt.score)} من ${fmtNum(attempt.total)} · ${pctv}%</div>
  </div>
  ${qs.map((qq, i) => {
    const opts = parseOptions(qq.options_json);
    const a = byOrd[qq.ord];
    const mine = a && a.choice != null ? opts[Number(a.choice)] : 'مفيش إجابة';
    const right = opts[Number(qq.answer)];
    return `<div class="card mb-8">
      <div class="small" style="font-weight:700">${i + 1}. ${esc(qq.text)}</div>
      <div class="tiny" style="color:${a && a.is_correct ? 'var(--ok)' : 'var(--bad)'};margin-top:6px">إجابتك: ${esc(mine)}</div>
      ${a && a.is_correct ? '' : `<div class="tiny muted">الصح: ${esc(right)}</div>`}
    </div>`;
  }).join('')}`;
  return layout({ user, active: '/s/grades', title: 'النتيجة', body, unread: ctx.unread, flash: ctx.flash });
}


/* ==================== الاشتراكات والمدفوعات ==================== */
const PAY_METHODS = { cash: 'كاش', vodafone: 'فودافون كاش', instapay: 'إنستاباي' };

function addMonths(dateISO, months) {
  const d = new Date(dateISO + 'T12:00:00Z');
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

function subState(paidUntil) {
  if (!paidUntil) return { label: 'مفيش اشتراك مسجل', tone: 'chip-muted', expired: false, days: null };
  const today = todayCairo();
  const diff = Math.round((new Date(paidUntil + 'T12:00:00Z') - new Date(today + 'T12:00:00Z')) / 86400000);
  if (diff < 0) return { label: `منتهي من ${Math.abs(diff)} يوم`, tone: 'chip-bad', expired: true, days: diff };
  if (diff <= 5) return { label: `باقي ${diff} يوم`, tone: 'chip-warn', expired: false, days: diff };
  return { label: `ساري لحد ${paidUntil}`, tone: 'chip-ok', expired: false, days: diff };
}

async function recordPayment(user, studentId, { amount, method, months, note }) {
  const st = await q.get('SELECT id, paid_until FROM students WHERE id = ?', studentId);
  if (!st) return null;
  const today = todayCairo();
  const base = st.paid_until && st.paid_until > today ? st.paid_until : today;
  const newUntil = addMonths(base, Math.max(1, Number(months) || 1));
  await q.run('INSERT INTO payments (student_id, amount, method, months, paid_at, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
    studentId, Number(amount) || 0, PAY_METHODS[method] ? method : 'cash', Number(months) || 1, today, note || null, user.id, nowISO());
  await q.run('UPDATE students SET paid_until = ? WHERE id = ?', newUntil, studentId);
  return newUntil;
}

function receiptText({ name, amount, paidAt, groupName }) {
  const d = new Date(paidAt + 'T12:00:00Z');
  const day = new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d);
  const time = new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(new Date());
  return `حضرتك، تم تسجيل دفع ${day} لـ ${name} بمبلغ ${amount} جنيه${groupName ? ' — ' + groupName : ''}، بتاريخ ${day} الساعة ${time}. أ / فارس المزين`;
}

async function markPaymentSent(request, user, studentId, payId) {
  const row = await q.get(`SELECT p.id FROM payments p JOIN students st ON st.id = p.student_id
    JOIN groups g ON g.id = st.group_id WHERE p.id = ? AND st.id = ? AND g.teacher_id = ?`, payId, studentId, user.id);
  if (!row) return notFound(user);
  await q.run('UPDATE payments SET wa_sent_at = ? WHERE id = ?', nowISO(), payId);
  return redirect(`/t/students/${studentId}?ok=` + encodeURIComponent('اتسجل إن إيصال الواتساب اتبعت'));
}

async function payStudent(request, user, id) {
  const b = await formBody(request);
  const owned = await q.get(`SELECT st.id FROM students st JOIN groups g ON g.id = st.group_id WHERE st.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!owned) return notFound(user);
  const until = await recordPayment(user, id, { amount: b.amount, method: b.method, months: b.months, note: b.note });
  return redirect(`/t/students/${id}?ok=` + encodeURIComponent(`اتسجل الدفع — الاشتراك ساري لحد ${until}`));
}

async function quickPay(request, user, id, url) {
  const st = await q.get(`SELECT st.id, st.paid_until, g.fee FROM students st JOIN groups g ON g.id = st.group_id
    WHERE st.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!st) return notFound(user);
  if (!Number(st.fee)) {
    return redirect(`/t/payments?${url.searchParams.get('class') ? 'class=' + url.searchParams.get('class') + '&' : ''}err=` + encodeURIComponent('حدّد مصاريف الشهر للصف الأول من صفحة الصفوف'));
  }
  const until = await recordPayment(user, id, { amount: st.fee, method: 'cash', months: 1 });
  const cls = url.searchParams.get('class');
  return redirect(`/t/payments?${cls ? 'class=' + cls + '&' : ''}ok=` + encodeURIComponent(`اتسجل الدفع — ساري لحد ${until}`));
}

async function paymentsPage(request, user, url) {
  const ctx = await ctxFor(request, user,
    url.searchParams.get('ok') ? { type: 'ok', text: url.searchParams.get('ok') }
      : (url.searchParams.get('err') ? { type: 'err', text: url.searchParams.get('err') } : null));
  const { classes, cls } = await classCtx(user, url);
  const rows = cls ? await q.all(`
    SELECT st.id, st.code, st.paid_until, u.name, pu.name AS parent_name, pu.phone AS parent_phone,
      (SELECT COALESCE(SUM(amount),0)::int FROM payments p WHERE p.student_id = st.id AND left(p.paid_at, 7) = ?) AS paid_this_month,
      (SELECT MAX(paid_at) FROM payments p WHERE p.student_id = st.id) AS last_paid,
      (SELECT p.id FROM payments p WHERE p.student_id = st.id ORDER BY p.id DESC LIMIT 1) AS last_pay_id,
      (SELECT p.wa_sent_at FROM payments p WHERE p.student_id = st.id ORDER BY p.id DESC LIMIT 1) AS last_wa,
      (SELECT p.amount FROM payments p WHERE p.student_id = st.id ORDER BY p.id DESC LIMIT 1) AS last_amount,
      (SELECT p.paid_at FROM payments p WHERE p.student_id = st.id ORDER BY p.id DESC LIMIT 1) AS last_pay_at
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN users pu ON pu.id = st.parent_id
    WHERE st.group_id = ? ORDER BY u.name`, todayCairo().slice(0, 7), cls.id) : [];
  const list = rows.map((r) => ({ ...r, state: subState(r.paid_until) }));
  const paidCount = list.filter((r) => Number(r.paid_this_month) > 0).length;
  const total = list.reduce((a, r) => a + Number(r.paid_this_month), 0);
  const body = `
  <div class="page-head">
    <div><div class="eyebrow">${esc(cls ? cls.name + ' · ' + cls.subject_name : '')}</div><h1>الاشتراكات</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/classes">${icon('arrow')}الصفوف</a>
  </div>
  ${classBarHtml(classes, cls && cls.id)}
  <div class="stat-grid mb-12">
    ${statTile({ label: 'دفعوا الشهر ده', value: `${paidCount} / ${list.length}`, icon: 'check', tone: 'gold' })}
    ${statTile({ label: 'المتاخرين', value: list.length - paidCount, icon: 'alert', tone: list.length - paidCount ? 'bad' : '' })}
    ${statTile({ label: 'المحصّل', value: `${fmtNum(total)} ج`, icon: 'chart' })}
    ${statTile({ label: 'مصاريف الشهر', value: `${fmtNum(cls && cls.fee ? cls.fee : 0)} ج`, icon: 'target' })}
  </div>
  ${list.length ? list.map((r) => `
    <div class="card mb-12">
      <div class="between">
        <div class="flex" style="min-width:0">
          ${avatar(r.name)}
          <div class="row-main">
            <div class="row-title">${esc(r.name)}</div>
            <div class="row-sub">${esc(r.code)}${r.last_paid ? ' · آخر دفع ' + esc(r.last_paid) : ' · مفيش دفع'}</div>
          </div>
        </div>
        <span class="chip ${r.state.tone}">${esc(r.state.label)}</span>
      </div>
      <div class="flex wrap mt-12" style="gap:8px">
        <form method="post" action="/t/payments/${r.id}/quick${cls ? '?class=' + cls.id : ''}" class="inline-form">
          <button class="btn btn-primary btn-sm" type="submit">${icon('check')} دفع الشهر${cls && cls.fee ? ' (' + fmtNum(cls.fee) + ' ج)' : ''}</button>
        </form>
        ${Number(r.paid_this_month) > 0 ? `<span class="chip chip-ok">دفع ${fmtNum(r.paid_this_month)} ج</span>` : ''}
        ${r.last_pay_id && Number(r.paid_this_month) > 0 ? (r.last_wa ? `<span class="chip chip-ok">${icon('check')} الإيصال اتبعت</span>` : `<a class="btn btn-soft btn-sm" href="/t/card2/payment/${r.id}/${r.last_pay_id}">${icon('bell')} إرسال الإيصال</a><form method="post" action="/t/students/${r.id}/pay/${r.last_pay_id}/wa" class="inline-form"><button class="btn btn-outline btn-sm" type="submit">تم</button></form>`) : ''}
        ${r.parent_phone ? `<a class="btn btn-soft btn-sm" href="${waLink(r.parent_phone, `حضرتك، اشتراك ${r.name} في ${cls ? cls.name : ''} لسه مستحق. أ / فارس المزين`)}" target="_blank" rel="noopener">${icon('bell')} واتساب</a>` : ''}
        <a class="btn btn-outline btn-sm" href="/t/students/${r.id}">فتح الطالب</a>
      </div>
    </div>`).join('') : emptyState('مفيش طلبة في الصف ده', 'ضيف طلبة الأول')}`;
  return layout({ user, active: '/t/students', title: 'الاشتراكات', body, unread: ctx.unread, flash: ctx.flash });
}

function classBarHtml(classes, currentId) {
  if (!classes || !classes.length) return '';
  return `<div class="classbar" role="tablist" aria-label="الصفوف">
    ${classes.map((c) => `<a class="classpill ${Number(c.id) === Number(currentId) ? 'is-on' : ''}" href="/t/payments?class=${c.id}">${esc(c.name)}</a>`).join('')}
  </div>`;
}

function subscriptionCard({ student, sub, payRows }) {
  return `
  <div class="card mb-12" style="border-color:${sub.expired ? 'rgba(175,42,34,.5)' : 'var(--line)'}">
    <div class="between">
      <div>
        <div class="row-title">${icon('target')} الاشتراك</div>
        <div class="row-sub">${esc(sub.label)}${student.paid_until ? ' · لحد ' + esc(student.paid_until) : ''}</div>
      </div>
      <span class="chip ${sub.tone}">${sub.expired ? 'منتهي' : student.paid_until ? 'ساري' : 'غير مسجل'}</span>
    </div>
    <form method="post" action="/t/students/${student.id}/pay" class="mt-12">
      <div class="field-row">
        <div class="field"><label for="amount">المبلغ (ج)</label>
          <input class="input" id="amount" name="amount" type="number" min="0" step="5" placeholder="150" required></div>
        <div class="field"><label for="months">عدد الشهور</label>
          <input class="input" id="months" name="months" type="number" min="1" max="12" value="1"></div>
      </div>
      <div class="field"><label for="method">طريقة الدفع</label>
        <select id="method" name="method">
          <option value="cash">كاش</option>
          <option value="vodafone">فودافون كاش</option>
          <option value="instapay">إنستاباي</option>
        </select></div>
      <button class="btn btn-primary btn-block" type="submit">${icon('check')} سجّل الدفع</button>
    </form>
    ${payRows.length ? `<div class="mt-12">
      <div class="tiny muted" style="font-weight:700;margin-bottom:6px">آخر المدفوعات</div>
      ${payRows.map((p, i) => `<div style="padding:8px 0;border-top:1px dashed var(--line)">
        <div class="between">
          <span class="tiny">${esc(p.paid_at)} · ${esc(PAY_METHODS[p.method] || p.method)}${Number(p.months) > 1 ? ' · ' + p.months + ' شهور' : ''}</span>
          <span class="small" style="font-weight:800">${fmtNum(p.amount)} ج</span>
        </div>
        ${i === 0 ? `<div class="flex mt-8" style="gap:8px">
          ${p.wa_sent_at ? `<span class="chip chip-ok">${icon('check')} الإيصال اتبعت</span>` : `<a class="btn btn-soft btn-sm" href="/t/card2/payment/${student.id}/${p.id}">${icon('bell')} إرسال الإيصال</a>
          <form method="post" action="/t/students/${student.id}/pay/${p.id}/wa" class="inline-form"><button class="btn btn-outline btn-sm" type="submit">تم</button></form>`}
        </div>` : ''}
      </div>`).join('')}
    </div>` : ''}
  </div>`;
}


/* ==================== بيانات الدخول والتسجيل ==================== */
const BASE_URL = 'https://alfaris.onrender.com';

function inviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

async function ensureInvite(classes) {
  for (const c of classes) {
    if (!c.invite_code) {
      const code = inviteCode();
      await q.run('UPDATE groups SET invite_code = ? WHERE id = ?', code, c.id);
      c.invite_code = code;
    }
  }
  return classes;
}

function loginInfoPage(request, user, id, url) {
  return (async () => {
    const ctx = await ctxFor(request, user);
    const st = await q.get(`
      SELECT st.id, st.code, st.paid_until, u.id AS user_id, u.name, u.email, u.phone, u.must_change_password,
        pu.id AS parent_user_id, pu.name AS parent_name, pu.phone AS parent_phone, g.name AS class_name
      FROM students st JOIN users u ON u.id = st.user_id
      LEFT JOIN users pu ON pu.id = st.parent_id
      LEFT JOIN groups g ON g.id = st.group_id AND g.teacher_id = ?
      WHERE st.id = ?`, user.id, id);
    if (!st) return notFound(user);
    const loginEmail = st.email || `${String(st.code).toLowerCase()}@alfaris.demo`;
    const studentCode = await latestCode(st.user_id);
    const parentCode = st.parent_user_id ? await latestCode(st.parent_user_id) : null;
    const codeLive = studentCode && !studentCode.used_at;
    const parentLive = parentCode && !parentCode.used_at;
    const justNew = url.searchParams.get('new') === '1';
    const n = Number(url.searchParams.get('n') || 0);
    const lines = [
      `بيانات الدخول على منصة سلسلة الفارس — أ / فارس المزين`,
      `اللينك: ${BASE_URL}/activate`,
      `كود التفعيل: ${codeLive ? studentCode.code : '(الكود اتستخدم — ادخل بكلمة السر بتاعتك من ' + BASE_URL + '/login)'}`,
      st.phone ? `أو رقم الموبايل: ${st.phone}` : '',
      ``,
      `الكود بيشتغل مرة واحدة بس، وبعدها تحدد كلمة سر خاصة بيك.`,
    ].filter(Boolean).join('\n');
    const target = st.phone || st.parent_phone || '';
    const body = `
    <div class="page-head">
      <div><div class="eyebrow">${esc(st.code)} · ${esc(st.class_name || '')}</div><h1>بيانات الدخول</h1></div>
      <a class="btn btn-outline btn-sm" href="/t/students/${st.id}">${icon('arrow')}رجوع</a>
    </div>
    ${justNew ? `<div class="flash flash-ok">${icon('check')}<span>اتعمل ${esc(st.name)}. الكود تحت — اطبعه أو ابعته دلوقتي، وبيشتغل مرة واحدة بس.</span></div>` : ''}
    <div class="card mb-12">
      <div class="kv"><span>الطالب</span><span>${esc(st.name)}</span></div>
      <div class="kv"><span>لينك الدخول</span><span dir="ltr" class="mono tiny">${BASE_URL}/activate</span></div>
      <div class="kv"><span>اسم الدخول</span><span dir="ltr" class="mono">${esc(loginEmail)}</span></div>
      ${st.phone ? `<div class="kv"><span>أو الموبايل</span><span dir="ltr" class="mono">${esc(st.phone)}</span></div>` : ''}
    </div>
    <div class="card mb-12" style="border-color:rgba(201,162,39,.5)">
      <div class="small" style="font-weight:700;margin-bottom:8px">كود التفعيل</div>
      ${codeLive ? `
        <div class="mono" style="font-size:30px;letter-spacing:3px;text-align:center;padding:14px 8px;background:#FFFDF6;border:1px dashed #C9A227;border-radius:14px" dir="ltr">${esc(studentCode.code)}</div>
        <div class="tiny muted center mt-8">بيشتغل مرة واحدة بس — بعد أول دخول بيتلغي</div>
        <div class="flex wrap mt-12" style="gap:8px">
          <button class="btn btn-outline btn-sm" type="button" data-copy="${esc(studentCode.code)}">${icon('file')} انسخ الكود</button>
          <button class="btn btn-outline btn-sm" type="button" onclick="window.print()">${icon('download')} اطبع</button>
          <form method="post" action="/t/students/${st.id}/code/new" class="inline-form" ${confirmAttr('هتلغي الكود الحالي وتعمل كود جديد. الكود القديم مش هيشتغل. متأكد؟')}>
            <button class="btn btn-outline btn-sm" type="submit">كود جديد</button>
          </form>
        </div>` : `
        <div class="chip chip-ok">الكود اتستخدم — الطالب دخل وحدد كلمة السر بتاعته</div>
        <form method="post" action="/t/students/${st.id}/code/new" class="mt-12" ${confirmAttr('هتعمل كود جديد للطالب، والكود القديم مش هيشتغل. متأكد؟')}>
          <button class="btn btn-outline btn-sm" type="submit">كود جديد (لو نسي كلمة السر)</button>
        </form>`}
    </div>
    ${parentLive ? `<div class="card mb-12">
      <div class="small" style="font-weight:700;margin-bottom:8px">كود ولي الأمر (${esc(st.parent_name || '')})</div>
      <div class="mono" style="font-size:22px;letter-spacing:2px;text-align:center;padding:10px;background:#FFFDF6;border:1px dashed #ddd;border-radius:12px" dir="ltr">${esc(parentCode.code)}</div>
      <div class="tiny muted center mt-8">بيشتغل مرة واحدة بس</div>
    </div>` : ''}
    <div class="card mb-12">
      <div class="small" style="font-weight:700;margin-bottom:10px">ابعت البيانات</div>
      ${target ? `<a class="btn btn-soft btn-block mb-8" href="${waLink(target, lines)}" target="_blank" rel="noopener">${icon('bell')} واتساب للطالب${st.phone ? '' : ' (على رقم ولي الأمر)'}</a>` : ''}
      ${st.parent_phone && st.phone ? `<a class="btn btn-soft btn-block" href="${waLink(st.parent_phone, lines)}" target="_blank" rel="noopener">${icon('bell')} واتساب لولي الأمر</a>` : ''}
      ${!target ? `<div class="tiny muted">مفيش رقم موبايل للطالب ولا لولي أمره — ضيف رقم من صفحة الطالب.</div>` : ''}
    </div>
    ${n ? `<a class="btn btn-outline btn-block" href="/t/students/new?n=${n}">${icon('plus')} طالب تالي</a>` : ''}
    <script>
    (function(){
      document.querySelectorAll('[data-copy]').forEach(function(b){
        b.addEventListener('click', function(){
          var v = b.getAttribute('data-copy');
          var done = function(){ b.textContent = 'اتنسخ'; setTimeout(function(){ b.textContent = 'انسخ الكود'; }, 1500); };
          if (navigator.clipboard) navigator.clipboard.writeText(v).then(done).catch(done); else done();
        });
      });
    })();
    </script>`;
    return layout({ user, active: '/t/students', title: 'بيانات الدخول', body, unread: ctx.unread });
  })();
}

async function regenStudentCode(request, user, id) {
  const st = await q.get(`SELECT st.id, st.user_id FROM students st JOIN groups g ON g.id = st.group_id
    WHERE st.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!st) return notFound(user);
  await freshLoginCode(st.user_id, user.id);
  await q.run('UPDATE users SET must_change_password = 1 WHERE id = ?', st.user_id);
  return redirect(`/t/students/${id}/login?new=1`);
}

function activatePage({ error = '', code = '' } = {}) {
  const body = `
  <div class="login-wrap">
    <div class="login-brand">
      <img class="brand-lockup" src="/icons/brand-lockup-t.png" alt="سلسلة الفارس في التاريخ والدراسات الاجتماعية — أ / فارس المزين">
      <p>دخول أول مرة بكود التفعيل</p>
    </div>
    <div class="login-card">
      <h2>كود التفعيل</h2>
      ${error ? `<div class="flash flash-err">${icon('alert')}<span>${esc(error)}</span></div>` : ''}
      <form method="post" action="/activate">
        <div class="field">
          <label for="code">الكود اللي بعته المدرس</label>
          <input class="input mono" id="code" name="code" dir="ltr" inputmode="text" autocapitalize="characters"
                 autocomplete="one-time-code" placeholder="XXXX-XXXX" value="${esc(code)}" required autofocus>
        </div>
        <button class="btn btn-primary btn-block" type="submit">دخول</button>
      </form>
      <p class="tiny muted mt-12 center">الكود بيشتغل مرة واحدة بس. بعد ما تدخل هتحدد كلمة سر خاصة بيك.</p>
      <p class="tiny muted mt-8 center"><a href="/login">عندي كلمة سر — دخول عادي</a></p>
    </div>
    <p class="login-foot">سلسلة الفارس — منصة تعليمية لمستر فارس</p>
  </div>`;
  return layout({ user: null, title: 'كود التفعيل', body, bodyClass: 'login-body', showNav: false });
}

async function activateSubmit(request) {
  const b = await formBody(request);
  const code = normCode(b.code);
  if (!code) return html(activatePage({ error: 'اكتب الكود الأول' }), 400);
  const row = await q.get(`SELECT lc.code, lc.used_at, u.id AS user_id, u.role, u.name
    FROM login_codes lc JOIN users u ON u.id = lc.user_id WHERE upper(lc.code) = ?`, code);
  if (!row) return html(activatePage({ error: 'الكود غلط — راجع الكود اللي المدرس بعتهولك', code }), 404);
  if (row.used_at) return html(activatePage({ error: 'الكود ده اتستخدم قبل كده. لو مش انت اللي استخدمته، كلم المدرس يعملك كود جديد.' }), 410);
  if (row.role === 'student') {
    const st = await q.get('SELECT approved FROM students WHERE user_id = ?', row.user_id);
    if (st && !Number(st.approved)) return html(activatePage({ error: 'حسابك لسه مستني موافقة المدرس' }), 403);
  }
  const burn = await q.run('UPDATE login_codes SET used_at = ? WHERE code = ? AND used_at IS NULL RETURNING code', nowISO(), row.code);
  if (!burn.meta.changes) return html(activatePage({ error: 'الكود ده اتستخدم قبل كده. لو مش انت اللي استخدمته، كلم المدرس يعملك كود جديد.' }), 410);
  await q.run('UPDATE users SET must_change_password = 1 WHERE id = ?', row.user_id);
  const sid = randomHex(24);
  await q.run('INSERT INTO auth_sessions (id,user_id,created_at,expires_at) VALUES (?,?,?,?)', sid, row.user_id, nowISO(), new Date(Date.now() + 30 * 86400000).toISOString());
  return redirect('/password', { 'Set-Cookie': cookie(SESSION_COOKIE, sid) });
}

async function passwordPage(request, user, url) {
  const ctx = await ctxFor(request, user, url.searchParams.get('err') ? { type: 'err', text: url.searchParams.get('err') } : null);
  const must = Number(user.must_change_password) === 1;
  const body = `
  <div class="page-head"><div><div class="eyebrow">${must ? 'أول دخول' : 'الأمان'}</div><h1>كلمة السر</h1></div></div>
  ${must ? `<p class="small muted mb-12" style="margin-top:-8px">الكود بتاعك اشتغل واتلغى خلاص. حدد كلمة سر خاصة بيك، وبعدها ادخل بيها في أي وقت.</p>` : ''}
  <form class="form-card" method="post" action="/password">
    <div class="field"><label for="password">كلمة السر الجديدة</label>
      <input class="input" id="password" name="password" type="password" minlength="6" required autofocus>
      <span class="hint">6 حروف أو أرقام على الأقل.</span></div>
    <div class="field"><label for="password2">تأكيد كلمة السر</label>
      <input class="input" id="password2" name="password2" type="password" minlength="6" required></div>
    <button class="btn btn-primary btn-block" type="submit">حفظ كلمة السر</button>
  </form>`;
  return layout({ user, active: '', title: 'كلمة السر', body, unread: ctx.unread, flash: ctx.flash });
}

async function savePassword(request, user) {
  const b = await formBody(request);
  const pw = (b.password || '').trim();
  if (pw.length < 6) return redirect('/password?err=' + encodeURIComponent('كلمة السر لازم 6 حروف على الأقل'));
  if (pw !== (b.password2 || '').trim()) return redirect('/password?err=' + encodeURIComponent('كلمتين السر مش زي بعض'));
  const h = await hashPassword(pw);
  await q.run('UPDATE users SET password_hash = ?, salt = ?, must_change_password = 0 WHERE id = ?', h.hash, h.salt, user.id);
  return redirect(homeFor(user));
}

async function joinPage(request, code, url) {
  const g = await q.get(`SELECT g.id, g.name, s.name AS subject_name, gr.name AS level, st.name AS stage
    FROM groups g JOIN subjects s ON s.id = g.subject_id JOIN grades gr ON gr.id = g.grade_id JOIN stages st ON st.id = gr.stage_id
    WHERE g.invite_code = ?`, code);
  if (!g) return html(layout({ user: null, title: 'لينك غلط', showNav: false, body: `<div class="empty"><p>اللينك مش صحيح</p><small>اطلب لينك جديد من المدرس</small></div>` }), 404);
  const done = url.searchParams.get('done');
  const err = url.searchParams.get('err');
  const body = `
  <div class="login-wrap">
    <div class="login-brand">
      <img class="brand-lockup" src="/brand-lockup-t.png" alt="سلسلة الفارس">
      <h1 style="font-size:20px">تسجيل طالب جديد</h1>
      <p>${esc(g.stage)} · ${esc(g.level)} · ${esc(g.name)}</p>
    </div>
    <div class="login-card">
      ${done ? `<div class="flash flash-ok">${icon('check')}<span>طلبك وصل — استنى موافقة المدرس، وبعدها هتقدر تدخل.</span></div>` : ''}
      ${err ? `<div class="flash flash-err">${icon('alert')}<span>${esc(err)}</span></div>` : ''}
      ${done ? `<a class="btn btn-primary btn-block mt-12" href="/login">صفحة الدخول</a>` : `
      <form method="post" action="/join/${esc(code)}">
        <div class="field"><label for="name">اسمك</label>
          <input class="input" id="name" name="name" placeholder="مثال: أحمد محمود" required></div>
        <div class="field"><label for="phone">رقم الموبايل</label>
          <input class="input" id="phone" name="phone" inputmode="tel" placeholder="01xxxxxxxxx" required>
          <span class="hint">هتدخل بيه بعد كده.</span></div>
        <div class="field"><label for="password">كلمة السر</label>
          <input class="input" id="password" name="password" type="password" minlength="6" required></div>
        <button class="btn btn-primary btn-block" type="submit">سجّل</button>
      </form>`}
    </div>
  </div>`;
  return html(layout({ user: null, title: 'تسجيل طالب', body, bodyClass: 'login-body', showNav: false }));
}

async function joinSubmit(request, code) {
  const b = await formBody(request);
  const g = await q.get('SELECT g.id FROM groups g WHERE g.invite_code = ?', code);
  if (!g) return redirect('/login');
  const name = (b.name || '').trim();
  const phone = (b.phone || '').trim();
  const pw = (b.password || '').trim();
  if (!name || !phone || pw.length < 6) return redirect(`/join/${code}?err=` + encodeURIComponent('اكمل البيانات — كلمة السر 6 حروف على الأقل'));
  const dup = await q.get('SELECT id FROM users WHERE phone = ?', phone);
  if (dup) return redirect(`/join/${code}?err=` + encodeURIComponent('الرقم ده مسجل قبل كده — كلم المدرس'));
  const h = await hashPassword(pw);
  const u = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at,must_change_password) VALUES (?,?,?,?,?,?,?,?)',
    'student', name, null, phone, h.hash, h.salt, nowISO(), 0);
  const last = await q.get("SELECT code FROM students WHERE code LIKE 'FAR-%' ORDER BY id DESC LIMIT 1");
  const nextNum = last && /(\d+)$/.test(last.code) ? Number(/(\d+)$/.exec(last.code)[1]) + 1 : 1001;
  await q.run('INSERT INTO students (user_id, group_id, code, joined_at, approved) VALUES (?,?,?,?,?)',
    u.meta.last_row_id, g.id, `FAR-${nextNum}`, nowISO(), 0);
  return redirect(`/join/${code}?done=1`);
}

async function approveStudent(request, user, id, url) {
  const st = await q.get(`SELECT st.id FROM students st JOIN groups g ON g.id = st.group_id WHERE st.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!st) return notFound(user);
  await q.run('UPDATE students SET approved = 1 WHERE id = ?', id);
  return redirect('/t/students?ok=' + encodeURIComponent('اتقبل الطالب'));
}

async function rejectStudent(request, user, id) {
  const st = await q.get(`SELECT st.id, st.user_id FROM students st JOIN groups g ON g.id = st.group_id WHERE st.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!st) return notFound(user);
  await q.run('DELETE FROM students WHERE id = ?', id);
  await q.run('DELETE FROM users WHERE id = ? AND role = ?', st.user_id, 'student');
  return redirect('/t/students?ok=' + encodeURIComponent('اتشال الطلب'));
}

function pendingBlock(pending) {
  if (!pending.length) return '';
  return `<div class="mt-24">
    <div class="section-head"><h2>طلبات تسجيل</h2><span class="tiny muted">${pending.length}</span></div>
    ${pending.map((p) => `<div class="card mb-12">
      <div class="between">
        <div class="row-main">
          <div class="row-title">${esc(p.name)}</div>
          <div class="row-sub">${esc(p.phone || '')} · ${esc(p.class_name || '')} · ${esc(p.code)}</div>
        </div>
      </div>
      <div class="flex mt-12" style="gap:8px">
        <form method="post" action="/t/students/${p.id}/approve" class="inline-form" ${confirmAttr(`تقبل طلب ${p.name}${p.phone ? ' (' + p.phone + ')' : ''}؟`)}><button class="btn btn-primary btn-sm" type="submit">${icon('check')} اقبل</button></form>
        <form method="post" action="/t/students/${p.id}/reject" class="inline-form" ${confirmAttr(`هتشيل طلب ${p.name}${p.phone ? ' (' + p.phone + ')' : ''} نهائي، وحسابه هيتمسح. متأكد؟`)}><button class="btn btn-outline btn-sm" type="submit">ارفض</button></form>
      </div>
    </div>`).join('')}
  </div>`;
}


/* ==================== كارت الإشعار بالصورة ==================== */
let _resvg;
async function loadResvg() {
  if (_resvg !== undefined) return _resvg;
  try {
    const mod = await import('@resvg/resvg-js');
    _resvg = mod.Resvg || (mod.default && mod.default.Resvg) || null;
  } catch { _resvg = null; }
  return _resvg;
}

let _seal = null;
function sealDataUri() {
  if (_seal !== null) return _seal;
  try {
    let f = 'public/icons/brand-stamp-sm.png';
    if (!fs.existsSync(f)) f = 'public/icons/brand-stamp.png';
    _seal = 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  } catch { _seal = ''; }
  return _seal;
}

function esc1(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function jsStr(v) { return JSON.stringify(String(v == null ? '' : v)).replace(/</g, '\\u003c'); }

function cardSvg({ title, kicker, lines, footer }) {
  const seal = sealDataUri();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3A0F3E"/><stop offset="1" stop-color="#4A1450"/>
    </linearGradient>
  </defs>
  <rect width="1080" height="1350" fill="url(#bg)"/>
  <rect x="36" y="36" width="1008" height="1278" rx="30" fill="none" stroke="#C9A227" stroke-width="4"/>
  <rect x="56" y="56" width="968" height="1238" rx="24" fill="none" stroke="#C9A227" stroke-width="1.5" opacity="0.5"/>
  ${seal ? `<image x="790" y="90" width="200" height="200" href="${seal}" preserveAspectRatio="xMidYMid meet"/>` : ''}
  <text y="200" font-family="Amiri, serif" font-size="42" fill="#E8C86A" direction="rtl" text-anchor="end" x="740">سلسلة الفارس</text>
  <text y="258" font-family="Cairo, sans-serif" font-size="26" fill="#D9C7A8" direction="rtl" text-anchor="end" x="740">في التاريخ والدراسات الاجتماعية</text>
  <line x1="120" y1="300" x2="960" y2="300" stroke="#C9A227" stroke-width="2" opacity="0.6"/>
  <text x="960" y="400" font-family="Cairo, sans-serif" font-size="28" fill="#C9A227" direction="rtl" text-anchor="end">${esc1(kicker)}</text>
  <text x="960" y="500" font-family="Amiri, serif" font-size="76" fill="#F5EAD3" direction="rtl" text-anchor="end">${esc1(title)}</text>
  ${lines.map((l, i) => `<text x="960" y="${620 + i * 92}" font-family="Cairo, sans-serif" font-size="40" fill="#F0E4CC" direction="rtl" text-anchor="end">${esc1(l)}</text>`).join('')}
  <line x1="120" y1="1140" x2="960" y2="1140" stroke="#C9A227" stroke-width="1.5" opacity="0.5"/>
  <text x="960" y="1210" font-family="Cairo, sans-serif" font-size="32" fill="#E8C86A" direction="rtl" text-anchor="end">${esc1(footer || 'أ / فارس المزين')}</text>
  <text x="120" y="1265" font-family="Cairo, sans-serif" font-size="24" fill="#B9A88A" direction="ltr" text-anchor="start">alfaris.onrender.com</text>
</svg>`;
}

async function svgToPng(svg) {
  const Resvg = await loadResvg();
  if (!Resvg) return null;
  try {
    const r = new Resvg(svg, {
      font: { fontFiles: ['public/fonts/Amiri-700.ttf', 'public/fonts/Cairo-700.ttf', 'public/fonts/Cairo-400.ttf'], loadSystemFonts: false },
      fitTo: { mode: 'width', value: 1080 },
    });
    return r.render().asPng();
  } catch { return null; }
}

function cardResponse(svg, png, name) {
  if (png) {
    return new Response(png, { status: 200, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Content-Disposition': `inline; filename="${name}.png"` } });
  }
  return new Response(svg, { status: 200, headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function absenceCardData(user, sessionId, studentId) {
  const row = await q.get(`
    SELECT a.status, cs.title, cs.starts_at, g.name AS class_name, gr.name AS grade_name,
      sb.name AS subject_name, u.name, st.code
    FROM attendance a JOIN class_sessions cs ON cs.id = a.session_id
    JOIN groups g ON g.id = cs.group_id
    LEFT JOIN grades gr ON gr.id = g.grade_id
    LEFT JOIN subjects sb ON sb.id = g.subject_id
    JOIN students st ON st.id = a.student_id JOIN users u ON u.id = st.user_id
    WHERE a.session_id = ? AND a.student_id = ? AND g.teacher_id = ?`, sessionId, studentId, user.id);
  if (!row) return null;
  return {
    kind: 'absence', row,
    svg: cardSvg({
      kicker: 'إشعار غياب',
      title: row.name,
      lines: [
        `غاب عن ${row.title}`,
        `المادة: ${row.subject_name || '—'}`,
        `${fmtDate(row.starts_at, { weekday: true })} — ${fmtTime(row.starts_at)}`,
        `الصف: ${row.grade_name || '—'} — ${row.class_name}`,
        `الكود: ${row.code}`,
      ],
    }),
  };
}

async function paymentCardData(user, studentId, payId) {
  const row = await q.get(`
    SELECT p.amount, p.method, p.paid_at, p.created_at, p.months, u.name, g.name AS class_name
    FROM payments p JOIN students st ON st.id = p.student_id JOIN users u ON u.id = st.user_id
    JOIN groups g ON g.id = st.group_id
    WHERE p.id = ? AND st.id = ? AND g.teacher_id = ?`, payId, studentId, user.id);
  if (!row) return null;
  const when = String(row.paid_at || '').length <= 10 ? row.created_at : row.paid_at;
  return {
    kind: 'payment', row,
    svg: cardSvg({
      kicker: 'إيصال دفع',
      title: row.name,
      lines: [
        `المبلغ: ${fmtNum(row.amount)} جنيه`,
        `${fmtDate(row.paid_at, { weekday: true })} — ${fmtTime(when)}`,
        `طريقة الدفع: ${PAY_METHODS[row.method] || row.method}`,
        row.class_name,
      ],
    }),
  };
}

async function cardPage(request, user, kind, a, b, url) {
  const ctx = await ctxFor(request, user);
  const data = kind === 'absence' ? await absenceCardData(user, a, b) : await paymentCardData(user, a, b);
  if (!data) return notFound(user);
  const png = await svgToPng(data.svg);
  const imgUrl = `/t/card2/${kind}/${a}/${b}.png`;
  const studentId = kind === 'absence' ? b : a;
  const info = await q.get(`SELECT su.name, su.phone AS student_phone, pu.phone AS parent_phone, pu.name AS parent_name
    FROM students st JOIN users su ON su.id = st.user_id LEFT JOIN users pu ON pu.id = st.parent_id WHERE st.id = ?`, studentId);
  const monthLabel = (() => {
    try {
      const when = kind === 'payment' ? (String(data.row.paid_at || '').length <= 10 ? data.row.created_at : data.row.paid_at) : data.row.starts_at;
      return new Intl.DateTimeFormat('ar-EG', { month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }).format(new Date(when));
    } catch { return ''; }
  })();
  const text = kind === 'absence'
    ? `حضرتك، ${data.row.name} غاب النهاردة عن ${data.row.title} (${data.row.subject_name || 'المادة'}) — ${fmtDate(data.row.starts_at, { weekday: true })} الساعة ${fmtTime(data.row.starts_at)}.\nمنصة سلسلة الفارس — أ / فارس المزين — 201019288598`
    : `حضرتك، إيصال دفع ${fmtNum(data.row.amount)} جنيه لـ ${data.row.name} عن شهر ${monthLabel} — بتاريخ ${fmtDate(data.row.paid_at, { weekday: true })} الساعة ${fmtTime(String(data.row.paid_at || '').length <= 10 ? data.row.created_at : data.row.paid_at)}.\nمنصة سلسلة الفارس — أ / فارس المزين — 201019288598`;
  const parentPhone = info && info.parent_phone ? String(info.parent_phone).trim() : '';
  const waHref = parentPhone ? waLink(parentPhone, text) : '';
  const body = `
  <div class="page-head">
    <div><div class="eyebrow">${kind === 'absence' ? 'إشعار غياب' : 'إيصال دفع'}</div><h1>الكارت</h1></div>
    <div class="flex" style="gap:8px;align-items:center">
      <span class="chip chip-muted" style="font-size:11px">${BUILD}</span>
      <a class="btn btn-outline btn-sm" href="${kind === 'absence' ? `/t/attendance/${a}` : `/t/students/${a}`}">${icon('arrow')}رجوع</a>
    </div>
  </div>
  <div id="shareRow" class="mt-12" style="display:none">
    <button class="btn btn-primary btn-block" type="button" id="shareBtn">${icon('bell')} ابعت صورة ${kind === 'absence' ? 'الغياب' : 'الإيصال'} على واتساب</button>
    <div class="tiny muted center mt-8">هيفتح شيت المشاركة والصورة جوه، من غير أي كلام. اختار واتساب بعدها شات ولي الأمر.</div>
  </div>
  <div id="fallbackRow" class="mt-12" style="display:none">
    <a class="btn btn-primary btn-block" id="saveBtn" href="${imgUrl}?v=${BUILD}" download="alfaris-${kind}.png">${icon('download')} ١) احفظ الصورة في معرض الصور</a>
    ${waHref
      ? `<a class="btn btn-soft btn-block mt-8" id="waBtn" href="${waHref}" target="_blank" rel="noopener">${icon('bell')} ٢) افتح شات ولي الأمر وارفق الصورة</a>
         <div class="tiny muted center mt-8">ده مسار احتياطي للمتصفحات اللي مش بتدعم إرسال الصورة مباشرة. الصورة مش بتتبعت لوحدها — هترفقها من المعرض.</div>`
      : `<div class="card mt-8" style="border-color:rgba(175,42,34,.4)">
           <div class="small" style="font-weight:700">مفيش رقم واتساب لولي الأمر</div>
           <div class="tiny muted mt-8">ضيف رقم ولي الأمر على بيانات الطالب، وبعدها الزرار هيفتح شاته على طول.</div>
           <a class="btn btn-primary btn-sm mt-12" href="/t/students/${studentId}/edit">${icon('plus')} ضيف رقم ولي الأمر</a>
         </div>`}
  </div>
  <div id="shareMsgWrap" class="small center mt-12" style="min-height:22px"></div>
  <img id="cardImg" src="${imgUrl}" alt="كارت" style="width:100%;border-radius:16px;box-shadow:0 10px 30px rgba(58,15,62,.18)">
  <div class="mt-12">
    <a class="btn btn-outline btn-block" href="${imgUrl}?v=${BUILD}" download="alfaris-${kind}.png">${icon('download')} احفظ الصورة في معرض الصور</a>
  </div>
  ${waHref ? `<div class="mt-8"><a class="btn btn-outline btn-block btn-sm" id="textBtn" href="${waHref}" target="_blank" rel="noopener">${icon('file')} ابعت رسالة نصية بس (بدون صورة)</a></div>` : ''}
  <script>
  (function(){
    const IMG = ${jsStr(imgUrl)};
    const NAME = ${jsStr(`alfaris-${kind}.png`)};
    const msg = document.getElementById('shareMsgWrap');
    const shareRow = document.getElementById('shareRow');
    const fallbackRow = document.getElementById('fallbackRow');
    const btn = document.getElementById('shareBtn');
    const TIP = 'المتصفح ده مش بيدعم إرسال الصورة مباشرة — احفظها من الزرار اللي تحت وارفقها من معرض الصور.';
    function probe() {
      try {
        if (!navigator.share || !navigator.canShare) return false;
        const f = new File([new Blob(['x'], { type: 'image/png' })], 'x.png', { type: 'image/png' });
        return !!navigator.canShare({ files: [f] });
      } catch (e) { return false; }
    }
    async function getFile() {
      const r = await fetch(IMG, { cache: 'no-store', credentials: 'same-origin' });
      if (!r.ok) throw new Error('png');
      const b = await r.blob();
      return new File([b], NAME, { type: 'image/png' });
    }
    const supported = probe();
    if (supported) {
      shareRow.style.display = '';
      fallbackRow.style.display = 'none';
      msg.textContent = '';
    } else {
      shareRow.style.display = 'none';
      fallbackRow.style.display = '';
      msg.textContent = TIP;
    }
    if (btn) btn.addEventListener('click', async function () {
      msg.textContent = 'بنجهز الصورة...';
      try {
        const file = await getFile();
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file] });
            msg.textContent = 'اتفتح شيت المشاركة — اختار واتساب وبعدها شات ولي الأمر.';
            return;
          } catch (e) {
            if (e && e.name === 'AbortError') { msg.textContent = 'اتلغت المشاركة.'; return; }
          }
        }
        shareRow.style.display = 'none';
        fallbackRow.style.display = '';
        msg.textContent = TIP;
      } catch (e) {
        shareRow.style.display = 'none';
        fallbackRow.style.display = '';
        msg.textContent = 'مش عارف أجهز الصورة من هنا. ' + TIP;
      }
    });
  })();
  </script>`;
  return layout({ user, active: '', title: 'كارت', body, unread: ctx.unread });
}

/* ---------------- مذكرة الدرس PDF باسم الطالب ---------------- */
async function noteStudentRow(studentId) {
  return await q.get(`SELECT u.name, st.code, g.name AS class_name, gr.name AS grade_name, s.name AS subject_name
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN groups g ON g.id = st.group_id
    LEFT JOIN grades gr ON gr.id = g.grade_id
    LEFT JOIN subjects s ON s.id = g.subject_id
    WHERE st.id = ?`, studentId);
}

function lessonNoteHtml({ student, lesson, back }) {
  const seal = sealDataUri();
  const paras = String(lesson.description || lesson.body || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const bodyText = paras.length
    ? paras.map((x) => `<p>${esc(x)}</p>`).join('')
    : '<p class="muted">مفيش محتوى مكتوب للدرس ده لسه.</p>';
  const today = fmtDate(nowISO(), { weekday: true, year: true });
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>مذكرة ${esc(lesson.title)} — ${esc(student.name)}</title>
  <link rel="stylesheet" href="/style.css">
  <style>
    @page { size: A4; margin: 14mm 12mm; }
    body { background:#fff; }
    .note { max-width: 780px; margin: 0 auto; padding: 24px; }
    .note-head { display:flex; align-items:center; justify-content:space-between; gap:16px; border-bottom:3px double var(--gold); padding-bottom:14px; }
    .note-brand { text-align:right }
    .note-brand .t { font-family:'Amiri',serif; font-size:26px; color:var(--plum-900); font-weight:700 }
    .note-brand .s { font-size:13px; color:var(--muted) }
    .note-seal { width:96px; height:96px; border-radius:50%; }
    .note-strip { display:flex; flex-wrap:wrap; gap:6px 18px; margin:16px 0 4px; font-size:13px; color:var(--ink-soft) }
    .note-strip b { color:var(--plum-900) }
    .note-title { font-family:'Amiri',serif; font-size:24px; margin:16px 0 10px; color:var(--plum-900) }
    .note-body p { font-size:15px; line-height:2.1; margin:0 0 12px; color:var(--ink) }
    .note-foot { margin-top:28px; border-top:1px solid var(--line); padding-top:10px; display:flex; justify-content:space-between; gap:12px; font-size:12px; color:var(--muted) }
    .noprint { display:flex; gap:8px; margin:0 0 18px; flex-wrap:wrap }
    @media print { .noprint { display:none !important } body { background:#fff } .note { padding:0; max-width:none } }
  </style></head><body>
  <div class="note">
    <div class="noprint">
      <button class="btn btn-primary btn-sm" type="button" onclick="window.print()">${icon('file')} طباعة / حفظ PDF</button>
      <a class="btn btn-outline btn-sm" href="${back}">${icon('arrow')} رجوع</a>
    </div>
    <div class="note-head">
      <div class="note-brand"><div class="t">سلسلة الفارس</div><div class="s">في التاريخ والدراسات الاجتماعية — أ / فارس المزين</div></div>
      ${seal ? `<img class="note-seal" src="${seal}" alt="">` : ''}
    </div>
    <div class="note-strip">
      <span>الطالب: <b>${esc(student.name)}</b></span>
      <span>الكود: <b>${esc(student.code)}</b></span>
      <span>الفصل: <b>${esc(student.class_name || '—')}</b></span>
      <span>الصف: <b>${esc(student.grade_name || '—')}</b></span>
      <span>المادة: <b>${esc(student.subject_name || '—')}</b></span>
      <span>التاريخ: <b>${today}</b></span>
    </div>
    <h1 class="note-title">${esc(lesson.title)}</h1>
    <div class="note-body">${bodyText}</div>
    <div class="note-foot"><span>سلسلة الفارس — alfaris.onrender.com</span><span>نسخة الطالب: ${esc(student.name)}</span></div>
  </div>
  </body></html>`;
}

async function studentLessonNote(request, user, id) {
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  if (subState(me.paid_until).expired) return lockedPage(user, await ctxFor(request, user), me);
  const lesson = await q.get(`SELECT l.* FROM lessons l WHERE l.id = ? AND l.group_id = ? AND l.published = 1`, id, me.group_id);
  if (!lesson) return notFound(user);
  const student = await noteStudentRow(me.id);
  if (!student) return notFound(user);
  return html(lessonNoteHtml({ student, lesson, back: `/s/lessons/${id}` }));
}

async function teacherLessonNote(request, user, id, url) {
  const ctx = await ctxFor(request, user);
  const lesson = await q.get(`SELECT l.* FROM lessons l JOIN groups g ON g.id = l.group_id WHERE l.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!lesson) return notFound(user);
  const studentId = Number(url.searchParams.get('student') || 0);
  if (!studentId) {
    const rows = await q.all(`SELECT st.id, u.name, st.code FROM students st JOIN users u ON u.id = st.user_id
      WHERE st.group_id = ? ORDER BY u.name`, lesson.group_id);
    const body = `
      <div class="page-head"><div><div class="eyebrow">مذكرة الدرس</div><h1>${esc(lesson.title)}</h1></div>
        <a class="btn btn-outline btn-sm" href="/t/lessons/${lesson.id}">${icon('arrow')}رجوع</a></div>
      <div class="card"><div class="tiny muted mb-8">اختار الطالب اللي عايز نسخة المذكرة باسمه:</div>
      ${rows.length ? rows.map((r) => `<a class="between" href="/t/lessons/${lesson.id}/note?student=${r.id}" style="padding:10px 0;border-bottom:1px dashed var(--line)">
        <div class="flex"><span class="notif-ic">${icon('user')}</span><div><div class="small" style="font-weight:600">${esc(r.name)}</div><div class="tiny muted">${esc(r.code)}</div></div></div>
        ${icon('arrow')}</a>`).join('') : '<div class="muted small center">مفيش طلبة في الفصل ده لسه</div>'}</div>`;
    return page(layout({ user, active: '/t/lessons', title: 'نسخة الطالب', body, unread: ctx.unread }));
  }
  const student = await noteStudentRow(studentId);
  const ok = await q.get(`SELECT 1 AS x FROM students WHERE id = ? AND group_id = ?`, studentId, lesson.group_id);
  if (!student || !ok) return notFound(user);
  return html(lessonNoteHtml({ student, lesson, back: `/t/lessons/${id}` }));
}

/* ---------------- الواجب ---------------- */
async function tHomeworkPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const cls = await q.all(`SELECT id, name FROM groups WHERE teacher_id = ? ORDER BY id`, user.id);
  const rows = await q.all(`SELECT h.id, h.title, h.due_at, g.name AS class_name,
      (SELECT count(*) FROM homework_submissions hs WHERE hs.homework_id = h.id AND hs.submitted_at IS NOT NULL) AS submitted,
      (SELECT count(*) FROM students st WHERE st.group_id = h.group_id) AS total
    FROM homework h JOIN groups g ON g.id = h.group_id
    WHERE g.teacher_id = ? ORDER BY COALESCE(h.due_at, h.created_at) DESC`, user.id);
  const body = `
  <div class="page-head"><div><div class="eyebrow">الواجب</div><h1>واجبات الفصول</h1></div></div>
  <div class="card mb-12">
    <form method="post" action="/t/homework">
      <div class="field"><label for="group_id">الفصل</label>
        <select id="group_id" name="group_id" required>
          ${cls.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
        </select></div>
      <div class="field"><label for="title">عنوان الواجب</label>
        <input id="title" name="title" placeholder="مثال: حل تدريبات الدرس الأول" required></div>
      <div class="field"><label for="due_at">آخر ميعاد</label>
        <input id="due_at" name="due_at" type="date"></div>
      <button class="btn btn-primary btn-block" type="submit">${icon('plus')} ضيف الواجب</button>
    </form>
  </div>
  ${sectionHead('الواجبات', `<span class="tiny muted">${rows.length}</span>`)}
  ${rows.length ? rows.map((r) => `
    <a class="card card-link mb-8" href="/t/homework/${r.id}">
      <div class="between">
        <div class="row-main"><div class="row-title">${esc(r.title)}</div>
          <div class="row-sub">${esc(r.class_name)}${r.due_at ? ' · آخر ميعاد ' + esc(r.due_at) : ''}</div></div>
        <span class="chip ${Number(r.total) > 0 && Number(r.submitted) >= Number(r.total) ? 'chip-ok' : 'chip-warn'}">${fmtNum(r.submitted)} / ${fmtNum(r.total)}</span>
      </div>
    </a>`).join('') : emptyState('مفيش واجبات لسه', 'ضيف أول واجب من الفورم فوق')}`;
  return page(layout({ user, active: '/t/homework', title: 'الواجب', body, unread: ctx.unread }));
}

async function createHomework(request, user) {
  const b = await formBody(request);
  const title = String(b.title || '').trim();
  const gid = Number(b.group_id || 0);
  const own = await q.get(`SELECT id FROM groups WHERE id = ? AND teacher_id = ?`, gid, user.id);
  if (!own) return redirect('/t/homework?err=' + encodeURIComponent('اختار فصل صحيح'));
  if (!title) return redirect('/t/homework?err=' + encodeURIComponent('اكتب عنوان الواجب'));
  await q.run(`INSERT INTO homework (group_id, title, due_at, created_at) VALUES (?,?,?,?)`, gid, title, String(b.due_at || '').trim() || null, nowISO());
  return redirect('/t/homework?ok=' + encodeURIComponent('الواجب اتضاف'));
}

async function tHomeworkDetail(request, user, id) {
  const ctx = await ctxFor(request, user);
  const hw = await q.get(`SELECT h.*, g.name AS class_name FROM homework h JOIN groups g ON g.id = h.group_id
    WHERE h.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!hw) return notFound(user);
  const rows = await q.all(`SELECT st.id, u.name, st.code, hs.submitted_at, hs.score, hs.feedback, hs.note,
      (SELECT count(*) FROM homework_photos p WHERE p.homework_id = ? AND p.student_id = st.id) AS photos
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN homework_submissions hs ON hs.homework_id = ? AND hs.student_id = st.id
    WHERE st.group_id = ? ORDER BY u.name`, id, id, hw.group_id);
  const body = `
  <div class="page-head"><div><div class="eyebrow">${esc(hw.class_name)}</div><h1>${esc(hw.title)}</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/homework">${icon('arrow')}رجوع</a></div>
  <div class="card mb-12"><div class="tiny muted">${hw.due_at ? 'آخر ميعاد: ' + esc(hw.due_at) : 'مفيش ميعاد محدد'} · ${fmtNum(rows.filter((r) => r.submitted_at).length)} سلموا من ${fmtNum(rows.length)}</div></div>
  ${rows.length ? rows.map((r) => `
    <div class="card mb-8">
      <div class="between mb-8">
        <div class="row-main"><div class="row-title">${esc(r.name)}</div><div class="row-sub">${esc(r.code)}</div></div>
        <span class="chip ${r.submitted_at ? 'chip-ok' : 'chip-muted'}">${r.submitted_at ? 'سلّم' : 'لسه'}</span>
      </div>
      ${Number(r.photos) ? `<div class="flex" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
        ${Array.from({ length: Number(r.photos) }, (_, i) => `<a href="/t/homework/${hw.id}/photo/${r.id}/${i + 1}" target="_blank"><img src="/t/homework/${hw.id}/photo/${r.id}/${i + 1}" alt="" style="width:96px;height:96px;object-fit:cover;border-radius:12px;border:1px solid var(--line)"></a>`).join('')}
      </div>` : ''}
      ${r.note ? `<div class="tiny muted mb-8">ملاحظة الطالب: ${esc(r.note)}</div>` : ''}
      <form method="post" action="/t/homework/${hw.id}/grade" class="flex" style="gap:8px;flex-wrap:wrap">
        <input type="hidden" name="student_id" value="${r.id}">
        <input name="score" type="number" min="0" max="100" value="${r.score == null ? '' : fmtNum(r.score)}" placeholder="الدرجة" style="max-width:110px">
        <input name="feedback" value="${esc(r.feedback || '')}" placeholder="ملاحظة للمدرس" style="flex:1;min-width:160px">
        <button class="btn btn-soft btn-sm" type="submit">حفظ</button>
      </form>
    </div>`).join('') : emptyState('مفيش طلبة في الفصل ده', '')}`;
  return page(layout({ user, active: '/t/homework', title: hw.title, body, unread: ctx.unread }));
}

async function gradeHomework(request, user, id) {
  const b = await formBody(request);
  const hw = await q.get(`SELECT h.id FROM homework h JOIN groups g ON g.id = h.group_id WHERE h.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!hw) return notFound(user);
  const sid = Number(b.student_id || 0);
  const score = b.score === '' || b.score == null ? null : Number(b.score);
  await q.run(`INSERT INTO homework_submissions (homework_id, student_id, note, submitted_at, score, feedback, marked_at)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT (homework_id, student_id) DO UPDATE SET score = EXCLUDED.score, feedback = EXCLUDED.feedback, marked_at = EXCLUDED.marked_at`,
    id, sid, null, null, score, String(b.feedback || '').trim() || null, nowISO());
  return redirect(`/t/homework/${id}?ok=` + encodeURIComponent('الدرجة اتحفظت'));
}

async function homeworkPhoto(request, user, hid, sid, seq) {
  let ok = null;
  if (user.role === 'teacher') {
    ok = await q.get(`SELECT 1 AS x FROM homework h JOIN groups g ON g.id = h.group_id WHERE h.id = ? AND g.teacher_id = ?`, hid, user.id);
  } else {
    const me = await myStudent(user.id);
    if (me) { sid = Number(me.id); ok = { x: 1 }; }
  }
  if (!ok) return notFound(user);
  const row = await q.get(`SELECT mime, data FROM homework_photos WHERE homework_id = ? AND student_id = ? AND seq = ?`, hid, sid, seq);
  if (!row) return notFound(user);
  const bytes = Buffer.from(row.data, 'base64');
  return new Response(bytes, { status: 200, headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=600' } });
}

async function sHomeworkPage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const rows = await q.all(`SELECT h.id, h.title, h.due_at,
      (SELECT submitted_at FROM homework_submissions hs WHERE hs.homework_id = h.id AND hs.student_id = ?) AS submitted_at,
      (SELECT score FROM homework_submissions hs WHERE hs.homework_id = h.id AND hs.student_id = ?) AS score
    FROM homework h WHERE h.group_id = ? ORDER BY COALESCE(h.due_at, h.created_at) DESC`, me.id, me.id, me.group_id);
  const body = `
  <div class="page-head"><div><div class="eyebrow">الواجب</div><h1>واجباتي</h1></div><span class="chip chip-muted">${plural(rows.length, ['واجب واحد','واجبان','واجبات','واجب'])}</span></div>
  ${rows.length ? rows.map((r) => `
    <a class="card card-link mb-8" href="/s/homework/${r.id}">
      <div class="between">
        <div class="row-main"><div class="row-title">${esc(r.title)}</div>
          <div class="row-sub">${r.due_at ? 'آخر ميعاد ' + esc(r.due_at) : 'مفيش ميعاد محدد'}</div></div>
        <span class="chip ${r.submitted_at ? 'chip-ok' : 'chip-warn'}">${r.submitted_at ? (r.score == null ? 'اتسلّم' : fmtNum(r.score) + ' درجة') : 'لسه'}</span>
      </div>
    </a>`).join('') : emptyState('مفيش واجبات لسه', 'المدرس هينزل الواجب هنا')}`;
  return page(layout({ user, active: '/s/homework', title: 'الواجب', body, unread: ctx.unread, flash: ctx.flash }));
}

async function sHomeworkDetail(request, user, id) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const hw = await q.get(`SELECT * FROM homework WHERE id = ? AND group_id = ?`, id, me.group_id);
  if (!hw) return notFound(user);
  const sub = await q.get(`SELECT * FROM homework_submissions WHERE homework_id = ? AND student_id = ?`, id, me.id);
  const photos = await q.all(`SELECT seq FROM homework_photos WHERE homework_id = ? AND student_id = ? ORDER BY seq`, id, me.id);
  const body = `
  <div class="page-head"><div><div class="eyebrow">واجب</div><h1>${esc(hw.title)}</h1></div>
    <a class="btn btn-outline btn-sm" href="/s/homework">${icon('arrow')}رجوع</a></div>
  <div class="card mb-12">
    <div class="tiny muted mb-8">${hw.due_at ? 'آخر ميعاد: ' + esc(hw.due_at) : 'مفيش ميعاد محدد'}</div>
    ${sub && sub.submitted_at ? `<div class="chip chip-ok mb-8">سلّمت ${esc(fmtDateTime(sub.submitted_at))}</div>` : '<div class="chip chip-warn mb-8">لسه ما سلّمتش</div>'}
    ${sub && sub.score != null ? `<div class="small">درجتك: <b>${fmtNum(sub.score)}</b>${sub.feedback ? ' — ' + esc(sub.feedback) : ''}</div>` : ''}
  </div>
  ${photos.length ? `<div class="card mb-12"><div class="tiny muted mb-8">صورك المرفوعة</div><div class="flex" style="gap:8px;flex-wrap:wrap">
    ${photos.map((p) => `<img src="/s/homework/${hw.id}/photo/${p.seq}" alt="" style="width:96px;height:96px;object-fit:cover;border-radius:12px;border:1px solid var(--line)">`).join('')}
  </div></div>` : ''}
  <div class="card">
    <div class="tiny muted mb-8">ارفع صورة الحل (لحد 3 صور). الصورة بتتصغر على الموبايل قبل الرفع.</div>
    <input type="file" id="hwFile" accept="image/*" capture="environment" class="mb-8">
    <textarea id="hwNote" rows="2" placeholder="ملاحظة للمدرس (اختياري)" class="mb-8" style="width:100%"></textarea>
    <button class="btn btn-primary btn-block" type="button" id="hwSend">${icon('plus')} ارفع الصورة</button>
    <div class="tiny muted center mt-12" id="hwMsg"></div>
  </div>
  <script>
  (function(){
    const LIMIT = 2600000;
    const fileEl = document.getElementById('hwFile');
    const noteEl = document.getElementById('hwNote');
    const msg = document.getElementById('hwMsg');
    const btn = document.getElementById('hwSend');
    async function shrink(file) {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.82);
    }
    btn.addEventListener('click', async function () {
      const f = fileEl.files && fileEl.files[0];
      if (!f) { msg.textContent = 'اختار صورة الأول'; return; }
      msg.textContent = 'بنرفع الصورة...';
      try {
        const data = await shrink(f);
        if (data.length > LIMIT) { msg.textContent = 'الصورة كبيرة أوي — جرب صورة تانية'; return; }
        const r = await fetch(location.pathname + '/submit', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: data, note: noteEl.value })
        });
        const j = await r.json();
        if (!r.ok) { msg.textContent = j.error || 'حصلت مشكلة'; return; }
        msg.textContent = 'اترفعت. هيفتح الصفحة تاني...';
        location.reload();
      } catch (e) { msg.textContent = 'مش عارف أرفع الصورة — جرب تاني'; }
    });
  })();
  </script>`;
  return page(layout({ user, active: '/s/homework', title: hw.title, body, unread: ctx.unread }));
}

async function sHomeworkSubmit(request, user, id) {
  const me = await myStudent(user.id);
  const bad = (m) => new Response(JSON.stringify({ error: m }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  if (!me) return bad('مش موجود');
  const hw = await q.get(`SELECT id FROM homework WHERE id = ? AND group_id = ?`, id, me.group_id);
  if (!hw) return bad('الواجب مش موجود');
  const b = await formBody(request);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String(b.image || ''));
  if (!m) return bad('الصورة مش مقروءة');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > 2600000) return bad('الصورة كبيرة');
  const cnt = await q.get(`SELECT COALESCE(MAX(seq), 0) AS n FROM homework_photos WHERE homework_id = ? AND student_id = ?`, id, me.id);
  const seq = Number(cnt.n) + 1;
  if (seq > 3) return bad('مسموح بـ3 صور بس');
  await q.run(`INSERT INTO homework_photos (homework_id, student_id, seq, mime, data, byte_size, created_at) VALUES (?,?,?,?,?,?,?)`,
    id, me.id, seq, m[1], m[2], bytes.length, nowISO());
  await q.run(`INSERT INTO homework_submissions (homework_id, student_id, note, submitted_at)
    VALUES (?,?,?,?)
    ON CONFLICT (homework_id, student_id) DO UPDATE SET note = COALESCE(EXCLUDED.note, homework_submissions.note), submitted_at = EXCLUDED.submitted_at`,
    id, me.id, String(b.note || '').trim() || null, nowISO());
  return new Response(JSON.stringify({ ok: true, seq }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

async function saveLessonProgress(request, user, id) {
  const me = await myStudent(user.id);
  const bad = (m) => new Response(JSON.stringify({ error: m }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  if (!me) return bad('مش موجود');
  const lesson = await q.get(`SELECT id FROM lessons WHERE id = ? AND group_id = ? AND published = 1`, id, me.group_id);
  if (!lesson) return bad('الدرس مش موجود');
  const b = await formBody(request);
  const seconds = Math.max(0, Math.min(86400, Math.round(Number(b.seconds) || 0)));
  const percent = Math.max(0, Math.min(100, Math.round(Number(b.percent) || 0)));
  const done = percent >= 90 ? nowISO() : null;
  await q.run(`INSERT INTO lesson_views (lesson_id, student_id, first_at, last_at, seconds, percent, completed_at)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT (lesson_id, student_id) DO UPDATE SET
      last_at = EXCLUDED.last_at,
      seconds = GREATEST(lesson_views.seconds, EXCLUDED.seconds),
      percent = GREATEST(lesson_views.percent, EXCLUDED.percent),
      completed_at = COALESCE(lesson_views.completed_at, EXCLUDED.completed_at)`,
    id, me.id, nowISO(), nowISO(), seconds, percent, done);
  return new Response(JSON.stringify({ ok: true, percent }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

/* ---------------- النقاط والمتصدرين ---------------- */
function weekSince() {
  return new Date(Date.now() - 7 * 86400000).toISOString();
}

async function classPoints(groupId, since) {
  const rows = await q.all(`SELECT st.id, u.name, st.code,
      COALESCE((SELECT SUM(CASE a.status WHEN 'present' THEN 10 WHEN 'late' THEN 5 ELSE 0 END)
        FROM attendance a JOIN class_sessions cs ON cs.id = a.session_id
        WHERE a.student_id = st.id AND cs.starts_at >= ?), 0)::int AS att_pts,
      COALESCE((SELECT COUNT(*) * 15 FROM homework_submissions hs JOIN homework h ON h.id = hs.homework_id
        WHERE hs.student_id = st.id AND hs.submitted_at >= ?
          AND (h.due_at IS NULL OR substr(hs.submitted_at, 1, 10) <= h.due_at)), 0)::int AS hw_pts,
      COALESCE((SELECT SUM(GREATEST(0, ROUND(100.0 * at.score / NULLIF(at.total, 0)) / 10)) FROM attempts at
        WHERE at.student_id = st.id AND at.submitted_at >= ?), 0)::int AS exam_pts
    FROM students st JOIN users u ON u.id = st.user_id
    WHERE st.group_id = ? ORDER BY u.name`, since, since, since, groupId);
  return rows.map((r) => ({ ...r, total: Number(r.att_pts) + Number(r.hw_pts) + Number(r.exam_pts) }))
    .sort((a, b) => b.total - a.total || String(a.name).localeCompare(String(b.name), 'ar'));
}

async function leaderboardPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const classes = await q.all(`SELECT id, name FROM groups WHERE teacher_id = ? ORDER BY id`, user.id);
  if (!classes.length) return notFound(user);
  const cls = classes.find((c) => String(c.id) === String(url.searchParams.get('class'))) || classes[0];
  const since = weekSince();
  const rows = await classPoints(cls.id, since);
  const medal = (i) => (i === 0 ? '1' : i === 1 ? '2' : i === 2 ? '3' : String(i + 1));
  const body = `
  <div class="page-head"><div><div class="eyebrow">آخر 7 أيام</div><h1>النقاط والمتصدرين</h1></div></div>
  ${classes.length > 1 ? `<div class="classbar" role="tablist" aria-label="الفصول">${classes.map((c) => `<a class="chip ${c.id === cls.id ? 'chip-gold' : 'chip-muted'}" href="/t/leaderboard?class=${c.id}">${esc(c.name)}</a>`).join('')}</div>` : ''}
  <div class="card mb-12">
    <div class="tiny muted">الحساب: حضور 10 (متأخر 5) · واجب في الميعاد 15 · امتحان لحد 10 حسب النسبة.</div>
  </div>
  ${rows.length ? `<div class="card">
    ${rows.map((r, i) => `
      <a class="flex" href="/t/students/${r.id}" style="align-items:center;padding:10px 0;${i ? 'border-top:1px dashed var(--line)' : ''}">
        <span style="min-width:34px;font-weight:900;color:var(--plum-900)">${medal(i)}</span>
        <div class="row-main"><div class="row-title">${esc(r.name)}</div>
          <div class="row-sub">حضور ${fmtNum(r.att_pts)} · واجب ${fmtNum(r.hw_pts)} · امتحانات ${fmtNum(r.exam_pts)}</div></div>
        <span class="chip chip-gold">${fmtNum(r.total)} نقطة</span>
      </a>`).join('')}
  </div>` : emptyState('مفيش طلبة في الفصل ده', 'ضيف طلبة الأول')}`;
  return page(layout({ user, active: '/t/leaderboard', title: 'المتصدرين', body, unread: ctx.unread }));
}

async function studentPointsPage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const since = weekSince();
  const rows = await classPoints(me.group_id, since);
  const idx = rows.findIndex((r) => Number(r.id) === Number(me.id));
  const mine = idx >= 0 ? rows[idx] : { att_pts: 0, hw_pts: 0, exam_pts: 0, total: 0 };
  const body = `
  <div class="page-head"><div><div class="eyebrow">آخر 7 أيام</div><h1>نقاطي</h1></div></div>
  <div class="card mb-12 center">
    <div style="font-size:40px;font-weight:900;color:var(--plum-900)">${fmtNum(mine.total)}</div>
    <div class="small muted">نقطة${idx >= 0 ? ` · ترتيبك ${idx + 1} من ${rows.length}` : ''}</div>
  </div>
  <div class="grid-2">
    <div class="card center"><div class="tiny muted">حضور</div><div class="row-title">${fmtNum(mine.att_pts)}</div></div>
    <div class="card center"><div class="tiny muted">واجب في الميعاد</div><div class="row-title">${fmtNum(mine.hw_pts)}</div></div>
    <div class="card center"><div class="tiny muted">امتحانات</div><div class="row-title">${fmtNum(mine.exam_pts)}</div></div>
  </div>
  ${sectionHead('متصدرو الفصل')}
  <div class="card">
    ${rows.slice(0, 10).map((r, i) => `
      <div class="flex" style="align-items:center;padding:9px 0;${i ? 'border-top:1px dashed var(--line)' : ''}">
        <span style="min-width:30px;font-weight:900;color:var(--plum-900)">${i + 1}</span>
        <div class="row-main"><div class="row-title">${esc(r.name)}${Number(r.id) === Number(me.id) ? ' (أنت)' : ''}</div></div>
        <span class="chip chip-gold">${fmtNum(r.total)}</span>
      </div>`).join('')}
  </div>`;
  return page(layout({ user, active: '/s/points', title: 'نقاطي', body, unread: ctx.unread }));
}

/* ---------------- الطلبة حسب الصف ---------------- */
/* ---------------- الطلبة: صف واحد في المرة + حضور اليوم ---------------- */
async function daySessionId(groupId, day) {
  const found = await q.get('SELECT id FROM class_sessions WHERE group_id = ? AND auto_day = ?', groupId, day);
  if (found) return found.id;
  const ins = await q.run(`INSERT INTO class_sessions (group_id, title, starts_at, duration_min, created_at, auto_day)
    VALUES (?,?,?,?,?,?)`, groupId, `حضور يوم ${day}`, `${day}T09:00:00`, 0, nowISO(), day);
  return ins.meta.last_row_id;
}

const DAY_STATUS = { present: 'حاضر', absent: 'غايب', late: 'متأخر', excused: 'بعذر' };

async function saveDayAttendance(user, student, status, { edit = false } = {}) {
  const day = todayCairo();
  const before = await q.get('SELECT status, marked_at FROM day_attendance WHERE student_id = ? AND day = ?', student.id, day);
  if (before && !edit) return { blocked: true, before };
  await q.run(`INSERT INTO day_attendance (student_id, day, status, marked_at, marked_by) VALUES (?,?,?,?,?)
    ON CONFLICT (student_id, day) DO UPDATE SET status = EXCLUDED.status, edited_at = EXCLUDED.marked_at,
      marked_by = EXCLUDED.marked_by, edits = day_attendance.edits + 1`,
    student.id, day, status, nowISO(), user.id);
  await q.run(`INSERT INTO attendance_log (student_id, day, old_status, new_status, action, by_user, at)
    VALUES (?,?,?,?,?,?,?)`, student.id, day, before ? before.status : null, status, before ? 'edit' : 'mark', user.id, nowISO());
  const sessionId = await daySessionId(student.group_id, day);
  await q.run(`INSERT INTO attendance (session_id, student_id, status, marked_at) VALUES (?,?,?,?)
    ON CONFLICT (session_id, student_id) DO UPDATE SET status = EXCLUDED.status, marked_at = EXCLUDED.marked_at`,
    sessionId, student.id, status, nowISO());
  return { ok: true, sessionId };
}

async function studentsByGradePage(request, user, url) {
  const ctx = await ctxFor(request, user,
    url.searchParams.get('ok') ? { type: 'ok', text: url.searchParams.get('ok') }
      : (url.searchParams.get('err') ? { type: 'err', text: url.searchParams.get('err') } : null));
  const day = todayCairo();
  const search = (url.searchParams.get('q') || '').trim();
  const like = `%${search}%`;
  const gradeList = await q.all(`
    SELECT gr.id, gr.name, COUNT(st.id)::int AS students
    FROM groups g JOIN grades gr ON gr.id = g.grade_id
    LEFT JOIN students st ON st.group_id = g.id
    WHERE g.teacher_id = ? GROUP BY gr.id, gr.name ORDER BY gr.ord, gr.id`, user.id);
  const wantGrade = Number(url.searchParams.get('grade') || 0);
  const grade = gradeList.find((g) => Number(g.id) === wantGrade) || gradeList[0] || null;
  if (!grade) {
    const body = `<div class="page-head"><div><h1>الطلبة</h1></div></div>${emptyState('مفيش صفوف لسه', 'اعمل صف من صفحة الفصول والمواد الأول')}`;
    return page(layout({ user, active: '/t/students', title: 'الطلبة', body, unread: ctx.unread, flash: ctx.flash }));
  }
  const rows = await q.all(`
    SELECT st.id, st.code, u.name, g.id AS group_id, g.name AS class_name, g.fee, st.paid_until,
      da.status AS day_status, da.marked_at AS day_marked_at, da.edited_at AS day_edited_at, da.edits AS day_edits,
      (SELECT cs.id FROM class_sessions cs WHERE cs.group_id = st.group_id AND cs.auto_day = ?) AS day_session_id,
      (SELECT COALESCE(SUM(p.amount), 0)::int FROM payments p WHERE p.student_id = st.id
        AND to_char(p.paid_at::timestamp, 'YYYY-MM') = to_char(CURRENT_DATE, 'YYYY-MM')) AS paid_month,
      (SELECT p.id FROM payments p WHERE p.student_id = st.id
        AND to_char(p.paid_at::timestamp, 'YYYY-MM') = to_char(CURRENT_DATE, 'YYYY-MM') ORDER BY p.id DESC LIMIT 1) AS pay_id
    FROM students st JOIN users u ON u.id = st.user_id JOIN groups g ON g.id = st.group_id
    LEFT JOIN day_attendance da ON da.student_id = st.id AND da.day = ?
    WHERE g.teacher_id = ? AND g.grade_id = ? AND st.approved = 1 AND (? = '' OR u.name LIKE ? OR st.code LIKE ?)
    ORDER BY u.name`, day, day, user.id, grade.id, search, like, like);
  const pending = await q.all(`
    SELECT st.id, st.code, u.name, u.phone, g.name AS class_name, gr.name AS grade_name
    FROM students st JOIN users u ON u.id = st.user_id JOIN groups g ON g.id = st.group_id
    LEFT JOIN grades gr ON gr.id = g.grade_id
    WHERE g.teacher_id = ? AND st.approved = 0 ORDER BY st.id`, user.id);
  const marked = rows.filter((r) => r.day_status).length;
  const editId = Number(url.searchParams.get('edit') || 0);
  const timeOf = (iso) => (iso ? new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '');

  const rowHtml = (r) => {
    const locked = !!r.day_status;
    const editing = editId === Number(r.id);
    return `
    <div class="card mb-8" style="padding:12px${locked ? ';background:#FFFDF6' : ''}">
      <div class="between mb-8">
        <div class="row-main">
          <div class="row-title">${esc(r.name)}</div>
          <div class="row-sub">${esc(r.class_name)} · ${esc(r.code)}</div>
        </div>
        <span class="chip ${Number(r.paid_month) > 0 ? 'chip-ok' : 'chip-bad'}">${Number(r.paid_month) > 0 ? 'مدفوع' : 'متأخر'}</span>
      </div>
      ${locked && !editing ? `
        <div class="between">
          <span class="chip ${r.day_status === 'present' ? 'chip-ok' : r.day_status === 'absent' ? 'chip-bad' : 'chip-warn'}">
            ${icon(r.day_status === 'present' ? 'check' : 'alert')} ${DAY_STATUS[r.day_status] || r.day_status} · ${timeOf(r.day_marked_at)}${Number(r.day_edits) ? ' · اتعدل' : ''}
          </span>
          <div class="flex" style="gap:6px">
            <a class="btn btn-outline btn-sm" href="/t/students?grade=${grade.id}&edit=${r.id}">تعديل</a>
            ${r.day_status === 'absent' && r.day_session_id ? `<a class="btn btn-soft btn-sm" href="/t/card2/absence/${r.day_session_id}/${r.id}">صورة الغياب</a>` : ''}
          </div>
        </div>
        <div class="flex mt-8" style="gap:6px;opacity:.45">
          <button class="btn btn-sm btn-outline" type="button" disabled>حاضر</button>
          <button class="btn btn-sm btn-outline" type="button" disabled>غايب</button>
        </div>` : `
        <form method="post" action="/t/students/${r.id}/day" class="flex" style="gap:6px">
          <input type="hidden" name="grade" value="${grade.id}">
          ${editing ? `<input type="hidden" name="edit" value="1">` : ''}
          <button class="btn btn-sm btn-primary" name="status" value="present" type="submit"
            ${editing ? confirmAttr(`هتغيّر حضور ${r.name} من «${DAY_STATUS[r.day_status] || ''}» لـ«حاضر». التغيير بيتسجل باسمك. متأكد؟`) : ''}>حاضر</button>
          <button class="btn btn-sm btn-soft" name="status" value="absent" type="submit"
            ${editing ? confirmAttr(`هتغيّر حضور ${r.name} من «${DAY_STATUS[r.day_status] || ''}» لـ«غايب». التغيير بيتسجل باسمك. متأكد؟`) : ''}>غايب</button>
          ${editing ? `<a class="btn btn-sm btn-outline" href="/t/students?grade=${grade.id}">إلغاء</a>` : ''}
        </form>`}
      ${editing ? `<div class="tiny muted mt-8">${icon('alert')} هيتسجل إنك عدّلت حضور ${esc(r.name)} النهاردة (${esc(r.day_marked_at ? timeOf(r.day_marked_at) : '')}).</div>` : ''}
      <div class="flex wrap mt-8" style="gap:6px">
        ${Number(r.paid_month) > 0
          ? (r.pay_id ? `<a class="btn btn-outline btn-sm" href="/t/card2/payment/${r.id}/${r.pay_id}">الإيصال</a>` : '')
          : `<form method="post" action="/t/students/${r.id}/pay-now" class="inline-form"><button class="btn btn-outline btn-sm" type="submit">دفع الشهر${r.fee ? ' (' + fmtNum(r.fee) + ' ج)' : ''}</button></form>`}
        <a class="btn btn-outline btn-sm" href="/t/students/${r.id}">فتح</a>
      </div>
    </div>`;
  };

  const body = `
  <div class="page-head">
    <div><div class="eyebrow">${esc(fmtDate(new Date(), { weekday: true }))} · ${plural(rows.length, ['طالب واحد', 'طالبان', 'طلبة', 'طالب'])}</div><h1>${esc(grade.name)}</h1></div>
    <a class="btn btn-primary btn-sm" href="/t/students/new">${icon('plus')} طالب</a>
  </div>
  <div class="flex wrap mb-12" style="gap:6px">
    ${gradeList.map((g) => `<a class="chip ${Number(g.id) === Number(grade.id) ? 'chip-gold' : 'chip-muted'}" href="/t/students?grade=${g.id}">${esc(g.name)} · ${fmtNum(g.students)}</a>`).join('')}
  </div>
  <div class="card mb-12" style="padding:12px">
    <div class="between">
      <div class="row-main">
        <div class="row-title" style="font-size:15px">حضور النهاردة — ${esc(grade.name)}</div>
        <div class="row-sub">مسجل ${fmtNum(marked)} من ${fmtNum(rows.length)} · ${esc(day)}</div>
      </div>
      <span class="chip ${marked === rows.length && rows.length ? 'chip-ok' : 'chip-warn'}">${rows.length ? Math.round((marked / rows.length) * 100) : 0}%</span>
    </div>
    <div class="tiny muted mt-8">الحضور بيتقفل بعد التسجيل لحد نص الليل، وبعدها يوم جديد بيبدأ فاضي.</div>
  </div>
  <form method="get" action="/t/students" class="mb-12">
    <input type="hidden" name="grade" value="${grade.id}">
    <input name="q" value="${esc(search)}" placeholder="دوّر باسم الطالب أو الكود" style="width:100%">
  </form>
  ${rows.length ? rows.map(rowHtml).join('') : emptyState(`مفيش طلبة في ${grade.name}`, 'ضيف طالب من الزرار فوق، أو غيّر الصف من الشرائط اللي فوق')}`;
  return page(layout({ user, active: '/t/students', title: `الطلبة · ${grade.name}`, body, unread: ctx.unread, flash: ctx.flash }) + pendingBlock(pending));
}

async function markStudentDay(request, user, id) {
  const b = await formBody(request);
  const gradeParam = b.grade ? `&grade=${Number(b.grade)}` : '';
  const st = await q.get(`SELECT st.id, st.group_id FROM students st JOIN groups g ON g.id = st.group_id WHERE st.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!st) return notFound(user);
  const status = ['present', 'absent', 'late', 'excused'].includes(b.status) ? b.status : 'present';
  const edit = String(b.edit || '') === '1';
  const res = await saveDayAttendance(user, st, status, { edit });
  if (res.blocked) return redirect(`/t/students?grade=${Number(b.grade) || 0}${gradeParam ? '' : ''}&err=` + encodeURIComponent('اتسجل خلاص النهاردة — استخدم «تعديل» لو غلط'));
  return redirect(`/t/students?grade=${Number(b.grade) || 0}&ok=` + encodeURIComponent(status === 'absent' ? 'اتسجل غياب النهاردة' : 'اتسجل حضور النهاردة'));
}

async function payNow(request, user, id) {
  const st = await q.get(`SELECT st.id, g.fee FROM students st JOIN groups g ON g.id = st.group_id WHERE st.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!st) return notFound(user);
  if (!Number(st.fee)) return redirect('/t/students?err=' + encodeURIComponent('حدّد مصاريف الشهر للفصل الأول من صفحة الفصول'));
  await recordPayment(user, id, { amount: Number(st.fee), method: 'cash', months: 1 });
  const p = await q.get(`SELECT id FROM payments WHERE student_id = ? ORDER BY id DESC LIMIT 1`, id);
  if (p) return redirect(`/t/card2/payment/${id}/${p.id}`);
  return redirect('/t/students?ok=' + encodeURIComponent('اتسجل الدفع'));
}

/* ---------------- الشهادات ---------------- */
let _qrLib;
async function qrSvg(text) {
  try {
    if (_qrLib === undefined) {
      try { const m = await import('qrcode'); _qrLib = m.default || m; } catch { _qrLib = null; }
    }
    if (!_qrLib) return '';
    return await _qrLib.toString(text, { type: 'svg', margin: 0, width: 220, errorCorrectionLevel: 'M' });
  } catch { return ''; }
}

async function certHtml({ name, title, date, code, verifyUrl, back }) {
  const seal = sealDataUri();
  const qr = await qrSvg(verifyUrl);
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>شهادة ${esc(name)}</title>
  <link rel="stylesheet" href="/style.css">
  <style>
    @page { size: A4 landscape; margin: 8mm; }
    body { background:#EFE7D8; }
    .cert { width: 1040px; max-width: 100%; margin: 16px auto; background:#F5EAD3; border:3px solid var(--gold); border-radius:18px; padding:26px 34px; position:relative; box-shadow:0 14px 40px rgba(58,15,62,.18) }
    .cert:before { content:''; position:absolute; inset:10px; border:1px solid rgba(201,162,39,.55); border-radius:12px; pointer-events:none }
    .cert-head { display:flex; align-items:center; justify-content:space-between; gap:18px }
    .cert-brand .t { font-family:'Amiri',serif; font-size:30px; color:var(--plum-900); font-weight:700 }
    .cert-brand .s { font-size:13px; color:#6B5B68 }
    .cert-seal { width:112px; height:112px; border-radius:50% }
    .cert-title { text-align:center; font-family:'Amiri',serif; font-size:34px; color:var(--plum-900); margin:14px 0 4px }
    .cert-sub { text-align:center; font-size:13px; color:#6B5B68; letter-spacing:1px }
    .cert-name { text-align:center; font-family:'Amiri',serif; font-size:44px; color:#2B0B2E; margin:16px 0 6px }
    .cert-line { text-align:center; font-size:15px; color:#3B2F3A; line-height:2 }
    .cert-foot { display:flex; align-items:flex-end; justify-content:space-between; gap:16px; margin-top:22px }
    .cert-sign { text-align:center; font-size:13px; color:#3B2F3A }
    .cert-sign b { display:block; font-family:'Amiri',serif; font-size:20px; color:var(--plum-900) }
    .cert-qr { text-align:center; font-size:10px; color:#6B5B68 }
    .cert-qr .qr-box { width:110px; height:110px; margin:0 auto 4px; background:#fff; padding:4px; border-radius:8px }
    .cert-qr .qr-box svg { width:100%; height:100%; display:block }
    .noprint { display:flex; gap:8px; justify-content:center; margin:14px auto }
    @media print { .noprint { display:none !important } body { background:#fff } .cert { box-shadow:none; margin:0; width:auto } }
  </style></head><body>
  <div class="noprint">
    <button class="btn btn-primary btn-sm" type="button" onclick="window.print()">${icon('file')} طباعة / حفظ PDF</button>
    ${back ? `<a class="btn btn-outline btn-sm" href="${back}">${icon('arrow')} رجوع</a>` : ''}
  </div>
  <div class="cert">
    <div class="cert-head">
      <div class="cert-brand"><div class="t">سلسلة الفارس</div><div class="s">في التاريخ والدراسات الاجتماعية — أ / فارس المزين</div></div>
      ${seal ? `<img class="cert-seal" src="${seal}" alt="">` : ''}
    </div>
    <div class="cert-title">شهادة إتمام</div>
    <div class="cert-sub">CERTIFICATE OF COMPLETION</div>
    <div class="cert-name">${esc(name)}</div>
    <div class="cert-line">أتمّ بنجاح دراسة<br><b>${esc(title)}</b><br>في ${esc(date)}</div>
    <div class="cert-foot">
      <div class="cert-qr">
        ${qr ? `<div class="qr-box">${qr}</div>` : ''}
        امسح الكود للتحقق<br>${esc(verifyUrl.replace(/^https?:\/\//, ''))}
      </div>
      <div class="cert-sign"><b>أ / فارس المزين</b>مدرس التاريخ والدراسات الاجتماعية</div>
    </div>
  </div>
  </body></html>`;
}

function certVerifyUrl(code) {
  return `https://alfaris.onrender.com/verify/${code}`;
}

async function certRow(id) {
  return await q.get(`SELECT c.*, u.name, g.name AS class_name FROM certificates c
    JOIN students st ON st.id = c.student_id JOIN users u ON u.id = st.user_id
    LEFT JOIN groups g ON g.id = st.group_id WHERE c.id = ?`, id);
}

async function issueCertificate(request, user, studentId) {
  const st = await q.get(`SELECT st.id, u.name, g.name AS class_name, g.teacher_id
    FROM students st JOIN users u ON u.id = st.user_id JOIN groups g ON g.id = st.group_id
    WHERE st.id = ? AND g.teacher_id = ?`, studentId, user.id);
  if (!st) return notFound(user);
  const code = randomHex(6).toUpperCase();
  const title = st.class_name ? `منهج ${st.class_name}` : 'منهج سلسلة الفارس';
  const r = await q.run(`INSERT INTO certificates (code, student_id, title, issued_at, teacher_id) VALUES (?,?,?,?,?)`,
    code, studentId, title, nowISO(), user.id);
  const id = r.meta ? r.meta.last_row_id : (await q.get(`SELECT id FROM certificates WHERE code = ?`, code)).id;
  return redirect(`/t/certificates/${id}`);
}

async function teacherCertificatesPage(request, user) {
  const ctx = await ctxFor(request, user);
  const rows = await q.all(`SELECT c.id, c.code, c.title, c.issued_at, u.name, g.name AS class_name
    FROM certificates c JOIN students st ON st.id = c.student_id JOIN users u ON u.id = st.user_id
    JOIN groups g ON g.id = st.group_id WHERE g.teacher_id = ? ORDER BY c.id DESC`, user.id);
  const body = `
  <div class="page-head"><div><div class="eyebrow">${plural(rows.length, ['شهادة واحدة', 'شهادتان', 'شهادات', 'شهادة'])}</div><h1>الشهادات</h1></div></div>
  ${rows.length ? `<div class="card">
    ${rows.map((r, i) => `<a class="flex" href="/t/certificates/${r.id}" style="align-items:center;padding:10px 0;${i ? 'border-top:1px dashed var(--line)' : ''}">
      <div class="row-main"><div class="row-title">${esc(r.name)}</div>
        <div class="row-sub">${esc(r.title)} · ${esc(fmtDate(r.issued_at))} · ${esc(r.code)}</div></div>
      ${icon('arrow')}
    </a>`).join('')}
  </div>` : emptyState('مفيش شهادات لسه', 'افتح صفحة الطالب واطلع له شهادة')}`;
  return page(layout({ user, active: '/t/certificates', title: 'الشهادات', body, unread: ctx.unread }));
}

async function teacherCertificatePage(request, user, id) {
  const c = await q.get(`SELECT c.*, u.name FROM certificates c JOIN students st ON st.id = c.student_id
    JOIN users u ON u.id = st.user_id JOIN groups g ON g.id = st.group_id WHERE c.id = ? AND g.teacher_id = ?`, id, user.id);
  if (!c) return notFound(user);
  return html(await certHtml({ name: c.name, title: c.title, date: fmtDate(c.issued_at, { year: true }), code: c.code, verifyUrl: certVerifyUrl(c.code), back: '/t/certificates' }));
}

async function studentCertificatesPage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const rows = await q.all(`SELECT id, code, title, issued_at FROM certificates WHERE student_id = ? ORDER BY id DESC`, me.id);
  const body = `
  <div class="page-head"><div><div class="eyebrow">${plural(rows.length, ['شهادة واحدة', 'شهادتان', 'شهادات', 'شهادة'])}</div><h1>شهاداتي</h1></div></div>
  ${rows.length ? rows.map((r) => `<a class="card card-link mb-8" href="/s/certificates/${r.id}">
      <div class="between"><div class="row-main"><div class="row-title">${esc(r.title)}</div>
        <div class="row-sub">${esc(fmtDate(r.issued_at, { year: true }))}</div></div>${icon('arrow')}</div>
    </a>`).join('') : emptyState('مفيش شهادات لسه', 'الشهادة بتطلع من المدرس بعد إتمام المنهج')}`;
  return page(layout({ user, active: '/s/certificates', title: 'شهاداتي', body, unread: ctx.unread }));
}

async function studentCertificatePage(request, user, id) {
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const c = await q.get(`SELECT c.*, u.name FROM certificates c JOIN students st ON st.id = c.student_id
    JOIN users u ON u.id = st.user_id WHERE c.id = ? AND c.student_id = ?`, id, me.id);
  if (!c) return notFound(user);
  return html(await certHtml({ name: c.name, title: c.title, date: fmtDate(c.issued_at, { year: true }), code: c.code, verifyUrl: certVerifyUrl(c.code), back: '/s/certificates' }));
}

async function verifyCertificatePage(request, code) {
  const c = await q.get(`SELECT c.*, u.name, g.name AS class_name FROM certificates c
    JOIN students st ON st.id = c.student_id JOIN users u ON u.id = st.user_id
    LEFT JOIN groups g ON g.id = st.group_id WHERE upper(c.code) = upper(?)`, code);
  if (!c) {
    return html(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1"><title>شهادة غير موجودة</title>
      <link rel="stylesheet" href="/style.css"></head><body>
      <div style="max-width:520px;margin:12vh auto;padding:24px;text-align:center">
        <div class="eyebrow">سلسلة الفارس</div>
        <h1 style="font-family:'Amiri',serif;color:#3B0F3F;margin:10px 0">الشهادة دي مش مسجلة عندنا</h1>
        <p class="small muted">الكود ${esc(code)} مش مطابق لأي شهادة صادرة من سلسلة الفارس.</p>
        <a class="btn btn-primary" href="/" style="margin-top:16px">الرئيسية</a>
      </div></body></html>`, 404);
  }
  const seal = sealDataUri();
  return html(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>تحقق من شهادة</title>
    <link rel="stylesheet" href="/style.css"></head><body>
    <div style="max-width:560px;margin:8vh auto;padding:24px">
      <div class="card" style="text-align:center">
        ${seal ? `<img src="${seal}" alt="" style="width:88px;height:88px;border-radius:50%">` : ''}
        <div class="chip chip-ok" style="margin:10px 0">شهادة صحيحة ✓</div>
        <h1 style="font-family:'Amiri',serif;color:#3B0F3F;margin:6px 0">${esc(c.name)}</h1>
        <p class="small" style="color:#4A3A48">أتمّ دراسة <b>${esc(c.title)}</b></p>
        <p class="tiny muted">تاريخ الإصدار: ${esc(fmtDate(c.issued_at, { year: true }))} · الكود: ${esc(c.code)}</p>
        <p class="tiny muted">صادرة من سلسلة الفارس في التاريخ والدراسات الاجتماعية — أ / فارس المزين</p>
      </div>
    </div></body></html>`);
}


/* ---------------- الصفحة العامة ---------------- */
async function landingPage(request, url) {
  const sample = await q.get(`SELECT l.title, l.body FROM lessons l WHERE l.published = 1 ORDER BY l.id DESC LIMIT 1`);
  const c = await q.get(`SELECT (SELECT COUNT(*)::int FROM students) AS students,
      (SELECT COUNT(*)::int FROM lessons WHERE published = 1) AS lessons,
      (SELECT COUNT(*)::int FROM exams WHERE published = 1) AS exams`);
  const excerpt = String((sample && sample.body) || '').split(/\n+/).filter(Boolean).slice(0, 2).join(' ');
  const wa = 'https://wa.me/201019288598?text=' + encodeURIComponent('السلام عليكم أ / فارس، عايز أشترك في سلسلة الفارس.');
  const seal = sealDataUri();
  return html(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>سلسلة الفارس في التاريخ والدراسات الاجتماعية</title>
  <meta name="description" content="منصة سلسلة الفارس مع أ / فارس المزين: دروس، امتحانات إلكترونية بتصحيح فوري، متابعة ولي الأمر، ومذكرات PDF.">
  <link rel="stylesheet" href="/style.css">
  <style>
    body{background:#F5EAD3}
    .lp-hero{background:linear-gradient(160deg,#3A0F3E,#4A1450 60%,#2B0B2E);color:#F5EAD3;padding:30px 18px 36px;border-bottom:3px solid #C9A227}
    .lp-wrap{max-width:920px;margin:0 auto}
    .lp-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:22px}
    .lp-brand{font-family:'Amiri',serif;font-size:24px;font-weight:700;color:#E8C86A}
    .lp-brand small{display:block;font-family:'Cairo',sans-serif;font-size:11px;color:#D9C7A8;font-weight:400}
    .lp-seal{width:74px;height:74px;border-radius:50%}
    .lp-hero h1{font-family:'Amiri',serif;font-size:30px;line-height:1.5;margin:0 0 10px}
    .lp-hero p{color:#E8DCC6;font-size:14px;line-height:1.9;margin:0 0 16px;max-width:620px}
    .lp-cta{display:flex;gap:10px;flex-wrap:wrap}
    .lp-btn{display:inline-flex;align-items:center;gap:8px;padding:12px 18px;border-radius:14px;font-weight:800;font-size:15px}
    .lp-gold{background:#C9A227;color:#2B0B2E}
    .lp-ghost{border:1.5px solid rgba(245,234,211,.5);color:#F5EAD3}
    .lp-sec{max-width:920px;margin:0 auto;padding:24px 18px}
    .lp-sec h2{font-family:'Amiri',serif;font-size:23px;color:#3B0F3F;margin:0 0 12px}
    .lp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}
    .lp-card{background:#fff;border:1px solid #EADFCF;border-radius:16px;padding:14px}
    .lp-card b{display:block;color:#3B0F3F;margin-bottom:6px;font-size:15px}
    .lp-card span{color:#6B5B68;font-size:13px;line-height:1.8}
    .lp-num{display:flex;gap:10px;flex-wrap:wrap}
    .lp-num div{background:#fff;border:1px solid #EADFCF;border-radius:14px;padding:10px 16px;text-align:center;min-width:96px}
    .lp-num b{display:block;font-size:22px;color:#3B0F3F}
    .lp-num span{font-size:12px;color:#6B5B68}
    .lp-sample{background:#fff;border:1px solid #EADFCF;border-radius:16px;padding:16px}
    .lp-sample h3{font-family:'Amiri',serif;font-size:19px;color:#3B0F3F;margin:0 0 8px}
    .lp-sample p{color:#4A3A48;font-size:14px;line-height:2;margin:0 0 8px}
    .lp-foot{background:#2B0B2E;color:#D9C7A8;text-align:center;padding:20px;font-size:13px}
    .lp-foot a{color:#E8C86A;font-weight:700}
  </style></head><body>
  <div class="lp-hero"><div class="lp-wrap">
    <div class="lp-top">
      <div class="lp-brand">سلسلة الفارس<small>في التاريخ والدراسات الاجتماعية</small></div>
      ${seal ? `<img class="lp-seal" src="${seal}" alt="">` : ''}
    </div>
    <h1>التاريخ مش حفظ… التاريخ حكاية تتفتكر</h1>
    <p>مع أ / فارس المزين — مدرس التاريخ والدراسات الاجتماعية. شرح مبسط، امتحانات إلكترونية بتصحيح فوري، متابعة لولي الأمر، ومذكرات PDF باسم كل طالب.</p>
    <div class="lp-cta">
      <a class="lp-btn lp-gold" href="${wa}" target="_blank" rel="noopener">${icon('bell')} اشترك — كلمنا على واتساب</a>
      <a class="lp-btn lp-ghost" href="/login">${icon('user')} دخول الطلبة</a>
    </div>
  </div></div>

  <div class="lp-sec"><h2>إيه سلسلة الفارس؟</h2>
    <div class="lp-grid">
      <div class="lp-card"><b>دروس مرتبة</b><span>كل درس بفيديو وشرح مكتوب ومذكرة PDF تقدر تطبعها باسمك.</span></div>
      <div class="lp-card"><b>امتحانات بتصحيح فوري</b><span>امتحان إلكتروني بيصحح لوحده ودرجتك بتظهرلك على طول.</span></div>
      <div class="lp-card"><b>متابعة ولي الأمر</b><span>الغياب والدرجات والإيصالات بتوصل لولي الأمر على واتساب بصورة.</span></div>
      <div class="lp-card"><b>حضور وواجب ونقاط</b><span>حضور كل حصة، واجب بصورة، ونقاط ومتصدرين كل أسبوع.</span></div>
    </div>
  </div>

  ${(Number(c.students) + Number(c.lessons) + Number(c.exams)) > 0 ? `<div class="lp-sec"><h2>أرقام من المنصة</h2>
    <div class="lp-num">
      ${Number(c.students) > 0 ? `<div><b>${fmtNum(c.students)}</b><span>طالب مسجل</span></div>` : ''}
      ${Number(c.lessons) > 0 ? `<div><b>${fmtNum(c.lessons)}</b><span>درس منشور</span></div>` : ''}
      ${Number(c.exams) > 0 ? `<div><b>${fmtNum(c.exams)}</b><span>امتحان إلكتروني</span></div>` : ''}
    </div>
  </div>` : ''}

  <div class="lp-sec"><h2>حصة نموذجية</h2>
    <div class="lp-sample">
      <h3>${esc(sample ? sample.title : 'حملة نابليون على مصر — ١٧٩٨')}</h3>
      <p>${esc(sample ? (excerpt || 'الشرح الكامل متاح للطلبة المشتركين داخل المنصة.')
        : 'حملة نابليون على مصر سنة ١٧٩٨ كانت أول احتكاك عسكري مباشر بين مصر وأوروبا الحديثة.')}</p>
      <div class="tiny muted">دي حصة من المنهج — الطلبة بيدخلوا بمنصتهم ويشوفوا الفيديو والمذكرة كاملة.</div>
    </div>
  </div>

  <div class="lp-sec" style="text-align:center">
    <a class="lp-btn" href="${wa}" target="_blank" rel="noopener" style="background:#3B0F3F;color:#E8C86A">${icon('bell')} احجز مكانك في السلسلة</a>
  </div>

  <div class="lp-foot">سلسلة الفارس — أ / فارس المزين · <a href="${wa}" target="_blank" rel="noopener">واتساب</a></div>
  </body></html>`);
}


/* ---------------- صفحات الأقسام ---------------- */
function bigCard(c) {
  return `<a class="card card-link mb-12" href="${c.href}" style="display:flex;align-items:center;gap:14px;padding:16px">
    <span class="notif-ic" style="width:44px;height:44px;border-radius:14px">${icon(c.icon)}</span>
    <div class="row-main"><div class="row-title" style="font-size:16px">${esc(c.title)}</div>
      <div class="row-sub" style="white-space:normal;overflow:visible">${esc(c.desc)}</div></div>
    ${icon('arrow')}
  </a>`;
}

function hubBody({ title, cards }) {
  return `
  <div class="page-head"><div><h1>${esc(title)}</h1></div></div>
  ${cards.map(bigCard).join('')}`;
}

const TEACHER_HUBS = {
  sessions: { title: 'الحصص', cards: [
    { href: '/t/students', title: 'حضور النهاردة', desc: 'سجّل حاضر/غايب لكل طالب في صفه، وإشعار الغياب بالصورة', icon: 'clipboard' },
    { href: '/t/attendance', title: 'الحصص بالتاريخ', desc: 'حضور حصة معيّنة بتاريخها', icon: 'calendar' },
    { href: '/t/lessons', title: 'الدروس', desc: 'دروس بالفيديو والشرح ومذكرة PDF لكل طالب', icon: 'book' },
    { href: '/t/homework', title: 'الواجب', desc: 'واجبات ورفع صور الحل وتصحيح', icon: 'file' },
    { href: '/t/exams', title: 'الامتحانات', desc: 'امتحانات إلكترونية بتصحيح تلقائي', icon: 'chart' },
    { href: '/t/questions', title: 'بنك الأسئلة', desc: 'أسئلة جاهزة تركّب بيها الامتحان', icon: 'edit' },
  ] },
  money: { title: 'الفلوس', cards: [
    { href: '/t/payments', title: 'الاشتراكات والمدفوعات', desc: 'مين دفع الشهر، ومين متأخر، والإيصالات', icon: 'bell' },
    { href: '/t/classes', title: 'مصاريف الفصول', desc: 'حدّد مصاريف الشهر لكل فصل', icon: 'users' },
  ] },
  reports: { title: 'التقارير', cards: [
    { href: '/t/leaderboard', title: 'المتصدرين', desc: 'نقاط الأسبوع وترتيب الطلبة', icon: 'chart' },
    { href: '/t/watch', title: 'متابعة المشاهدة', desc: 'مين فتح الدرس، ومين خلّص، ومين ما فتحش', icon: 'book' },
    { href: '/t/certificates', title: 'الشهادات', desc: 'شهادات إتمام بكود تحقق وQR', icon: 'check' },
  ] },
  settings: { title: 'إعدادات', cards: [
    { href: '/t/classes', title: 'الفصول والمواد', desc: 'ضيف فصل أو مادة، وربط الطلبة', icon: 'users' },
    { href: '/t/students/new', title: 'إضافة طالب', desc: 'تسجيل طالب جديد ببيانات الدخول', icon: 'plus' },
  ] },
};

async function teacherHubPage(request, user, kind) {
  const ctx = await ctxFor(request, user);
  const cfg = TEACHER_HUBS[kind];
  if (!cfg) return notFound(user);
  const body = hubBody({ title: cfg.title, crumbs: 'لوحة المدرس', cards: cfg.cards, back: '/t' });
  return page(layout({ user, active: '/t/' + kind, title: cfg.title, body, unread: ctx.unread }));
}

async function watchReportPage(request, user) {
  const ctx = await ctxFor(request, user);
  const rows = await q.all(`SELECT l.id, l.title, g.name AS class_name,
      (SELECT COUNT(*)::int FROM students st WHERE st.group_id = l.group_id) AS total,
      (SELECT COUNT(*)::int FROM lesson_views lv JOIN students st2 ON st2.id = lv.student_id
        WHERE lv.lesson_id = l.id AND st2.group_id = l.group_id) AS opened,
      (SELECT COUNT(*)::int FROM lesson_views lv JOIN students st3 ON st3.id = lv.student_id
        WHERE lv.lesson_id = l.id AND st3.group_id = l.group_id AND lv.completed_at IS NOT NULL) AS done
    FROM lessons l JOIN groups g ON g.id = l.group_id
    WHERE g.teacher_id = ? ORDER BY l.id DESC`, user.id);
  const body = `
  <div class="page-head"><div><h1>متابعة المشاهدة</h1></div></div>
  ${rows.length ? rows.map((r) => `
    <a class="card card-link mb-8" href="/t/lessons/${r.id}">
      <div class="between">
        <div class="row-main"><div class="row-title">${esc(r.title)}</div>
          <div class="row-sub">${esc(r.class_name)} · ${fmtNum(r.opened)} فتحوا · ${fmtNum(r.done)} خلّصوا من ${fmtNum(r.total)}</div></div>
        <span class="chip ${Number(r.done) === Number(r.total) && Number(r.total) > 0 ? 'chip-ok' : 'chip-warn'}">${Number(r.total) ? Math.round((Number(r.done) / Number(r.total)) * 100) : 0}%</span>
      </div>
    </a>`).join('') : emptyState('مفيش دروس منشورة لسه', 'انشر درس الأول عشان تتابع مشاهدة الطلبة')}`;
  return page(layout({ user, active: '/t/reports', title: 'متابعة المشاهدة', body, unread: ctx.unread }));
}


/* ---------------- ولي الأمر: صفحات القسم ---------------- */
async function parentSessionsPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const children = await myChildren(user.id);
  if (!children.length) return page(layout({ user, active: '/p/sessions', title: 'الحصص', body: emptyState('مفيش طلبة مربوطين بحسابك', 'كلم المدرس يربط حسابك بابنك'), unread: ctx.unread }));
  const child = pickChild(children, url) || children[0];
  const attendance = await studentAttendanceRows(child.id);
  const grades = await studentGrades(child.id);
  const body = `
  <div class="page-head"><div><div class="eyebrow">${esc(child.name)}</div><h1>الحصص والحضور</h1></div>
  </div>
  ${children.length > 1 ? `<div class="flex wrap mb-12" style="gap:8px">${children.map((c) => `<a class="chip ${c.id === child.id ? 'chip-gold' : 'chip-muted'}" href="/p/sessions?child=${c.id}">${esc(c.name)}</a>`).join('')}</div>` : ''}
  ${sectionHead('آخر الحضور')}
  <div class="card">
    ${attendance.length ? attendance.slice(0, 12).map((a, i) => `
      <div class="between" style="padding:9px 0;${i ? 'border-top:1px dashed var(--line)' : ''}">
        <div class="row-main"><div class="row-title">${esc(a.title || a.session_title || '')}</div>
          <div class="row-sub">${esc(fmtDate(a.session_date || a.starts_at || ''))}</div></div>
        <span class="chip ${a.status === 'present' ? 'chip-ok' : a.status === 'absent' ? 'chip-bad' : 'chip-warn'}">${a.status === 'present' ? 'حاضر' : a.status === 'absent' ? 'غايب' : 'متأخر'}</span>
      </div>`).join('') : '<div class="muted small center">مفيش حصص مسجلة لسه</div>'}
  </div>
  ${sectionHead('الدرجات')}
  <div class="card">
    ${grades.length ? grades.slice(0, 10).map((g, i) => `
      <div class="between" style="padding:9px 0;${i ? 'border-top:1px dashed var(--line)' : ''}">
        <div class="row-main"><div class="row-title">${esc(g.exam_title)}</div></div>
        <span class="chip chip-gold">${fmtNum(g.score)}</span>
      </div>`).join('') : '<div class="muted small center">مفيش درجات لسه</div>'}
  </div>`;
  return page(layout({ user, active: '/p/sessions', title: 'الحصص', body, unread: ctx.unread }));
}

async function parentPaymentsPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const children = await myChildren(user.id);
  const ids = children.map((c) => c.id);
  const rows = ids.length ? await q.all(`SELECT p.id, p.amount, p.paid_at, p.method, p.months, u.name AS student_name
    FROM payments p JOIN students st ON st.id = p.student_id JOIN users u ON u.id = st.user_id
    WHERE p.student_id = ANY(?) ORDER BY p.id DESC LIMIT 40`, ids) : [];
  const body = `
  <div class="page-head"><div><div class="eyebrow">آخر المدفوعات</div><h1>الدفع</h1></div>
  </div>
  ${rows.length ? `<div class="card">
    ${rows.map((r, i) => `<div class="between" style="padding:10px 0;${i ? 'border-top:1px dashed var(--line)' : ''}">
      <div class="row-main"><div class="row-title">${esc(r.student_name)}</div>
        <div class="row-sub">${esc(fmtDate(r.paid_at))} · ${esc(PAY_METHODS[r.method] || r.method)}</div></div>
      <span class="chip chip-ok">${fmtNum(r.amount)} ج</span>
    </div>`).join('')}
  </div>` : emptyState('مفيش مدفوعات مسجلة', 'الدفع بيتسجل من المدرس ويظهر هنا')}`;
  return page(layout({ user, active: '/p/payments', title: 'الدفع', body, unread: ctx.unread }));
}

async function parentCertificatesPage(request, user) {
  const ctx = await ctxFor(request, user);
  const children = await myChildren(user.id);
  const ids = children.map((c) => c.id);
  const rows = ids.length ? await q.all(`SELECT c.id, c.code, c.title, c.issued_at, u.name AS student_name
    FROM certificates c JOIN students st ON st.id = c.student_id JOIN users u ON u.id = st.user_id
    WHERE c.student_id = ANY(?) ORDER BY c.id DESC`, ids) : [];
  const body = `
  <div class="page-head"><div><div class="eyebrow">شهادات الأبناء</div><h1>الشهادات</h1></div>
  </div>
  ${rows.length ? rows.map((r) => `<a class="card card-link mb-8" href="/verify/${esc(r.code)}">
      <div class="between"><div class="row-main"><div class="row-title">${esc(r.student_name)} — ${esc(r.title)}</div>
        <div class="row-sub">${esc(fmtDate(r.issued_at, { year: true }))}</div></div>${icon('arrow')}</div>
    </a>`).join('') : emptyState('مفيش شهادات لسه', 'الشهادة بتطلع من المدرس بعد إتمام المنهج')}`;
  return page(layout({ user, active: '/p/certificates', title: 'الشهادات', body, unread: ctx.unread }));
}

/* ---------------- 404 ---------------- */
function notFound(user) {
  return html(layout({
    user, active: '', title: 'مش موجود', unread: 0,
    body: `<div class="empty"><p>الصفحة مش موجودة</p><small>ارجع للرئيسية وجرب تاني</small></div>
      <a class="btn btn-primary btn-block" href="${user ? homeFor(user) : '/'}">الرئيسية</a>`,
  }), 404);
}

/* ---------------- التوجيه ---------------- */
async function handle(request) {
  await initSchema();
  const url = new URL(request.url);
  SECURE_COOKIES = url.protocol === 'https:';
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;
  const user = await currentUser(request);
  const usersCount = await q.get('SELECT COUNT(*)::int AS c FROM users');

  if (!usersCount || usersCount.c === 0) {
    if (path === '/setup' && method === 'POST') {
      const b = await formBody(request);
      const pw = await hashPassword(b.password || '');
      const ins = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at) VALUES (?,?,?,?,?,?,?)',
        'teacher', (b.name || 'المدرس').trim(), (b.email || '').trim().toLowerCase(), (b.phone || '').trim() || null, pw.hash, pw.salt, nowISO());
      await seedDefaults(ins.meta.last_row_id);
      const sid = randomHex(24);
      await q.run('INSERT INTO auth_sessions (id,user_id,created_at,expires_at) VALUES (?,?,?,?)', sid, ins.meta.last_row_id, nowISO(), new Date(Date.now() + 30 * 86400000).toISOString());
      return redirect('/t', { 'Set-Cookie': cookie(SESSION_COOKIE, sid) });
    }
    if (path !== '/setup') return redirect('/setup');
    return page(await setupPage());
  }

  if (path === '/login' && method === 'GET') {
    if (user) return redirect(homeFor(user));
    return html(loginPage({}));
  }
  if (path === '/login' && method === 'POST') {
    const b = await formBody(request);
    const who = (b.email || '').trim().toLowerCase();
    const u = who.includes('@')
      ? await q.get('SELECT * FROM users WHERE lower(email) = ?', who)
      : await q.get('SELECT * FROM users WHERE phone = ?', who);
    if (!u || !(await verifyPassword(b.password || '', u.password_hash, u.salt))) {
      return html(loginPage({ error: 'البريد أو الموبايل أو كلمة المرور غلط', email: who }), 401);
    }
    if (u.role === 'student') {
      const st = await q.get('SELECT approved FROM students WHERE user_id = ?', u.id);
      if (st && !Number(st.approved)) {
        return html(loginPage({ error: 'حسابك مستني موافقة المدرس — كلم أ / فارس المزين', email: who }), 403);
      }
    }
    const sid = randomHex(24);
    await q.run('INSERT INTO auth_sessions (id,user_id,created_at,expires_at) VALUES (?,?,?,?)', sid, u.id, nowISO(), new Date(Date.now() + 30 * 86400000).toISOString());
    const go = Number(u.must_change_password) === 1 ? '/password' : homeFor(u);
    return redirect(go, { 'Set-Cookie': cookie(SESSION_COOKIE, sid) });
  }
  if (path === '/activate' && method === 'GET') return html(activatePage({}));
  if (path === '/activate' && method === 'POST') return await activateSubmit(request);
  if (path === '/logout' && method === 'POST') {
    const sid = parseCookies(request)[SESSION_COOKIE];
    if (sid) await q.run('DELETE FROM auth_sessions WHERE id = ?', sid);
    return redirect('/login', { 'Set-Cookie': cookie(SESSION_COOKIE, '', { maxAge: 0 }) });
  }
  const jm = /^\/join\/([A-Za-z0-9]+)$/.exec(path);
  if (jm) {
    if (method === 'GET') return await joinPage(request, jm[1], url);
    if (method === 'POST') return await joinSubmit(request, jm[1]);
  }
  if (path === '/.well-known/assetlinks.json') {
    const body = JSON.stringify([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'space.hf.fareselmezin.alfaris',
        sha256_cert_fingerprints: ['AF:CC:38:1A:20:D8:2C:DC:5C:F5:05:B7:70:C8:4B:2A:6C:D5:AC:5F:83:2C:C4:6A:6E:08:D1:AC:9E:C6:EA:E8'],
      },
    }], null, 2);
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
  }
  const vm = /^\/verify\/([A-Za-z0-9]+)$/.exec(path);
  if (vm && method === 'GET') return await verifyCertificatePage(request, vm[1]);
  if (path === '/' && method === 'GET') return user ? redirect(homeFor(user)) : await landingPage(request, url);
  if (!user) return redirect('/login');

  let m;
  if (path === '/password' && method === 'GET') return page(await passwordPage(request, user, url));
  if (path === '/password' && method === 'POST') return await savePassword(request, user);

  /* ---- المدرس ---- */
  if (user.role === 'teacher') {
    if (path === '/t' && method === 'GET') return page(await teacherHomePage(request, user, url));
    if (path === '/t/classes' && method === 'GET') return page(await classesPage(request, user, url));
    if (path === '/t/classes' && method === 'POST') return await createClass(request, user);
    if ((m = /^\/t\/classes\/(\d+)\/fee$/.exec(path)) && method === 'POST') return await setClassFee(request, user, Number(m[1]));
    if (path === '/t/students' && method === 'GET') return page(await studentsByGradePage(request, user, url));
    if (path === '/t/students' && method === 'POST') return await createStudent(request, user);
    if ((m = /^\/t\/students\/(\d+)\/attend$/.exec(path)) && method === 'POST') return await markStudentAttendance(request, user, Number(m[1]));
    if ((m = /^\/t\/students\/(\d+)\/day$/.exec(path)) && method === 'POST') return await markStudentDay(request, user, Number(m[1]));
    if ((m = /^\/t\/students\/(\d+)\/pay-now$/.exec(path)) && method === 'POST') return await payNow(request, user, Number(m[1]));
    if ((m = /^\/t\/students\/(\d+)\/certificate$/.exec(path)) && method === 'POST') return await issueCertificate(request, user, Number(m[1]));
    if (path === '/t/students/new' && method === 'GET') return page(await newStudentPage(request, user, url));
    if ((m = /^\/t\/students\/(\d+)$/.exec(path))) {
      if (method === 'GET') return page(await studentDetailPage(request, user, Number(m[1])));
      if (method === 'POST') return await updateStudent(request, user, Number(m[1]));
    }
    if ((m = /^\/t\/students\/(\d+)\/edit$/.exec(path)) && method === 'GET') return page(await studentEditPage(request, user, Number(m[1]), url));
    if ((m = /^\/t\/students\/(\d+)\/login$/.exec(path)) && method === 'GET') return page(await loginInfoPage(request, user, Number(m[1]), url));
    if ((m = /^\/t\/students\/(\d+)\/approve$/.exec(path)) && method === 'POST') return await approveStudent(request, user, Number(m[1]), url);
    if ((m = /^\/t\/students\/(\d+)\/reject$/.exec(path)) && method === 'POST') return await rejectStudent(request, user, Number(m[1]));

    if (path === '/t/lessons' && method === 'GET') return page(await lessonsPage(request, user, url));
    if (path === '/t/lessons/new' && method === 'GET') return page(await lessonNewPage(request, user));
    if (path === '/t/lessons' && method === 'POST') return await createLesson(request, user);
    if ((m = /^\/t\/lessons\/(\d+)$/.exec(path))) {
      if (method === 'GET') return page(await lessonDetailPage(request, user, Number(m[1])));
      if (method === 'POST') return await updateLesson(request, user, Number(m[1]));
    }
    if ((m = /^\/t\/lessons\/(\d+)\/edit$/.exec(path)) && method === 'GET') return page(await lessonEditPage(request, user, Number(m[1]), url));
    if ((m = /^\/t\/lessons\/(\d+)\/note$/.exec(path)) && method === 'GET') return await teacherLessonNote(request, user, Number(m[1]), url);

    if (path === '/t/homework' && method === 'GET') return page(await tHomeworkPage(request, user, url));
    if (path === '/t/homework' && method === 'POST') return await createHomework(request, user);
    if ((m = /^\/t\/homework\/(\d+)$/.exec(path)) && method === 'GET') return page(await tHomeworkDetail(request, user, Number(m[1])));
    if ((m = /^\/t\/homework\/(\d+)\/grade$/.exec(path)) && method === 'POST') return await gradeHomework(request, user, Number(m[1]));
    if ((m = /^\/t\/homework\/(\d+)\/photo\/(\d+)\/(\d+)$/.exec(path)) && method === 'GET') return await homeworkPhoto(request, user, Number(m[1]), Number(m[2]), Number(m[3]));
    if (path === '/t/attendance' && method === 'GET') return page(await attendancePage(request, user, url));
    if (path === '/t/attendance' && method === 'POST') return await createSession(request, user);
    if ((m = /^\/t\/attendance\/(\d+)$/.exec(path))) {
      if (method === 'GET') return page(await attendanceSessionPage(request, user, Number(m[1]), url));
      if (method === 'POST') return await saveAttendance(request, user, Number(m[1]));
    }

    if (path === '/t/exams' && method === 'GET') return page(await examsPage(request, user, url));
    if (path === '/t/exams/new' && method === 'GET') return page(await examNewPage(request, user, url));
    if (path === '/t/exams' && method === 'POST') return await createExam(request, user);
    if ((m = /^\/t\/exams\/(\d+)$/.exec(path)) && method === 'GET') return page(await examDetailPage(request, user, Number(m[1]), url));
    if ((m = /^\/t\/exams\/(\d+)\/grades$/.exec(path)) && method === 'POST') return await saveExamGrades(request, user, Number(m[1]));

    if ((m = /^\/t\/attendance\/(\d+)\/wa\/(\d+)$/.exec(path)) && method === 'POST') {
      await q.run('UPDATE attendance SET wa_sent_at = ? WHERE session_id = ? AND student_id = ?', nowISO(), Number(m[1]), Number(m[2]));
      return redirect(`/t/attendance/${m[1]}?ok=` + encodeURIComponent('اتسجل إن رسالة الواتساب اتبعتت'));
    }
    if ((m = /^\/t\/exams\/(\d+)\/wa\/(\d+)$/.exec(path)) && method === 'POST') {
      await q.run('UPDATE attempts SET wa_sent_at = ? WHERE exam_id = ? AND student_id = ?', nowISO(), Number(m[1]), Number(m[2]));
      return redirect(`/t/exams/${m[1]}?ok=` + encodeURIComponent('اتسجل إن رسالة الواتساب اتبعتت'));
    }
    if ((m = /^\/t\/card\/(absence|payment)\/(\d+)\/(\d+)(\.png)?$/.exec(path)) && method === 'GET') {
      return new Response('', { status: 301, headers: { Location: `/t/card2/${m[1]}/${m[2]}/${m[3]}${m[4] || ''}`, 'Cache-Control': 'no-store' } });
    }
    if ((m = /^\/t\/card2\/(absence|payment)\/(\d+)\/(\d+)$/.exec(path)) && method === 'GET') return page(await cardPage(request, user, m[1], Number(m[2]), Number(m[3]), url));
    if ((m = /^\/t\/card2\/(absence|payment)\/(\d+)\/(\d+)\.png$/.exec(path)) && method === 'GET') {
      const kind = m[1];
      const data = kind === 'absence' ? await absenceCardData(user, Number(m[2]), Number(m[3])) : await paymentCardData(user, Number(m[2]), Number(m[3]));
      if (!data) return notFound(user);
      const png = await svgToPng(data.svg);
      return cardResponse(data.svg, png, `alfaris-${kind}`);
    }
    if (path === '/t/payments' && method === 'GET') return page(await paymentsPage(request, user, url));
    if ((m = /^\/t\/payments\/(\d+)\/quick$/.exec(path)) && method === 'POST') return await quickPay(request, user, Number(m[1]), url);
    if ((m = /^\/t\/students\/(\d+)\/pay$/.exec(path)) && method === 'POST') return await payStudent(request, user, Number(m[1]));
    if ((m = /^\/t\/students\/(\d+)\/pay\/(\d+)\/wa$/.exec(path)) && method === 'POST') return await markPaymentSent(request, user, Number(m[1]), Number(m[2]));
    if ((m = /^\/t\/(sessions|money|reports|settings)$/.exec(path)) && method === 'GET') return page(await teacherHubPage(request, user, m[1]));
    if (path === '/t/watch' && method === 'GET') return page(await watchReportPage(request, user));
    if (path === '/t/leaderboard' && method === 'GET') return page(await leaderboardPage(request, user, url));
    if (path === '/t/certificates' && method === 'GET') return page(await teacherCertificatesPage(request, user));
    if ((m = /^\/t\/certificates\/(\d+)$/.exec(path)) && method === 'GET') return await teacherCertificatePage(request, user, Number(m[1]));
    if (path === '/t/questions' && method === 'GET') return page(await questionsPage(request, user, url));
    if (path === '/t/questions' && method === 'POST') return await createQuestion(request, user);
    if ((m = /^\/t\/questions\/(\d+)\/delete$/.exec(path)) && method === 'POST') return await deleteQuestion(request, user, Number(m[1]));
    if ((m = /^\/t\/exams\/(\d+)\/questions$/.exec(path))) {
      if (method === 'GET') return page(await examQuestionsPage(request, user, Number(m[1]), url));
      if (method === 'POST') return await addExamQuestions(request, user, Number(m[1]));
    }
    if ((m = /^\/t\/exams\/(\d+)\/questions\/(\d+)\/delete$/.exec(path)) && method === 'POST') return await removeExamQuestion(request, user, Number(m[1]), Number(m[2]));
    if (path === '/t/outbox' && method === 'GET') return page(await outboxPage(request, user));
    if ((m = /^\/t\/outbox\/(\d+)$/.exec(path)) && method === 'GET') return page(await outboxDetailPage(request, user, Number(m[1])));
    return notFound(user);
  }

  /* ---- الطالب ---- */
  if (user.role === 'student') {
    if (path === '/s' && method === 'GET') return page(await studentHomePage(request, user));
    if (path === '/s/points' && method === 'GET') return page(await studentPointsPage(request, user));
    if (path === '/s/certificates' && method === 'GET') return page(await studentCertificatesPage(request, user));
    if ((m = /^\/s\/certificates\/(\d+)$/.exec(path)) && method === 'GET') return await studentCertificatePage(request, user, Number(m[1]));
    if (path === '/s/homework' && method === 'GET') return page(await sHomeworkPage(request, user));
    if ((m = /^\/s\/homework\/(\d+)$/.exec(path)) && method === 'GET') return page(await sHomeworkDetail(request, user, Number(m[1])));
    if ((m = /^\/s\/homework\/(\d+)\/submit$/.exec(path)) && method === 'POST') return await sHomeworkSubmit(request, user, Number(m[1]));
    if ((m = /^\/s\/homework\/(\d+)\/photo\/(\d+)$/.exec(path)) && method === 'GET') return await homeworkPhoto(request, user, Number(m[1]), 0, Number(m[2]));
    if (path === '/s/lessons' && method === 'GET') return page(await studentLessonsPage(request, user));
    if ((m = /^\/s\/lessons\/(\d+)$/.exec(path)) && method === 'GET') return page(await studentLessonPage(request, user, Number(m[1])));
    if ((m = /^\/s\/lessons\/(\d+)\/note$/.exec(path)) && method === 'GET') return await studentLessonNote(request, user, Number(m[1]));
    if ((m = /^\/s\/lessons\/(\d+)\/progress$/.exec(path)) && method === 'POST') return await saveLessonProgress(request, user, Number(m[1]));
    if (path === '/s/exams' && method === 'GET') return page(await studentExamsPage(request, user));
    if ((m = /^\/s\/exams\/(\d+)\/result$/.exec(path)) && method === 'GET') return page(await studentExamResult(request, user, Number(m[1])));
    if ((m = /^\/s\/exams\/(\d+)$/.exec(path))) {
      if (method === 'GET') return page(await studentExamPage(request, user, Number(m[1]), url));
      if (method === 'POST') return await submitExam(request, user, Number(m[1]));
    }
    if (path === '/s/grades' && method === 'GET') return page(await studentGradesPage(request, user));
    if (path === '/s/attendance' && method === 'GET') return page(await studentAttendancePage(request, user));
    return notFound(user);
  }

  /* ---- ولي الأمر ---- */
  if (user.role === 'parent') {
    if (path === '/p' && method === 'GET') return page(await parentHomePage(request, user, url));
    if (path === '/p/sessions' && method === 'GET') return page(await parentSessionsPage(request, user, url));
    if (path === '/p/payments' && method === 'GET') return page(await parentPaymentsPage(request, user, url));
    if (path === '/p/certificates' && method === 'GET') return page(await parentCertificatesPage(request, user));
    if (path === '/p/attendance' && method === 'GET') return page(await parentAttendancePage(request, user, url));
    if (path === '/p/grades' && method === 'GET') return page(await parentGradesPage(request, user, url));
    if (path === '/p/notifications' && method === 'GET') return page(await parentNotificationsPage(request, user));
    if (path === '/p/notifications/read' && method === 'POST') {
      await q.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', nowISO(), user.id);
      return redirect('/p/notifications');
    }
    return notFound(user);
  }

  return notFound(user);
}

export default {
  async fetch(request) {
    try {
      return await handle(request);
    } catch (err) {
      try { console.error('alfaris error:', err && err.stack ? err.stack : err); } catch (e) {}
      const body = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1"><title>حصلت مشكلة</title>
        <link rel="stylesheet" href="/style.css"></head>
        <body><div style="max-width:520px;margin:12vh auto;padding:24px;text-align:center">
          <div class="eyebrow">سلسلة الفارس</div>
          <h1 style="font-family:'Amiri',serif;color:#3B0F3F;margin:10px 0">حصلت مشكلة مؤقتة</h1>
          <p class="small muted">الصفحة دي مش اتعملت. جرّب تاني، ولو المشكلة كررت ارجع للرئيسية.</p>
          <a class="btn btn-primary" href="/" style="margin-top:16px">الرجوع للرئيسية</a>
        </div></body></html>`;
      return new Response(body, { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
  },
};

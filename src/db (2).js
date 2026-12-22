// طبقة البيانات: D1 + المخطط + العمليات المشتركة
// طبقة البيانات: Neon Postgres + المخطط + العمليات المشتركة
import { neon } from '@neondatabase/serverless';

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

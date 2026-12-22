/**
 * منصة سلسلة الفارس — سيرفر Node + Neon Postgres
 * HTML من السيرفر + جلسات بكوكيز
 */
import { q, nowISO, initSchema, seedDefaults } from './db.js';
import { hashPassword, verifyPassword, randomHex } from './crypto.js';
import {
  esc, layout, icon, fmtDate, fmtDateTime, hhmm, isoFromCairo, todayCairo,
  pct, fmtNum, plural, emptyState, sectionHead, avatar,
} from './html.js';
import { loginPage } from './views/auth.js';
import * as T from './views/teacher.js';
import * as S from './views/student.js';
import * as P from './views/parent.js';

const SESSION_COOKIE = 'alfaris_sid';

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
  for (const [k, v] of fd.entries()) out[k] = typeof v === 'string' ? v : '';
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
    SELECT g.id, g.name, g.grade_id, g.subject_id, gr.name AS level, st.name AS stage, s.name AS subject_name
    FROM groups g
    JOIN grades gr ON gr.id = g.grade_id
    JOIN stages st ON st.id = gr.stage_id
    JOIN subjects s ON s.id = g.subject_id
    WHERE g.teacher_id = ? ORDER BY g.id`, userId);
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
      FROM class_sessions s WHERE s.group_id = ? AND s.starts_at >= ? ORDER BY s.starts_at LIMIT 1`, cls.id, new Date(Date.now() - 6 * 3600000).toISOString());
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
  return T.teacherHome({ ctx, classes, cls, stats, nextSession, watchList, activity });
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
  const added = url.searchParams.get('ok');
  const n = url.searchParams.get('n') || '';
  const flash = added ? { type: 'ok', text: n ? `اتضاف ${added} — الإجمالي في الجلسة ${n}` : `اتضاف ${added}` } : null;
  return T.studentsPage({ ctx: { ...ctx, flash }, classes, cls, students, q: search });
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
      <span class="hint">الطالب بيدخل بحسابه بالكود أو الموبايل، وكلمة السر الافتراضية 123456.</span></div>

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
        <span class="hint">ولي الأمر بيدخل بالرقم ده وكلمة السر 123456.</span></div>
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
      const pw = await hashPassword('123456');
      const ins = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at) VALUES (?,?,?,?,?,?,?)',
        'parent', b.parent_name.trim(), null, phone, pw.hash, pw.salt, nowISO());
      parentId = ins.meta.last_row_id;
    }
  }

  const last = await q.get("SELECT code FROM students WHERE code LIKE 'FAR-%' ORDER BY id DESC LIMIT 1");
  const nextNum = last && /(\d+)$/.test(last.code) ? Number(/(\d+)$/.exec(last.code)[1]) + 1 : 1001;
  const code = `FAR-${nextNum}`;
  const pw = await hashPassword('123456');
  const u = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at) VALUES (?,?,?,?,?,?,?)',
    'student', name, `${code.toLowerCase()}@alfaris.demo`, (b.phone || '').trim() || null, pw.hash, pw.salt, nowISO());
  await q.run('INSERT INTO students (user_id, group_id, code, parent_id, joined_at) VALUES (?,?,?,?,?)',
    u.meta.last_row_id, groupId, code, parentId, nowISO());

  const count = n + 1;
  if (b.next) return redirect(`/t/students/new?n=${count}&ok=${encodeURIComponent(name)}`);
  return redirect(`/t/students?n=${count}&ok=${encodeURIComponent(name)}`);
}

async function studentDetailPage(request, user, id) {
  const ctx = await ctxFor(request, user);
  const student = await q.get(`
    SELECT st.id, st.code, st.parent_id, u.name, u.email, u.phone,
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
  const st = await attendanceStats(id);
  const stats = {
    attPct: st.attPct, absentCount: st.absent, sessionsCount: st.total,
    avg: grades.length ? Math.round((grades.reduce((s2, g) => s2 + Number(g.score), 0) / grades.length) * 10) / 10 : 0,
    avgTotal: grades.length ? Math.round(Number(grades[0].total_marks || 20)) : 20,
  };
  return T.studentDetailPage({ ctx, student: { ...student, class_name: student.class_name || 'بدون صف' }, attendance, grades, stats });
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
  ${T.studentEditHead(student)}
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
      const pw = await hashPassword('123456');
      const ins = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at) VALUES (?,?,?,?,?,?,?)',
        'parent', b.parent_name.trim(), null, phone, pw.hash, pw.salt, nowISO());
      parentId = ins.meta.last_row_id;
    }
  }
  await q.run('UPDATE students SET parent_id = ? WHERE id = ?', parentId, id);
  return redirect(`/t/students/${id}`);
}

/* ---------------- الصفوف والمواد ---------------- */
async function classesPage(request, user, url) {
  const ctx = await ctxFor(request, user, url.searchParams.get('ok') ? { type: 'ok', text: 'اتعمل الصف' } : null);
  const classes = await ensureClass(user);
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
    <div><div class="eyebrow">${plural(classes.length, ['صف واحد', 'صفان', 'صفوف', 'صف'])} · ${plural(subjects.length, ['مادة واحدة', 'مادتان', 'مواد', 'مادة'])}</div><h1>الصفوف والمواد</h1></div>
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
    </div>`).join('')}
  ${sectionHead('صف جديد')}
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
  return layout({ user, active: '/t/classes', title: 'الصفوف', body, unread: ctx.unread, flash: ctx.flash });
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
  return T.lessonsPage({ ctx, classes, cls, lessons: mapped, subjects: [] });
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
  return T.lessonDetailPage({ ctx, lesson: { ...lesson, poster_url: '' }, attachments: [] });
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
    FROM class_sessions cs WHERE cs.group_id = ? ORDER BY cs.starts_at DESC`, cls.id) : [];
  const mapped = sessions.map((s) => ({ ...s, session_date: s.starts_at, start_time: hhmm(s.starts_at), subject_name: cls ? cls.subject_name : '' }));
  return T.attendancePage({ ctx, classes, cls, sessions: mapped, subjects: [], error: url.searchParams.get('err') });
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
    SELECT st.id AS student_id, st.code, u.name, pu.name AS parent_name, a.status, a.note
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN users pu ON pu.id = st.parent_id
    LEFT JOIN attendance a ON a.session_id = ? AND a.student_id = st.id
    WHERE st.group_id = ? ORDER BY u.name`, id, session.group_id);
  const saved = url.searchParams.get('ok');
  return T.attendanceSessionPage({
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
  return T.examsPage({ ctx, classes, cls, exams: mapped });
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
    SELECT st.id AS student_id, st.code, u.name, a.score
    FROM students st JOIN users u ON u.id = st.user_id
    LEFT JOIN attempts a ON a.exam_id = ? AND a.student_id = st.id
    WHERE st.group_id = ? ORDER BY u.name`, id, exam.group_id);
  return T.examDetailPage({ ctx, exam, rows });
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
  return T.outboxPage({ ctx, emails: emails.map((e) => ({ ...e, status: 'مسجل' })) });
}

async function outboxDetailPage(request, user, id) {
  const ctx = await ctxFor(request, user);
  const email = await q.get(`SELECT o.*, u.name AS to_name FROM outbox o LEFT JOIN users u ON u.id = o.to_user_id WHERE o.id = ?`, id);
  if (!email) return notFound(user);
  return T.emailDetailPage({ ctx, email: { ...email, status: 'مسجل' } });
}

/* ---------------- الطالب ---------------- */
async function myStudent(userId) {
  return await q.get(`SELECT st.id, st.code, st.group_id, u.name, g.name AS class_name, s.name AS subject_name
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

async function studentHomePage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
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
  return S.studentHome({ ctx, me, stats, nextLesson: mapped[0] || null, grades, attendance, lessons: mapped });
}

async function studentLessonsPage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const lessons = await q.all(`SELECT l.id, l.title, l.ord AS order_index, l.video_url,
    (SELECT name FROM subjects WHERE id = (SELECT subject_id FROM groups WHERE id = l.group_id)) AS subject_name
    FROM lessons l WHERE l.group_id = ? AND l.published = 1 ORDER BY l.ord`, me.group_id);
  const mapped = lessons.map((l) => ({ ...l, poster_url: '', duration_label: '', attachments: 0 }));
  return S.studentLessonsPage({ ctx, lessons: mapped });
}

async function studentLessonPage(request, user, id) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const lesson = await q.get(`SELECT l.*, l.ord AS order_index, l.body AS description,
    (SELECT name FROM subjects WHERE id = (SELECT subject_id FROM groups WHERE id = l.group_id)) AS subject_name
    FROM lessons l WHERE l.id = ? AND l.group_id = ? AND l.published = 1`, id, me.group_id);
  if (!lesson) return notFound(user);
  await q.run(`INSERT INTO lesson_views (lesson_id, student_id, first_at, last_at, seconds) VALUES (?,?,?,?,0)
    ON CONFLICT (lesson_id, student_id) DO UPDATE SET last_at = EXCLUDED.last_at`, id, me.id, nowISO(), nowISO());
  return S.studentLessonPage({ ctx, lesson: { ...lesson, poster_url: '' }, attachments: [] });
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
  return S.studentGradesPage({ ctx, grades, stats });
}

async function studentAttendancePage(request, user) {
  const ctx = await ctxFor(request, user);
  const me = await myStudent(user.id);
  if (!me) return notFound(user);
  const rows = await studentAttendanceRows(me.id);
  const st = await attendanceStats(me.id);
  const stats = { attPct: st.attPct, presentCount: st.present, absentCount: st.absent, lateCount: st.late, sessionsCount: st.total };
  return S.studentAttendancePage({ ctx, rows, stats });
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
  return P.parentHome({ ctx, me: user, children, child, stats, notifications, grades, attendance, latestAbsence });
}

async function parentAttendancePage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const children = await myChildren(user.id);
  const child = pickChild(children, url);
  if (!child) return redirect('/p');
  const rows = await studentAttendanceRows(child.id);
  const st = await attendanceStats(child.id);
  const stats = { attPct: st.attPct, presentCount: st.present, absentCount: st.absent, lateCount: st.late };
  return P.parentAttendancePage({ ctx, children, child, rows, stats });
}

async function parentGradesPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const children = await myChildren(user.id);
  const child = pickChild(children, url);
  if (!child) return redirect('/p');
  const grades = await studentGrades(child.id);
  const stats = await parentStats(user, child);
  return P.parentGradesPage({ ctx, children, child, grades, stats });
}

async function parentNotificationsPage(request, user) {
  const ctx = await ctxFor(request, user);
  const notifications = await q.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60', user.id);
  return P.parentNotificationsPage({ ctx, notifications });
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
    return html(await setupPage());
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
    const sid = randomHex(24);
    await q.run('INSERT INTO auth_sessions (id,user_id,created_at,expires_at) VALUES (?,?,?,?)', sid, u.id, nowISO(), new Date(Date.now() + 30 * 86400000).toISOString());
    return redirect(homeFor(u), { 'Set-Cookie': cookie(SESSION_COOKIE, sid) });
  }
  if (path === '/logout' && method === 'POST') {
    const sid = parseCookies(request)[SESSION_COOKIE];
    if (sid) await q.run('DELETE FROM auth_sessions WHERE id = ?', sid);
    return redirect('/login', { 'Set-Cookie': cookie(SESSION_COOKIE, '', { maxAge: 0 }) });
  }
  if (path === '/') return redirect(user ? homeFor(user) : '/login');
  if (!user) return redirect('/login');

  let m;

  /* ---- المدرس ---- */
  if (user.role === 'teacher') {
    if (path === '/t' && method === 'GET') return html(await teacherHomePage(request, user, url));
    if (path === '/t/classes' && method === 'GET') return html(await classesPage(request, user, url));
    if (path === '/t/classes' && method === 'POST') return await createClass(request, user);
    if (path === '/t/students' && method === 'GET') return html(await studentsPage(request, user, url));
    if (path === '/t/students' && method === 'POST') return await createStudent(request, user);
    if (path === '/t/students/new' && method === 'GET') return html(await newStudentPage(request, user, url));
    if ((m = /^\/t\/students\/(\d+)$/.exec(path))) {
      if (method === 'GET') return html(await studentDetailPage(request, user, Number(m[1])));
      if (method === 'POST') return await updateStudent(request, user, Number(m[1]));
    }
    if ((m = /^\/t\/students\/(\d+)\/edit$/.exec(path)) && method === 'GET') return html(await studentEditPage(request, user, Number(m[1]), url));

    if (path === '/t/lessons' && method === 'GET') return html(await lessonsPage(request, user, url));
    if (path === '/t/lessons/new' && method === 'GET') return html(await lessonNewPage(request, user));
    if (path === '/t/lessons' && method === 'POST') return await createLesson(request, user);
    if ((m = /^\/t\/lessons\/(\d+)$/.exec(path))) {
      if (method === 'GET') return html(await lessonDetailPage(request, user, Number(m[1])));
      if (method === 'POST') return await updateLesson(request, user, Number(m[1]));
    }
    if ((m = /^\/t\/lessons\/(\d+)\/edit$/.exec(path)) && method === 'GET') return html(await lessonEditPage(request, user, Number(m[1]), url));

    if (path === '/t/attendance' && method === 'GET') return html(await attendancePage(request, user, url));
    if (path === '/t/attendance' && method === 'POST') return await createSession(request, user);
    if ((m = /^\/t\/attendance\/(\d+)$/.exec(path))) {
      if (method === 'GET') return html(await attendanceSessionPage(request, user, Number(m[1]), url));
      if (method === 'POST') return await saveAttendance(request, user, Number(m[1]));
    }

    if (path === '/t/exams' && method === 'GET') return html(await examsPage(request, user, url));
    if (path === '/t/exams/new' && method === 'GET') return html(await examNewPage(request, user, url));
    if (path === '/t/exams' && method === 'POST') return await createExam(request, user);
    if ((m = /^\/t\/exams\/(\d+)$/.exec(path)) && method === 'GET') return html(await examDetailPage(request, user, Number(m[1]), url));
    if ((m = /^\/t\/exams\/(\d+)\/grades$/.exec(path)) && method === 'POST') return await saveExamGrades(request, user, Number(m[1]));

    if (path === '/t/outbox' && method === 'GET') return html(await outboxPage(request, user));
    if ((m = /^\/t\/outbox\/(\d+)$/.exec(path)) && method === 'GET') return html(await outboxDetailPage(request, user, Number(m[1])));
    return notFound(user);
  }

  /* ---- الطالب ---- */
  if (user.role === 'student') {
    if (path === '/s' && method === 'GET') return html(await studentHomePage(request, user));
    if (path === '/s/lessons' && method === 'GET') return html(await studentLessonsPage(request, user));
    if ((m = /^\/s\/lessons\/(\d+)$/.exec(path)) && method === 'GET') return html(await studentLessonPage(request, user, Number(m[1])));
    if (path === '/s/grades' && method === 'GET') return html(await studentGradesPage(request, user));
    if (path === '/s/attendance' && method === 'GET') return html(await studentAttendancePage(request, user));
    return notFound(user);
  }

  /* ---- ولي الأمر ---- */
  if (user.role === 'parent') {
    if (path === '/p' && method === 'GET') return html(await parentHomePage(request, user, url));
    if (path === '/p/attendance' && method === 'GET') return html(await parentAttendancePage(request, user, url));
    if (path === '/p/grades' && method === 'GET') return html(await parentGradesPage(request, user, url));
    if (path === '/p/notifications' && method === 'GET') return html(await parentNotificationsPage(request, user));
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
      return new Response(`خطأ: ${err && err.message ? err.message : err}`, { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  },
};

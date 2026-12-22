/**
 * منصة سلسلة الفارس — Cloudflare Worker
 * D1 + HTML من السيرفر + جلسات بكوكيز
 */
import { q, nowISO, initSchema, seedDefaults, seedDemo } from './db.js';
import { hashPassword, verifyPassword, randomHex } from './crypto.js';
import { esc, layout, icon } from './html.js';
import { loginPage } from './views/auth.js';
import * as T from './views/teacher.js';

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
  const r = await q.get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL', user.id);
  return r ? r.c : 0;
}

async function ctxFor(request, user) {
  return { user, unread: await unreadCount(user), flash: null };
}

function homeFor(user) {
  return user.role === 'teacher' ? '/t' : user.role === 'student' ? '/s' : '/p';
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
async function teacherHomePage(request, user) {
  const ctx = await ctxFor(request, user);
  const classes = await q.all(`
    SELECT g.id, g.name, gr.name AS grade_name, s.name AS subject_name
    FROM groups g JOIN grades gr ON gr.id = g.grade_id JOIN subjects s ON s.id = g.subject_id
    WHERE g.teacher_id = ? ORDER BY g.id`, user.id);
  const cls = classes[0] || null;
  const stats = { students: 0, attendanceRate: 0, avgScore: 0, avgTotal: 20, notifSent: 0 };
  let watchList = [];
  let nextSession = null;
  let activity = [];
  if (cls) {
    const st = await q.get('SELECT COUNT(*) AS c FROM students WHERE group_id = ?', cls.id);
    stats.students = st ? st.c : 0;
    const att = await q.get(`
      SELECT SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present, COUNT(*) AS total
      FROM attendance a JOIN class_sessions s ON s.id = a.session_id WHERE s.group_id = ?`, cls.id);
    stats.attendanceRate = att && att.total ? Math.round((att.present / att.total) * 100) : 0;
    const ns = await q.get(`SELECT s.*, (SELECT COUNT(*) FROM students WHERE group_id = s.group_id) AS total
      FROM class_sessions s WHERE s.group_id = ? ORDER BY s.starts_at LIMIT 1`, cls.id);
    if (ns) nextSession = { ...ns, session_date: ns.starts_at, start_time: new Date(ns.starts_at).toISOString().slice(11, 16), subject_name: cls.subject_name };
    const rows = await q.all(`
      SELECT st.id, u.name,
        (SELECT COUNT(*) FROM attendance a JOIN class_sessions s ON s.id = a.session_id
          WHERE a.student_id = st.id AND a.status = 'absent') AS absences
      FROM students st JOIN users u ON u.id = st.user_id WHERE st.group_id = ?`, cls.id);
    watchList = rows.filter((r) => r.absences > 0).map((r) => ({ id: r.id, name: r.name, reason: `غياب ${r.absences} حصة`, tag: 'متابعة', tone: 'chip-bad' }));
    const notifs = await q.get('SELECT COUNT(*) AS c FROM notifications');
    stats.notifSent = notifs ? notifs.c : 0;
    const acts = await q.all(`SELECT a.marked_at AS at, a.status, u.name FROM attendance a
      JOIN students st ON st.id = a.student_id JOIN users u ON u.id = st.user_id
      JOIN class_sessions s ON s.id = a.session_id WHERE s.group_id = ? ORDER BY a.marked_at DESC LIMIT 5`, cls.id);
    activity = acts.map((a) => ({ text: `${a.name} — ${a.status === 'absent' ? 'غياب' : 'حضور'}`, at: a.at, icon: a.status === 'absent' ? 'bell' : 'check' }));
  }
  return T.teacherHome({ ctx, classes, cls, stats, nextSession, watchList, activity });
}

async function studentsPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const classes = await q.all(`
    SELECT g.id, g.name, gr.name AS grade_name, s.name AS subject_name
    FROM groups g JOIN grades gr ON gr.id = g.grade_id JOIN subjects s ON s.id = g.subject_id
    WHERE g.teacher_id = ? ORDER BY g.id`, user.id);
  const cls = classes[0] || null;
  const search = url.searchParams.get('q') || '';
  let students = [];
  {
    const like = `%${search}%`;
    const rows = await q.all(`
      SELECT st.id, st.code, st.parent_id, u.name, pu.name AS parent_name,
        (SELECT COUNT(*) FROM attendance a WHERE a.student_id = st.id AND a.status = 'present') AS present,
        (SELECT COUNT(*) FROM attendance a WHERE a.student_id = st.id) AS total
      FROM students st JOIN users u ON u.id = st.user_id
      LEFT JOIN groups g ON g.id = st.group_id
      LEFT JOIN users pu ON pu.id = st.parent_id
      WHERE g.teacher_id = ? AND (? = '' OR u.name LIKE ? OR st.code LIKE ?)
      ORDER BY st.id`, user.id, search, like, like);
    students = rows.map((r) => ({ ...r, att_pct: r.total ? Math.round((r.present / r.total) * 100) : 0 }));
  }
  const added = url.searchParams.get('ok');
  const n = url.searchParams.get('n') || '';
  const flash = added ? { type: 'ok', text: n ? `اتضاف ${added} — الإجمالي في الجلسة ${n}` : `اتضاف ${added}` } : null;
  return T.studentsPage({ ctx: { ...ctx, flash }, classes, cls, students, q: search });
}

async function newStudentPage(request, user, url) {
  const ctx = await ctxFor(request, user);
  const stages = await q.all('SELECT * FROM stages ORDER BY ord');
  const grades = await q.all('SELECT * FROM grades ORDER BY stage_id, ord');
  const groups = await q.all(`
    SELECT g.id, g.name, g.grade_id, s.name AS subject_name
    FROM groups g JOIN subjects s ON s.id = g.subject_id WHERE g.teacher_id = ?`, user.id);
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
      <input class="input" id="phone" name="phone" inputmode="tel" placeholder="01xxxxxxxxx"></div>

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
        <option value="">كل المجموعات</option>
        ${groups.map((g) => `<option value="${g.id}" data-grade="${g.grade_id}">${esc(g.name)} — ${esc(g.subject_name)}</option>`).join('')}
      </select></div>

    <div class="field"><label for="parent_id">ولي الأمر</label>
      <select id="parent_id" name="parent_id" data-parent-select>
        <option value="">بدون ولي أمر</option>
        ${parents.map((p) => `<option value="${p.id}">${esc(p.name)} — ${esc(p.phone || p.email || '')}</option>`).join('')}
        <option value="new">➕ ولي أمر جديد</option>
      </select></div>

    <div class="card card-tight" data-parent-new hidden style="background:#FFFDF6;margin-bottom:13px">
      <div class="small" style="font-weight:700;margin-bottom:10px">بيانات ولي الأمر</div>
      <div class="field"><label for="parent_name">الاسم</label>
        <input class="input" id="parent_name" name="parent_name" placeholder="مثال: إبراهيم حسن"></div>
      <div class="field"><label for="parent_phone">الموبايل</label>
        <input class="input" id="parent_phone" name="parent_phone" inputmode="tel" placeholder="01xxxxxxxxx"></div>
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
  return layout({ user: user, active: '/t/students', title: 'إضافة طالب', body, unread: 0 });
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
      const subj = await q.get('SELECT id FROM subjects ORDER BY id LIMIT 1');
      const ins = await q.run('INSERT INTO groups (grade_id, subject_id, teacher_id, name, created_at) VALUES (?,?,?,?,?)',
        Number(b.grade_id), subj.id, user.id, 'مجموعة أ', nowISO());
      groupId = ins.meta.last_row_id;
    }
  }

  // ولي الأمر
  let parentId = b.parent_id && b.parent_id !== 'new' ? Number(b.parent_id) : null;
  if (b.parent_id === 'new' && (b.parent_name || '').trim()) {
    const pw = await hashPassword('123456');
    const ins = await q.run('INSERT INTO users (role,name,email,phone,password_hash,salt,created_at) VALUES (?,?,?,?,?,?,?)',
      'parent', b.parent_name.trim(), null, (b.parent_phone || '').trim() || null, pw.hash, pw.salt, nowISO());
    parentId = ins.meta.last_row_id;
  }

  const last = await q.get('SELECT code FROM students ORDER BY id DESC LIMIT 1');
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

/* ---------------- التوجيه ---------------- */
async function handle(request, env) {
  await initSchema();
  const url = new URL(request.url);
  SECURE_COOKIES = url.protocol === 'https:';
  const path = url.pathname;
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
      await seedDemo({ teacherId: ins.meta.last_row_id });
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
    const email = (b.email || '').trim().toLowerCase();
    const u = await q.get('SELECT * FROM users WHERE lower(email) = ?', email);
    if (!u || !(await verifyPassword(b.password || '', u.password_hash, u.salt))) {
      return html(loginPage({ error: 'البريد أو كلمة المرور غلط', email }), 401);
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

  if (path === '/t' && method === 'GET') return html(await teacherHomePage(request, user));
  if (path === '/t/students' && method === 'GET') return html(await studentsPage(request, user, url));
  if (path === '/t/students/new' && method === 'GET') return html(await newStudentPage(request, user, url));
  if (path === '/t/students' && method === 'POST') return await createStudent(request, user);

  return html(layout({
    user, active: '', title: 'مش موجود', unread: 0,
    body: `<div class="empty"><p>الصفحة مش موجودة</p><small>ارجع للرئيسية</small></div><a class="btn btn-primary btn-block" href="/">الرئيسية</a>`,
  }), 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env);
    } catch (err) {
      return new Response(`خطأ: ${err && err.message ? err.message : err}`, { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  },
};


import {
  esc, layout, icon, statTile, statusChip, avatar, emptyState, sectionHead,
  fmtDate, fmtDateTime, relTime, pct, fmtNum, scoreRing, plural,
} from '../html.js';

const back = (href, label) => `<a class="btn btn-outline btn-sm" href="${href}">${icon('arrow')}${esc(label)}</a>`;

function head(title, sub, action = '') {
  return `<div class="page-head">
    <div><div class="eyebrow">${esc(sub || '')}</div><h1>${esc(title)}</h1></div>
    ${action}
  </div>`;
}

/** شريط تبديل الصف — الهيكل بيستحمل أي عدد من الصفوف */
function classBar(classes, currentId) {
  if (!classes || !classes.length) return '';
  return `<div class="classbar" role="tablist" aria-label="الصفوف">
    ${classes.map((c) => `<a class="classpill ${Number(c.id) === Number(currentId) ? 'is-on' : ''}" href="?class=${c.id}">
      ${esc(c.name)}</a>`).join('')}
    <a class="classpill classpill-add" href="/t/classes">${icon('plus')} صف/مادة</a>
  </div>`;
}

function subjectChip(name) {
  return name ? `<span class="chip chip-gold">${esc(name)}</span>` : '';
}

/* ==================== الرئيسية ==================== */
function teacherHome({ ctx, classes, cls, stats, nextSession, watchList, activity }) {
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
  ${head('أهلاً مستر فارس', fmtDate(new Date(), { weekday: true, year: true }))}
  ${classBar(classes, cls && cls.id)}
  ${hero}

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

  ${sectionHead('آخر الحركة')}
  <div class="card">
    ${activity.length ? activity.map((a, i) => `
      <div class="flex" style="align-items:flex-start;padding:9px 0;${i ? 'border-top:1px dashed var(--line)' : ''}">
        <span class="notif-ic ${a.tone || ''}" style="width:32px;height:32px;border-radius:10px">${icon(a.icon || 'clock')}</span>
        <div class="row-main">
          <div class="small" style="font-weight:600">${esc(a.text)}</div>
          <div class="tiny muted">${relTime(a.at)}</div>
        </div>
      </div>`).join('') : `<div class="muted small center">مفيش حركة لسه</div>`}
  </div>

  ${sectionHead('اختصارات')}
  <div class="grid-2">
    <a class="card card-link center" href="/t/students/new"><span class="stat-ic" style="position:static;display:inline-flex">${icon('users')}</span><div class="small" style="font-weight:700;margin-top:6px">إضافة طالب</div></a>
    <a class="card card-link center" href="/t/lessons/new"><span class="stat-ic" style="position:static;display:inline-flex">${icon('book')}</span><div class="small" style="font-weight:700;margin-top:6px">درس جديد</div></a>
    <a class="card card-link center" href="/t/exams/new"><span class="stat-ic" style="position:static;display:inline-flex">${icon('chart')}</span><div class="small" style="font-weight:700;margin-top:6px">امتحان جديد</div></a>
    <a class="card card-link center" href="/t/classes"><span class="stat-ic" style="position:static;display:inline-flex">${icon('users')}</span><div class="small" style="font-weight:700;margin-top:6px">الصفوف والمواد</div></a>
  </div>
  `;
  return layout({ user: ctx.user, active: '/t', title: 'الرئيسية', body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الصفوف والمواد ==================== */
function classesPage({ ctx, classes, allSubjects, unassigned, cls }) {
  const body = `
  ${head('الصفوف والمواد', `${plural(classes.length, ['صف واحد','صفان','صفوف','صف'])} · ${plural(allSubjects.length, ['مادة واحدة','مادتان','مواد','مادة'])}`, back('/t', 'الرئيسية'))}
  <p class="small muted mb-12" style="margin-top:-8px">الهيكل بيستحمل أي عدد من الصفوف (ابتدائي/إعدادي/ثانوي) والمواد. ضيف صف أو مادة من هنا من غير أي كود.</p>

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

  ${sectionHead('صف جديد')}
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
  return layout({ user: ctx.user, active: '/t/classes', title: 'الصفوف', body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الطلبة ==================== */
function studentsPage({ ctx, classes, cls, students, q: search }) {
  const body = `
  ${head('الطلبة', `${plural(students.length, ['طالب واحد','طالبان','طلاب','طالب'])} · ${cls ? cls.name : ''}`, `<a class="btn btn-primary btn-sm" href="/t/students/new">${icon('plus')} طالب</a>`)}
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

function studentFormPage({ ctx, student, parents, classes, cls, error }) {
  const isNew = !student;
  const body = `
  ${head(isNew ? 'طالب جديد' : 'تعديل بيانات الطالب', isNew ? (cls ? cls.name : '') : (student.code || ''), back('/t/students', 'رجوع'))}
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

function studentDetailPage({ ctx, student, attendance, grades, stats }) {
  const body = `
  ${head(student.name, `${student.code} · ${student.class_name}`, back('/t/students', 'الطلبة'))}

  <div class="hero-mini">
    ${avatar(student.name, 'avatar-lg')}
    <div style="flex:1">
      <strong>${esc(student.name)}</strong>
      <small>${esc(student.phone || 'مفيش رقم')} · ${esc(student.email || '')}</small>
    </div>
    <a class="btn btn-ghost btn-sm" href="/t/students/${student.id}/edit">${icon('edit')} تعديل</a>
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
  return layout({ user: ctx.user, active: '/t/students', title: student.name, body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الدروس ==================== */
function lessonsPage({ ctx, classes, cls, lessons, subjects }) {
  const body = `
  ${head('الدروس', `${plural(lessons.length, ['درس واحد','درسان','دروس','درس'])} · ${cls ? cls.name : ''}`, `<a class="btn btn-primary btn-sm" href="/t/lessons/new">${icon('plus')} درس</a>`)}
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

function lessonFormPage({ ctx, lesson, subjects, cls, error }) {
  const isNew = !lesson;
  const body = `
  ${head(isNew ? 'درس جديد' : 'تعديل الدرس', isNew ? (cls ? cls.name : '') : '', back('/t/lessons', 'رجوع'))}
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

function lessonDetailPage({ ctx, lesson, attachments }) {
  const body = `
  ${head(lesson.title, `درس ${lesson.order_index}${lesson.subject_name ? ' · ' + lesson.subject_name : ''}`, back('/t/lessons', 'الدروس'))}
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
    <a class="btn btn-outline btn-sm mt-12" href="/t/lessons/${lesson.id}/edit">${icon('edit')} تعديل الدرس</a>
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
  </div>`;
  return layout({ user: ctx.user, active: '/t/lessons', title: lesson.title, body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== الامتحانات ==================== */
function examsPage({ ctx, classes, cls, exams }) {
  const body = `
  ${head('الامتحانات', `${plural(exams.length, ['امتحان واحد','امتحانان','امتحانات','امتحان'])} · ${cls ? cls.name : ''}`, `<a class="btn btn-primary btn-sm" href="/t/exams/new">${icon('plus')} امتحان</a>`)}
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

function examFormPage({ ctx, lessons, subjects, cls, error }) {
  const body = `
  ${head('امتحان جديد', cls ? cls.name : 'اربط الامتحان بدرس وحدد الدرجة', back('/t/exams', 'رجوع'))}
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

function examDetailPage({ ctx, exam, rows }) {
  const body = `
  ${head(exam.title, `${fmtDate(exam.exam_date)} · من ${fmtNum(exam.total_marks)}${exam.subject_name ? ' · ' + exam.subject_name : ''}`, back('/t/exams', 'الامتحانات'))}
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
          <input class="input mono" style="width:78px;text-align:center" type="number" step="0.5" min="0" max="${exam.total_marks}"
                 name="score_${r.student_id}" value="${r.score == null ? '' : r.score}" placeholder="—">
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
function attendancePage({ ctx, classes, cls, sessions, subjects, error }) {
  const body = `
  ${head('الحضور', `${plural(sessions.length, ['حصة واحدة','حصتان','حصص','حصة'])} · ${cls ? cls.name : ''}`, `<a class="btn btn-primary btn-sm" href="#new-session">${icon('plus')} حصة</a>`)}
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

function attendanceSessionPage({ ctx, session, rows, saved }) {
  const counts = rows.reduce((a, r) => { const k = r.status || 'present'; a[k] = (a[k] || 0) + 1; return a; }, {});
  const body = `
  ${head(session.title, `${fmtDate(session.session_date, { weekday: true })} · ${esc(session.start_time || '')}${session.subject_name ? ' · ' + esc(session.subject_name) : ''}`, back('/t/attendance', 'الحضور'))}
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
    <button class="btn btn-primary btn-block mt-16" type="submit">${icon('check')} حفظ الحضور وإرسال الإشعارات</button>
    <p class="tiny muted center mt-8">أي غياب بيبعت إيميل فوري لولي الأمر + إشعار جوه حسابه.</p>
  </form>`;
  return layout({ user: ctx.user, active: '/t/attendance', title: session.title, body, unread: ctx.unread, flash: ctx.flash });
}

/* ==================== صندوق الإيميلات ==================== */
function outboxPage({ ctx, emails }) {
  const body = `
  ${head('الإيميلات المرسلة', 'صندوق تجريبي — الإيميلات بتتسجل محليًا', back('/t', 'الرئيسية'))}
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

function emailDetailPage({ ctx, email }) {
  const body = `
  ${head('إيميل مُرسل', fmtDateTime(email.created_at), back('/t/outbox', 'كل الإيميلات'))}
  <div class="card">
    <div class="kv"><span>إلى</span><span>${esc(email.to_name || '')} &lt;${esc(email.to_address)}&gt;</span></div>
    <div class="kv"><span>الموضوع</span><span>${esc(email.subject)}</span></div>
    <div class="kv"><span>الحالة</span><span class="chip chip-ok">${icon('check')} ${esc(email.status)}</span></div>
    <pre style="white-space:pre-wrap;font-family:inherit;font-size:13.5px;line-height:1.9;margin:14px 0 0;color:var(--ink-soft)">${esc(email.body)}</pre>
  </div>`;
  return layout({ user: ctx.user, active: '/t/outbox', title: 'إيميل', body, unread: ctx.unread, flash: ctx.flash });
}

function studentEditHead(student) {
  return `<div class="page-head">
    <div><div class="eyebrow">${esc(student.code)}</div><h1>تعديل بيانات ${esc(student.name)}</h1></div>
    <a class="btn btn-outline btn-sm" href="/t/students/${student.id}">${icon('arrow')}رجوع</a>
  </div>`;
}

export {
  studentEditHead,
  teacherHome, classesPage, studentsPage, studentFormPage, studentDetailPage,
  lessonsPage, lessonFormPage, lessonDetailPage,
  examsPage, examFormPage, examDetailPage,
  attendancePage, attendanceSessionPage, outboxPage, emailDetailPage,
};

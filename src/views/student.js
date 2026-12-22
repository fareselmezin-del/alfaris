
import {
  esc, layout, icon, statTile, statusChip, avatar, emptyState, sectionHead,
  fmtDate, fmtDateTime, relTime, pct, fmtNum, scoreRing, plural,
} from '../html.js';

function head(title, sub, action = '') {
  return `<div class="page-head">
    <div><div class="eyebrow">${esc(sub || '')}</div><h1>${esc(title)}</h1></div>${action}
  </div>`;
}

function studentHome({ ctx, me, stats, nextLesson, grades, attendance, lessons }) {
  const body = `
  ${head(`أهلاً ${me.name.split(' ')[0]}`, `${me.class_name} · ${me.code}`)}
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

function studentLessonsPage({ ctx, lessons }) {
  const body = `
  ${head('الدروس', `${plural(lessons.length, ['درس واحد متاح','درسان متاحان','دروس متاحة','درس متاح'])}`)}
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

function studentLessonPage({ ctx, lesson, attachments }) {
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
  </div>`;
  return layout({ user: ctx.user, active: '/s/lessons', title: lesson.title, body, unread: ctx.unread, flash: ctx.flash });
}

function studentGradesPage({ ctx, grades, stats }) {
  const body = `
  ${head('درجاتي', `${plural(grades.length, ['امتحان واحد','امتحانان','امتحانات','امتحان'])}`)}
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

function studentAttendancePage({ ctx, rows, stats }) {
  const body = `
  ${head('حضوري', `${plural(stats.sessionsCount, ['حصة واحدة مسجلة','حصتان مسجلتان','حصص مسجلة','حصة مسجلة'])}`)}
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

export { studentHome, studentLessonsPage, studentLessonPage, studentGradesPage, studentAttendancePage };

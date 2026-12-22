
import {
  esc, layout, icon, statTile, statusChip, avatar, emptyState, sectionHead,
  fmtDate, fmtDateTime, relTime, pct, fmtNum, scoreRing, plural,
} from '../html.js';

function head(title, sub, action = '') {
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

function parentHome({ ctx, me, children, child, stats, notifications, grades, attendance, latestAbsence }) {
  const body = `
  ${head(`أهلاً أستاذ ${me.name.split(' ')[0]}`, 'متابعة ابنك على منصة سلسلة الفارس')}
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

function parentAttendancePage({ ctx, children, child, rows, stats }) {
  const body = `
  ${head('سجل الحضور', child.name)}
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

function parentGradesPage({ ctx, children, child, grades, stats }) {
  const body = `
  ${head('الدرجات', child.name)}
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

function parentNotificationsPage({ ctx, notifications }) {
  const body = `
  ${head('الإشعارات', (() => { const u = notifications.filter((n) => !n.read_at).length; return u ? `${u} جديد` : 'كل الإشعارات مقروءة'; })())}
  ${notifications.length ? `
    <form method="post" action="/p/notifications/read" class="mb-12">
      <button class="btn btn-outline btn-sm" type="submit">${icon('check')} علّم الكل كمقروء</button>
    </form>
    ${notifications.map(notifItem).join('')}` : emptyState('مفيش إشعارات', 'هيوصلك هنا أي غياب أو درجة جديدة')}`;
  return layout({ user: ctx.user, active: '/p/notifications', title: 'الإشعارات', body, unread: ctx.unread, flash: ctx.flash });
}

export { parentHome, parentAttendancePage, parentGradesPage, parentNotificationsPage };

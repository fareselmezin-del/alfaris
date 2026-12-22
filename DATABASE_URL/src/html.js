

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
    { href: '/t', label: 'الرئيسية', icon: 'home' },
    { href: '/t/students', label: 'الطلبة', icon: 'users' },
    { href: '/t/lessons', label: 'الدروس', icon: 'book' },
    { href: '/t/attendance', label: 'الحضور', icon: 'clipboard' },
    { href: '/t/exams', label: 'الامتحانات', icon: 'chart' },
  ];
  if (role === 'student') return [
    { href: '/s', label: 'الرئيسية', icon: 'home' },
    { href: '/s/lessons', label: 'الدروس', icon: 'book' },
    { href: '/s/grades', label: 'درجاتي', icon: 'chart' },
    { href: '/s/attendance', label: 'حضوري', icon: 'clipboard' },
  ];
  return [
    { href: '/p', label: 'الرئيسية', icon: 'home' },
    { href: '/p/attendance', label: 'الحضور', icon: 'clipboard' },
    { href: '/p/grades', label: 'الدرجات', icon: 'chart' },
    { href: '/p/notifications', label: 'الإشعارات', icon: 'bell' },
  ];
}

function roleLabel(role) {
  return { teacher: 'المدرس', student: 'طالب', parent: 'ولي أمر' }[role] || '';
}

function logoMark() {
  return `<img class="mark-img" src="/icons/icon-96.png" alt="${BRAND.name}">`;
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
<link rel="stylesheet" href="/style.css">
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
<main class="app-main ${bodyClass}">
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
<script src="/app.js" defer></script>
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

export {
  esc, fmtDate, fmtDateShort, fmtTime, fmtDateTime, relTime, pct, fmtNum, plural, hhmm, isoFromCairo, todayCairo,
  icon, layout, navFor, roleLabel, logoMark, statTile, statusChip, avatar, emptyState, sectionHead, scoreRing, BRAND,
};

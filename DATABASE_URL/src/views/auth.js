
import { esc, layout, logoMark, icon } from '../html.js';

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
          <label for="email">البريد الإلكتروني</label>
          <input class="input" id="email" name="email" type="email" inputmode="email" autocomplete="username"
                 value="${esc(email)}" placeholder="name@alfaris.demo" required>
        </div>
        <div class="field">
          <label for="password">كلمة المرور</label>
          <input class="input" id="password" name="password" type="password" autocomplete="current-password"
                 placeholder="••••••••" required>
        </div>
        <button class="btn btn-primary btn-block" type="submit">دخول</button>
      </form>

      <div class="divider">أو جرّب بسرعة</div>
      <div class="quick-grid">
        ${DEMO_USERS.map((u) => `
          <form method="post" action="/login">
            <input type="hidden" name="email" value="${u.email}">
            <input type="hidden" name="password" value="demo1234">
            <button class="quick" type="submit">
              <span class="avatar ${u.tone}">${u.initial}</span>
              <span><strong>${esc(u.name)}</strong><small>${esc(u.role)} · ${u.email}</small></span>
            </button>
          </form>`).join('')}
      </div>
      <p class="tiny muted mt-12 center">كلمة المرور لكل الحسابات التجريبية: <strong>demo1234</strong></p>
    </div>
    <div class="center"><span class="pill-note">${icon('sparkle')} نسخة تجريبية محلية — البيانات وهمية</span></div>
    <p class="login-foot">سلسلة الفارس — منصة تعليمية لمستر فارس<br>نسخة تجريبية محلية</p>
  </div>`;
  return layout({ user: null, title: 'تسجيل الدخول', body, bodyClass: 'login-body', showNav: false });
}

export { loginPage, DEMO_USERS };

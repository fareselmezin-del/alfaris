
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
      <p class="tiny muted mt-12 center">الطالب بيدخل بالكود أو الموبايل، وولي الأمر بالموبايل.</p>
    </div>
    <p class="login-foot">سلسلة الفارس — منصة تعليمية لمستر فارس</p>
  </div>`;
  return layout({ user: null, title: 'تسجيل الدخول', body, bodyClass: 'login-body', showNav: false });
}

export { loginPage, DEMO_USERS };

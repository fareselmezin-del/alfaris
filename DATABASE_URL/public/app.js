/* منصة سلسلة الفارس — سكريبت الواجهة (بدون أي مكتبات) */
(function () {
  'use strict';

  /* ---------- اختيار الملفات ---------- */
  const fileInput = document.querySelector('[data-file-input]');
  const fileList = document.querySelector('[data-file-list]');
  if (fileInput && fileList) {
    fileInput.addEventListener('change', function () {
      const names = Array.from(fileInput.files || []).map(function (f) {
        return f.name + ' (' + Math.round(f.size / 1024) + ' ك.ب)';
      });
      fileList.textContent = names.length ? names.join(' · ') : 'مفيش ملفات مختارة';
    });
  }

  /* ---------- ولي أمر جديد ---------- */
  const parentSelect = document.querySelector('[data-parent-select]');
  const parentBox = document.querySelector('[data-parent-new]');
  if (parentSelect && parentBox) {
    const sync = function () { parentBox.hidden = parentSelect.value !== 'new'; };
    parentSelect.addEventListener('change', sync);
    sync();
  }

  /* ---------- توست ---------- */
  const host = document.getElementById('toast-host');
  function toast(message, kind) {
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 4 1.5 5.5 1.5 5.5H5s1.5-1.5 1.5-5.5z"/><path d="M10 18.5a2.2 2.2 0 0 0 4 0"/></svg><span></span>';
    el.querySelector('span').textContent = message;
    host.appendChild(el);
    setTimeout(function () {
      el.style.transition = 'opacity .4s, transform .4s';
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(function () { el.remove(); }, 420);
    }, 5200);
  }
  window.alfarisToast = toast;

  /* ---------- إشعارات جديدة (لولي الأمر) ---------- */
  const isParentArea = /^\/p(\/|$)/.test(location.pathname);
  if (isParentArea) {
    let known = null;
    let first = true;
    async function poll() {
      try {
        const res = await fetch('/api/notifications', { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const data = await res.json();
        if (known === null) { known = data.unread; first = false; return; }
        if (data.unread > known) {
          const latest = (data.items || []).find(function (i) { return !i.read_at; });
          toast(latest ? latest.title : 'وصلك إشعار جديد');
          const badge = document.querySelector('.dot-count, .tab-badge');
          if (badge) badge.textContent = data.unread;
        }
        known = data.unread;
      } catch (e) { /* الشبكة قطعت — نحاول تاني */ }
    }
    poll();
    setInterval(poll, 15000);
  }

  /* ---------- PWA ---------- */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () { /* تجاهل */ });
    });
  }
})();

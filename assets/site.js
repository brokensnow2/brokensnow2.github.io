(function () {
  'use strict';

  var root = document.documentElement;
  var nav = document.querySelector('.site-nav');

  /* ---------- Language toggle ---------- */
  var toggle = document.querySelector('.lang-toggle');
  var currentLang = 'en';
  try { currentLang = localStorage.getItem('site-language') || 'en'; } catch (e) {}

  function applyLanguage(lang) {
    root.lang = lang === 'zh' ? 'zh-CN' : 'en-US';
    root.dataset.lang = lang;
    document.querySelectorAll('[data-en][data-zh]').forEach(function (node) {
      node.textContent = node.getAttribute(lang === 'zh' ? 'data-zh' : 'data-en');
    });
    document.querySelectorAll('[data-en-html][data-zh-html]').forEach(function (node) {
      node.innerHTML = node.getAttribute(lang === 'zh' ? 'data-zh-html' : 'data-en-html');
    });
    if (toggle) toggle.textContent = lang === 'zh' ? 'EN' : '中文';
    window.dispatchEvent(new CustomEvent('site-language-change', { detail: { lang: lang } }));
  }

  applyLanguage(currentLang);
  if (toggle) {
    toggle.addEventListener('click', function () {
      currentLang = currentLang === 'zh' ? 'en' : 'zh';
      try { localStorage.setItem('site-language', currentLang); } catch (e) {}
      applyLanguage(currentLang);
    });
  }

  /* ---------- Mobile menu ---------- */
  var menuBtn = document.querySelector('.nav-menu');
  if (menuBtn && nav) {
    menuBtn.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) {
        nav.classList.remove('is-open');
        menuBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  /* ---------- Scroll-driven bits: nav state, progress, back-to-top ---------- */
  var progress = document.querySelector('.read-progress span');
  var article = document.querySelector('.post-content');
  var toTop = document.querySelector('.to-top');
  var ticking = false;

  function onScroll() {
    ticking = false;
    var y = window.scrollY || window.pageYOffset;
    if (nav) nav.classList.toggle('is-scrolled', y > 24);
    if (toTop) toTop.classList.toggle('is-visible', y > 640);
    if (progress && article) {
      var rect = article.getBoundingClientRect();
      var total = rect.height - window.innerHeight * 0.6;
      var done = Math.min(1, Math.max(0, -rect.top / Math.max(total, 1)));
      progress.style.transform = 'scaleX(' + done.toFixed(4) + ')';
    }
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; window.requestAnimationFrame(onScroll); }
  }, { passive: true });
  onScroll();

  if (toTop) {
    toTop.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  /* ---------- Syntax highlighting + code toolbar ---------- */
  var hljs = window.hljs;
  if (hljs) hljs.configure({ ignoreUnescapedHTML: true });

  document.querySelectorAll('.main-content pre').forEach(function (pre) {
    if (pre.closest('.code-frame')) return;
    var host = pre.closest('div.highlighter-rouge') || pre;
    var code = pre.querySelector('code');
    var match = (host.className || '').match(/language-([\w+#-]+)/) ||
      (code && (code.className || '').match(/language-([\w+#-]+)/));
    var lang = match ? match[1] : '';
    if (lang === 'plaintext' || lang === 'text') lang = 'text';

    if (hljs && code) {
      try {
        if (lang && lang !== 'text' && hljs.getLanguage(lang)) code.classList.add('language-' + lang);
        if (lang === 'text') code.classList.add('language-plaintext');
        hljs.highlightElement(code);
      } catch (e) {}
    }

    var frame = document.createElement('div');
    frame.className = 'code-frame';
    host.parentNode.insertBefore(frame, host);
    frame.appendChild(host);

    var bar = document.createElement('div');
    bar.className = 'code-bar';
    var label = document.createElement('span');
    label.className = 'code-lang';
    label.textContent = lang || 'code';
    var copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'code-copy';
    copy.textContent = currentLang === 'zh' ? '复制' : 'Copy';
    copy.addEventListener('click', function () {
      var text = pre.innerText.replace(/\n$/, '');
      var done = function () {
        copy.textContent = currentLang === 'zh' ? '已复制' : 'Copied';
        copy.classList.add('is-done');
        setTimeout(function () {
          copy.textContent = currentLang === 'zh' ? '复制' : 'Copy';
          copy.classList.remove('is-done');
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () {});
      }
    });
    bar.appendChild(label);
    bar.appendChild(copy);
    frame.insertBefore(bar, host);
  });

  window.addEventListener('site-language-change', function (e) {
    var zh = e.detail && e.detail.lang === 'zh';
    document.querySelectorAll('.code-copy:not(.is-done)').forEach(function (b) {
      b.textContent = zh ? '复制' : 'Copy';
    });
  });

  /* ---------- Wide tables scroll instead of breaking the layout ---------- */
  document.querySelectorAll('.main-content table').forEach(function (table) {
    if (table.parentNode.classList && table.parentNode.classList.contains('table-wrap')) return;
    var wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    table.parentNode.insertBefore(wrap, table);
    wrap.appendChild(table);
  });

  /* ---------- Table of contents for posts ---------- */
  var toc = document.querySelector('.post-toc');
  if (toc && article) {
    var heads = article.querySelectorAll('h2, h3');
    if (heads.length >= 3) {
      var list = toc.querySelector('.post-toc-list');
      var links = [];
      heads.forEach(function (h, i) {
        if (!h.id) h.id = 'section-' + (i + 1);
        var a = document.createElement('a');
        a.href = '#' + h.id;
        a.textContent = h.textContent;
        a.className = 'toc-' + h.tagName.toLowerCase();
        list.appendChild(a);
        links.push({ a: a, h: h });
      });
      toc.hidden = false;
      document.querySelector('.post-layout').classList.add('has-toc');

      if ('IntersectionObserver' in window) {
        var active = null;
        var observer = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            var hit = links.find(function (l) { return l.h === entry.target; });
            if (!hit) return;
            if (active) active.classList.remove('is-active');
            active = hit.a;
            active.classList.add('is-active');
          });
        }, { rootMargin: '-80px 0px -70% 0px' });
        links.forEach(function (l) { observer.observe(l.h); });
      }
    }
  }

  /* ---------- Gentle reveal for cards ---------- */
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var cards = document.querySelectorAll('.interest-card, .post-item, .moment-entry, .home-moment');
  if (!reduced && 'IntersectionObserver' in window && cards.length) {
    root.classList.add('reveal-ready');
    var revealer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-revealed');
          revealer.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    cards.forEach(function (card) { revealer.observe(card); });
  }
})();

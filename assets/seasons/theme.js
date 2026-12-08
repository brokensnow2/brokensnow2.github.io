(function () {
  'use strict';

  var script = document.currentScript;
  var root = document.documentElement;
  var artBase = script.dataset.artBase;
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var art;

  function calendarSeason(date) {
    var month = date.getMonth();
    if (month >= 2 && month <= 4) return 'spring';
    if (month >= 5 && month <= 7) return 'summer';
    if (month >= 8 && month <= 10) return 'autumn';
    return 'winter';
  }

  function paint() {
    root.dataset.season = calendarSeason(new Date());
    root.dataset.seasonMotion = reducedMotion.matches ? 'off' : 'on';
    if (art) {
      var src = artBase + root.dataset.season + '.svg';
      if (art.getAttribute('src') !== src) art.src = src;
    }
  }

  function refresh() { paint(); }

  paint();

  document.addEventListener('DOMContentLoaded', function () {
    var header = document.querySelector('.page-header');
    if (!header) return;

    var sky = document.createElement('div');
    sky.className = 'season-sky';
    sky.setAttribute('aria-hidden', 'true');
    var particles = document.createDocumentFragment();
    for (var i = 0; i < 30; i++) {
      var p = document.createElement('i');
      p.style.setProperty('--x', ((i * 37 + 3) % 100) + '%');
      p.style.setProperty('--size', (2 + (i * 7 % 11) / 2) + 'px');
      p.style.setProperty('--speed', (12 + (i * 13 % 23)) + 's');
      p.style.setProperty('--delay', '-' + (2 + (i * 11 % 29)) + 's');
      p.style.setProperty('--wind', (i % 2 ? 1 : -1) * (18 + i * 7 % 43) + 'px');
      p.style.setProperty('--alpha', (0.48 + (i * 3 % 11) / 24).toFixed(2));
      particles.appendChild(p);
    }
    sky.appendChild(particles);
    document.body.prepend(sky);

    var scene = document.createElement('div');
    scene.className = 'season-scene';
    scene.setAttribute('aria-hidden', 'true');
    art = document.createElement('img');
    art.alt = '';
    art.decoding = 'async';
    art.width = 440;
    art.height = 480;
    scene.appendChild(art);
    header.appendChild(scene);

    reducedMotion.addEventListener('change', refresh);
    document.addEventListener('visibilitychange', function () {
      root.classList.toggle('season-tab-hidden', document.hidden);
      if (!document.hidden) refresh();
    });
    refresh();
  });
})();
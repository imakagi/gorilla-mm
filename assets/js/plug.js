(function (root, factory) {
  if (typeof define === 'function' && define.amd) define([], factory);
  else if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DeepWaveBlue = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VARIANTS = ['hero', 'bullseye', 'icon', 'icon-square', 'button'];

  var RING_COUNTS = { hero: 3, bullseye: 3, icon: 3, 'icon-square': 3, button: 2 };

  function create(el, opts) {
    if (typeof el === 'string') el = document.querySelector(el);
    if (!el || el.dataset.dwbReady === '1') return el;

    opts = opts || {};
    var variant = opts.variant || el.dataset.dwb || 'icon';
    if (VARIANTS.indexOf(variant) === -1) variant = 'icon';

    el.classList.add('dwb');
    el.classList.add('dwb--' + variant);
    if (opts.theme)     el.classList.add('dwb--theme-' + opts.theme);
    if (opts.speed)     el.classList.add('dwb--' + opts.speed);
    if (opts.intensity) el.classList.add('dwb--' + opts.intensity);

    if (el.dataset.dwbTheme)     el.classList.add('dwb--theme-' + el.dataset.dwbTheme);
    if (el.dataset.dwbSpeed)     el.classList.add('dwb--' + el.dataset.dwbSpeed);
    if (el.dataset.dwbIntensity) el.classList.add('dwb--' + el.dataset.dwbIntensity);

    var core = el.querySelector('.dwb__core');
    var rings = ['outer', 'middle', 'inner'].slice(0, RING_COUNTS[variant]);

    var fragment = document.createDocumentFragment();
    for (var i = 0; i < rings.length; i++) {
      var ring = document.createElement('div');
      ring.className = 'dwb__ring dwb__ring--' + rings[i];
      ring.setAttribute('aria-hidden', 'true');
      fragment.appendChild(ring);
    }

    if (core) el.insertBefore(fragment, core);
    else el.appendChild(fragment);

    el.dataset.dwbReady = '1';
    return el;
  }

  function destroy(el) {
    if (typeof el === 'string') el = document.querySelector(el);
    if (!el) return;
    var rings = el.querySelectorAll('.dwb__ring');
    for (var i = 0; i < rings.length; i++) rings[i].remove();
    delete el.dataset.dwbReady;
  }

  function initAll() {
    var nodes = document.querySelectorAll('[data-dwb]:not([data-dwb-ready])');
    for (var i = 0; i < nodes.length; i++) create(nodes[i]);
    return nodes.length;
  }

  var observer = null;
  function observe() {
    if (observer) return;
    initAll();
    observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (node.nodeType !== 1) continue;
          if (node.matches && node.matches('[data-dwb]:not([data-dwb-ready])')) create(node);
          if (node.querySelectorAll) {
            var nested = node.querySelectorAll('[data-dwb]:not([data-dwb-ready])');
            for (var k = 0; k < nested.length; k++) create(nested[k]);
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function unobserve() {
    if (observer) { observer.disconnect(); observer = null; }
  }

  if (typeof document !== 'undefined') {
    var run = function () { if (document.querySelector('[data-dwb-auto]')) initAll(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
  }

  return {
    version: '1.0.0',
    create: create,
    destroy: destroy,
    initAll: initAll,
    observe: observe,
    unobserve: unobserve
  };
}));

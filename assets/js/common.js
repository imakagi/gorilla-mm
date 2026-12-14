'use strict';

window.GM = window.GM || {};

(function (T) {

  T.API = {
    auth:          'php/auth.php',
    handles:       'php/handles.php',
    room:          'php/room.php',
    notify:        'php/notify.php',
    notifications: 'php/notifications.php',
    telegram:      'php/telegram.php',
    deals:         'php/deals.php',
    wallets:       'php/wallets.php',
    verify:        'php/verify.php',
    market:        'php/market.php',
  };

  T.CHAINS = [
    { id: 'ton', label: 'Gram (TON network)', symbol: 'GRAM', coinLogo: 'assets/coins/gram.svg', chainLogo: null, decimals: 9, prefix: 'UQ/EQ...', minConfirms: 1 },
  ];
  T.chainById = function(id) {
    return T.CHAINS.find(c => c.id === id) || null;
  };

  T.tokenIcon = function (chainId, size) {
    const c = T.chainById(chainId);
    const px = size || 22;
    const badgePx = Math.max(10, Math.round(px * 0.55));
    if (!c) {
      return `<span style="display:inline-block;width:${px}px;height:${px}px;border-radius:50%;background:var(--ink-3,#888);vertical-align:middle"></span>`;
    }
    const coinImg = c.coinLogo
      ? `<img src="${T.esc(c.coinLogo)}" alt="${T.esc(c.symbol)}" width="${px}" height="${px}" style="display:block;width:${px}px;height:${px}px;border-radius:50%;background:#fff" />`
      : `<span style="display:inline-block;width:${px}px;height:${px}px;border-radius:50%;background:var(--ink-3,#888)"></span>`;
    const badge = c.chainLogo
      ? `<img src="${T.esc(c.chainLogo)}" alt="" aria-hidden="true" width="${badgePx}" height="${badgePx}" style="position:absolute;right:-2px;bottom:-2px;width:${badgePx}px;height:${badgePx}px;border-radius:50%;border:1.5px solid var(--bg, #0E0E10);background:#fff" />`
      : '';
    return `<span style="display:inline-block;position:relative;vertical-align:middle;line-height:0;width:${px}px;height:${px}px">${coinImg}${badge}</span>`;
  };

  T.populateChainSelect = function(selectEl, opts) {
    selectEl.innerHTML = '';
    if (opts && opts.includeAll) {
      const all = document.createElement('option');
      all.value = '';
      all.textContent = opts.allLabel || 'All chains';
      selectEl.appendChild(all);
    }
    T.CHAINS.forEach(c => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.label;
      selectEl.appendChild(o);
    });
    if (opts && opts.value) selectEl.value = opts.value;
  };

  T.$ = id => document.getElementById(id);

  T.esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  T.getToken  = () => localStorage.getItem('gm_token');
  T.setToken  = t => localStorage.setItem('gm_token', t);
  T.clearToken= () => localStorage.removeItem('gm_token');

  T.apiCall = async function (endpoint, body) {
    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify(body || {}),
      });
    } catch (e) {
      console.error('[gorilla] network error:', endpoint);
      return { success: false, error: 'Cannot reach server. Check your internet connection.' };
    }

    const text = await res.text();

    const trimmed = text.trim().toLowerCase();
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.includes('aes.js')) {
      console.warn('[gorilla] host challenge intercepted on', endpoint);
      return {
        success: false,
        error: 'Host is verifying your browser. Wait a few seconds and try again.',
        _challenge: true,
      };
    }

    let parsed = null;
    try { parsed = JSON.parse(text); } catch (_) {  }

    if (res.status === 401) {
      const hadToken = !!T.getToken();
      const isAuthEndpoint = /auth\.php/.test(endpoint);

      const isLoginAttempt = isAuthEndpoint && parsed && (parsed.error || '').toLowerCase().includes('username');
      if (hadToken && !isLoginAttempt) {
        T.clearToken();
        const here = (location.pathname.split('/').pop() || '').toLowerCase();

        if (!['', 'login', 'login.html', 'index', 'index.html'].includes(here)) {
          location.replace('login.html');
          return { success: false, error: 'Session expired.' };
        }
      }

      return parsed || { success: false, error: 'Not authorized.' };
    }

    if (parsed) return parsed;

    console.error('[gorilla]', endpoint, res.status, text.slice(0, 200));
    if (res.status === 403) return { success: false, error: 'Request blocked. Please try again.' };
    if (res.status === 404) return { success: false, error: 'Service unavailable. Please try again later.' };
    if (res.status >= 500) return { success: false, error: 'Something went wrong on our end. Please try again in a moment.' };
    return { success: false, error: 'Unexpected response. Please try again.' };
  };

  T.requireAuth = async function () {
    const token = T.getToken();
    if (!token) {
      location.replace('login.html');
      return null;
    }
    const res = await T.apiCall(T.API.auth, { action: 'check', token });
    if (!res.success) {
      T.clearToken();
      location.replace('login.html');
      return null;
    }

    T.user = {
      email:          res.email || null,
      username:       res.username || null,
      avatar:         res.avatar || null,
      verified:       !!res.verified,
      two_fa_enabled: !!res.two_fa_enabled,
      created_at:     res.created_at || null,
      last_login:     res.last_login || null,
    };
    window.__gmUser = T.user;
    // Start live-state polling once we know who's logged in. Idempotent —

    if (T.Live && typeof T.Live.start === 'function') {
      try { T.Live.start(); } catch (_) {}
    }
    return T.user;
  };

  T.logout = async function () {
    const token = T.getToken();
    if (token) {
      try { await T.apiCall(T.API.auth, { action: 'logout', token }); } catch (_) {}
    }
    T.clearToken();
    location.replace('login.html');
  };

  T.go = page => location.href = page;

  T.renderAvatarInto = function (el, user, opts) {
    if (!el) return;
    el.innerHTML = '';
    opts = opts || {};
    if (user && user.avatar) {
      const img = document.createElement('img');
      img.src = user.avatar; img.alt = '';
      el.appendChild(img);
      return;
    }
    const name = (user && (user.username || user.email)) || '?';
    const initial = name[0].toUpperCase();
    let h = 0;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const hue = h % 360;
    const span = document.createElement('span');
    span.className = 'avatar-initials';
    span.textContent = initial;
    span.style.background = `linear-gradient(135deg, hsl(${hue},55%,38%), hsl(${(hue+30)%360},60%,48%))`;
    if (opts.fontPx) span.style.fontSize = opts.fontPx + 'px';
    el.appendChild(span);
  };

  const KEY_DB_NAME = 'gm-chat', KEY_STORE = 'keys';
  function _openKeyDB() {
    return new Promise((res, rej) => {
      const req = indexedDB.open(KEY_DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(KEY_STORE);
      req.onsuccess = () => res(req.result);
      req.onerror   = () => rej(req.error);
    });
  }
  function _kdbGet(key) {
    return _openKeyDB().then(db => new Promise((res, rej) => {
      const tx = db.transaction(KEY_STORE, 'readonly');
      const r  = tx.objectStore(KEY_STORE).get(key);
      r.onsuccess = () => res(r.result);
      r.onerror   = () => rej(r.error);
    }));
  }
  function _kdbSet(key, val) {
    return _openKeyDB().then(db => new Promise((res, rej) => {
      const tx = db.transaction(KEY_STORE, 'readwrite');
      tx.objectStore(KEY_STORE).put(val, key);
      tx.oncomplete = () => res(true);
      tx.onerror    = () => rej(tx.error);
    }));
  }

  function _bufToB64(buf) {
    const b = new Uint8Array(buf); let s = '';
    for (let i = 0; i < b.byteLength; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  }
  function _strToBuf(s) { return new TextEncoder().encode(s); }
  function _bufToHex(buf) {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,'0')).join('');
  }

  T.ensureSigningKey = async function () {
    if (!window.isSecureContext || !window.crypto?.subtle) {
      throw new Error('Signing requires a secure context (HTTPS).');
    }
    const cached = T._signKey;
    if (cached) return cached;

    let sig = await _kdbGet('sig');
    let enc = await _kdbGet('enc');

    if (!sig || !enc) {

      enc = await crypto.subtle.generateKey(
        { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: 'SHA-256' },
        true, ['encrypt', 'decrypt']);
      sig = await crypto.subtle.generateKey(
        { name: 'RSA-PSS', modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: 'SHA-256' },
        true, ['sign', 'verify']);
      await _kdbSet('enc', enc);
      await _kdbSet('sig', sig);
    }

    const spki = await crypto.subtle.exportKey('spki', enc.publicKey);
    const pubB64 = _bufToB64(spki);
    const fpr = _bufToHex(await crypto.subtle.digest('SHA-256', _strToBuf(pubB64)));

    try {
      const sigSpki = await crypto.subtle.exportKey('spki', sig.publicKey);
      const signB64 = _bufToB64(sigSpki);
      await T.apiCall(T.API.room, {
        action: 'register_key',
        token: T.getToken(),
        public_key: pubB64,
        signing_key: signB64,
        fingerprint: fpr,
      });
    } catch (_) {  }

    T._signKey = { enc, sig, fingerprint: fpr };
    return T._signKey;
  };

  T.signDealTerms = async function (publicId, canonicalDoc) {
    const { sig, fingerprint } = await T.ensureSigningKey();
    const sigBuf = await crypto.subtle.sign(
      { name: 'RSA-PSS', saltLength: 32 },
      sig.privateKey,
      _strToBuf(canonicalDoc)
    );
    const sigB64 = _bufToB64(sigBuf);
    const res = await T.apiCall(T.API.deals, {
      action: 'sign',
      token: T.getToken(),
      public_id: publicId,
      signed_doc: canonicalDoc,
      signature: sigB64,
      key_fpr: fingerprint,
    });
    if (!res.success) throw new Error(res.error || 'Signing failed.');
    return res;
  };

  T.requireSecureContext = function () {
    return !!(window.isSecureContext && window.crypto && window.crypto.subtle);
  };

  T.toast = function (message, kind) {
    const t = document.createElement('div');
    t.className = 'gm-toast' + (kind ? ' gm-toast-' + kind : '');
    t.textContent = message;
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 250);
    }, 2800);

    try {
      if (T.Sound && typeof T.Sound.play === 'function') {
        if (kind === 'ok')  T.Sound.play('success');
        else if (kind === 'err') T.Sound.play('error');
      }
    } catch (_) {}
  };

  const SUN_SVG  = '<svg class="icon-sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const MOON_SVG = '<svg class="icon-moon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

  T.initTheme = function () {
    let saved = null;
    try { saved = localStorage.getItem('gm_theme'); } catch (_) {}
    const theme = saved === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
  };
  T.toggleTheme = function () {
    const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    const next = current === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('gm_theme', next); } catch (_) {}
  };

  T.initTheme();

  document.addEventListener('click', function (e) {
    const t = e.target.closest && e.target.closest('.theme-toggle');
    if (t) { e.preventDefault(); T.toggleTheme(); }
  });

  function injectChromeMobileStyle() {
    if (document.getElementById('gm-chrome-mobile-style')) return;

    if (!document.getElementById('gm-fa-cdn')) {
      const fa = document.createElement('link');
      fa.id = 'gm-fa-cdn';
      fa.rel = 'stylesheet';
      fa.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.0/css/all.min.css';
      fa.crossOrigin = 'anonymous';
      document.head.appendChild(fa);
    }
    const s = document.createElement('style');
    s.id = 'gm-chrome-mobile-style';
    s.textContent = `
      /* ── Logo hover animation ─────────────────────────────── */
      .gm-mark-anim {
        display: inline-block;
        transition: transform 320ms cubic-bezier(0.2, 0.7, 0.2, 1);
      }
      .chrome-brand:hover .gm-mark-anim {
        transform: translateX(4px) scale(1.08);
      }

      /* ── Language switcher dropdown ───────────────────── */
      .gm-lang-dropdown {
        position: relative;
        display: inline-flex;
      }
      .gm-lang-btn {
        background: transparent;
        border: 1px solid var(--line);
        color: var(--ink);
        width: 36px; height: 36px;
        display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer;
        padding: 0;
        border-radius: 0;
        font-size: 14px; font-weight: 500;
      }
      .gm-lang-btn:hover { background: var(--bg-1); }
      .gm-lang-menu {
        position: absolute;
        top: calc(100% + 4px); right: 0;
        background: var(--bg);
        border: 1px solid var(--line);
        border-radius: 0;
        min-width: 140px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
        z-index: 1000;
        display: none;
        flex-direction: column;
      }
      .gm-lang-dropdown.open .gm-lang-menu {
        display: flex;
      }
      .gm-lang-item {
        padding: 10px 14px;
        font-size: 13px;
        color: var(--ink);
        cursor: pointer;
        border-bottom: 1px solid var(--line);
        display: flex; align-items: center; gap: 8px;
        transition: background 120ms;
      }
      .gm-lang-item:last-child { border-bottom: none; }
      .gm-lang-item:hover { background: var(--bg-1); }
      .gm-lang-item.active { background: var(--blue-soft); color: var(--blue); font-weight: 600; }
      .gm-lang-flag { font-size: 16px; }

      /* ── Notifications bell ──────────────────────────────────
         Sits in the chrome between the language and theme controls.
         Visual matches the language dropdown (same 36×36 hit-area,
         same border treatment) for a coherent right-cluster.
         The unread badge is positioned with overflow:visible so the
         pill can extend past the bell's bounding box. */
      .gm-bell-wrap {
        position: relative;
        display: inline-flex;
      }
      .gm-bell-btn {
        background: transparent;
        border: 1px solid var(--line);
        color: var(--ink);
        width: 36px; height: 36px;
        display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer;
        padding: 0;
        border-radius: 0;
        position: relative;
        transition: background 120ms, border-color 120ms;
        -webkit-tap-highlight-color: transparent;
      }
      .gm-bell-btn:hover { background: var(--bg-1); }
      .gm-bell-btn svg { display: block; }
      .gm-bell-badge {
        position: absolute;
        top: -4px; right: -4px;
        min-width: 16px; height: 16px;
        padding: 0 4px;
        background: var(--red, #FF4D4F);
        color: #fff;
        font-size: 10px; font-weight: 700;
        line-height: 16px;
        border-radius: 999px;
        text-align: center;
        pointer-events: none;
        box-shadow: 0 0 0 1.5px var(--bg);
        opacity: 0;
        transform: scale(0.6);
        transition: opacity 140ms, transform 140ms cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .gm-bell-badge.show {
        opacity: 1;
        transform: scale(1);
      }
      /* When the unread count goes above 9 we render "9+" — the badge
         is wider but the right alignment is preserved by min-width and
         pad. */

      .gm-bell-menu {
        position: absolute;
        top: calc(100% + 6px);
        right: 0;
        width: 360px;
        max-width: calc(100vw - 24px);
        max-height: 70vh;
        background: var(--bg);
        border: 1px solid var(--line);
        box-shadow: 0 12px 36px rgba(0,0,0,0.32);
        z-index: 1000;
        display: none;
        flex-direction: column;
        /* Sharp corners — matches the language dropdown aesthetic */
        border-radius: 0;
      }
      .gm-bell-wrap.open .gm-bell-menu { display: flex; }

      .gm-bell-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 12px 14px;
        border-bottom: 1px solid var(--line);
      }
      .gm-bell-head-title {
        font-size: 14px; font-weight: 700;
        color: var(--ink);
      }
      .gm-bell-head-actions {
        display: flex; gap: 12px;
      }
      .gm-bell-head-actions button {
        background: transparent;
        border: 0;
        color: var(--ink-3);
        font-size: 12px;
        cursor: pointer;
        padding: 2px 0;
      }
      .gm-bell-head-actions button:hover { color: var(--blue); }

      .gm-bell-list {
        flex: 1;
        overflow-y: auto;
        /* Thin scrollbar so the dropdown doesn't look chunky */
        scrollbar-width: thin;
        scrollbar-color: var(--line-2) transparent;
      }
      .gm-bell-list::-webkit-scrollbar { width: 6px; }
      .gm-bell-list::-webkit-scrollbar-thumb { background: var(--line-2); }

      .gm-bell-empty {
        padding: 32px 16px;
        text-align: center;
        color: var(--ink-3);
        font-size: 13px;
      }

      .gm-bell-item {
        display: flex; align-items: flex-start; gap: 10px;
        padding: 12px 14px;
        border-bottom: 1px solid var(--line);
        cursor: pointer;
        position: relative;
        transition: background 120ms;
        text-decoration: none;
        color: inherit;
      }
      .gm-bell-item:last-child { border-bottom: 0; }
      .gm-bell-item:hover { background: var(--bg-1); }
      .gm-bell-item.unread {
        /* Soft blue tint + a left rule to draw the eye to unread rows */
        background: var(--blue-tint);
      }
      .gm-bell-item.unread::before {
        content: '';
        position: absolute;
        top: 0; bottom: 0; left: 0;
        width: 3px;
        background: var(--blue);
      }
      .gm-bell-icon {
        flex: none;
        width: 28px; height: 28px;
        border-radius: 6px;
        display: inline-flex; align-items: center; justify-content: center;
        background: var(--bg-2);
        color: var(--ink-2);
        font-size: 12px;
        line-height: 1;
      }
      .gm-bell-icon i { font-size: 12px; }
      .gm-bell-body {
        flex: 1;
        min-width: 0;
      }
      .gm-bell-title {
        font-size: 13px;
        font-weight: 600;
        color: var(--ink);
        line-height: 1.35;
        margin: 0;
        /* Allow long titles to wrap; clamp at 2 lines to keep cards tidy */
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .gm-bell-sub {
        font-size: 12px;
        color: var(--ink-3);
        line-height: 1.35;
        margin: 2px 0 0;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .gm-bell-time {
        flex: none;
        font-size: 11px;
        color: var(--ink-4);
        margin-left: 6px;
        white-space: nowrap;
      }

      /* Bell footer — view all link */
      .gm-bell-footer {
        border-top: 1px solid var(--line);
        padding: 10px 14px;
        text-align: center;
      }
      .gm-bell-viewall {
        font-size: 12px;
        font-weight: 600;
        color: var(--blue);
        text-decoration: none;
        display: block;
      }
      .gm-bell-viewall:hover { color: var(--blue-600); }

      /* Nav notifications dot */
      .chrome-notif-dot {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 16px;
        height: 16px;
        padding: 0 4px;
        background: var(--red, #FF4D4F);
        color: #fff;
        font-size: 9px;
        font-weight: 700;
        border-radius: 999px;
        margin-left: 4px;
        vertical-align: middle;
      }

      /* RTL — bell drops down on the left side */
      html[dir="rtl"] .gm-bell-menu { right: auto; left: 0; }
      html[dir="rtl"] .gm-bell-badge { right: auto; left: -4px; }
      html[dir="rtl"] .gm-bell-item.unread::before { left: auto; right: 0; }

      @media (max-width: 480px) {
        .gm-bell-menu {
          /* Full-bleed dropdown on phones — anchor to viewport, not the
             button, since the chrome itself is narrow. */
          position: fixed;
          top: 56px;
          right: 8px; left: 8px;
          width: auto;
          max-width: none;
          max-height: calc(100vh - 72px);
        }
      }

      /* Default: hide hamburger on desktop, show inline nav */
      .chrome-burger { display: none; }
      .chrome-mobile-only { display: none; }

      @media (max-width: 720px) {
        /* Mobile: collapse the nav into a hamburger */
        .app-chrome .chrome-nav,
        .app-chrome .chrome-user { display: none !important; }
        .chrome-burger {
          display: inline-flex;
          align-items: center; justify-content: center;
          width: 38px; height: 38px;
          background: transparent;
          border: 1px solid var(--line);
          color: var(--ink);
          cursor: pointer;
          padding: 0;
          /* Sharp corners — premium */
          border-radius: 0;
        }
        .chrome-burger:hover { background: var(--bg-1); }
        .chrome-burger:focus-visible { outline: 1px solid var(--blue); outline-offset: 0; }
        .chrome-mobile-only { display: block; }
      }

      /* The drawer itself — fixed position, slides in from right.
         Hidden by default; .open adds the visible state. */
      .gm-drawer-backdrop {
        position: fixed; inset: 0;
        background: rgba(0,0,0,0.55);
        opacity: 0; pointer-events: none;
        transition: opacity 220ms ease;
        z-index: 9000;
      }
      .gm-drawer-backdrop.open { opacity: 1; pointer-events: auto; }

      .gm-drawer {
        position: fixed;
        top: 0; right: 0; bottom: 0;
        width: min(86vw, 320px);
        background: var(--bg);
        border-left: 1px solid var(--line);
        transform: translateX(100%);
        transition: transform 260ms cubic-bezier(0.2, 0.7, 0.2, 1);
        z-index: 9001;
        display: flex;
        flex-direction: column;
        /* Sharp corners */
        border-radius: 0;
      }
      .gm-drawer.open { transform: translateX(0); }

      .gm-drawer-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 16px 18px;
        border-bottom: 1px solid var(--line);
      }
      .gm-drawer-head .gm-drawer-user {
        display: flex; align-items: center; gap: 10px;
      }
      .gm-drawer-head .gm-drawer-avatar {
        width: 34px; height: 34px;
        background: var(--bg-1);
        overflow: hidden;
        flex-shrink: 0;
        position: relative;
      }
      .gm-drawer-head .gm-drawer-avatar img {
        width: 100%; height: 100%;
        object-fit: cover; display: block;
      }
      .gm-drawer-head .gm-drawer-username {
        font-size: 14px; font-weight: 600; color: var(--ink);
        max-width: 180px;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .gm-drawer-close {
        width: 32px; height: 32px;
        background: transparent; border: none;
        color: var(--ink-3); cursor: pointer; padding: 0;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .gm-drawer-close:hover { color: var(--ink); }

      .gm-drawer-nav {
        display: flex; flex-direction: column;
        padding: 8px 0;
        flex: 1;
      }
      .gm-drawer-link {
        display: flex; align-items: center; gap: 12px;
        padding: 14px 18px;
        font-size: 15px; font-weight: 500;
        color: var(--ink);
        text-decoration: none;
        border-left: 2px solid transparent;
        transition: background 120ms, border-color 120ms;
      }
      .gm-drawer-link:hover { background: var(--bg-1); text-decoration: none; }
      .gm-drawer-link.active {
        background: var(--bg-1);
        color: var(--blue);
        border-left-color: var(--blue);
      }
      .gm-drawer-link svg { flex-shrink: 0; }

      .gm-drawer-foot {
        padding: 14px 18px;
        border-top: 1px solid var(--line);
        display: flex; align-items: center; justify-content: space-between;
        gap: 12px;
      }
      .gm-drawer-foot .gm-drawer-theme {
        background: transparent; border: 1px solid var(--line);
        color: var(--ink-2); cursor: pointer;
        height: 36px; padding: 0 12px;
        font-size: 13px; font-weight: 600;
        display: inline-flex; align-items: center; gap: 8px;
        border-radius: 0;
      }
      .gm-drawer-foot .gm-drawer-theme:hover { background: var(--bg-1); color: var(--ink); }

      /* ──────────── Live notification stack ────────────
         Slides in from the LEFT. Sharp edges, blue accent line.
         Not a toast — heavier, longer-lived, dismissible. */
      .gm-notif-stack {
        position: fixed;
        top: 76px; left: 14px;
        z-index: 8500;
        display: flex; flex-direction: column;
        gap: 10px;
        max-width: min(92vw, 360px);
        pointer-events: none;
      }
      @media (max-width: 720px) {
        .gm-notif-stack { top: 70px; left: 10px; max-width: calc(100vw - 20px); }
      }

      .gm-notif {
        background: var(--card);
        border: 1px solid var(--line);
        border-left: 3px solid var(--blue);
        color: var(--ink);
        padding: 12px 14px 12px 14px;
        font-size: 14px; line-height: 1.4;
        display: flex; align-items: flex-start; gap: 10px;
        pointer-events: auto;
        cursor: default;
        transform: translateX(-120%);
        opacity: 0;
        transition: transform 320ms cubic-bezier(0.2, 0.7, 0.2, 1),
                    opacity 200ms ease;
        /* Sharp corners */
        border-radius: 0;
        box-shadow: 0 6px 20px rgba(0,0,0,0.28);
      }
      .gm-notif.show { transform: translateX(0); opacity: 1; }
      .gm-notif.dismissing { transform: translateX(-120%); opacity: 0; }

      .gm-notif.kind-ok    { border-left-color: var(--green, #2BBF6B); }
      .gm-notif.kind-err   { border-left-color: var(--red, #FF4D4F); }
      .gm-notif.kind-warn  { border-left-color: var(--gold, #F5B400); }

      .gm-notif-icon {
        flex-shrink: 0;
        width: 22px; height: 22px;
        display: inline-flex; align-items: center; justify-content: center;
        font-size: 14px; font-weight: 700;
        color: var(--blue);
        line-height: 1;
      }
      .gm-notif.kind-ok    .gm-notif-icon { color: var(--green, #2BBF6B); }
      .gm-notif.kind-err   .gm-notif-icon { color: var(--red, #FF4D4F); }
      .gm-notif.kind-warn  .gm-notif-icon { color: var(--gold, #F5B400); }

      .gm-notif-body { flex: 1; min-width: 0; }
      .gm-notif-title {
        font-size: 13px;
        font-weight: 700;
        margin: 0 0 2px 0;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--ink-2);
      }
      .gm-notif-msg {
        font-size: 14px;
        color: var(--ink);
        word-break: break-word;
      }
      .gm-notif-close {
        background: transparent; border: none;
        color: var(--ink-3); cursor: pointer;
        padding: 0; width: 22px; height: 22px;
        flex-shrink: 0;
        display: inline-flex; align-items: center; justify-content: center;
        font-size: 18px; line-height: 1;
      }
      .gm-notif-close:hover { color: var(--ink); }

      /* Indeterminate progress sliver to telegraph auto-dismiss */
      .gm-notif-progress {
        position: absolute;
        bottom: 0; left: 0;
        height: 2px;
        background: var(--blue);
        opacity: 0.5;
        transform-origin: left center;
      }
      .gm-notif.kind-ok    .gm-notif-progress { background: var(--green, #2BBF6B); }
      .gm-notif.kind-err   .gm-notif-progress { background: var(--red, #FF4D4F); }
      .gm-notif.kind-warn  .gm-notif-progress { background: var(--gold, #F5B400); }

      .gm-notif { position: relative; overflow: hidden; }

      /* ── Modal dialogs (confirm/alert replacement) ────────── */
      .gm-modal-overlay {
        position: fixed; inset: 0;
        background: rgba(0, 0, 0, 0.60);
        display: flex; align-items: center; justify-content: center;
        z-index: 9100;
        opacity: 0; pointer-events: none;
        transition: opacity 200ms ease;
      }
      .gm-modal-overlay.open {
        opacity: 1; pointer-events: auto;
      }

      .gm-modal {
        background: var(--bg);
        border: 1px solid var(--line);
        border-radius: 0;
        padding: 24px;
        max-width: 420px;
        width: calc(100vw - 32px);
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.32);
        display: flex; flex-direction: column; gap: 16px;
      }

      .gm-modal-title {
        font-size: 18px; font-weight: 600;
        color: var(--ink); margin: 0;
      }

      .gm-modal-body {
        font-size: 14px; line-height: 1.6;
        color: var(--ink-2); margin: 0;
      }

      .gm-modal-actions {
        display: flex; gap: 10px; margin-top: 8px;
      }

      .gm-modal-btn {
        flex: 1;
        padding: 11px 16px;
        border: 1px solid var(--line);
        background: transparent;
        color: var(--ink);
        font-size: 14px; font-weight: 600;
        cursor: pointer;
        border-radius: 0;
        transition: background 120ms, color 120ms;
      }

      .gm-modal-btn:hover { background: var(--bg-1); }

      .gm-modal-btn.primary {
        background: var(--blue);
        color: #fff;
        border-color: var(--blue);
      }

      .gm-modal-btn.primary:hover {
        background: var(--blue-700, #2272d4);
      }

      .gm-modal-btn.danger {
        color: var(--red, #FF4D4F);
      }

      .gm-modal-btn.danger:hover {
        background: rgba(255, 77, 79, 0.08);
      }

      @media (prefers-reduced-motion: reduce) {
        .gm-drawer, .gm-drawer-backdrop, .gm-notif,
        .gm-modal-overlay { transition: none !important; }
      }
    `;
    document.head.appendChild(s);
  }

  T.mountChrome = function (opts) {
    opts = opts || {};
    const mount = T.$('app-chrome');
    if (!mount) return;
    const active = opts.active || '';
    injectChromeMobileStyle();

    mount.innerHTML = `
      <div class="chrome-inner">
        <a href="dashboard.html" class="chrome-brand">
          <span class="chrome-mark gm-mark-anim"></span>
          <span class="chrome-name">GORILLA</span>
        </a>
        <nav class="chrome-nav">
          <a href="dashboard.html" class="chrome-link${active==='deals'?' active':''}" data-i18n="nav.deals">Deals</a>
          <a href="market.html" class="chrome-link${active==='market'?' active':''}">Market</a>
          <a href="chat.html" class="chrome-link${active==='chat'?' active':''}" data-i18n="nav.chat">Chat</a>
          <a href="logs.html" class="chrome-link${active==='logs'?' active':''}" data-i18n="nav.logs">Logs</a>
          <a href="notifications.html" class="chrome-link${active==='notifications'?' active':''}">Notifications</a>
          <a href="profile.html" class="chrome-link${active==='profile'?' active':''}" data-i18n="nav.profile">Profile</a>
        </nav>
        <div class="chrome-right">
          <div class="gm-bell-wrap" id="gm-bell-wrap">
            <button class="gm-bell-btn" id="gm-bell-btn"
                    data-i18n-title="nav.notifications"
                    data-i18n-aria-label="nav.notifications"
                    title="Notifications" aria-label="Notifications" aria-haspopup="true" aria-expanded="false">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
              </svg>
              <span class="gm-bell-badge" id="gm-bell-badge">0</span>
            </button>
            <div class="gm-bell-menu" id="gm-bell-menu" role="dialog" aria-label="Notifications">
              <div class="gm-bell-head">
                <span class="gm-bell-head-title" data-i18n="notif.title">Notifications</span>
                <div class="gm-bell-head-actions">
                  <button type="button" id="gm-bell-markall" data-i18n="notif.markall">Mark all read</button>
                  <button type="button" id="gm-bell-clear" data-i18n="notif.clear">Clear all</button>
                </div>
              </div>
              <div class="gm-bell-list" id="gm-bell-list">
                <div class="gm-bell-empty" id="gm-bell-empty" data-i18n="notif.empty">No notifications yet.</div>
              </div>
              <div class="gm-bell-footer">
                <a href="notifications.html" class="gm-bell-viewall">View all notifications →</a>
              </div>
            </div>
          </div>
          <div class="gm-lang-dropdown" id="gm-lang-dropdown">
            <button class="gm-lang-btn" id="gm-lang-btn"
                    data-i18n-title="lang.label" data-i18n-aria-label="lang.label"
                    title="Change language" aria-label="Change language">🌐</button>
            <div class="gm-lang-menu" id="gm-lang-menu"></div>
          </div>
          <button class="theme-toggle" id="theme-toggle"
                  data-i18n-title="theme.toggle" data-i18n-aria-label="theme.toggle"
                  title="Toggle theme" aria-label="Toggle theme">
            ${SUN_SVG}${MOON_SVG}
          </button>
          <div class="chrome-user" id="chrome-user">
            <div class="chrome-avatar" id="chrome-avatar"></div>
            <span class="chrome-username" id="chrome-username">—</span>
          </div>
          <button class="chrome-burger chrome-mobile-only" id="chrome-burger"
                  data-i18n-aria-label="nav.menu" data-i18n-title="nav.menu"
                  aria-label="Open menu" title="Menu">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="square">
              <line x1="3" y1="6"  x2="21" y2="6"/>
              <line x1="3" y1="12" x2="21" y2="12"/>
              <line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </button>
        </div>
      </div>
    `;

    const av = T.$('chrome-avatar');
    const un = T.$('chrome-username');
    if (T.user) {
      T.renderAvatarInto(av, T.user, { fontPx: 12 });
      un.textContent = T.user.username ? '@' + T.user.username : (T.user.email || '');
    }
    const userBlock = T.$('chrome-user');
    if (userBlock) userBlock.addEventListener('click', () => T.go('profile.html'));

    const langDropdown = T.$('gm-lang-dropdown');
    const langBtn = T.$('gm-lang-btn');
    const langMenu = T.$('gm-lang-menu');
    if (langBtn && langMenu && T.Lang) {

      langMenu.innerHTML = T.Lang.langs.map(l => {
        const active = (l.code === T.Lang.get()) ? ' active' : '';
        return `<div class="gm-lang-item${active}" data-lang="${l.code}">
          <span class="gm-lang-flag">${l.flag}</span> ${T.esc(l.name)}
        </div>`;
      }).join('');

      langBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        langDropdown.classList.toggle('open');
      });

      document.addEventListener('click', (e) => {
        if (!langDropdown.contains(e.target)) {
          langDropdown.classList.remove('open');
        }
      });

      function wireLanguageItems() {
        langMenu.querySelectorAll('.gm-lang-item').forEach(item => {
          item.addEventListener('click', () => {
            const code = item.dataset.lang;
            T.Lang.set(code);

            langMenu.innerHTML = T.Lang.langs.map(l => {
              const a = (l.code === code) ? ' active' : '';
              return `<div class="gm-lang-item${a}" data-lang="${l.code}">
                <span class="gm-lang-flag">${l.flag}</span> ${T.esc(l.name)}
              </div>`;
            }).join('');
            wireLanguageItems();
            langDropdown.classList.remove('open');
          });
        });
      }
      wireLanguageItems();

      document.addEventListener('gmLanguageChanged', (e) => {
        const code = e.detail.lang;
        langMenu.querySelectorAll('.gm-lang-item').forEach(item => {
          item.classList.toggle('active', item.dataset.lang === code);
        });
      });
    }

    const bellWrap   = T.$('gm-bell-wrap');
    const bellBtn    = T.$('gm-bell-btn');
    const bellMenu   = T.$('gm-bell-menu');
    const bellList   = T.$('gm-bell-list');
    const bellEmpty  = T.$('gm-bell-empty');
    const bellBadge  = T.$('gm-bell-badge');
    const bellMarkall = T.$('gm-bell-markall');
    const bellClear   = T.$('gm-bell-clear');

    if (bellWrap && bellBtn && bellMenu) {
      let bellState = { items: [], unread: 0, prevUnread: 0, maxId: 0 };
      let bellPollTimer = null;

      function fmtRel(ts) {

        if (!ts) return '';
        let str = String(ts);
        const hasT  = str.includes('T');
        const hasTz = /(Z|[+\-]\d{2}:?\d{2})$/.test(str);
        if (!hasT)  str = str.replace(' ', 'T');
        if (!hasTz) str += 'Z';
        const d = new Date(str);
        if (isNaN(d.getTime())) return '';
        const diff = Math.max(0, Date.now() - d.getTime()) / 1000;
        if (diff < 60)   return T.Lang ? T.Lang.t('notif.justnow') : 'just now';
        if (diff < 3600) {
          const n = Math.floor(diff/60);
          return T.Lang ? T.Lang.t('notif.minute', { n }) : (n + 'm');
        }
        if (diff < 86400) {
          const n = Math.floor(diff/3600);
          return T.Lang ? T.Lang.t('notif.hour', { n }) : (n + 'h');
        }
        const n = Math.floor(diff/86400);
        return T.Lang ? T.Lang.t('notif.day', { n }) : (n + 'd');
      }

      function iconForKind(kind) {
        if (kind === 'chat_message')       return '<i class="fa-solid fa-message"></i>';
        if (kind === 'deal_commenced')     return '<i class="fa-solid fa-circle-dot"></i>';
        if (kind === 'deal_proposed')      return '<i class="fa-solid fa-file-lines"></i>';
        if (kind === 'deal_accepted')      return '<i class="fa-solid fa-circle-check"></i>';
        if (kind === 'deal_delivered')     return '<i class="fa-solid fa-box"></i>';
        if (kind === 'deal_completed')     return '<i class="fa-solid fa-trophy"></i>';
        if (kind === 'deal_cancelled')     return '<i class="fa-solid fa-circle-xmark"></i>';
        if (kind === 'deal_disputed')      return '<i class="fa-solid fa-triangle-exclamation"></i>';
        if (kind === 'market_request')     return '<i class="fa-solid fa-cart-shopping"></i>';
        if (kind === 'market_accepted')    return '<i class="fa-solid fa-handshake"></i>';
        if (kind === 'market_declined')    return '<i class="fa-solid fa-ban"></i>';
        return '<i class="fa-solid fa-bell"></i>';
      }

      function renderBell() {

        const u = bellState.unread;
        if (u > 0) {
          bellBadge.textContent = u > 9 ? '9+' : String(u);
          bellBadge.classList.add('show');
        } else {
          bellBadge.classList.remove('show');
        }

        if (!bellState.items.length) {
          bellEmpty.style.display = '';

          Array.from(bellList.children).forEach(c => {
            if (c !== bellEmpty) bellList.removeChild(c);
          });
          return;
        }
        bellEmpty.style.display = 'none';
        const frag = document.createDocumentFragment();
        bellState.items.forEach(n => {
          const a = document.createElement('a');
          a.className = 'gm-bell-item' + (n.read ? '' : ' unread');
          a.href = n.link || '#';
          a.dataset.id = String(n.id);
          a.innerHTML = `
            <span class="gm-bell-icon" aria-hidden="true">${iconForKind(n.kind)}</span>
            <span class="gm-bell-body">
              <p class="gm-bell-title">${T.esc(n.title)}</p>
              ${n.body ? `<p class="gm-bell-sub">${T.esc(n.body)}</p>` : ''}
            </span>
            <span class="gm-bell-time">${T.esc(fmtRel(n.created_at))}</span>
          `;
          a.addEventListener('click', (e) => {

            if (!n.read) {
              T.apiCall(T.API.notifications, {
                action: 'mark_read', token: T.getToken(), id: n.id,
              }).catch(() => {});
            }

            if (!n.link || n.link === '#') {
              e.preventDefault();
              bellWrap.classList.remove('open');
            }

          });
          frag.appendChild(a);
        });

        Array.from(bellList.children).forEach(c => {
          if (c !== bellEmpty) bellList.removeChild(c);
        });
        bellList.appendChild(frag);
      }

      async function pollBell() {
        const token = T.getToken();
        if (!token) return;
        try {
          const res = await T.apiCall(T.API.notifications, { action: 'list', token });
          if (!res || !res.success) return;
          bellState.prevUnread = bellState.unread;

          // the server hasn't returned yet (race) are kept at the front.
          const serverIds = new Set((res.items || []).map(n => n.id));
          const sseOnly   = bellState.items.filter(n => !serverIds.has(n.id));
          bellState.items  = [...sseOnly, ...(res.items || [])];
          bellState.unread = res.unread_count || 0;
          bellState.maxId  = res.max_id || 0;
          renderBell();

          if (bellState.prevUnread > 0 && bellState.unread > bellState.prevUnread) {
            if (T.Sound && T.Sound.play) try { T.Sound.play('ping'); } catch (_) {}
          }
        } catch (_) {}
      }

      bellBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const opening = !bellWrap.classList.contains('open');
        bellWrap.classList.toggle('open');
        bellBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');

        if (langDropdown) langDropdown.classList.remove('open');
      });
      document.addEventListener('click', (e) => {
        if (!bellWrap.contains(e.target)) {
          bellWrap.classList.remove('open');
          bellBtn.setAttribute('aria-expanded', 'false');
        }
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          bellWrap.classList.remove('open');
          bellBtn.setAttribute('aria-expanded', 'false');
        }
      });

      if (bellMarkall) bellMarkall.addEventListener('click', async () => {
        await T.apiCall(T.API.notifications, { action: 'mark_all_read', token: T.getToken() }).catch(() => {});
        bellState.items.forEach(n => { n.read = true; });
        bellState.unread = 0;
        renderBell();
      });

      if (bellClear) bellClear.addEventListener('click', async () => {
        const okClear = await T.Modal.confirm({ title: 'Clear all notifications?', body: 'This cannot be undone.', ok: 'Clear all', cancel: 'Keep' });
        if (!okClear) return;
        await T.apiCall(T.API.notifications, { action: 'clear_all', token: T.getToken() }).catch(() => {});
        bellState.items = [];
        bellState.unread = 0;
        renderBell();
      });

      let sseConn = null;

      function startSSE() {
        const token = T.getToken();
        if (!token || !window.EventSource) { startPolling(); return; }
        if (sseConn) { sseConn.close(); sseConn = null; }
        sseConn = new EventSource('php/notify_stream.php?token=' + encodeURIComponent(token));

        sseConn.addEventListener('notification', (e) => {
          try {
            const n = JSON.parse(e.data);
            const alreadyHave = bellState.items.some(x => x.id === n.id);
            if (!alreadyHave) {
              bellState.items.unshift({ ...n, read: false });
              bellState.unread = bellState.items.filter(x => !x.read).length;
              renderBell();
              if (T.Sound && T.Sound.play) try { T.Sound.play('ping'); } catch (_) {}
              if (T.Notify && T.Notify.show) T.Notify.show({
                kind: 'info', title: n.title, message: n.body || '', sound: false,
              });
            }
          } catch (_) {}
        });

        sseConn.onerror = () => {

          pollBell();
        };
      }

      function stopSSE() {
        if (sseConn) { sseConn.close(); sseConn = null; }
      }

      function startPolling() {
        if (bellPollTimer) clearInterval(bellPollTimer);
        pollBell();
        bellPollTimer = setInterval(pollBell, 15000);
      }
      function stopPolling() {
        if (bellPollTimer) { clearInterval(bellPollTimer); bellPollTimer = null; }
      }

      pollBell();
      startSSE();

      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          pollBell();
          if (!sseConn || sseConn.readyState === 2) startSSE();
        }
      });

      setInterval(() => { if (bellState.items.length) renderBell(); }, 60000);
      document.addEventListener('gmLanguageChanged', () => renderBell());
    }

    const burger = T.$('chrome-burger');
    if (burger) burger.addEventListener('click', () => openMobileDrawer({ active }));
  };

  function openMobileDrawer(opts) {
    opts = opts || {};
    const active = opts.active || '';
    if (document.getElementById('gm-mobile-drawer')) return;

    const backdrop = document.createElement('div');
    backdrop.className = 'gm-drawer-backdrop';

    const drawer = document.createElement('aside');
    drawer.id = 'gm-mobile-drawer';
    drawer.className = 'gm-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Navigation');

    const u = T.user || {};
    const username = u.username ? '@' + u.username : (u.email || '—');
    const avatarMarkup = u.avatar
      ? `<img src="${T.esc(u.avatar)}" alt="" />`
      : `<div style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:14px;font-weight:700;color:#fff;background:linear-gradient(135deg,var(--blue),var(--blue-700,#2272d4))">${T.esc((u.username || u.email || '?').charAt(0).toUpperCase())}</div>`;

    drawer.innerHTML = `
      <div class="gm-drawer-head">
        <div class="gm-drawer-user">
          <div class="gm-drawer-avatar">${avatarMarkup}</div>
          <span class="gm-drawer-username">${T.esc(username)}</span>
        </div>
        <button class="gm-drawer-close" id="gm-drawer-close" aria-label="Close">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
      <nav class="gm-drawer-nav">
        <a href="dashboard.html" class="gm-drawer-link${active==='deals'?' active':''}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter">
            <rect x="3" y="3" width="18" height="18"/><line x1="3" y1="9" x2="21" y2="9"/>
          </svg>
          Deals
        </a>
        <a href="market.html" class="gm-drawer-link${active==='market'?' active':''}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter">
            <path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-1.5 7h13"/><circle cx="9" cy="21" r="1"/><circle cx="19" cy="21" r="1"/>
          </svg>
          Market
        </a>
        <a href="chat.html" class="gm-drawer-link${active==='chat'?' active':''}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
          </svg>
          Chat
        </a>
        <a href="logs.html" class="gm-drawer-link${active==='logs'?' active':''}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>
          </svg>
          My Logs
        </a>
        <a href="notifications.html" class="gm-drawer-link${active==='notifications'?' active':''}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
          </svg>
          Notifications
        </a>
        <a href="profile.html" class="gm-drawer-link${active==='profile'?' active':''}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
          </svg>
          Profile
        </a>
      </nav>
      <div class="gm-drawer-foot">
        <button class="gm-drawer-theme" id="gm-drawer-theme" type="button" aria-label="Toggle theme">
          <span id="gm-drawer-theme-label">Theme</span>
        </button>
        <button class="gm-drawer-theme" id="gm-drawer-signout" type="button" style="color:var(--red,#FF4D4F);border-color:var(--line)">
          Sign out
        </button>
      </div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);

    requestAnimationFrame(() => {
      backdrop.classList.add('open');
      drawer.classList.add('open');
    });

    function teardown() {
      backdrop.classList.remove('open');
      drawer.classList.remove('open');
      setTimeout(() => {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        if (drawer.parentNode) drawer.parentNode.removeChild(drawer);
        document.removeEventListener('keydown', escHandler);
      }, 280);
    }
    function escHandler(e) {
      if (e.key === 'Escape') teardown();
    }
    document.addEventListener('keydown', escHandler);
    backdrop.addEventListener('click', teardown);
    document.getElementById('gm-drawer-close').addEventListener('click', teardown);

    drawer.querySelectorAll('a').forEach(a => a.addEventListener('click', teardown));

    const themeBtn = document.getElementById('gm-drawer-theme');
    const themeLabel = document.getElementById('gm-drawer-theme-label');
    function syncThemeLabel() {
      const t = document.documentElement.getAttribute('data-theme') || 'dark';
      themeLabel.textContent = (t === 'dark' ? '☾ Dark' : '☀ Light');
    }
    syncThemeLabel();
    themeBtn.addEventListener('click', () => {
      if (typeof T.toggleTheme === 'function') T.toggleTheme();
      else {
        const cur = document.documentElement.getAttribute('data-theme') || 'dark';
        const next = cur === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem('gm_theme', next); } catch (_) {}
      }
      syncThemeLabel();
    });

    const signOutBtn = document.getElementById('gm-drawer-signout');
    signOutBtn.addEventListener('click', async () => {
      try {
        await T.apiCall(T.API.auth, { action: 'logout', token: T.getToken() });
      } catch (_) {}
      try { T.clearToken(); } catch (_) {}
      location.replace('login.html');
    });
  }

  let notifStack = null;
  function ensureNotifStack() {
    if (notifStack) return notifStack;
    injectChromeMobileStyle();
    notifStack = document.createElement('div');
    notifStack.className = 'gm-notif-stack';
    notifStack.setAttribute('aria-live', 'polite');
    notifStack.setAttribute('aria-atomic', 'false');
    document.body.appendChild(notifStack);
    return notifStack;
  }

  function notifIcon(kind) {

    if (kind === 'ok')   return '✓';
    if (kind === 'err')  return '✕';
    if (kind === 'warn') return '!';
    return '◆';
  }

  T.Notify = {
    show: function (opts) {
      opts = opts || {};
      const kind     = opts.kind || 'info';
      const title    = opts.title || '';
      const message  = opts.message || '';
      const duration = (opts.duration != null) ? opts.duration : 5400;
      const playSound = (opts.sound !== false);

      const stack = ensureNotifStack();
      const card = document.createElement('div');
      card.className = 'gm-notif kind-' + kind;
      card.setAttribute('role', 'status');

      card.innerHTML =
        '<span class="gm-notif-icon">' + T.esc(notifIcon(kind)) + '</span>' +
        '<div class="gm-notif-body">' +
          (title ? '<div class="gm-notif-title">' + T.esc(title) + '</div>' : '') +
          '<div class="gm-notif-msg">' + T.esc(message) + '</div>' +
        '</div>' +
        '<button class="gm-notif-close" type="button" aria-label="Dismiss">×</button>' +
        '<div class="gm-notif-progress"></div>';

      stack.appendChild(card);

      if (playSound && T.Sound && typeof T.Sound.play === 'function') {
        if      (kind === 'ok')   T.Sound.play('success');
        else if (kind === 'err')  T.Sound.play('error');
        else if (kind === 'warn') T.Sound.play('error');

      }

      requestAnimationFrame(() => card.classList.add('show'));

      const prog = card.querySelector('.gm-notif-progress');
      if (prog && duration > 0) {
        prog.style.width = '100%';
        prog.style.transition = 'width ' + duration + 'ms linear';
        requestAnimationFrame(() => { prog.style.width = '0%'; });
      }

      function dismiss() {
        if (card.classList.contains('dismissing')) return;
        card.classList.add('dismissing');
        card.classList.remove('show');
        setTimeout(() => {
          if (card.parentNode) card.parentNode.removeChild(card);
        }, 300);
      }

      card.querySelector('.gm-notif-close').addEventListener('click', dismiss);

      let timer = null;
      function arm() {
        if (duration <= 0) return;
        timer = setTimeout(dismiss, duration);
      }
      function disarm() { if (timer) { clearTimeout(timer); timer = null; } }
      arm();
      card.addEventListener('mouseenter', () => {
        disarm();
        if (prog) prog.style.transition = 'none';
      });
      card.addEventListener('mouseleave', arm);

      return { dismiss };
    },

    dismissAll: function () {
      if (!notifStack) return;
      Array.from(notifStack.querySelectorAll('.gm-notif')).forEach(card => {
        card.classList.add('dismissing');
        card.classList.remove('show');
        setTimeout(() => { if (card.parentNode) card.parentNode.removeChild(card); }, 300);
      });
    },
  };

  T.Modal = {
    confirm: function (opts) {
      return new Promise((resolve) => {
        opts = opts || {};
        const title = opts.title || 'Confirm';
        const body = opts.body || '';
        const okLabel = opts.ok || 'OK';
        const cancelLabel = opts.cancel || 'Cancel';

        injectChromeMobileStyle();

        const overlay = document.createElement('div');
        overlay.className = 'gm-modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'gm-modal';
        modal.setAttribute('role', 'alertdialog');
        modal.setAttribute('aria-modal', 'true');

        modal.innerHTML = `
          <h2 class="gm-modal-title">${T.esc(title)}</h2>
          <p class="gm-modal-body">${T.esc(body)}</p>
          <div class="gm-modal-actions">
            <button type="button" class="gm-modal-btn" id="gm-modal-cancel">${T.esc(cancelLabel)}</button>
            <button type="button" class="gm-modal-btn primary" id="gm-modal-ok">${T.esc(okLabel)}</button>
          </div>
        `;

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        function cleanup() {
          overlay.classList.remove('open');
          setTimeout(() => {
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          }, 200);
        }

        const okBtn = modal.querySelector('#gm-modal-ok');
        const cancelBtn = modal.querySelector('#gm-modal-cancel');

        okBtn.addEventListener('click', () => {
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([8]);
          }
          if (T.Sound && T.Sound.play) T.Sound.play('success');
          cleanup();
          resolve(true);
        });

        cancelBtn.addEventListener('click', () => {
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([4]);
          }
          cleanup();
          resolve(false);
        });

        overlay.addEventListener('click', (e) => {
          if (e.target === overlay) {
            cancelBtn.click();
          }
        });

        document.addEventListener('keydown', function escHandler(e) {
          if (e.key === 'Escape') {
            document.removeEventListener('keydown', escHandler);
            cancelBtn.click();
          }
        });

        requestAnimationFrame(() => overlay.classList.add('open'));
        okBtn.focus();
      });
    },

    alert: function (opts) {
      return new Promise((resolve) => {
        opts = opts || {};
        const title = opts.title || 'Alert';
        const body = opts.body || '';
        const okLabel = opts.ok || 'OK';

        injectChromeMobileStyle();

        const overlay = document.createElement('div');
        overlay.className = 'gm-modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'gm-modal';
        modal.setAttribute('role', 'alertdialog');
        modal.setAttribute('aria-modal', 'true');

        modal.innerHTML = `
          <h2 class="gm-modal-title">${T.esc(title)}</h2>
          <p class="gm-modal-body">${T.esc(body)}</p>
          <div class="gm-modal-actions">
            <button type="button" class="gm-modal-btn primary" id="gm-alert-ok" style="flex:1">${T.esc(okLabel)}</button>
          </div>
        `;

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        function cleanup() {
          overlay.classList.remove('open');
          setTimeout(() => {
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          }, 200);
        }

        const okBtn = modal.querySelector('#gm-alert-ok');

        okBtn.addEventListener('click', () => {
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([8]);
          }
          if (T.Sound && T.Sound.play) T.Sound.play('success');
          cleanup();
          resolve(true);
        });

        overlay.addEventListener('click', (e) => {
          if (e.target === overlay) okBtn.click();
        });

        document.addEventListener('keydown', function escHandler(e) {
          if (e.key === 'Escape' || e.key === 'Enter') {
            document.removeEventListener('keydown', escHandler);
            okBtn.click();
          }
        });

        requestAnimationFrame(() => overlay.classList.add('open'));
        okBtn.focus();
      });
    },
  };

  T.mountStandaloneTheme = function () {
    if (T.$('theme-toggle-standalone')) return;
    const btn = document.createElement('button');
    btn.id = 'theme-toggle-standalone';
    btn.className = 'theme-toggle standalone-theme';
    btn.title = 'Toggle theme';
    btn.setAttribute('aria-label', 'Toggle theme');
    btn.innerHTML = SUN_SVG + MOON_SVG;
    document.body.appendChild(btn);
  };

})(window.GM);

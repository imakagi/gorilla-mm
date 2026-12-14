'use strict';

(function () {
  const T = window.GM;
  const $ = T.$;

  (async () => {
    const token = T.getToken();
    if (!token) return;
    const res = await T.apiCall(T.API.auth, { action: 'check', token });
    if (res.success) location.replace('dashboard.html');
    else T.clearToken();
  })();

  const tabs = document.querySelectorAll('.auth-tab');
  const forms = {
    login: $('form-login'),
    register: $('form-register'),
  };
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const tabName = tab.dataset.tab;
      Object.entries(forms).forEach(([name, el]) => {
        el.classList.toggle('active', name === tabName);
      });

      $('login-error').textContent = '';
      $('reg-error').textContent = '';
    });
  });

  const loginId    = $('login-id');
  const loginPass  = $('login-pass');
  const login2faRow= $('login-2fa-row');
  const login2fa   = $('login-2fa');
  const loginError = $('login-error');
  const btnLogin   = $('btn-login');

  async function doLogin() {
    loginError.textContent = '';
    const identifier = loginId.value.trim();
    const password   = loginPass.value;
    const twofa      = login2fa.value.trim();

    if (!identifier || !password) {
      loginError.textContent = 'Enter username/email and password.';
      return;
    }

    btnLogin.disabled = true;
    btnLogin.textContent = 'Signing in…';

    const res = await T.apiCall(T.API.auth, {
      action: 'login',
      identifier,
      password,
      twofa_code: twofa,
    });

    btnLogin.disabled = false;
    btnLogin.textContent = 'Sign In';

    if (!res.success) {

      if (res.need_2fa) {
        login2faRow.classList.remove('hidden');
        login2fa.focus();
        loginError.textContent = res.error || 'Enter your 6-digit code.';
        return;
      }
      loginError.textContent = res.error || 'Login failed.';
      return;
    }

    T.setToken(res.token);
    location.replace('dashboard.html');
  }

  btnLogin.addEventListener('click', doLogin);
  [loginId, loginPass, login2fa].forEach(el => {
    el.addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
  });

  const regEmail    = $('reg-email');
  const regUsername = $('reg-username');
  const regPass     = $('reg-pass');
  const regPass2    = $('reg-pass2');
  const regError    = $('reg-error');
  const btnRegister = $('btn-register');

  async function doRegister() {
    regError.textContent = '';
    const email    = regEmail.value.trim();
    const username = regUsername.value.trim();
    const pass     = regPass.value;
    const pass2    = regPass2.value;

    if (!email || !username || !pass) {
      regError.textContent = 'Fill in all fields.';
      return;
    }
    if (pass.length < 8) {
      regError.textContent = 'Password must be at least 8 characters.';
      return;
    }
    if (pass !== pass2) {
      regError.textContent = 'Passwords do not match.';
      return;
    }
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
      regError.textContent = 'Username must be 3-24 chars (letters, digits, underscore).';
      return;
    }

    btnRegister.disabled = true;
    btnRegister.textContent = 'Creating…';

    const res = await T.apiCall(T.API.auth, {
      action: 'register',
      email,
      username,
      password: pass,
    });

    btnRegister.disabled = false;
    btnRegister.textContent = 'Create Account';

    if (!res.success) {
      regError.textContent = res.error || 'Registration failed.';
      return;
    }

    T.setToken(res.token);
    location.replace('dashboard.html');
  }

  btnRegister.addEventListener('click', doRegister);
  [regEmail, regUsername, regPass, regPass2].forEach(el => {
    el.addEventListener('keydown', e => { if (e.key === 'Enter') doRegister(); });
  });

  const langPill    = $('login-langpill');
  const langBtn     = $('login-lang-btn');
  const langMenu    = $('login-lang-menu');
  const langFlag    = $('login-lang-flag');
  const langCode    = $('login-lang-code');

  if (langPill && langBtn && langMenu && T.Lang) {

    function syncPillChip() {
      const code = T.Lang.get();
      const meta = T.Lang.langs.find(l => l.code === code);
      if (!meta) return;
      langFlag.textContent = meta.flag;

      const labelCode = code.includes('-') ? code.split('-')[1].toUpperCase() : code.toUpperCase();
      langCode.textContent = labelCode;
    }

    function renderMenu() {
      const current = T.Lang.get();
      langMenu.innerHTML = T.Lang.langs.map(l => `
        <div class="login-langpill__item${l.code === current ? ' active' : ''}"
             role="option"
             tabindex="0"
             data-lang="${T.esc(l.code)}">
          <span class="login-langpill__item-flag" aria-hidden="true">${l.flag}</span>
          <span class="login-langpill__item-name">${T.esc(l.name)}</span>
          <svg class="login-langpill__item-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </div>
      `).join('');

      langMenu.querySelectorAll('.login-langpill__item').forEach(item => {
        item.addEventListener('click', () => {
          T.Lang.set(item.dataset.lang);
          renderMenu();
          syncPillChip();
          closeMenu();
        });

        item.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            item.click();
          }
        });
      });
    }

    function openMenu() {
      langPill.classList.add('open');
      langBtn.setAttribute('aria-expanded', 'true');
    }
    function closeMenu() {
      langPill.classList.remove('open');
      langBtn.setAttribute('aria-expanded', 'false');
    }

    langBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      langPill.classList.contains('open') ? closeMenu() : openMenu();
    });

    document.addEventListener('click', (e) => {
      if (!langPill.contains(e.target)) closeMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeMenu();
    });

    renderMenu();
    syncPillChip();

    T.Lang.onChange(() => { syncPillChip(); renderMenu(); });
  }

  const tgShowEls = Array.prototype.slice.call(document.querySelectorAll('[data-tg-show]'));
  const tgNotice  = $('auth-tg-notice');

  // The Telegram button stays visible even before the bot is configured;
  // clicking it explains the state instead of the button vanishing.
  function markTgUnconfigured(reason) {
    tgConfig = null;
    if (reason) try { console.info('[gorilla/auth] Telegram not configured:', reason); } catch (_) {}
  }
  function showTg() {
    tgShowEls.forEach(el => { el.style.display = ''; });
    if (tgNotice) tgNotice.classList.add('hidden');
  }

  let tgConfig = null;
  (async () => {
    let res;
    try {
      res = await T.apiCall(T.API.auth, { action: 'tg_status' });
    } catch (_) { res = null; }
    if (res && res.success && res.configured && res.bot_id) {
      tgConfig = res;
      showTg();
    } else {
      markTgUnconfigured(res && res.error ? res.error : 'tg_status unreachable');
    }
  })();

  (async () => {
    try {
      const tg = window.Telegram && window.Telegram.WebApp;
      if (!tg || !tg.initData || tg.initData.length === 0) return;

      const res = await T.apiCall(T.API.auth, {
        action: 'telegram_initdata',
        init_data: tg.initData,
      });
      if (res && res.success && res.token) {
        T.setToken(res.token);
        location.replace('dashboard.html');
      }

    } catch (_) {  }
  })();

  function openTelegramOAuth() {
    if (!tgConfig || !tgConfig.bot_id) {
      if (tgNotice) tgNotice.classList.remove('hidden');
      return;
    }

    const origin = location.origin;
    const isLocal = origin.includes('localhost') || origin.includes('127.0.0.1');
    if (isLocal && loginError) {
      loginError.textContent =
        'Telegram login requires a public domain. ' +
        'In BotFather, send /setdomain to your bot and enter your server domain. ' +
        'Use email/password login on localhost.';
      return;
    }

    const url =
      'https://oauth.telegram.org/auth?bot_id=' + encodeURIComponent(tgConfig.bot_id) +
      '&origin=' + encodeURIComponent(origin) +
      '&embed=0&request_access=write';

    const w = 550, h = 470;
    const left = (screen.width  - w) / 2;
    const top  = (screen.height - h) / 2;
    const popup = window.open(url, 'gorilla_tg_oauth',
      'width=' + w + ',height=' + h + ',left=' + left + ',top=' + top + ',resizable=yes,scrollbars=yes');

    if (!popup) {

      if (loginError) loginError.textContent = 'Popup blocked — allow popups for this site to sign in with Telegram.';
      return;
    }

    function onMessage(ev) {
      if (ev.origin !== 'https://oauth.telegram.org') return;
      let payload;
      try {
        payload = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
      } catch (_) { payload = null; }

      const result = (payload && payload.event === 'auth_result' && payload.result) || null;
      if (!result) return;

      window.removeEventListener('message', onMessage);
      try { popup.close(); } catch (_) {}

      T.apiCall(T.API.auth, { action: 'telegram_login', payload: result })
        .then(res => {
          if (res && res.success && res.token) {
            T.setToken(res.token);
            location.replace('dashboard.html');
          } else if (res && res.error) {
            loginError.textContent = res.error;
          }
        });
    }
    window.addEventListener('message', onMessage);
  }

  const btnLoginTg    = $('btn-login-tg');
  const btnRegisterTg = $('btn-register-tg');
  if (btnLoginTg)    btnLoginTg.addEventListener('click', openTelegramOAuth);
  if (btnRegisterTg) btnRegisterTg.addEventListener('click', openTelegramOAuth);

})();

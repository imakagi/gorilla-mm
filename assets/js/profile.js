'use strict';

(async function () {
  const T = window.GM;
  const $ = T.$;

  const user = await T.requireAuth();
  if (!user) return;

  T.mountChrome({ active: 'profile' });

  const profileAvatar    = $('profile-avatar');
  const profileUsername  = $('profile-username');
  const profileEmail     = $('profile-email');
  const profileVerified  = $('profile-verified');
  const accountJoined    = $('account-joined');
  const accountLast      = $('account-last');
  const btnAvatarEdit    = $('btn-avatar-edit');
  const avatarFile       = $('avatar-file');

  const editUsernameRow  = $('edit-username-row');
  const editUsernameInput= $('edit-username-input');
  const editUsernameError= $('edit-username-error');
  const btnSaveUsername  = $('btn-save-username');

  const verifyCta        = $('verify-cta');
  const btnVerify        = $('btn-verify');
  const verifyModal      = $('verify-modal');
  const btnVerifyCancel  = $('btn-verify-cancel');
  const btnVerifyConfirm = $('btn-verify-confirm');
  const verifyError      = $('verify-error');

  const twofaStatus      = $('twofa-status');
  const btnTwofa         = $('btn-twofa');
  const twofaSetup       = $('twofa-setup');
  const twofaDisable     = $('twofa-disable');
  const twofaSecretTxt   = $('twofa-secret-text');
  const twofaCodeInput   = $('twofa-code-input');
  const twofaError       = $('twofa-error');
  const btnTwofaConfirm  = $('btn-twofa-confirm');
  const btnTwofaCancel   = $('btn-twofa-cancel');
  const twofaDisCode     = $('twofa-dis-code');
  const twofaDisError    = $('twofa-dis-error');
  const btnTwofaDisConf  = $('btn-twofa-disable-confirm');
  const btnTwofaDisCancel= $('btn-twofa-dis-cancel');

  const btnLogout = $('btn-logout');

  function render() {
    const u = T.user;
    if (!u) return;

    T.renderAvatarInto(profileAvatar, u, { fontPx: 22 });

    if (u.username) {
      profileUsername.textContent = u.username;
      profileUsername.classList.remove('placeholder');
      editUsernameRow.style.display = 'none';
    } else {
      profileUsername.textContent = 'no username';
      profileUsername.classList.add('placeholder');
      editUsernameRow.style.display = '';
    }

    profileEmail.textContent  = u.email || '';
    profileVerified.style.display = u.verified ? '' : 'none';
    accountJoined.textContent = u.created_at ? new Date(u.created_at).toLocaleDateString() : '—';
    accountLast.textContent   = u.last_login ? new Date(u.last_login).toLocaleString() : '—';

    if (verifyCta) verifyCta.style.display = u.verified ? 'none' : '';

    if (u.two_fa_enabled) {
      twofaStatus.textContent = T.Lang ? T.Lang.t('profile.twofa.enabled') : 'Enabled';
      twofaStatus.classList.add('enabled');
      btnTwofa.textContent = T.Lang ? T.Lang.t('profile.twofa.btn.disable') : 'Disable 2FA';
    } else {
      twofaStatus.textContent = T.Lang ? T.Lang.t('profile.twofa.disabled') : 'Disabled';
      twofaStatus.classList.remove('enabled');
      btnTwofa.textContent = T.Lang ? T.Lang.t('profile.twofa.btn.enable') : 'Enable 2FA';
    }
  }
  render();

  btnSaveUsername.addEventListener('click', async () => {
    editUsernameError.textContent = '';
    const username = editUsernameInput.value.trim();
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
      editUsernameError.textContent = 'Username must be 3-24 chars (letters, digits, underscore).';
      return;
    }
    btnSaveUsername.disabled = true;
    btnSaveUsername.textContent = 'Saving…';
    const res = await T.apiCall(T.API.auth, {
      action: 'update_profile',
      token: T.getToken(),
      username,
    });
    btnSaveUsername.disabled = false;
    btnSaveUsername.textContent = 'Save Username';
    if (!res.success) {
      editUsernameError.textContent = res.error || 'Could not save username.';
      return;
    }
    T.user.username = res.username || username;
    window.__gmUser = T.user;
    render();
    T.toast('Username saved', 'ok');
  });

  btnAvatarEdit.addEventListener('click', () => avatarFile.click());

  avatarFile.addEventListener('change', async () => {
    const f = avatarFile.files[0];
    avatarFile.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) { T.toast('Please choose an image file.', 'err'); return; }
    btnAvatarEdit.disabled = true;
    let dataUrl = null;
    try {
      dataUrl = await compressAvatar(f);
    } catch (e) {
      btnAvatarEdit.disabled = false;
      T.toast('Could not process image. Try another one.', 'err');
      return;
    }

    let res = await T.apiCall(T.API.auth, {
      action: 'update_profile',
      token: T.getToken(),
      avatar: dataUrl,
    });
    if (!res.success && /too large/i.test(res.error || '')) {

      try {
        dataUrl = await compressAvatar(f, { size: 192, quality: 0.62 });
        res = await T.apiCall(T.API.auth, {
          action: 'update_profile',
          token: T.getToken(),
          avatar: dataUrl,
        });
      } catch (_) {}
    }
    btnAvatarEdit.disabled = false;
    if (!res.success) {
      T.toast(res.error || 'Could not save avatar.', 'err');
      return;
    }
    T.user.avatar = res.avatar;
    window.__gmUser = T.user;
    render();
    T.toast('Avatar updated', 'ok');
  });

  async function compressAvatar(file, opts) {
    opts = opts || {};
    const SIZE = opts.size || 224;
    const Q    = opts.quality || 0.82;
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => { URL.revokeObjectURL(i.src); res(i); };
      i.onerror = e => { URL.revokeObjectURL(i.src); rej(e); };
      i.src = URL.createObjectURL(file);
    });
    const cv = document.createElement('canvas');
    cv.width = SIZE; cv.height = SIZE;
    const c = cv.getContext('2d');
    c.fillStyle = '#1C2230';
    c.fillRect(0, 0, SIZE, SIZE);
    const scale = Math.max(SIZE / img.width, SIZE / img.height);
    const w = img.width * scale, h = img.height * scale;
    c.drawImage(img, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    let dataUrl = cv.toDataURL('image/jpeg', Q);

    if (dataUrl.length > 220 * 1024) {
      dataUrl = cv.toDataURL('image/jpeg', 0.65);
    }
    return dataUrl;
  }

  const verifyCodeInput = $('verify-code-input');

  btnVerify.addEventListener('click', async () => {
    verifyError.textContent = '';
    verifyModal.classList.remove('hidden');
    verifyCodeInput.value = '';
    verifyCodeInput.focus();

    btnVerifyConfirm.disabled = true;
    btnVerifyConfirm.textContent = 'Checking…';

    const statusRes = await T.apiCall(T.API.verify, {
      action: 'status',
      token: T.getToken(),
    });

    btnVerifyConfirm.disabled = false;
    btnVerifyConfirm.textContent = 'Verify account';

    if (!statusRes.success) {
      verifyError.textContent = 'Could not check verification status.';
      return;
    }

    if (statusRes.verified) {
      verifyModal.classList.add('hidden');
      T.Notify.show({ kind: 'ok', title: 'Already verified', message: 'Your account has the gold tick.' });
      return;
    }

    if (statusRes.locked_out) {
      verifyError.textContent = statusRes.lockout_message || 'Your account is locked from verification. Contact support.';
      return;
    }

    if (!statusRes.has_active_token) {
      const reqRes = await T.apiCall(T.API.verify, {
        action: 'request',
        token: T.getToken(),
      });
      if (!reqRes.success) {
        verifyError.textContent = reqRes.error || 'Could not request a verification code. Try again.';
        return;
      }
    }

    // Never show the code here — bot delivers it
    verifyError.innerHTML = `<span style="color:var(--green,#2BBF6B)">✓ Check your Telegram bot for the verification code.</span>`;
  });

  btnVerifyCancel.addEventListener('click', () => verifyModal.classList.add('hidden'));
  verifyModal.addEventListener('click', e => {
    if (e.target === verifyModal) verifyModal.classList.add('hidden');
  });

  btnVerifyConfirm.addEventListener('click', async () => {
    const code = verifyCodeInput.value.trim().toUpperCase();

    if (!code || code.length !== 9) {
      verifyError.textContent = 'Code must be exactly 9 characters.';
      return;
    }

    verifyError.textContent = '';
    btnVerifyConfirm.disabled = true;
    btnVerifyConfirm.textContent = 'Verifying…';

    const res = await T.apiCall(T.API.verify, {
      action: 'redeem',
      token: T.getToken(),
      code: code,
    });

    btnVerifyConfirm.disabled = false;
    btnVerifyConfirm.textContent = 'Verify account';

    if (!res.success) {
      verifyError.textContent = res.error || 'Verification failed.';
      if (T.Sound) T.Sound.play('error');
      return;
    }

    if (T.Sound) T.Sound.play('success');
    verifyModal.classList.add('hidden');

    const userRes = await T.apiCall(T.API.auth, { action: 'whoami', token: T.getToken() });
    if (userRes && userRes.verified) {
      T.user.verified = true;
      profileVerified.style.display = '';
      verifyCta.style.display = 'none';
    }

    T.Notify.show({ kind: 'ok', title: 'Verified!', message: 'Your account now has the gold tick. 🏆' });
  });

  function renderQR(canvasEl, text) {
    if (!canvasEl) return;

    // (no flaky setTimeout / drawImage race). Falls back to a text label only

    if (typeof window.QRCode_paintInto === 'function') {
      window.QRCode_paintInto(canvasEl, text, {
        colorDark: '#000000', colorLight: '#ffffff', margin: 2,
      });
      return;
    }
    const c = canvasEl.getContext('2d');
    c.clearRect(0, 0, canvasEl.width, canvasEl.height);
    c.fillStyle = '#fff'; c.fillRect(0, 0, 160, 160);
    c.fillStyle = '#000'; c.font = '9px monospace';
    c.fillText('Scan with your', 10, 20);
    c.fillText('authenticator app', 10, 34);
    c.fillText('using the secret', 10, 48);
    c.fillText('shown below.', 10, 62);
  }

  btnTwofa.addEventListener('click', async () => {
    if (T.user.two_fa_enabled) {
      twofaDisable.classList.remove('hidden');
      twofaDisCode.value = '';
      twofaDisError.textContent = '';
    } else {
      const res = await T.apiCall(T.API.auth, { action: 'setup_2fa', token: T.getToken() });
      if (!res.success) { T.toast(res.error || 'Could not start 2FA setup.', 'err'); return; }
      twofaSecretTxt.textContent = res.secret;
      renderQR($('qr-canvas'), res.otp_uri);
      twofaSetup.classList.remove('hidden');
      twofaCodeInput.value = '';
      twofaError.textContent = '';
      twofaCodeInput.focus();
    }
  });

  btnTwofaCancel.addEventListener('click', () => twofaSetup.classList.add('hidden'));

  btnTwofaConfirm.addEventListener('click', async () => {
    twofaError.textContent = '';
    const code = twofaCodeInput.value.trim();
    if (code.length !== 6) { twofaError.textContent = 'Enter 6-digit code.'; return; }
    btnTwofaConfirm.textContent = '…';
    btnTwofaConfirm.disabled = true;
    const res = await T.apiCall(T.API.auth, { action: 'enable_2fa', token: T.getToken(), totp_code: code });
    btnTwofaConfirm.textContent = 'Activate 2FA';
    btnTwofaConfirm.disabled = false;
    if (!res.success) { twofaError.textContent = res.error; return; }
    twofaSetup.classList.add('hidden');
    T.user.two_fa_enabled = true;
    render();
    T.toast('2FA enabled', 'ok');
  });

  btnTwofaDisCancel.addEventListener('click', () => twofaDisable.classList.add('hidden'));

  btnTwofaDisConf.addEventListener('click', async () => {
    twofaDisError.textContent = '';
    const code = twofaDisCode.value.trim();
    btnTwofaDisConf.textContent = '…';
    btnTwofaDisConf.disabled = true;
    const res = await T.apiCall(T.API.auth, { action: 'disable_2fa', token: T.getToken(), totp_code: code });
    btnTwofaDisConf.textContent = 'Disable 2FA';
    btnTwofaDisConf.disabled = false;
    if (!res.success) { twofaDisError.textContent = res.error; return; }
    twofaDisable.classList.add('hidden');
    T.user.two_fa_enabled = false;
    render();
    T.toast('2FA disabled', 'ok');
  });

  (function setupTelegramSettings() {
    const tgBotToken     = $('tg-bot-token');
    const tgChatId       = $('tg-chat-id');
    const tgEnabled      = $('tg-enabled');
    const tgNotifyLogin  = $('tg-notify-login');
    const tgNotifyHandle = $('tg-notify-handle');
    const tgError        = $('tg-error');
    const btnTgSave      = $('btn-tg-save');
    const btnTgTest      = $('btn-tg-test');
    if (!tgBotToken) return;

    document.querySelectorAll('.tg-switch').forEach(sw => {
      sw.addEventListener('click', () => {
        const target = $(sw.dataset.target);
        if (!target) return;
        const isOn = sw.classList.toggle('on');
        target.value = isOn ? '1' : '0';
      });
    });
    function setSwitch(swId, on) {
      const sw = $(swId);
      if (!sw) return;
      sw.classList.toggle('on', !!on);
      const target = $(sw.dataset.target);
      if (target) target.value = on ? '1' : '0';
    }

    async function loadSettings() {
      const data = await T.apiCall(T.API.notify, { action: 'get', token: T.getToken() });
      if (!data.success) return;
      tgBotToken.placeholder = data.bot_token_hint || '123456:ABC-DEF...';
      tgBotToken.value = '';
      tgChatId.value = data.chat_id || '';
      setSwitch('tg-switch-enabled', data.enabled);
      setSwitch('tg-switch-login', data.notify_login);
      setSwitch('tg-switch-handle', data.notify_handle);
    }

    btnTgSave.addEventListener('click', async () => {
      tgError.textContent = '';
      btnTgSave.disabled = true;
      const data = await T.apiCall(T.API.notify, {
        action: 'save',
        token: T.getToken(),
        bot_token: tgBotToken.value.trim(),
        chat_id: tgChatId.value.trim(),
        enabled: tgEnabled.value === '1',
        notify_login: tgNotifyLogin.value === '1',
        notify_handle: tgNotifyHandle.value === '1',
      });
      if (!data.success) {
        tgError.textContent = data.error || 'Save failed.';
      } else {
        tgBotToken.value = '';
        await loadSettings();
        tgError.style.color = '#2ecc71';
        tgError.textContent = 'Saved.';
        setTimeout(() => { tgError.textContent = ''; tgError.style.color = ''; }, 1800);
      }
      btnTgSave.disabled = false;
    });

    btnTgTest.addEventListener('click', async () => {
      tgError.textContent = '';
      btnTgTest.disabled = true;
      btnTgTest.textContent = 'Sending…';
      const data = await T.apiCall(T.API.notify, { action: 'test', token: T.getToken() });
      if (!data.success) {
        tgError.style.color = '';
        tgError.textContent = data.error || 'Test failed.';
      } else {
        tgError.style.color = '#2ecc71';
        tgError.textContent = '✓ Test sent — check Telegram.';
        setTimeout(() => { tgError.textContent = ''; tgError.style.color = ''; }, 2500);
      }
      btnTgTest.disabled = false;
      btnTgTest.textContent = 'Send Test';
    });

    loadSettings();
  })();

  (function setupWallets() {
    const wList   = $('wallets-list');
    const wChain  = $('w-chain');
    const wAddr   = $('w-address');
    const wLabel  = $('w-label');
    const wError  = $('w-error');
    const btnAdd  = $('btn-add-wallet');
    if (!wList || !wChain) return;

    T.populateChainSelect(wChain);

    function shorten(s, head = 8, tail = 6) {
      if (!s || s.length <= head + tail + 2) return s;
      return s.slice(0, head) + '…' + s.slice(-tail);
    }
    function chainLabel(id) {
      const c = T.chainById(id);
      return c ? c.symbol + ' · ' + (id.includes('-') ? id.split('-')[1].toUpperCase() : c.symbol) : id;
    }

    async function load() {
      const res = await T.apiCall(T.API.wallets, { action: 'list', token: T.getToken() });
      if (!res.success) {
        wList.innerHTML = '<div class="wallet-empty">Could not load wallets.</div>';
        return;
      }
      const wallets = res.wallets || [];
      if (!wallets.length) {
        wList.innerHTML = '<div class="wallet-empty">No saved wallets yet. Add one below to speed up new deals.</div>';
        return;
      }
      wList.innerHTML = '';
      wallets.forEach(w => {
        const el = document.createElement('div');
        el.className = 'wallet-item';
        el.innerHTML = `
          <span class="wallet-chain-pill">${T.esc(chainLabel(w.chain))}</span>
          <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:2px">
            <span class="wallet-addr" title="${T.esc(w.address)}">${T.esc(shorten(w.address))}</span>
            ${w.label ? `<span class="wallet-label">${T.esc(w.label)}${w.is_default ? ' · default' : ''}</span>` : (w.is_default ? `<span class="wallet-label">default</span>` : '')}
          </div>
          <button class="wallet-del" data-id="${w.id}" title="Remove">&#x2715;</button>
        `;
        const del = el.querySelector('.wallet-del');
        del.addEventListener('click', async () => {
          const ok = await T.Modal.confirm({ title: 'Remove wallet?', body: 'This wallet will be removed from your account.', ok: 'Remove', cancel: 'Keep' });
          if (!ok) return;
          const r = await T.apiCall(T.API.wallets, { action: 'remove', token: T.getToken(), id: w.id });
          if (!r.success) { T.toast(r.error || 'Could not remove.', 'err'); return; }
          T.toast('Wallet removed', 'ok');
          load();
        });
        wList.appendChild(el);
      });
    }

    btnAdd.addEventListener('click', async () => {
      wError.textContent = '';
      const chain   = wChain.value;
      const address = wAddr.value.trim();
      const label   = wLabel.value.trim();
      if (!address) { wError.textContent = 'Paste an address.'; return; }
      btnAdd.disabled = true;
      btnAdd.textContent = 'Adding…';
      const res = await T.apiCall(T.API.wallets, {
        action: 'add', token: T.getToken(),
        chain, address, label,
      });
      btnAdd.disabled = false;
      btnAdd.textContent = 'Add Wallet';
      if (!res.success) { wError.textContent = res.error || 'Could not add.'; return; }
      wAddr.value = ''; wLabel.value = '';
      T.toast('Wallet added', 'ok');
      load();
    });

    load();
  })();

  const emergencyInput = $('emergency-tg-input');
  const emergencyError = $('emergency-tg-error');
  const btnEmergencySave  = $('btn-emergency-tg-save');
  const btnEmergencyClear = $('btn-emergency-tg-clear');

  if (emergencyInput && btnEmergencySave) {

    if (T.user && T.user.emergency_telegram) {
      emergencyInput.value = T.user.emergency_telegram;
    }

    async function saveEmergency(rawValue) {
      emergencyError.textContent = '';
      btnEmergencySave.disabled = true;
      const wasLabel = btnEmergencySave.textContent;
      btnEmergencySave.textContent = (T.Lang ? T.Lang.t('common.loading') : 'Saving…');
      try {
        const res = await T.apiCall(T.API.auth, {
          action: 'update_profile',
          token: T.getToken(),
          emergency_telegram: rawValue,
        });
        if (!res.success) {
          emergencyError.textContent = res.error || 'Could not save.';
          return;
        }

        // prefixes and ensures the canonical "@handle" form).
        emergencyInput.value = res.emergency_telegram || '';

        if (T.user) T.user.emergency_telegram = res.emergency_telegram || null;
        T.toast(rawValue === '' ? 'Cleared' : 'Saved', 'ok');
      } catch (e) {
        emergencyError.textContent = 'Network error. Try again.';
      } finally {
        btnEmergencySave.disabled = false;
        btnEmergencySave.textContent = wasLabel;
      }
    }

    btnEmergencySave.addEventListener('click', () => {
      const raw = emergencyInput.value.trim();
      saveEmergency(raw);
    });
    if (btnEmergencyClear) {
      btnEmergencyClear.addEventListener('click', () => {
        emergencyInput.value = '';
        saveEmergency('');
      });
    }

    emergencyInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') btnEmergencySave.click();
    });
  }

  btnLogout.addEventListener('click', () => T.logout());
})();

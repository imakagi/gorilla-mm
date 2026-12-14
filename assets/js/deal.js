'use strict';

(async function () {
  const T = window.GM;
  const $ = T.$;

  const user = await T.requireAuth();
  if (!user) return;
  T.mountChrome({ active: 'deals' });

  const params = new URLSearchParams(location.search);
  const publicId = params.get('id');
  if (!publicId) { location.replace('dashboard.html'); return; }

  const loadingEl = $('d-loading');
  const errorEl   = $('d-error');
  const errorMsg  = $('d-error-msg');
  const mainEl    = $('d-main');

  let currentDeal = null;
  let canonicalDoc = null;
  let mySignature  = null;

  async function loadDeal() {
    const res = await T.apiCall(T.API.deals, { action: 'get', token: T.getToken(), public_id: publicId });
    loadingEl.classList.add('hidden');
    if (!res.success) {
      errorEl.classList.remove('hidden');
      errorMsg.textContent = res.error || 'Couldn\'t load this deal.';
      return;
    }
    currentDeal  = res.deal;
    canonicalDoc = res.canonical_doc;
    render(res);
    mainEl.classList.remove('hidden');
  }

  function render(res) {
    const d = res.deal;
    const events = res.events || [];
    const evidence = res.evidence || [];

    $('d-public-id').textContent = d.public_id;
    const statusEl = $('d-status');
    statusEl.textContent = d.status;
    statusEl.className = 'status-pill status-' + d.status;

    $('d-amount').textContent = formatAmount(d.amount);
    $('d-asset').textContent  = ' ' + d.asset_symbol;
    $('d-chain').textContent  = chainLabel(d.chain);

    const headlineAmount = document.querySelector('.deal-headline-amount');
    if (headlineAmount && !headlineAmount.querySelector('.deal-headline-coin')) {
      const wrap = document.createElement('span');
      wrap.className = 'deal-headline-coin';
      wrap.style.cssText = 'display:inline-flex;align-items:center;margin-right:10px;vertical-align:middle';
      wrap.innerHTML = T.tokenIcon(d.chain, 28);
      headlineAmount.insertBefore(wrap, headlineAmount.firstChild);
    } else if (headlineAmount) {
      const wrap = headlineAmount.querySelector('.deal-headline-coin');
      if (wrap) wrap.innerHTML = T.tokenIcon(d.chain, 28);
    }

    renderParty('d-buyer',  d.buyer);
    renderParty('d-seller', d.seller);

    $('d-description').textContent = d.description;
    $('d-seller-address').textContent = d.seller_address;
    $('d-created-at').textContent = niceDate(d.created_at);
    if (d.deadline_at) {
      $('d-deadline-cell').style.display = '';
      $('d-deadline').textContent = niceDate(d.deadline_at);
    }
    if (d.tx_hash) {
      const cMeta = T.chainById(d.chain);
      const cell = $('d-tx-cell');
      cell.style.display = '';
      const link = $('d-tx-link');
      link.textContent = shorten(d.tx_hash);
      link.href = (cMeta ? explorerBase(d.chain) : '#') + d.tx_hash;
    }

    renderBanner(d);

    const payBlock = $('d-pay-block');
    if (d.status === 'accepted' && d.i_am === 'buyer') {
      payBlock.classList.remove('hidden');
      $('d-pay-amount').textContent = formatAmount(d.amount) + ' ' + d.asset_symbol;
      $('d-pay-address').textContent = d.seller_address;

      const memoBlock = $('d-pay-memo-block');
      const memoEl    = $('d-pay-memo');
      if (memoBlock && memoEl) {
        if (d.memo && d.chain === 'ton') {
          memoEl.textContent = d.memo;
          memoBlock.style.display = '';
        } else {
          memoBlock.style.display = 'none';
        }
      }

      const qrCv = $('d-pay-qr');

      let qrText = d.seller_address;
      if (d.chain === 'ton') {
        try {

          const nano = tonAmountToNano(d.amount);
          const memoParam = d.memo ? '&text=' + encodeURIComponent(d.memo) : '';
          qrText = 'ton://transfer/' + d.seller_address + '?amount=' + nano + memoParam;
        } catch (_) {  }
      }
      try { renderQR(qrCv, qrText); } catch (_) {}
    } else {
      payBlock.classList.add('hidden');
    }

    renderActions(d);

    renderTimeline(events);

    if (d.status === 'disputed' || d.status === 'resolved') {
      $('d-evidence-section').classList.remove('hidden');
      renderEvidence(evidence);
    } else {
      $('d-evidence-section').classList.add('hidden');
    }
  }

  function renderParty(idPrefix, p) {
    const av = $(idPrefix + '-av');
    const sigEl = $(idPrefix + '-sig');
    const nameEl = $(idPrefix + '-name');
    if (!p) return;

    av.querySelectorAll('.avatar-initials, img').forEach(el => el.remove());
    if (p.avatar) {
      const img = document.createElement('img');
      img.src = p.avatar; img.alt = '';
      av.insertBefore(img, sigEl);
    } else {
      const initial = (p.username || '?')[0].toUpperCase();
      let h = 0; for (const c of (p.username || '')) h = (h*31 + c.charCodeAt(0)) >>> 0;
      const hue = h % 360;
      const span = document.createElement('span');
      span.className = 'avatar-initials';
      span.textContent = initial;
      span.style.background = `linear-gradient(135deg, hsl(${hue},55%,38%), hsl(${(hue+30)%360},60%,48%))`;
      av.insertBefore(span, sigEl);
    }

    nameEl.innerHTML = '@' + T.esc(p.username || '—');
    if (p.verified) {
      const tick = document.createElement('span');
      tick.className = 'gold-tick';
      tick.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 1.5l2.39 2.7 3.59-.42.83 3.52 3.19 1.7-1.39 3.34 1.39 3.34-3.19 1.7-.83 3.52-3.59-.42L12 22.5l-2.39-2.7-3.59.42-.83-3.52L2 14.99l1.39-3.34L2 8.31l3.19-1.7.83-3.52 3.59.42L12 1.5z"/></svg>`;
      nameEl.appendChild(tick);
    }

    // Signature indicator
    if (p.signed) {
      sigEl.classList.remove('unsigned');
      sigEl.title = 'Signed';
      sigEl.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
    } else {
      sigEl.classList.add('unsigned');
      sigEl.title = 'Not signed yet';
      sigEl.textContent = '·';
    }
  }

  function renderBanner(d) {
    const b = $('d-banner');
    b.className = 'deal-state-banner';
    let html = '';
    switch (d.status) {
      case 'proposed':
        if (d.i_am === d.role_initiator) {
          html = !d.buyer.signed && !d.seller.signed
            ? `<b>Sign the terms</b> — your signature is required to send this proposal.`
            : `<b>Waiting for the other party to accept.</b> They've been notified.`;
        } else {
          html = `<b>Review and accept this deal</b> — sign the terms, then accept.`;
        }
        break;
      case 'accepted':
        html = d.i_am === 'buyer'
          ? `<b>Pay the seller now</b>, then paste the transaction hash below to lock the deal.`
          : `<b>Waiting for buyer to fund.</b> They've been notified.`;
        b.classList.add('warn');
        break;
      case 'funded':
        if (!d.tx_verified) {
          html = `Payment reported. <b>Verifying on-chain…</b> This usually takes a minute.`;
          b.classList.add('warn');
        } else {
          html = d.i_am === 'seller'
            ? `<b>Payment confirmed on-chain.</b> Deliver, then mark delivered.`
            : `<b>Payment confirmed.</b> Waiting for seller to deliver.`;
          b.classList.add('success');
        }
        break;
      case 'delivered':
        html = d.i_am === 'buyer'
          ? `<b>Seller marked the deal delivered.</b> Confirm receipt to complete, or open a dispute if something's wrong.`
          : `<b>Waiting for buyer to confirm receipt.</b> They've been notified.`;
        break;
      case 'completed':
        html = `🎉 <b>Deal completed.</b> Notarized handshake sealed.`;
        b.classList.add('success');
        break;
      case 'cancelled':
        html = `Deal cancelled before funding. No on-chain action took place.`;
        break;
      case 'disputed':
        html = `<b>Dispute open.</b> Both parties: add evidence below. An arbiter will review.`;
        b.classList.add('danger');
        break;
      case 'resolved':
        html = `<b>Dispute resolved.</b> Decision: ${T.esc(d.arbiter_decision || '—')}.`;
        b.classList.add('success');
        break;
    }
    b.innerHTML = html;
  }

  function renderActions(d) {
    const a = $('d-actions');
    a.innerHTML = '';
    const buttons = [];

    const myUnsigned = (d.i_am === 'buyer' ? !d.buyer.signed : !d.seller.signed);

    switch (d.status) {
      case 'proposed':
        if (myUnsigned) buttons.push(btn('Sign terms', 'btn-primary', signMine));
        if (d.i_am !== d.role_initiator && !myUnsigned) {
          // I'm the counter and I've signed — I can accept (server requires both signatures)
          buttons.push(btn('Accept deal', 'btn-success', acceptDeal));
        } else if (d.i_am === d.role_initiator && !myUnsigned) {
          buttons.push(btn('Awaiting acceptance…', 'btn-outline', null, true));
        }

        if (d.i_am === d.role_initiator) {
          buttons.push(btn('Cancel', 'btn-ghost', cancelDeal));
        }
        break;
      case 'accepted':
        if (d.i_am === 'buyer') {
          buttons.push(btn('I\'ve paid — submit tx hash', 'btn-primary', submitTx));
        }

        buttons.push(cancelBtn(d));
        break;
      case 'funded':
        if (!d.tx_verified) buttons.push(btn('Re-check on-chain', 'btn-outline', recheckTx));
        if (d.i_am === 'seller' && d.tx_verified) {
          buttons.push(btn('Mark delivered', 'btn-success', markDelivered));
        }
        buttons.push(disputeBtn(d));
        break;
      case 'delivered':
        if (d.i_am === 'buyer') {
          buttons.push(btn('Confirm received — release seller', 'btn-success', confirmReceived));
        }
        buttons.push(disputeBtn(d));
        break;
      case 'completed':

        if (d.dispute_available_until) {
          buttons.push(disputeBtn(d));
        }
        break;
      case 'disputed':

        break;
    }

    const chatStatuses = ['accepted','funded','delivered','completed','disputed','resolved'];
    if (chatStatuses.indexOf(d.status) !== -1) {
      buttons.push(btn('💬 Open chat', 'btn-outline', () => {
        location.href = 'chat.html?deal=' + encodeURIComponent(d.public_id);
      }));
    }

    buttons.forEach(b => a.appendChild(b));
  }

  function btn(label, className, onClick, disabled) {
    const b = document.createElement('button');
    b.className = className;
    b.textContent = label;
    if (disabled) b.disabled = true;
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function disputeBtn(d) {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.alignItems = 'stretch';
    wrap.style.gap = '6px';
    wrap.style.flex = '1';

    const b = document.createElement('button');
    b.className = 'btn-danger';
    b.textContent = T.Lang ? T.Lang.t('deal.action.dispute') : 'Open Dispute';
    b.addEventListener('click', () => { if (!b.disabled) openDisputeModal(); });
    wrap.appendChild(b);

    if (d.status !== 'completed' || !d.dispute_available_until) {
      return wrap;
    }

    const closesAt = new Date(String(d.dispute_available_until).replace(' ', 'T') + 'Z').getTime();

    function applyState() {
      const remaining = closesAt - Date.now();
      if (remaining <= 0) {

        if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
        return false;
      }
      const t = formatRemaining(remaining);
      b.textContent = (T.Lang ? T.Lang.t('deal.action.dispute') : 'Open Dispute') +
                      '  ·  ' + (T.Lang ? T.Lang.t('deal.dispute.window.closes', { time: t })
                                        : 'closes in ' + t);
      if (!wrap.querySelector('.dispute-window-hint')) {
        const hint = document.createElement('p');
        hint.className = 'dispute-window-hint';
        hint.style.cssText = 'margin:0;color:var(--ink-3);font-size:12px;line-height:1.45';
        hint.textContent = T.Lang
          ? T.Lang.t('deal.dispute.window.hint')
          : "5-hour buyer's-remorse window. After this the deal is sealed.";
        hint.setAttribute('data-i18n', 'deal.dispute.window.hint');
        wrap.appendChild(hint);
      }
      return true;
    }

    applyState();
    const tickId = setInterval(() => {
      if (!document.body.contains(wrap)) { clearInterval(tickId); return; }
      if (!applyState()) clearInterval(tickId);
    }, 1000);

    return wrap;
  }

  function cancelBtn(d) {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.alignItems = 'stretch';
    wrap.style.gap = '6px';
    wrap.style.flex = '1';

    const b = document.createElement('button');
    b.className = 'btn-ghost';

    function applyState() {
      const availAt = d.cancel_available_at
        ? new Date(String(d.cancel_available_at).replace(' ', 'T') + 'Z').getTime()
        : 0;
      const now = Date.now();
      const remaining = availAt - now;

      if (availAt > 0 && remaining > 0) {
        b.disabled = true;
        const t = formatRemaining(remaining);
        b.textContent = T.Lang
          ? T.Lang.t('deal.cancel.locked', { time: t })
          : 'Cancel locked · ' + t;
        b.title = 'Cancel unlocks 24 hours after the deal was created.';
        if (!wrap.querySelector('.cancel-locked-hint')) {
          const hint = document.createElement('p');
          hint.className = 'cancel-locked-hint';
          hint.style.cssText = 'margin:0;color:var(--ink-3);font-size:12px;line-height:1.45';
          hint.textContent = T.Lang
            ? T.Lang.t('deal.cancel.locked.hint')
            : 'Cancel is locked for 24 hours after a deal is created. This stops impulsive cancellations once both parties have signed.';
          hint.setAttribute('data-i18n', 'deal.cancel.locked.hint');
          wrap.appendChild(hint);
        }
      } else {
        b.disabled = false;
        b.textContent = T.Lang ? T.Lang.t('deal.action.cancel') : 'Cancel deal';
        b.title = '';
        const hint = wrap.querySelector('.cancel-locked-hint');
        if (hint) hint.remove();
        return false;
      }
      return true;
    }

    b.addEventListener('click', () => {
      if (!b.disabled) cancelDeal();
    });

    wrap.appendChild(b);
    applyState();

    const tickId = setInterval(() => {
      if (!document.body.contains(wrap)) { clearInterval(tickId); return; }
      if (!applyState()) clearInterval(tickId);
    }, 1000);

    return wrap;
  }

  function formatRemaining(ms) {
    if (ms <= 0) return '0s';
    const totalSec = Math.floor(ms / 1000);
    const days  = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins  = Math.floor((totalSec % 3600) / 60);
    const secs  = totalSec % 60;
    if (days > 0)  return days + 'd ' + hours + 'h';
    if (hours > 0) return hours + 'h ' + mins + 'm';
    if (mins > 0)  return mins + 'm ' + secs + 's';
    return secs + 's';
  }

  async function signMine() {
    try {
      await T.signDealTerms(publicId, canonicalDoc);
      T.toast('Signed', 'ok');
      await loadDeal();
    } catch (e) {
      T.toast(e.message || 'Signing failed.', 'err');
    }
  }

  async function acceptDeal() {
    const res = await T.apiCall(T.API.deals, { action: 'accept', token: T.getToken(), public_id: publicId });
    if (!res.success) {

      if (res.canonical_doc && res.need_sign) {
        try {
          await T.signDealTerms(publicId, res.canonical_doc);

          const r2 = await T.apiCall(T.API.deals, { action: 'accept', token: T.getToken(), public_id: publicId });
          if (!r2.success) { T.toast(r2.error || 'Could not accept.', 'err'); return; }
          T.toast('Deal accepted', 'ok');
          await loadDeal();
        } catch (e) {
          T.toast(e.message || 'Could not sign.', 'err');
        }
        return;
      }
      T.toast(res.error || 'Could not accept.', 'err');
      return;
    }
    T.toast('Deal accepted', 'ok');
    await loadDeal();
  }

  async function cancelDeal() {
    const confirmed = await T.Modal.confirm({ title: 'Cancel this deal?', body: 'This cannot be undone.', ok: 'Cancel deal', cancel: 'Keep deal' });
    if (!confirmed) return;
    const res = await T.apiCall(T.API.deals, { action: 'cancel', token: T.getToken(), public_id: publicId });
    if (!res.success) {
      // Race-defence: if the cool-off check fires between our render

      if (res.code === 'cancel_cooloff' && res.seconds_remaining > 0) {
        T.toast('Cancel locked · ' + formatRemaining(res.seconds_remaining * 1000), 'err');
        await loadDeal();
        return;
      }
      T.toast(res.error || 'Could not cancel.', 'err');
      return;
    }
    T.toast('Deal cancelled', 'ok');
    await loadDeal();
  }

  async function submitTx() {
    const tx = $('d-tx-input').value.replace(/\s+/g, '');
    if (!tx) { T.toast('Paste your transaction hash.', 'err'); return; }
    const res = await T.apiCall(T.API.deals, {
      action: 'submit_tx', token: T.getToken(),
      public_id: publicId, tx_hash: tx,
    });
    if (!res.success) { T.toast(res.error || 'Could not submit.', 'err'); return; }
    T.toast('Tx submitted — verifying…', 'ok');
    await loadDeal();

    setTimeout(async () => {
      if (currentDeal && !currentDeal.tx_verified) await recheckTx(true);
    }, 8000);
  }

  async function recheckTx(silent) {
    const res = await T.apiCall(T.API.deals, { action: 'recheck_tx', token: T.getToken(), public_id: publicId });
    if (!res.success) {
      if (!silent) T.toast(res.error || 'Could not recheck.', 'err');
      return;
    }
    if (!silent) T.toast(res.deal.tx_verified ? 'Verified ✓' : 'Still verifying…', res.deal.tx_verified ? 'ok' : '');
    await loadDeal();
  }

  async function markDelivered() {
    const confirmed = await T.Modal.confirm({ title: 'Mark delivered?', body: 'The buyer will be asked to confirm receipt.', ok: 'Mark delivered' });
    if (!confirmed) return;
    const res = await T.apiCall(T.API.deals, { action: 'mark_delivered', token: T.getToken(), public_id: publicId });
    if (!res.success) { T.toast(res.error || 'Could not mark delivered.', 'err'); return; }
    T.toast('Marked delivered', 'ok');
    await loadDeal();
  }

  async function confirmReceived() {
    const confirmed = await T.Modal.confirm({ title: 'Confirm receipt?', body: 'This finalizes the deal — seller sees ✓ completed.', ok: 'Confirm & release' });
    if (!confirmed) return;
    const res = await T.apiCall(T.API.deals, { action: 'confirm_received', token: T.getToken(), public_id: publicId });
    if (!res.success) { T.toast(res.error || 'Could not confirm.', 'err'); return; }
    T.toast('Deal completed 🎉', 'ok');
    await loadDeal();
  }

  const disputeModal  = $('dispute-modal');
  const disputeReason = $('dispute-reason');
  const disputeError  = $('dispute-error');
  const disputeTitle  = disputeModal ? disputeModal.querySelector('.modal-title') : null;
  $('btn-dispute-cancel').addEventListener('click', () => disputeModal.classList.add('hidden'));
  disputeModal.addEventListener('click', e => { if (e.target === disputeModal) disputeModal.classList.add('hidden'); });
  function openDisputeModal(mode) {
    const isReport = (mode === 'report');
    disputeReason.value = '';
    disputeError.textContent = '';
    if (disputeTitle) disputeTitle.textContent = isReport ? 'Report a concern' : 'Open a dispute';
    const confirmBtn = $('btn-dispute-confirm');
    if (confirmBtn) confirmBtn.textContent = isReport ? 'Submit report' : 'Open dispute';
    disputeModal.classList.remove('hidden');
    setTimeout(() => disputeReason.focus(), 80);
  }
  $('btn-dispute-confirm').addEventListener('click', async () => {
    disputeError.textContent = '';
    const r = disputeReason.value.trim();
    if (r.length < 5) { disputeError.textContent = 'Tell us briefly what went wrong.'; return; }
    const res = await T.apiCall(T.API.deals, {
      action: 'open_dispute', token: T.getToken(),
      public_id: publicId, reason: r,
    });
    if (!res.success) {
      // Race-defence: if the 5h buyer's-remorse window closed between

      if (res.code === 'dispute_window_closed') {
        disputeError.textContent = T.Lang
          ? T.Lang.t('deal.dispute.window.closed')
          : 'The dispute window has closed. This deal is sealed.';
        disputeModal.classList.add('hidden');
        T.toast(disputeError.textContent, 'err');
        await loadDeal();
        return;
      }
      disputeError.textContent = res.error || 'Could not open dispute.';
      return;
    }
    disputeModal.classList.add('hidden');
    T.toast('Dispute opened', 'ok');
    await loadDeal();
  });

  $('btn-add-evidence').addEventListener('click', async () => {
    const body = $('d-evidence-input').value.trim();
    if (body.length < 1) { T.toast('Write something first.', 'err'); return; }
    const res = await T.apiCall(T.API.deals, {
      action: 'add_evidence', token: T.getToken(),
      public_id: publicId, body,
    });
    if (!res.success) { T.toast(res.error || 'Could not submit.', 'err'); return; }
    $('d-evidence-input').value = '';
    T.toast('Evidence added', 'ok');
    await loadDeal();
  });

  function renderEvidence(items) {
    const list = $('d-evidence-list');
    list.innerHTML = '';
    if (!items.length) {
      list.innerHTML = '<p style="font-size:12px;color:var(--ink-4)">No evidence submitted yet.</p>';
      return;
    }
    items.forEach(e => {
      const el = document.createElement('div');
      el.className = 'evidence-item';
      el.innerHTML = `
        <div class="evidence-meta">
          <b>@${T.esc(e.username || '—')}</b>
          <span>· ${niceDate(e.created_at)}</span>
        </div>
        <div class="evidence-body">${T.esc(e.body)}</div>
      `;
      list.appendChild(el);
    });
  }

  function renderTimeline(events) {
    const tl = $('d-timeline');
    tl.innerHTML = '';
    if (!events.length) {
      tl.innerHTML = '<p style="font-size:12px;color:var(--ink-4)">No events yet.</p>';
      return;
    }
    events.forEach(e => {
      const el = document.createElement('div');
      el.className = 'timeline-item';
      el.innerHTML = `
        <div class="timeline-dot done"></div>
        <div class="timeline-content">
          <div class="timeline-title">${T.esc(prettyEvent(e.event_kind))}</div>
          <div class="timeline-time">${niceDate(e.created_at)}</div>
        </div>
      `;
      tl.appendChild(el);
    });
  }
  function prettyEvent(k) {
    return ({
      'created':       'Deal created',
      'signed':        'Terms signed',
      'accepted':      'Deal accepted',
      'chat_unlocked': 'Chat unlocked between parties',
      'cancelled':     'Deal cancelled',
      'funded':        'Payment reported',
      'tx_verified':   'Payment verified on-chain',
      'delivered':     'Marked delivered',
      'completed':     'Buyer confirmed receipt — completed',
      'disputed':      'Dispute opened',
      'evidence_added':'Evidence submitted',
      'resolved':      'Dispute resolved',
    })[k] || k;
  }

  $('btn-copy-address').addEventListener('click', () => {
    const addr = currentDeal && currentDeal.seller_address;
    if (!addr) return;
    navigator.clipboard.writeText(addr).then(() => {
      const b = $('btn-copy-address');
      b.textContent = 'Copied'; b.classList.add('copied');
      setTimeout(() => { b.textContent = 'Copy'; b.classList.remove('copied'); }, 1400);
    });
  });

  const btnCopyMemo = $('btn-copy-memo');
  if (btnCopyMemo) {
    btnCopyMemo.addEventListener('click', () => {
      const memo = currentDeal && currentDeal.memo;
      if (!memo) return;
      navigator.clipboard.writeText(memo).then(() => {
        btnCopyMemo.textContent = 'Copied'; btnCopyMemo.classList.add('copied');
        setTimeout(() => { btnCopyMemo.textContent = 'Copy'; btnCopyMemo.classList.remove('copied'); }, 1400);
      });
    });
  }

  function renderQR(canvasEl, text) {
    if (!canvasEl) return;

    if (typeof window.QRCode_paintInto === 'function') {
      window.QRCode_paintInto(canvasEl, text, {
        colorDark: '#0E1117', colorLight: '#FFFFFF', margin: 2,
      });
      return;
    }
    // Fallback — should never hit in production since qr.min.js is loaded.
    const c = canvasEl.getContext('2d');
    c.clearRect(0, 0, canvasEl.width, canvasEl.height);
    c.fillStyle = '#fff'; c.fillRect(0, 0, canvasEl.width, canvasEl.height);
  }

  function formatAmount(s) {
    if (!s) return '0';
    if (s.indexOf('.') !== -1) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }

  function tonAmountToNano(s) {
    const str = String(s == null ? '0' : s).trim();
    if (!/^\d+(\.\d+)?$/.test(str)) throw new Error('bad amount');
    const dot = str.indexOf('.');
    let intPart, fracPart;
    if (dot === -1) { intPart = str; fracPart = ''; }
    else { intPart = str.slice(0, dot); fracPart = str.slice(dot + 1); }

    if (fracPart.length > 9) fracPart = fracPart.slice(0, 9);
    while (fracPart.length < 9) fracPart += '0';
    const combined = (intPart + fracPart).replace(/^0+(?=\d)/, '');
    return combined === '' ? '0' : combined;
  }
  function chainLabel(id) {
    const c = T.chainById(id);
    return c ? c.label : id;
  }
  function explorerBase(chain) {

    return ({
      'ton': 'https://tonviewer.com/transaction/',
    })[chain] || '#';
  }
  function shorten(s, head = 8, tail = 6) {
    if (!s || s.length <= head + tail + 2) return s;
    return s.slice(0, head) + '…' + s.slice(-tail);
  }
  function niceDate(s) {
    if (!s) return '—';
    const d = new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'));
    return d.toLocaleString();
  }

  const tabPanels = {
    overview: $('d-tab-overview'),
    listing:  $('d-tab-listing'),
    trust:    $('d-tab-trust'),
  };
  const tabBtns = {
    overview: $('d-tab-btn-overview'),
    listing:  $('d-tab-btn-listing'),
    trust:    $('d-tab-btn-trust'),
  };
  let activeTab = 'overview';
  function setActiveTab(name) {
    if (!tabPanels[name]) return;
    activeTab = name;
    Object.keys(tabPanels).forEach(k => {
      tabPanels[k].style.display = (k === name) ? '' : 'none';
      const btn = tabBtns[k];
      if (!btn) return;
      const on = (k === name);
      btn.style.color = on ? 'var(--ink)' : 'var(--ink-3)';
      btn.style.borderBottomColor = on ? 'var(--blue)' : 'transparent';
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (name === 'listing') renderListing();
    if (name === 'trust')   loadAndRenderTrust();
  }
  Object.keys(tabBtns).forEach(k => {
    if (tabBtns[k]) tabBtns[k].addEventListener('click', () => setActiveTab(k));
  });

  function renderListing() {
    const host = $('d-listing-content');
    if (!host || !currentDeal) return;
    const d = currentDeal;
    const l = d.listing;
    const iAmSeller = (d.i_am === 'seller');

    if (!l || (!l.title && !l.category && (!l.images || l.images.length === 0))) {
      host.innerHTML = (iAmSeller && (d.status === 'proposed' || d.status === 'accepted'))
        ? `<div class="section">
             <h2 class="section-title">Listing details</h2>
             <p style="color:var(--ink-3);font-size:14px;line-height:1.5">
               You haven't added a listing yet. Photos and details build trust with the buyer.
             </p>
             <button class="btn-outline full" id="d-listing-edit-empty">+ Add listing details</button>
           </div>`
        : `<div class="section">
             <h2 class="section-title">Listing details</h2>
             <p style="color:var(--ink-3);font-size:14px">The seller hasn't added listing details for this deal.</p>
           </div>`;
      const btn = $('d-listing-edit-empty');
      if (btn) btn.addEventListener('click', openListingEditor);
      return;
    }

    const cat   = T.esc(prettyCategory(l.category));
    const cond  = T.esc(prettyCondition(l.condition));
    const del   = T.esc(prettyDelivery(l.delivery_method));
    const eta   = (l.delivery_eta_days != null)
      ? `${T.esc(String(l.delivery_eta_days))} day${l.delivery_eta_days === 1 ? '' : 's'}`
      : '—';

    let imagesHtml = '';
    if (l.images && l.images.length) {
      imagesHtml = `<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px">`;
      l.images.forEach(img => {
        imagesHtml +=
          `<a href="${T.esc(img.data_url)}" target="_blank" rel="noopener"
              style="display:block;width:140px;height:140px;border-radius:12px;overflow:hidden;border:1px solid var(--line);background:var(--card)">
             <img src="${T.esc(img.data_url)}" alt="" loading="lazy"
                  style="width:100%;height:100%;object-fit:cover;display:block" />
           </a>`;
      });
      imagesHtml += `</div>`;
    }

    const editBtn = (iAmSeller && (d.status === 'proposed' || d.status === 'accepted'))
      ? `<button class="btn-ghost full" id="d-listing-edit" style="margin-top:8px">Edit listing</button>`
      : '';

    host.innerHTML = `
      <div class="section">
        <h2 class="section-title">${T.esc(l.title || 'Listing details')}</h2>
        ${imagesHtml}
        <div class="deal-meta-grid" style="margin:0 0 8px;padding:0;background:transparent;border:none">
          <div class="deal-meta-cell"><div class="deal-meta-label">Category</div><div class="deal-meta-value">${cat || '—'}</div></div>
          <div class="deal-meta-cell"><div class="deal-meta-label">Condition</div><div class="deal-meta-value">${cond || '—'}</div></div>
          <div class="deal-meta-cell"><div class="deal-meta-label">Delivery</div><div class="deal-meta-value">${del || '—'}</div></div>
          <div class="deal-meta-cell"><div class="deal-meta-label">Within</div><div class="deal-meta-value">${eta}</div></div>
        </div>
        ${editBtn}
      </div>
    `;
    const eb = $('d-listing-edit');
    if (eb) eb.addEventListener('click', openListingEditor);
  }
  function prettyCategory(v) {
    return ({goods:'Physical goods', services:'Service', digital:'Digital product',
             account:'Account / handle', code:'Code / repo', other:'Other'})[v] || '';
  }
  function prettyCondition(v) {
    return ({'new':'New / sealed', 'used-likenew':'Used · like new',
             'used-good':'Used · good', 'used-fair':'Used · fair', 'n/a':'Not applicable'})[v] || '';
  }
  function prettyDelivery(v) {
    return ({digital:'Digital', shipping:'Shipping', pickup:'Local pickup',
             inperson:'In-person', 'n/a':'Not applicable'})[v] || '';
  }

  function openListingEditor() {
    const d = currentDeal;
    if (!d || d.i_am !== 'seller') return;
    const existing = d.listing || {};
    const existingImages = (existing.images || []).slice();

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-card">
        <div class="modal-head">
          <h3 class="modal-title">Edit listing</h3>
          <button class="modal-close" id="le-close" aria-label="Close">&times;</button>
        </div>
        <div class="new-deal-form">
          <div class="field-group">
            <label class="field-lbl">Title</label>
            <input class="raw-input" type="text" id="le-title" placeholder="Short, scannable headline" maxlength="120" />
          </div>
          <div class="field-group">
            <label class="field-lbl">Category</label>
            <select class="raw-input" id="le-category">
              <option value="">— pick one —</option>
              <option value="goods">Physical goods</option>
              <option value="services">Service / freelance</option>
              <option value="digital">Digital product</option>
              <option value="account">Account / handle</option>
              <option value="code">Code / repo</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-lbl">Condition</label>
            <select class="raw-input" id="le-condition">
              <option value="">— pick one —</option>
              <option value="new">New / sealed</option>
              <option value="used-likenew">Used · like new</option>
              <option value="used-good">Used · good</option>
              <option value="used-fair">Used · fair</option>
              <option value="n/a">Not applicable</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-lbl">Delivery method</label>
            <select class="raw-input" id="le-delivery">
              <option value="">— pick one —</option>
              <option value="digital">Digital (file/link/code)</option>
              <option value="shipping">Physical shipping</option>
              <option value="pickup">Local pickup</option>
              <option value="inperson">In-person handoff</option>
              <option value="n/a">Not applicable</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-lbl">Delivery within (days)</label>
            <input class="raw-input mono" type="text" id="le-eta" inputmode="numeric" placeholder="e.g. 3" />
          </div>
          <div class="field-group">
            <label class="field-lbl">Photos (up to 8)</label>
            <input type="file" id="le-files" accept="image/*" multiple style="display:none" />
            <button type="button" id="le-pick" class="btn-outline full" style="margin-bottom:8px">+ Add photos</button>
            <div id="le-thumbs" style="display:flex;flex-wrap:wrap;gap:8px"></div>
          </div>
          <p class="panel-error" id="le-err"></p>
          <div class="modal-actions">
            <button class="btn-ghost full" id="le-cancel">Cancel</button>
            <button class="btn-primary full" id="le-save">Save</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    document.getElementById('le-close').addEventListener('click', close);
    document.getElementById('le-cancel').addEventListener('click', close);

    document.getElementById('le-title').value      = existing.title || '';
    document.getElementById('le-category').value   = existing.category || '';
    document.getElementById('le-condition').value  = existing.condition || '';
    document.getElementById('le-delivery').value   = existing.delivery_method || '';
    document.getElementById('le-eta').value        = (existing.delivery_eta_days != null) ? String(existing.delivery_eta_days) : '';

    let images = existingImages.map(im => ({ data_url: im.data_url }));
    function renderThumbs() {
      const host = document.getElementById('le-thumbs');
      host.innerHTML = '';
      images.forEach((im, idx) => {
        const div = document.createElement('div');
        div.style.cssText =
          'position:relative;width:80px;height:80px;border-radius:10px;overflow:hidden;' +
          'border:1px solid var(--line);background:var(--card)';
        div.innerHTML =
          `<img src="${T.esc(im.data_url)}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />` +
          `<button type="button" data-idx="${idx}" ` +
            `style="position:absolute;top:2px;right:2px;width:22px;height:22px;border-radius:50%;` +
            `background:rgba(0,0,0,0.65);border:none;color:#fff;font-size:14px;cursor:pointer;padding:0">&times;</button>`;
        div.querySelector('button').addEventListener('click', e => {
          images.splice(+e.currentTarget.dataset.idx, 1);
          renderThumbs();
        });
        host.appendChild(div);
      });
    }
    renderThumbs();

    document.getElementById('le-pick').addEventListener('click', () => {
      document.getElementById('le-files').click();
    });
    document.getElementById('le-files').addEventListener('change', async e => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      for (const f of files) {
        if (images.length >= 8) break;
        if (!f.type.startsWith('image/')) continue;
        try {
          const url = await compressImageToDataURL(f);
          images.push({ data_url: url });
        } catch (_) {}
      }
      renderThumbs();
    });

    document.getElementById('le-save').addEventListener('click', async () => {
      const errEl = document.getElementById('le-err');
      errEl.textContent = '';
      const payload = {
        title:           document.getElementById('le-title').value.trim(),
        category:        document.getElementById('le-category').value,
        condition:       document.getElementById('le-condition').value,
        delivery_method: document.getElementById('le-delivery').value,
        delivery_eta_days: (function () {
          const v = document.getElementById('le-eta').value.trim();
          return v === '' ? null : parseInt(v, 10);
        })(),
        images: images,
      };
      const btn = document.getElementById('le-save');
      btn.disabled = true; btn.textContent = 'Saving…';
      const res = await T.apiCall(T.API.deals, {
        action: 'set_listing', token: T.getToken(),
        public_id: publicId, listing: payload,
      });
      btn.disabled = false; btn.textContent = 'Save';
      if (!res.success) { errEl.textContent = res.error || 'Could not save.'; return; }
      currentDeal.listing = res.listing;
      close();
      renderListing();
      T.toast && T.toast('Listing saved.', 'ok');
    });

    function close() {
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }
  }

  async function compressImageToDataURL(file) {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = URL.createObjectURL(file);
    });
    const MAX_SIDE = 1280, QUALITY = 0.82;
    let { width, height } = img;
    if (width > MAX_SIDE || height > MAX_SIDE) {
      const s = MAX_SIDE / Math.max(width, height);
      width = Math.round(width * s); height = Math.round(height * s);
    }
    const cv = document.createElement('canvas');
    cv.width = width; cv.height = height;
    cv.getContext('2d').drawImage(img, 0, 0, width, height);
    return cv.toDataURL('image/jpeg', QUALITY);
  }

  let trustState = { loading: false, advanced: false, data: null };
  async function loadAndRenderTrust() {
    const host = $('d-trust-content');
    if (!host) return;
    if (!trustState.data && !trustState.loading) {
      trustState.loading = true;
      host.innerHTML = `<div class="section"><div class="chat-loading-spinner" style="margin:20px auto"></div><p style="text-align:center;color:var(--ink-3)">Loading proofs…</p></div>`;
      try {
        const res = await T.apiCall(T.API.deals, {
          action: 'get_trust', token: T.getToken(), public_id: publicId,
        });
        if (res.success) trustState.data = res;
        else { host.innerHTML = `<div class="section"><p class="panel-error">${T.esc(res.error || 'Could not load trust info.')}</p></div>`; trustState.loading = false; return; }
      } catch (e) {
        host.innerHTML = `<div class="section"><p class="panel-error">Could not load trust info.</p></div>`;
        trustState.loading = false;
        return;
      }
      trustState.loading = false;
    }
    renderTrust();
  }

  function renderTrust() {
    const host = $('d-trust-content');
    if (!host || !trustState.data) return;
    const data  = trustState.data;
    const trust = data.trust || {};
    const sealed = !trust.is_revealed;

    const sealPillBg    = sealed ? 'var(--blue)' : 'var(--green, #2BBF6B)';
    const sealPillLabel = sealed ? 'Sealed (committed)' : 'Revealed';

    const meIsInitiator = (currentDeal && (currentDeal.role_initiator === currentDeal.i_am));
    const myClientSeed           = meIsInitiator ? trust.client_seed_initiator : trust.client_seed_counter;
    const counterpartyClientSeed = meIsInitiator ? trust.client_seed_counter   : trust.client_seed_initiator;

    function row(label, value, mono) {
      return `<div style="display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--line);align-items:flex-start">
        <span style="color:var(--ink-3);font-size:13px;flex-shrink:0">${T.esc(label)}</span>
        <span style="color:var(--ink);font-size:12.5px;text-align:right;word-break:break-all;${mono ? 'font-family:ui-monospace,SFMono-Regular,Menlo,monospace' : ''}">${T.esc(value || '—')}</span>
      </div>`;
    }

    const simpleHTML = `
      <div class="section">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;flex-wrap:wrap">
          <span style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:${sealPillBg};color:#fff;font-size:11px;font-weight:700;letter-spacing:0.02em;text-transform:uppercase">
            ${sealed ? '♘' : '♘'} ${sealPillLabel}
          </span>
          <span style="color:var(--ink-3);font-size:12px">
            ${sealed ? 'Server seed sealed until the deal settles.' : `Revealed at ${T.esc(niceDate(trust.revealed_at))}`}
          </span>
        </div>
        <h2 class="section-title">Cryptographic proofs</h2>
        <p style="color:var(--ink-3);font-size:13.5px;line-height:1.55;margin-bottom:10px">
          Every Gorilla MM deal commits to a random server seed up front, then reveals it on settlement so anyone can verify the deal record was never tampered with after the fact.
        </p>
        ${row('Server seed (committed)', trust.server_seed_hash, true)}
        ${sealed
          ? row('Server seed (sealed)', '♘ Will reveal at settlement', false)
          : row('Server seed (revealed)', trust.server_seed, true)}
        ${row('Your client seed', myClientSeed, true)}
        ${row("Counterparty's client seed", counterpartyClientSeed || '— (not yet submitted)', true)}
        ${row('Terms hash (SHA-256 of terms)', trust.terms_hash, true)}
        ${row('Combined deal fingerprint', trust.combined_fingerprint || (sealed ? '— (computed at settlement)' : '—'), true)}

        <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
          ${(!sealed && trust.combined_fingerprint) ? `<button class="btn-outline" id="d-trust-verify" style="flex:1;min-width:140px">Verify in browser</button>` : ''}
          <button class="btn-ghost" id="d-trust-toggle" style="flex:1;min-width:140px">${trustState.advanced ? 'Hide advanced' : 'Show advanced'}</button>
        </div>
        <p id="d-trust-verify-result" style="font-size:13px;margin-top:8px"></p>
      </div>
    `;

    let advHTML = '';
    if (trustState.advanced) {
      const partiesHTML = (data.parties || []).map(p => `
        <div style="padding:10px 0;border-bottom:1px solid var(--line)">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span style="color:var(--ink);font-weight:600">@${T.esc(p.username || '—')}</span>
            <span style="color:var(--ink-3);font-size:11px;text-transform:uppercase;letter-spacing:0.05em">${T.esc(p.role)}</span>
          </div>
          <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:var(--ink-2);word-break:break-all;margin-top:4px">
            ${T.esc(p.key_fingerprint || '— (no chat keys registered yet)')}
          </div>
        </div>
      `).join('');

      const cryptoHTML = Object.entries(data.crypto || {}).map(([k, v]) =>
        row(k.replace(/_/g, ' '), v, false)
      ).join('');

      advHTML = `
        <div class="section">
          <h2 class="section-title">Public-key fingerprints</h2>
          <p style="color:var(--ink-3);font-size:13px;line-height:1.5;margin-bottom:8px">
            Each party's chat identity is bound to a public key. Compare these against what the other person sees on their device — if they don't match, you're talking to an impostor.
          </p>
          ${partiesHTML || '<p style="color:var(--ink-3)">No keys registered yet.</p>'}
        </div>
        <div class="section">
          <h2 class="section-title">Algorithms</h2>
          ${cryptoHTML}
        </div>
        <div class="section">
          <h2 class="section-title">Canonical deal document</h2>
          <p style="color:var(--ink-3);font-size:13px;line-height:1.5;margin-bottom:8px">
            This is the exact bytes both parties signed. The terms hash above is SHA-256 of this string.
          </p>
          <pre style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;overflow-x:auto;color:var(--ink-2);white-space:pre-wrap;word-break:break-all">${T.esc(data.canonical_doc || '')}</pre>
        </div>
      `;
    }

    host.innerHTML = simpleHTML + advHTML;

    const tg = $('d-trust-toggle');
    if (tg) tg.addEventListener('click', () => {
      trustState.advanced = !trustState.advanced;
      renderTrust();
    });
    const vb = $('d-trust-verify');
    if (vb) vb.addEventListener('click', verifyCombinedFingerprint);
  }

  async function verifyCombinedFingerprint() {
    const r = $('d-trust-verify-result');
    if (!trustState.data) return;
    const t = trustState.data.trust;
    if (!t.is_revealed) {
      r.textContent = 'Verification is available after the deal settles.';
      r.style.color = 'var(--ink-3)';
      return;
    }
    if (!t.server_seed || !t.client_seed_initiator || !t.client_seed_counter || !t.terms_hash) {
      r.textContent = 'Some seeds are missing — cannot verify yet.';
      r.style.color = 'var(--ink-3)';
      return;
    }
    const input = `${t.server_seed}|${t.client_seed_initiator}|${t.client_seed_counter}|${t.terms_hash}`;
    const buf = new TextEncoder().encode(input);
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    const computed = Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
    if (computed === t.combined_fingerprint) {
      r.innerHTML = `✓ <b>Match.</b> Fingerprint <code style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${T.esc(computed.slice(0, 16))}…</code> recomputed locally and matches the server.`;
      r.style.color = 'var(--green, #2BBF6B)';
    } else {
      r.innerHTML = `✗ <b>Mismatch!</b> Computed <code style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${T.esc(computed)}</code>`;
      r.style.color = 'var(--red, #FF4D4F)';
    }
  }

  function rerenderActiveAux() {
    if (activeTab === 'listing') renderListing();
    if (activeTab === 'trust') {
      trustState.data = null;
      loadAndRenderTrust();
    }
  }

  await loadDeal();
  rerenderActiveAux();

  if (T.Live && T.Live.onChange) {
    T.Live.onChange(function (detail) {
      if (!detail || !detail.changes) return;
      var hit = detail.changes.some(function (c) { return c.public_id === publicId; });
      if (hit) loadDeal().then(rerenderActiveAux);
    });
  }
  if (T.Live && T.Live.onEvent) {
    T.Live.onEvent(function (ev) {
      if (ev && ev.deal_public === publicId) loadDeal().then(rerenderActiveAux);
    });
  }

  setInterval(function () { if (!document.hidden) loadDeal().then(rerenderActiveAux); }, 60000);
})();

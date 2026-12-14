'use strict';

(async function () {
  const T = window.GM;
  const $ = T.$;

  const user = await T.requireAuth();
  if (!user) return;
  T.mountChrome({ active: 'deals' });

  if (!user.username) {
    T.toast('Set a username on your profile first.', 'err');
    setTimeout(() => location.href = 'profile.html', 1200);
    return;
  }

  const loadingEl = $('deals-loading');
  const emptyEl   = $('deals-empty');
  const listEl    = $('deals-list');

  function dealRow(d) {
    const me = (window.__gmUser || {}).username;
    const otherIsBuyer = d.i_am === 'seller';
    const other = otherIsBuyer ? d.buyer : d.seller;
    const myRoleLabel = d.i_am === 'buyer' ? 'You buy' : 'You sell';

    const a = document.createElement('a');
    a.className = 'deal-row';
    a.href = 'deal.html?id=' + encodeURIComponent(d.public_id);

    const avatarHTML = other.avatar
      ? `<img src="${T.esc(other.avatar)}" alt="" />`
      : `<div class="avatar-initials" style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-weight:700;font-size:12px;color:#fff;background:linear-gradient(135deg,var(--blue),var(--blue-700))">${T.esc((other.username||'?')[0].toUpperCase())}</div>`;

    const verifiedTick = other.verified
      ? `<svg class="gold-tick" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="color:var(--gold);flex-shrink:0"><path d="M12 1.5l2.39 2.7 3.59-.42.83 3.52 3.19 1.7-1.39 3.34 1.39 3.34-3.19 1.7-.83 3.52-3.59-.42L12 22.5l-2.39-2.7-3.59.42-.83-3.52L2 14.99l1.39-3.34L2 8.31l3.19-1.7.83-3.52 3.59.42L12 1.5zm-1.4 13.6L17 8.7l-1.4-1.4-5 5-2-2L7.2 11.7z"/></svg>`
      : '';

    a.innerHTML = `
      <div class="deal-row-top">
        <div class="deal-counterparty">
          <div class="deal-cp-avatar">${avatarHTML}</div>
          <div class="deal-cp-name">
            <span class="name">@${T.esc(other.username || '—')}</span>
            ${verifiedTick}
          </div>
        </div>
        <span class="deal-role-tag">${myRoleLabel}</span>
      </div>
      <div class="deal-row-mid">
        <span class="deal-amount" style="display:inline-flex;align-items:center;gap:6px">${T.tokenIcon(d.chain, 18)}${formatAmount(d.amount)}<span class="deal-asset">${T.esc(d.asset_symbol)}</span></span>
        <span class="deal-chain">${chainShortLabel(d.chain)}</span>
      </div>
      <div class="deal-desc">${T.esc(d.description)}</div>
      <div class="deal-row-bottom">
        <span class="status-pill status-${d.status}">${d.status}</span>
        <span class="deal-time">${formatTimeAgo(d.updated_at)}</span>
      </div>
    `;
    return a;
  }

  function formatAmount(s) {
    if (!s) return '0';

    if (s.indexOf('.') !== -1) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }
  function chainShortLabel(id) {
    const c = T.chainById(id);
    return c ? c.symbol + ' · ' + (id.split('-')[1] || c.symbol).toUpperCase() : id.toUpperCase();
  }
  function formatTimeAgo(ts) {
    if (!ts) return '';
    const t = new Date(String(ts).replace(' ', 'T') + (String(ts).includes('Z') ? '' : 'Z'));
    const diff = (Date.now() - t.getTime()) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return Math.floor(diff/60) + 'm ago';
    if (diff < 86400) return Math.floor(diff/3600) + 'h ago';
    if (diff < 86400*7) return Math.floor(diff/86400) + 'd ago';
    return t.toLocaleDateString();
  }

  async function loadDeals() {
    const res = await T.apiCall(T.API.deals, { action: 'list', token: T.getToken() });
    loadingEl.classList.add('hidden');
    if (!res.success) {
      T.toast(res.error || 'Could not load deals.', 'err');
      return;
    }
    const deals = res.deals || [];

    const dismissed = JSON.parse(localStorage.getItem('gm_dismissed_deals') || '{}');
    const visibleDeals = deals.filter(d => !dismissed[d.public_id]);

    if (!visibleDeals.length) {
      listEl.innerHTML = '';
      listEl.classList.add('hidden');
      emptyEl.classList.remove('hidden');
      return;
    }
    emptyEl.classList.add('hidden');
    listEl.innerHTML = '';
    visibleDeals.forEach(d => listEl.appendChild(dealRow(d)));
    listEl.classList.remove('hidden');
  }

  const modal     = $('new-deal-modal');
  const ndCounter = $('nd-counter');
  const ndChain   = $('nd-chain');
  const ndAmount  = $('nd-amount');
  const ndAddress = $('nd-address');
  const ndAddrLbl = $('nd-addr-lbl');
  const ndDesc    = $('nd-desc');
  const ndError   = $('nd-error');
  const btnCreate = $('btn-nd-create');
  const btnCancel = $('btn-nd-cancel');
  const btnCancelX = $('btn-nd-cancel-x');
  const rolePicks = document.querySelectorAll('.role-pick-btn');

  const ndListingSection = $('nd-listing-section');
  const ndListingToggle  = $('nd-listing-toggle');
  const ndListingBody    = $('nd-listing-body');
  const ndListingChev    = $('nd-listing-chev');
  const ndLTitle         = $('nd-l-title');
  const ndLCategory      = $('nd-l-category');
  const ndLCondition     = $('nd-l-condition');
  const ndLDelivery      = $('nd-l-delivery');
  const ndLEta           = $('nd-l-eta');
  const ndLPick          = $('nd-l-pick');
  const ndLFiles         = $('nd-l-files');
  const ndLThumbs        = $('nd-l-thumbs');

  let listingImages = [];

  let listingOpen = false;
  function setListingOpen(open) {
    listingOpen = open;
    ndListingBody.style.display = open ? 'block' : 'none';
    ndListingChev.style.transform = open ? 'rotate(180deg)' : '';
  }
  if (ndListingToggle) ndListingToggle.addEventListener('click', () => setListingOpen(!listingOpen));

  async function compressListingImage(file) {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = URL.createObjectURL(file);
    });
    const MAX_SIDE = 1280;
    const QUALITY = 0.82;
    let { width, height } = img;
    if (width > MAX_SIDE || height > MAX_SIDE) {
      const s = MAX_SIDE / Math.max(width, height);
      width = Math.round(width * s);
      height = Math.round(height * s);
    }
    const cv = document.createElement('canvas');
    cv.width = width;
    cv.height = height;
    cv.getContext('2d').drawImage(img, 0, 0, width, height);
    return cv.toDataURL('image/jpeg', QUALITY);
  }

  function renderListingThumbs() {
    ndLThumbs.innerHTML = '';
    listingImages.forEach((img, idx) => {
      const wrap = document.createElement('div');
      wrap.style.cssText =
        'position:relative;width:80px;height:80px;border-radius:10px;overflow:hidden;' +
        'border:1px solid var(--line);background:var(--card)';
      wrap.innerHTML =
        '<img src="' + T.esc(img.data_url) + '" alt="" ' +
          'style="width:100%;height:100%;object-fit:cover;display:block" />' +
        '<button type="button" data-idx="' + idx + '" ' +
          'style="position:absolute;top:2px;right:2px;width:22px;height:22px;border-radius:50%;' +
          'background:rgba(0,0,0,0.65);border:none;color:#fff;font-size:14px;line-height:1;' +
          'cursor:pointer;padding:0">&times;</button>';
      wrap.querySelector('button').addEventListener('click', (e) => {
        const i = +e.currentTarget.dataset.idx;
        listingImages.splice(i, 1);
        renderListingThumbs();
      });
      ndLThumbs.appendChild(wrap);
    });
  }

  if (ndLPick) ndLPick.addEventListener('click', () => ndLFiles.click());
  if (ndLFiles) ndLFiles.addEventListener('change', async () => {
    const files = Array.from(ndLFiles.files || []);
    ndLFiles.value = '';
    for (const f of files) {
      if (listingImages.length >= 8) {
        T.toast('Maximum 8 photos.', 'err');
        break;
      }
      if (!f.type.startsWith('image/')) continue;
      try {
        const dataUrl = await compressListingImage(f);
        listingImages.push({ data_url: dataUrl, caption: null });
      } catch (e) {
        console.warn('compress fail', e);
      }
    }
    renderListingThumbs();
  });

  let chosenRole = 'buyer';

  T.populateChainSelect(ndChain);

  function openNewDeal() {
    modal.classList.remove('hidden');
    ndCounter.value = '';
    ndAmount.value  = '';
    ndAddress.value = '';
    ndDesc.value    = '';
    ndError.textContent = '';

    listingImages = [];
    if (ndLTitle)     ndLTitle.value = '';
    if (ndLCategory)  ndLCategory.value = '';
    if (ndLCondition) ndLCondition.value = '';
    if (ndLDelivery)  ndLDelivery.value = '';
    if (ndLEta)       ndLEta.value = '';
    renderListingThumbs();
    setListingOpen(false);
    setRole('buyer');
    setTimeout(() => ndCounter.focus(), 100);
  }
  function closeNewDeal() { modal.classList.add('hidden'); }

  function setRole(r) {
    chosenRole = r;
    rolePicks.forEach(b => b.classList.toggle('active', b.dataset.role === r));

    const addrRow = ndAddress ? ndAddress.closest('.field-group') : null;
    if (addrRow) addrRow.style.display = 'none';

    if (r === 'seller') {
      ndAddrLbl.textContent = "Your wallet address (where buyer pays)";
      if (ndListingSection) ndListingSection.style.display = '';
    } else {
      ndAddrLbl.textContent = "Seller's wallet address";
      if (ndListingSection) ndListingSection.style.display = 'none';
    }
  }
  rolePicks.forEach(b => b.addEventListener('click', () => setRole(b.dataset.role)));

  async function tryPrefillSellerAddress() {

    return;
  }

  ndChain.addEventListener('change', () => {
    if (chosenRole === 'seller') tryPrefillSellerAddress();
  });

  btnCancel.addEventListener('click', closeNewDeal);
  if (btnCancelX) btnCancelX.addEventListener('click', closeNewDeal);
  modal.addEventListener('click', e => { if (e.target === modal) closeNewDeal(); });

  btnCreate.addEventListener('click', async () => {
    ndError.textContent = '';
    const counterUsername = ndCounter.value.trim().replace(/^@+/, '');
    const chain   = ndChain.value;

    const amount  = ndAmount.value.trim().replace(/\s+/g, '').replace(',', '.');

    const address = '';
    const desc    = ndDesc.value.trim();

    if (!counterUsername) { ndError.textContent = 'Enter their username.'; return; }
    if (!amount || isNaN(+amount) || +amount <= 0) { ndError.textContent = 'Enter a valid amount.'; return; }
    if (!desc) { ndError.textContent = 'Describe what\'s being delivered.'; return; }

    btnCreate.disabled = true;
    btnCreate.textContent = 'Creating…';

    let clientSeed = '';
    try {
      const arr = new Uint8Array(32);
      crypto.getRandomValues(arr);
      clientSeed = Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (_) {  }

    const listingPayload = (chosenRole === 'seller') ? {
      title:           ndLTitle ? ndLTitle.value.trim() : '',
      category:        ndLCategory ? ndLCategory.value : '',
      condition:       ndLCondition ? ndLCondition.value : '',
      delivery_method: ndLDelivery ? ndLDelivery.value : '',
      delivery_eta_days: ndLEta && ndLEta.value.trim() !== '' ? parseInt(ndLEta.value, 10) : null,
      images:          listingImages.slice(0, 8),
    } : null;

    const res = await T.apiCall(T.API.deals, {
      action: 'create',
      token: T.getToken(),
      counter_username: counterUsername,
      role: chosenRole,
      chain, amount,
      seller_address: address,
      description: desc,
      client_seed: clientSeed,
      listing: listingPayload,
    });

    if (!res.success) {
      btnCreate.disabled = false;
      btnCreate.textContent = 'Create & sign';
      ndError.textContent = res.error || 'Could not create deal.';
      return;
    }

    // 2. Sign the canonical doc immediately — uses room.js crypto pipeline
    btnCreate.textContent = 'Signing…';
    try {
      await T.ensureSigningKey();
      await T.signDealTerms(res.public_id, res.canonical_doc);
    } catch (e) {
      console.warn('sign failed', e);

    }

    btnCreate.disabled = false;
    btnCreate.textContent = 'Create & sign';
    closeNewDeal();
    location.href = 'deal.html?id=' + encodeURIComponent(res.public_id);
  });

  $('btn-new-deal').addEventListener('click', openNewDeal);
  $('btn-new-deal-2').addEventListener('click', openNewDeal);

  const btnClear = $('btn-clear-deals');
  if (btnClear) {
    btnClear.addEventListener('click', async () => {
      const confirm = await T.Modal.confirm({
        title: 'Clear archived deals?',
        body: 'This will hide completed and cancelled deals. (Data remains on the server.)',
        ok: 'Clear',
        cancel: 'Keep',
      });
      if (!confirm) return;
      if (T.Sound) T.Sound.play('success');
      const dismissed = JSON.parse(localStorage.getItem('gm_dismissed_deals') || '{}');
      const dealsRes = await T.apiCall(T.API.deals, {
        action: 'list',
        token: T.getToken(),
      });
      if (dealsRes && dealsRes.deals) {
        dealsRes.deals.forEach(d => {
          if (['completed', 'cancelled'].includes(d.status)) {
            dismissed[d.public_id] = true;
          }
        });
      }
      localStorage.setItem('gm_dismissed_deals', JSON.stringify(dismissed));
      loadDeals();
      T.Notify.show({ kind: 'ok', title: 'Cleared', message: 'Archived deals hidden.' });
    });
  }

  await loadDeals();

  if (T.Live && T.Live.onChange) {
    T.Live.onChange(function () {

      loadDeals();
    });
  }
})();

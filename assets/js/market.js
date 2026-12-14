'use strict';

(async function () {
  const T = window.GM;

  function openModal(el) { el.classList.remove('hidden'); }
  function closeModal(el) { el.classList.add('hidden'); }

  let user = null;
  const token = T.getToken ? T.getToken() : '';
  if (token) {
    user = await T.requireAuth();
    if (!user) return;
  }

  T.mountChrome({ active: 'market' });

  const $ = id => document.getElementById(id);
  const grid        = $('market-grid');
  const loadingEl   = $('market-loading');
  const emptyEl     = $('market-empty');
  const searchEl    = $('market-search');
  const filterCat   = $('filter-cat');
  const filterChain = $('filter-chain');
  const postModal   = $('post-modal');
  const reqModal    = $('req-modal');
  const reqMsgModal = $('reqmsg-modal');

  let allListings  = [];
  let pendingReqId = null;

  const esc = T.esc || (s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));

  function timeAgo(ts) {
    if (!ts) return '';
    const d = new Date(String(ts).replace(' ', 'T') + (String(ts).includes('Z') ? '' : 'Z'));
    const s = (Date.now() - d.getTime()) / 1000;
    if (s < 60)       return 'just now';
    if (s < 3600)     return Math.floor(s / 60) + 'm ago';
    if (s < 86400)    return Math.floor(s / 3600) + 'h ago';
    if (s < 604800)   return Math.floor(s / 86400) + 'd ago';
    return d.toLocaleDateString();
  }

  function formatAmt(s) {
    if (!s) return '0';

    const f = parseFloat(s);
    if (isNaN(f)) return String(s);

    return f.toLocaleString('en-US', { maximumFractionDigits: 8, useGrouping: false });
  }

  if (filterChain && T.populateChainSelect) {
    T.populateChainSelect(filterChain, { includeAll: true, allLabel: 'All chains' });
  }

  function buildCard(l) {
    const el = document.createElement('div');
    el.className = 'mcard';
    el.dataset.id = l.public_id;

    const seller = l.seller || {};
    const isSeller = user && user.username && seller.username &&
                     seller.username.toLowerCase() === user.username.toLowerCase();

    const avatarHTML = seller.avatar
      ? `<div class="mcard-avatar"><img src="${esc(seller.avatar)}" alt="" /></div>`
      : `<div class="mcard-avatar"><div class="mcard-avatar-init">${esc((seller.username || '?')[0].toUpperCase())}</div></div>`;

    let imgHTML = '';
    if (l.images && l.images.length > 0) {
      imgHTML = `<div class="mcard-imgs">
        <img src="${esc(l.images[0].data_url || '')}" alt="" loading="lazy" />
        ${l.images.length > 1 ? `<span class="mcard-img-count">1 / ${l.images.length}</span>` : ''}
      </div>`;
    } else {
      const catIconClass = { digital: 'fa-solid fa-floppy-disk', physical: 'fa-solid fa-box', services: 'fa-solid fa-screwdriver-wrench', crypto: 'fa-solid fa-key' }[l.category] || 'fa-solid fa-cart-shopping';
      imgHTML = `<div class="mcard-imgs"><div class="mcard-noimg"><i class="${catIconClass}"></i></div></div>`;
    }

    if (l.status !== 'open') {
      imgHTML += `<div class="mcard-ribbon ${esc(l.status)}">${esc(l.status)}</div>`;
    }

    const tags = [l.condition, l.delivery_method].filter(Boolean);
    const tagsHTML = tags.length
      ? `<div class="mcard-tags">${tags.map(t => `<span class="mcard-tag">${esc(t)}</span>`).join('')}</div>`
      : '';

    const etaHTML = l.delivery_eta ? `<span style="font-size:11px;color:var(--ink-4)">· est. ${l.delivery_eta}d delivery</span>` : '';

    let actionHTML = '';
    const myReq = l.my_request;

    if (l.status !== 'open') {
      actionHTML = `<span class="mcard-status-pill pill-${esc(l.status)}">${esc(l.status)}</span>`;
    } else if (!user) {
      actionHTML = `<a href="login.html" class="mcard-deal-btn" style="text-decoration:none;display:inline-block">Sign in to deal</a>`;
    } else if (isSeller) {
      const cnt = l.pending_requests || 0;
      actionHTML = `
        <button class="mcard-deal-btn" data-act="view-requests" data-id="${esc(l.public_id)}">
          ${cnt} request${cnt !== 1 ? 's' : ''}
        </button>
        <button class="mcard-outline-btn danger" data-act="cancel-post" data-id="${esc(l.public_id)}">Cancel</button>
      `;
    } else if (myReq && myReq.status === 'pending') {
      actionHTML = `
        <span class="mcard-status-pill pill-pending">Requested</span>
        <button class="mcard-outline-btn" data-act="cancel-request"
          data-req-id="${esc(myReq.public_id)}" data-id="${esc(l.public_id)}">Withdraw</button>
      `;
    } else if (myReq && myReq.status === 'accepted' && myReq.deal_id) {
      actionHTML = `<a href="deal.html?id=${esc(myReq.deal_id)}" class="mcard-deal-btn" style="text-decoration:none;display:inline-block">Open deal</a>`;
    } else {
      actionHTML = `<button class="mcard-deal-btn" data-act="request" data-id="${esc(l.public_id)}">I want this deal</button>`;
    }

    el.innerHTML = `
      ${imgHTML}
      <div class="mcard-body">
        <div class="mcard-seller">
          ${avatarHTML}
          <span class="mcard-seller-name">@${esc(seller.username || '?')}</span>
          ${seller.verified ? '<span class="mcard-verified" title="Verified"><i class="fa-solid fa-circle-check"></i></span>' : ''}
          ${l.category ? `<span class="mcard-category">${esc(l.category)}</span>` : ''}
        </div>
        ${l.title ? `<h3 class="mcard-title">${esc(l.title)}</h3>` : ''}
        <div class="mcard-price">
          <span class="mcard-price-amount">${esc(formatAmt(l.amount))}</span>
          <span class="mcard-price-sym">${esc(l.asset_symbol || 'GRAM')}</span>
          <span class="mcard-price-chain">${esc((T.CHAINS && T.CHAINS.find(ch => ch.id === l.chain)?.label) || l.chain || '')} ${etaHTML}</span>
        </div>
        <p class="mcard-desc">${esc(l.description)}</p>
        ${tagsHTML}
        <div class="mcard-escrow">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          Escrow-protected · Smart contract secured
        </div>
        <div class="mcard-footer">
          <div>
            <div class="mcard-time">${timeAgo(l.created_at)}</div>
            ${l.request_count > 0 ? `<div class="mcard-req-count">${l.request_count} interested</div>` : ''}
          </div>
          <div class="mcard-actions">${actionHTML}</div>
        </div>
      </div>
    `;

    el.querySelectorAll('[data-act]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.preventDefault();
        const act = btn.dataset.act;
        if (act === 'request')       openReqMsg(l.public_id);
        if (act === 'cancel-request') handleCancelRequest(btn.dataset.reqId, l.public_id);
        if (act === 'view-requests') openRequestsModal(l.public_id);
        if (act === 'cancel-post')   handleCancelPost(l.public_id);
      });
    });

    return el;
  }

  function renderGrid(listings) {
    grid.innerHTML = '';
    if (!listings.length) {
      emptyEl.classList.remove('hidden');
      grid.classList.add('hidden');
      return;
    }
    emptyEl.classList.add('hidden');
    grid.classList.remove('hidden');
    listings.forEach(l => grid.appendChild(buildCard(l)));
  }

  function applyFilters() {
    const q   = (searchEl.value || '').toLowerCase();
    const cat = (filterCat.value  || '');
    const ch  = (filterChain.value || '');
    const out = allListings.filter(l => {
      if (cat && l.category !== cat)    return false;
      if (ch  && l.chain    !== ch)     return false;
      if (q) {
        const blob = [l.title, l.description, l.seller?.username, l.category].join(' ').toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
    renderGrid(out);
  }

  async function loadListings() {
    loadingEl.classList.remove('hidden');
    grid.classList.add('hidden');
    emptyEl.classList.add('hidden');

    const res = await T.apiCall(T.API.market, { action: 'list', token: token || undefined });
    loadingEl.classList.add('hidden');

    if (!res || !res.success) {
      T.toast(res?.error || 'Could not load market.', 'err');
      return;
    }
    allListings = res.listings || [];
    applyFilters();
  }

  function openReqMsg(listingId) {
    if (!user) { location.href = 'login.html'; return; }
    if (!user.username) {
      T.Modal.alert({ title: 'Username required', body: 'Set a username on your profile before sending deal requests.', ok: 'Go to profile' })
        .then(() => location.href = 'profile.html');
      return;
    }
    pendingReqId = listingId;
    $('reqmsg-text').value = '';
    openModal(reqMsgModal);
    setTimeout(() => $('reqmsg-text').focus(), 80);
  }

  async function submitRequest() {
    if (!pendingReqId) return;
    const msg = ($('reqmsg-text').value || '').trim();
    const btn = $('btn-reqmsg-submit');
    btn.disabled = true; btn.textContent = 'Sending…';

    const res = await T.apiCall(T.API.market, {
      action: 'request', token, public_id: pendingReqId, message: msg,
    });

    btn.disabled = false; btn.textContent = 'Send request';

    if (!res || !res.success) { T.toast(res?.error || 'Failed to send request.', 'err'); return; }

    T.toast('Request sent! The seller will be notified.', 'ok');
    closeModal(reqMsgModal);
    pendingReqId = null;
    await loadListings();
  }

  async function handleCancelRequest(reqPublicId, listingId) {
    const ok = await T.Modal.confirm({
      title: 'Withdraw request?',
      body: 'Your deal request on this listing will be cancelled.',
      ok: 'Withdraw', cancel: 'Keep',
    });
    if (!ok) return;

    const res = await T.apiCall(T.API.market, {
      action: 'cancel_request', token, request_public_id: reqPublicId,
    });
    if (!res || !res.success) { T.toast(res?.error || 'Could not withdraw.', 'err'); return; }
    T.toast('Request withdrawn.', 'ok');
    await loadListings();
  }

  async function handleCancelPost(listingId) {
    const repost = await T.Modal.confirm({
      title: 'Cancel listing?',
      body: 'All pending requests will be declined. Auto re-post will put it back on the market instantly.',
      ok: 'Cancel & re-post',
      cancel: 'Just cancel',
    });

    let autoRepost = false;
    if (repost === true) {
      autoRepost = true;
    } else {
      const sure = await T.Modal.confirm({
        title: 'Remove from market?',
        body: 'The listing will be removed and all pending requests declined.',
        ok: 'Yes, remove', cancel: 'Keep listing',
      });
      if (!sure) return;
    }

    const res = await T.apiCall(T.API.market, {
      action: 'cancel_post', token, public_id: listingId, auto_repost: autoRepost,
    });
    if (!res || !res.success) { T.toast(res?.error || 'Could not cancel.', 'err'); return; }
    T.toast(res.message || 'Listing cancelled.', 'ok');
    await loadListings();
  }

  async function openRequestsModal(listingId) {
    $('req-list').innerHTML = '<div class="req-empty">Loading…</div>';
    $('req-modal-title').textContent = 'Deal Requests';
    openModal(reqModal);

    const res = await T.apiCall(T.API.market, {
      action: 'listing_requests', token, public_id: listingId,
    });

    if (!res || !res.success) {
      $('req-list').innerHTML = `<div class="req-empty" style="color:var(--red)">${esc(res?.error || 'Error')}</div>`;
      return;
    }

    const listing  = res.listing  || {};
    const requests = res.requests || [];
    $('req-modal-title').textContent = listing.title ? `Deal Requests${listing.title ? ' — ' + listing.title : ''}` : 'Deal Requests';

    if (!requests.length) {
      $('req-list').innerHTML = '<div class="req-empty">No requests yet. Share your listing to attract buyers.</div>';
      return;
    }

    $('req-list').innerHTML = '';
    requests.forEach(r => {
      const row = document.createElement('div');
      row.className = 'req-row';
      const isPending  = r.status === 'pending';
      const isAccepted = r.status === 'accepted';

      row.innerHTML = `
        <div class="req-info">
          <div class="req-buyer">
            @${esc(r.buyer_username || '?')}
            ${r.buyer_verified ? '<span class="req-verified">✓</span>' : ''}
          </div>
          <div class="req-time">${timeAgo(r.created_at)}</div>
          ${r.message ? `<div class="req-msg">"${esc(r.message)}"</div>` : ''}
        </div>
        <div class="req-actions">
          ${isPending
            ? `<button class="mcard-deal-btn" style="font-size:12px;padding:7px 14px" data-accept="${esc(r.public_id)}" data-buyer="${esc(r.buyer_username)}">Accept</button>`
            : `<span class="mcard-status-pill pill-${esc(r.status)}">${esc(r.status)}</span>`}
          ${isAccepted && r.deal_id
            ? `<a href="deal.html?id=${esc(r.deal_id)}" class="mcard-outline-btn" style="font-size:12px">Open deal →</a>`
            : ''}
        </div>
      `;

      const acceptBtn = row.querySelector('[data-accept]');
      if (acceptBtn) {
        acceptBtn.addEventListener('click', async () => {
          const buyer = acceptBtn.dataset.buyer;
          const ok = await T.Modal.confirm({
            title: `Accept @${buyer}?`,
            body: 'An escrow deal will be created immediately on-chain. All other requests will be declined and this listing closed.',
            ok: 'Accept & create deal',
            cancel: 'Not now',
          });
          if (!ok) return;

          acceptBtn.disabled = true; acceptBtn.textContent = 'Creating deal…';
          const aRes = await T.apiCall(T.API.market, {
            action: 'accept_request', token,
            request_public_id: r.public_id,
          });

          if (!aRes || !aRes.success) {
            T.toast(aRes?.error || 'Could not accept request.', 'err');
            acceptBtn.disabled = false; acceptBtn.textContent = 'Accept';
            return;
          }

          T.toast('Deal created! Redirecting…', 'ok');
          closeModal(reqModal);
          setTimeout(() => location.href = 'deal.html?id=' + encodeURIComponent(aRes.deal_public_id), 700);
        });
      }

      $('req-list').appendChild(row);
    });
  }

  let postImages = [];

  function openPostModal() {
    if (!user) { location.href = 'login.html'; return; }
    if (!user.username) {
      T.Modal.alert({ title: 'Username required', body: 'Set a username on your profile first.', ok: 'Go to profile' })
        .then(() => location.href = 'profile.html');
      return;
    }
    postImages = [];
    renderThumbs();
    $('post-error').textContent = '';
    ['post-title','post-amount','post-eta'].forEach(id => { $(id).value = ''; });
    $('post-desc').value = '';
    $('desc-count').textContent = '0';
    $('post-category').value = '';
    $('post-condition').value = '';
    $('post-delivery').value = '';
    $('post-autorepost').checked = false;
    if (T.populateChainSelect) T.populateChainSelect($('post-chain'));
    openModal(postModal);
    setTimeout(() => $('post-title').focus(), 80);
  }

  async function compressImage(file) {
    const url = URL.createObjectURL(file);
    const img  = await new Promise((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url;
    });
    URL.revokeObjectURL(url);
    const MAX = 1200, Q = 0.80;
    let { width: w, height: h } = img;
    if (w > MAX || h > MAX) { const r = MAX / Math.max(w, h); w = Math.round(w*r); h = Math.round(h*r); }
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(img, 0, 0, w, h);
    return cv.toDataURL('image/jpeg', Q);
  }

  function renderThumbs() {
    const thumbs = $('img-thumbs');
    thumbs.innerHTML = '';
    postImages.forEach((img, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'm-thumb';
      wrap.innerHTML = `<img src="${esc(img.data_url)}" alt="" /><button class="m-thumb-del" data-idx="${idx}">&times;</button>`;
      wrap.querySelector('.m-thumb-del').addEventListener('click', () => {
        postImages.splice(idx, 1); renderThumbs();
      });
      thumbs.appendChild(wrap);
    });
  }

  $('img-zone').addEventListener('click', () => $('img-file').click());

  async function validateImageFile(file) {
    const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!ALLOWED_MIME.includes(file.type)) return false;

    const buf = await file.slice(0, 4).arrayBuffer();
    const bytes = new Uint8Array(buf);
    const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    const isJpeg  = hex.startsWith('ffd8ff');
    const isPng   = hex.startsWith('89504e47');
    const isWebp  = hex.startsWith('52494646');
    const isGif   = hex.startsWith('47494638');
    return isJpeg || isPng || isWebp || isGif;
  }

  $('img-file').addEventListener('change', async () => {
    const files = Array.from($('img-file').files || []);
    $('img-file').value = '';
    let rejected = 0;
    for (const f of files) {
      if (postImages.length >= 8) { T.toast('Max 8 photos allowed.', 'err'); break; }
      const valid = await validateImageFile(f);
      if (!valid) { rejected++; continue; }
      try {
        const data_url = await compressImage(f);
        postImages.push({ data_url });
      } catch (_) { rejected++; }
    }
    if (rejected > 0) T.toast(`${rejected} file${rejected > 1 ? 's' : ''} rejected — only JPEG, PNG, WebP or GIF allowed.`, 'err');
    renderThumbs();

    if (postImages.length > 0) {
      $('img-zone').style.borderColor = '';
      $('img-zone').style.background  = '';
    }
  });

  $('post-desc').addEventListener('input', () => {
    $('desc-count').textContent = $('post-desc').value.length;
  });

  function markFieldError(id, msg) {
    const el = $(id);
    if (el) {
      el.style.borderColor = 'var(--red, #ff4d4f)';
      el.addEventListener('input', function fix() {
        el.style.borderColor = '';
        el.removeEventListener('input', fix);
      }, { once: true });
      el.addEventListener('change', function fix() {
        el.style.borderColor = '';
        el.removeEventListener('change', fix);
      }, { once: true });
    }
    return msg;
  }

  async function submitPost() {
    const chain    = $('post-chain').value.trim();
    const amount   = $('post-amount').value.trim().replace(',', '.');
    const title    = $('post-title').value.trim();
    const desc     = $('post-desc').value.trim();
    const category = $('post-category').value.trim();
    const cond     = $('post-condition').value.trim();
    const delivery = $('post-delivery').value.trim();
    const eta      = $('post-eta').value.trim();
    const err      = $('post-error');

    err.textContent = '';

    ['post-chain','post-amount','post-title','post-desc','post-category','post-condition','post-delivery','post-eta']
      .forEach(id => { const el = $(id); if (el) el.style.borderColor = ''; });

    if (!chain)
      { err.textContent = markFieldError('post-chain',    'Select a chain.');              return; }
    if (!title)
      { err.textContent = markFieldError('post-title',    'Title is required.');           return; }
    if (!amount || isNaN(+amount) || +amount <= 0)
      { err.textContent = markFieldError('post-amount',   'Enter a valid price.');         return; }
    if (!desc)
      { err.textContent = markFieldError('post-desc',     'Description is required.');     return; }
    if (!category)
      { err.textContent = markFieldError('post-category', 'Select a category.');           return; }
    if (!cond)
      { err.textContent = markFieldError('post-condition','Select a condition.');          return; }
    if (!delivery)
      { err.textContent = markFieldError('post-delivery', 'Select a delivery method.');    return; }
    if (!eta || isNaN(+eta) || +eta < 0)
      { err.textContent = markFieldError('post-eta',      'Enter delivery ETA in days (0 for instant).'); return; }
    if (postImages.length === 0) {

      $('img-zone').style.borderColor = 'var(--red, #ff4d4f)';
      $('img-zone').style.background  = 'rgba(255,77,79,.04)';
      err.textContent = 'At least one photo is required.';
      $('img-zone').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const btn = $('btn-post-submit');
    btn.disabled = true; btn.textContent = 'Posting…';

    const res = await T.apiCall(T.API.market, {
      action: 'post', token,
      chain, amount,
      asset_symbol: (T.CHAINS && T.CHAINS.find(c => c.id === $('post-chain').value)?.symbol) || 'GRAM',
      description:  desc,
      title:        $('post-title').value.trim(),
      category:     $('post-category').value,
      condition:    $('post-condition').value,
      delivery_method: $('post-delivery').value,
      delivery_eta_days: $('post-eta').value ? parseInt($('post-eta').value) : null,
      auto_repost:  $('post-autorepost').checked,
      images: postImages.slice(0, 8),
    });

    btn.disabled = false; btn.textContent = 'Post to market';

    if (!res || !res.success) { err.textContent = res?.error || 'Could not post listing.'; return; }
    T.toast('Listing posted to the open market!', 'ok');
    closeModal(postModal);
    await loadListings();
  }

  $('btn-post').addEventListener('click', openPostModal);
  $('btn-post-close').addEventListener('click', () => postModal.classList.add('hidden'));
  $('btn-post-cancel').addEventListener('click', () => postModal.classList.add('hidden'));
  $('btn-post-submit').addEventListener('click', submitPost);
  postModal.addEventListener('click', e => { if (e.target === postModal) closeModal(postModal); });

  $('btn-req-close').addEventListener('click', () => reqModal.classList.add('hidden'));
  reqModal.addEventListener('click', e => { if (e.target === reqModal) closeModal(reqModal); });

  $('btn-reqmsg-close').addEventListener('click', () => reqMsgModal.classList.add('hidden'));
  $('btn-reqmsg-cancel').addEventListener('click', () => reqMsgModal.classList.add('hidden'));
  $('btn-reqmsg-submit').addEventListener('click', submitRequest);
  reqMsgModal.addEventListener('click', e => { if (e.target === reqMsgModal) closeModal(reqMsgModal); });
  $('reqmsg-text').addEventListener('keydown', e => { if (e.key === 'Enter' && e.metaKey) submitRequest(); });

  let searchTimer;
  searchEl.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(applyFilters, 220); });
  filterCat.addEventListener('change',   applyFilters);
  filterChain.addEventListener('change', applyFilters);

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!reqMsgModal.classList.contains('hidden')) { closeModal(reqMsgModal); return; }
    if (!reqModal.classList.contains('hidden'))    { closeModal(reqModal);    return; }
    if (!postModal.classList.contains('hidden'))   { closeModal(postModal);   return; }
  });

  if (token && window.EventSource) {
    const sse = new EventSource('php/notify_stream.php?token=' + encodeURIComponent(token));
    sse.addEventListener('notification', (e) => {
      try {
        const n = JSON.parse(e.data);

        if (n.kind && n.kind.startsWith('market_')) loadListings();
      } catch (_) {}
    });
  }

  await loadListings();

  setInterval(loadListings, 30000);

})();

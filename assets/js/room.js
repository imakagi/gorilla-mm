'use strict';

(async function () {
  const T = window.GM;
  const $ = T.$;

  const user = await T.requireAuth();
  if (!user) return;

  const params = new URLSearchParams(location.search);
  const dealPublicId = (params.get('deal') || '').trim();
  const inboxMode    = !dealPublicId;

  if (inboxMode) {
    document.getElementById('chat-inbox-mode').classList.remove('hidden');
    document.getElementById('chat-page').style.display = 'none';

    T.mountChrome({ active: 'chat' });

    if (!user.username) {
      T.toast('Set a username on your profile first.', 'err');
      setTimeout(() => location.href = 'profile.html', 1200);
      return;
    }

    const loadingEl = $('chat-inbox-loading');
    const emptyEl   = $('chat-inbox-empty');
    const listEl    = $('chat-inbox-list');

    function fmtAgo(ts) {
      if (!ts) return '';

      let str = String(ts);
      const hasT  = str.includes('T');
      const hasTz = /(Z|[+\-]\d{2}:?\d{2})$/.test(str);
      if (!hasT)  str = str.replace(' ', 'T');
      if (!hasTz) str += 'Z';
      const t = new Date(str);
      if (isNaN(t.getTime())) return '';
      const diff = (Date.now() - t.getTime()) / 1000;
      if (diff < 60) return 'just now';
      if (diff < 3600) return Math.floor(diff/60) + 'm ago';
      if (diff < 86400) return Math.floor(diff/3600) + 'h ago';
      if (diff < 86400*7) return Math.floor(diff/86400) + 'd ago';
      return t.toLocaleDateString();
    }

    function chatRow(thread) {
      const o = thread.other || {};
      const a = document.createElement('a');
      a.className = 'deal-row';
      a.href = 'chat.html?deal=' + encodeURIComponent(thread.public_id);

      const avatarHTML = o.avatar
        ? `<img src="${T.esc(o.avatar)}" alt="" />`
        : `<div class="avatar-initials" style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-weight:700;font-size:12px;color:#fff;background:linear-gradient(135deg,var(--blue),var(--blue-700))">${T.esc((o.username||'?')[0].toUpperCase())}</div>`;

      const verifiedTick = o.verified
        ? `<svg class="gold-tick" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="color:var(--gold);flex-shrink:0"><path d="M12 1.5l2.39 2.7 3.59-.42.83 3.52 3.19 1.7-1.39 3.34 1.39 3.34-3.19 1.7-.83 3.52-3.59-.42L12 22.5l-2.39-2.7-3.59.42-.83-3.52L2 14.99l1.39-3.34L2 8.31l3.19-1.7.83-3.52 3.59.42L12 1.5zm-1.4 13.6L17 8.7l-1.4-1.4-5 5-2-2L7.2 11.7z"/></svg>`
        : '';

      const unreadBadge = thread.unread > 0
        ? `<span class="deal-role-tag" style="background:var(--blue);color:#fff;">${thread.unread} new</span>`
        : '';

      a.innerHTML = `
        <div class="deal-row-top">
          <div class="deal-counterparty">
            <div class="deal-cp-avatar">${avatarHTML}</div>
            <div class="deal-cp-name">
              <span class="name">@${T.esc(o.username || '—')}</span>
              ${verifiedTick}
            </div>
          </div>
          ${unreadBadge}
        </div>
        <div class="deal-row-mid">
          <span class="deal-amount" style="display:inline-flex;align-items:center;gap:6px">${T.tokenIcon(thread.public_id ? guessChain(thread) : null, 18)}${T.esc(String(thread.amount || ''))}<span class="deal-asset">${T.esc(thread.asset_symbol || '')}</span></span>
          <span class="deal-chain">${T.esc(thread.public_id)}</span>
        </div>
        <div class="deal-desc">${T.esc(thread.description || '')}</div>
        <div class="deal-row-bottom">
          <span class="status-pill status-${T.esc(thread.status)}">${T.esc(thread.status)}</span>
          <span class="deal-time">${fmtAgo(thread.last_msg_at || thread.updated_at)}</span>
        </div>
      `;
      return a;
    }

    function guessChain(thread) {
      const sym = (thread.asset_symbol || '').toUpperCase();
      if (sym === 'GRAM' || sym === 'TON' || sym === '') return 'ton';
      const m = T.CHAINS.find(c => c.symbol === sym);
      return m ? m.id : null;
    }

    async function loadInbox() {
      const res = await T.apiCall(T.API.room, { action: 'chat_inbox', token: T.getToken() });
      loadingEl.classList.add('hidden');
      if (!res || !res.success) {
        T.toast(res && res.error ? res.error : 'Could not load chats.', 'err');
        return;
      }
      const threads = res.threads || [];
      if (!threads.length) {
        listEl.innerHTML = '';
        listEl.classList.add('hidden');
        emptyEl.classList.remove('hidden');
        return;
      }
      emptyEl.classList.add('hidden');
      listEl.innerHTML = '';
      threads.forEach(t => listEl.appendChild(chatRow(t)));
      listEl.classList.remove('hidden');
    }

    await loadInbox();

    // Live-state hookup: re-pull the inbox whenever any of the user's deals

    if (T.Live && T.Live.onChange) T.Live.onChange(loadInbox);
    if (T.Live && T.Live.onEvent)  T.Live.onEvent(ev => {

      if (ev) loadInbox();
    });

    setInterval(() => { if (!document.hidden) loadInbox(); }, 30000);
    return;
  }

  document.getElementById('chat-page').style.display = '';
  document.getElementById('chat-inbox-mode').classList.add('hidden');

  const loadingBox   = $('chat-loading');
  const loadingTxt   = $('chat-loading-text');
  const blockedBox   = $('chat-blocked');
  const messagesBox  = $('chat-messages');
  const composerBox  = $('chat-composer');
  const inputEl      = $('chat-composer-input');
  const sendBtn      = $('btn-chat-send');
  const attachBtn    = $('btn-chat-attach');
  const fileInput    = $('chat-file-input');
  const attachPrev   = $('chat-attach-preview');
  const attachThumb  = $('chat-attach-thumb');
  const attachName   = $('chat-attach-name');
  const attachClear  = $('chat-attach-clear');
  const btnReset     = $('btn-chat-reset');
  const peerCountEl  = $('chat-peer-count');
  const titleEl      = $('chat-title-text');
  const btnInfo      = $('btn-chat-info');
  const btnSettings  = $('btn-chat-settings');
  const settingsBox  = $('chat-settings-panel');
  const btnSettClose = $('btn-chat-settings-close');
  const replyBar     = $('chat-reply-bar');
  const replyText    = $('chat-reply-text');
  const replyCancel  = $('chat-reply-cancel');

  if (!T.requireSecureContext()) {
    if (loadingBox) loadingBox.classList.add('hidden');
    if (blockedBox) blockedBox.classList.remove('hidden');
    return;
  }

  if (!user.username) {
    if (loadingBox) loadingBox.classList.add('hidden');
    if (blockedBox) {
      blockedBox.classList.remove('hidden');
      const h3 = blockedBox.querySelector('h3');
      const p  = blockedBox.querySelector('p');
      const a  = blockedBox.querySelector('a');
      if (h3) h3.textContent = 'Set a username first';
      if (p)  p.textContent = 'Pick a username on the profile page so people can identify you in chat.';
      if (a) { a.href = 'profile.html'; a.textContent = 'Open profile'; }
    }
    return;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !inputEl.matches(':focus')) {
      if (settingsBox && settingsBox.classList.contains('open')) {
        settingsBox.classList.remove('open');
        return;
      }
      location.href = 'chat.html';
    }
  });

  const POLL_INTERVAL_MS = 4000;
  const MAX_IMAGE_SIDE = 1280;
  const MAX_IMAGE_QUALITY = 0.82;

  const chatState = {
    keyPair:      null,
    fingerprint:  null,
    username:     null,
    peers:        new Map(),
    selfId:       null,
    lastMsgId:    0,
    seenGroups:   new Set(),
    pendingImage: null,
    pollHandle:   null,
    replyTo:      null,
    historyLoaded:false,
    msgMap:       new Map(),
    joined:       false,
    dealStatus:   null,
    counterpartyName: null,
  };

  const DB_NAME = 'gm-chat', DB_STORE = 'keys';
  function openDB() {
    return new Promise((res, rej) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => res(req.result);
      req.onerror   = () => rej(req.error);
    });
  }
  async function dbGet(key) {
    const db = await openDB();
    return new Promise((res, rej) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const r  = tx.objectStore(DB_STORE).get(key);
      r.onsuccess = () => res(r.result);
      r.onerror   = () => rej(r.error);
    });
  }
  async function dbSet(key, val) {
    const db = await openDB();
    return new Promise((res, rej) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(val, key);
      tx.oncomplete = () => res(true);
      tx.onerror    = () => rej(tx.error);
    });
  }
  async function dbClear() {
    const db = await openDB();
    return new Promise((res, rej) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).clear();
      tx.oncomplete = () => res(true);
      tx.onerror    = () => rej(tx.error);
    });
  }

  function bufToB64(buf) {
    const b = new Uint8Array(buf); let s = '';
    for (let i = 0; i < b.byteLength; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  }
  function b64ToBuf(b64) {
    const s = atob(b64); const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b.buffer;
  }
  function bufToHex(buf) {
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,'0')).join('');
  }
  function strToBuf(s) { return new TextEncoder().encode(s); }
  function bufToStr(b) { return new TextDecoder().decode(b); }
  function rndId(len = 16) {
    const b = new Uint8Array(len); crypto.getRandomValues(b);
    return Array.from(b).map(x => x.toString(16).padStart(2,'0')).join('');
  }

  async function generateKeyPair() {
    const enc = await crypto.subtle.generateKey(
      { name:'RSA-OAEP', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256' },
      true, ['encrypt','decrypt']);
    const sig = await crypto.subtle.generateKey(
      { name:'RSA-PSS', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256' },
      true, ['sign','verify']);
    return { encrypt: enc, sign: sig };
  }
  async function exportPubB64(key) { return bufToB64(await crypto.subtle.exportKey('spki', key)); }
  async function importEncPub(b64) {
    return crypto.subtle.importKey('spki', b64ToBuf(b64), { name:'RSA-OAEP', hash:'SHA-256' }, false, ['encrypt']);
  }
  async function importSignPub(b64) {
    return crypto.subtle.importKey('spki', b64ToBuf(b64), { name:'RSA-PSS', hash:'SHA-256' }, false, ['verify']);
  }
  async function fingerprintFromB64(b64) {
    return bufToHex(await crypto.subtle.digest('SHA-256', strToBuf(b64)));
  }
  async function aesEncrypt(keyRaw, buf) {
    const k = await crypto.subtle.importKey('raw', keyRaw, 'AES-GCM', false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name:'AES-GCM', iv }, k, buf);
    return { iv: bufToB64(iv), payload: bufToB64(ct) };
  }
  async function aesDecrypt(keyRaw, ivB64, payloadB64) {
    const k = await crypto.subtle.importKey('raw', keyRaw, 'AES-GCM', false, ['decrypt']);
    return crypto.subtle.decrypt({ name:'AES-GCM', iv:b64ToBuf(ivB64) }, k, b64ToBuf(payloadB64));
  }
  async function wrapAesKey(aesRaw, pubKey) {
    return bufToB64(await crypto.subtle.encrypt({ name:'RSA-OAEP' }, pubKey, aesRaw));
  }
  async function unwrapAesKey(wrappedB64, privKey) {
    return crypto.subtle.decrypt({ name:'RSA-OAEP' }, privKey, b64ToBuf(wrappedB64));
  }
  async function signPlaintext(privKey, buf) {
    return bufToB64(await crypto.subtle.sign({ name:'RSA-PSS', saltLength:32 }, privKey, buf));
  }
  async function verifyPlaintext(pubKey, sigB64, buf) {
    return crypto.subtle.verify({ name:'RSA-PSS', saltLength:32 }, pubKey, b64ToBuf(sigB64), buf);
  }

  async function api(action, body = {}) {
    return T.apiCall(T.API.room, { action, token: T.getToken(), deal: dealPublicId, ...body });
  }

  async function registerKey() {
    const pubB64  = await exportPubB64(chatState.keyPair.encrypt.publicKey);
    const signB64 = await exportPubB64(chatState.keyPair.sign.publicKey);
    const fpr     = await fingerprintFromB64(pubB64);
    chatState.fingerprint = fpr;

    const data = await T.apiCall(T.API.room, {
      action: 'register_key', token: T.getToken(),
      public_key: pubB64, signing_key: signB64, fingerprint: fpr,
    });
    if (!data.success) throw new Error(data.error || 'Key registration failed.');
    chatState.username = data.username || (window.__gmUser && window.__gmUser.username) || null;
    return data;
  }

  async function loadPeers() {
    const data = await api('peers');
    if (!data.success) {

      if (data.error) systemLine(data.error);
      throw new Error(data.error || 'Could not load peers.');
    }
    chatState.selfId = data.self_id;
    chatState.dealStatus = data.deal_status || null;
    chatState.peers.clear();
    for (const p of (data.peers || [])) {
      try {
        const pubKey  = await importEncPub(p.public_key);
        const signKey = await importSignPub(p.signing_key);
        chatState.peers.set(Number(p.user_id), {
          username:   p.username || p.nickname,
          avatar:     p.avatar || null,
          verified:   !!p.verified,
          pubKey, signKey,
          fingerprint: p.fingerprint,
          rawPub: p.public_key,
        });

        if (Number(p.user_id) !== Number(chatState.selfId)) {
          chatState.counterpartyName = p.username || p.nickname || null;
        }
      } catch (e) { console.warn('Bad peer key', e); }
    }
    updateTopbar();
  }

  function updateTopbar() {
    if (titleEl) {
      titleEl.textContent = chatState.counterpartyName
        ? '@' + chatState.counterpartyName
        : 'Deal Chat';
    }
    if (peerCountEl) {

      peerCountEl.textContent = chatState.dealStatus
        ? 'deal: ' + chatState.dealStatus
        : 'private · 1-on-1';
    }
  }

  async function sendMessage({ kind, plaintextBuf, displayPlaintextBuf, replyContext }) {
    await loadPeers();
    if (chatState.peers.size === 0) { systemLine('Counterparty has not set up keys yet.'); return; }

    const aesRaw = crypto.getRandomValues(new Uint8Array(32));
    const { iv, payload } = await aesEncrypt(aesRaw.buffer, plaintextBuf);
    const signature = await signPlaintext(chatState.keyPair.sign.privateKey, plaintextBuf);
    const msgGroup  = rndId(16);
    const envelope  = [];

    for (const [uid, peer] of chatState.peers) {
      const wrappedKey = await wrapAesKey(aesRaw.buffer, peer.pubKey);
      const ciphertext = JSON.stringify({ v:1, kind, iv, payload, ek:wrappedKey, reply: replyContext || null });
      envelope.push({ recipient_id: uid, ciphertext, signature });
    }

    const res = await api('send', { kind, msg_group: msgGroup, envelope });
    if (!res.success) { systemLine(`Send failed: ${res.error || 'unknown'}`); return; }
    chatState.seenGroups.add(msgGroup);

    if (T.Sound && T.Sound.play) T.Sound.play('sent');

    const me = (window.__gmUser || {});
    renderBubble({
      mine: true,
      sender: chatState.username || me.username || '—',
      avatar: me.avatar || null,
      verified: !!me.verified,
      fingerprint: chatState.fingerprint, verifiedSig: true,
      kind, content: displayPlaintextBuf,
      created_at: new Date().toISOString(),
      msg_group: msgGroup, reply: replyContext || null,
    });
  }

  async function decryptAndRender(m) {
    chatState.lastMsgId = Math.max(chatState.lastMsgId, Number(m.id));
    if (chatState.seenGroups.has(m.msg_group)) return;
    if (Number(m.sender_id) === chatState.selfId) { chatState.seenGroups.add(m.msg_group); return; }

    let plaintextBuf, reply = null;
    try {
      const c = JSON.parse(m.ciphertext);
      const aesRaw = await unwrapAesKey(c.ek, chatState.keyPair.encrypt.privateKey);
      plaintextBuf = await aesDecrypt(aesRaw, c.iv, c.payload);
      reply = c.reply || null;
    } catch (e) { console.warn('Decrypt fail', e); return; }

    let verifiedSig = false;
    const peer = chatState.peers.get(Number(m.sender_id));
    if (peer) {
      try { verifiedSig = await verifyPlaintext(peer.signKey, m.signature, plaintextBuf); } catch {}
      if (peer.fingerprint !== m.sender_fpr) verifiedSig = false;
    }

    renderBubble({
      mine: false,
      sender: peer ? peer.username : m.sender_nickname,
      avatar: peer ? peer.avatar : null,
      verified: peer ? peer.verified : false,
      fingerprint: m.sender_fpr,
      verifiedSig,
      kind: m.kind, content: plaintextBuf,
      created_at: m.created_at, msg_group: m.msg_group, reply,
    });
  }

  async function loadHistory() {
    const data = await api('history');
    if (!data.success) return;
    chatState.selfId = data.self_id;
    if (data.messages && data.messages.length > 0) {
      systemLine('— Earlier messages —');
      for (const m of data.messages) {
        chatState.lastMsgId = Math.max(chatState.lastMsgId, Number(m.id));
        await decryptAndRender(m);
      }
      maybeMarkRead();
    } else {
      systemLine("Encrypted chat for this deal. Say hi 👋");
    }
  }

  async function poll() {
    const data = await api('poll', { since: chatState.lastMsgId });
    if (!data.success) return;
    chatState.selfId = data.self_id;
    let any = false;
    for (const m of (data.messages || [])) { await decryptAndRender(m); any = true; }
    if (any) {
      maybeMarkRead();

      if (!document.hidden && T.Sound && T.Sound.play) T.Sound.play('received');
    }
  }

  let markReadTimer = null;
  function maybeMarkRead() {
    if (markReadTimer) clearTimeout(markReadTimer);
    markReadTimer = setTimeout(async () => {
      if (chatState.lastMsgId > 0) {
        try { await api('mark_read', { last_seen_id: chatState.lastMsgId }); } catch (_) {}
      }
    }, 600);
  }

  function fmtTime(s) {

    try {
      let str = String(s == null ? '' : s);
      if (!str) return '';

      const hasT  = str.includes('T');
      const hasTz = /(Z|[+\-]\d{2}:?\d{2})$/.test(str);
      if (!hasT)  str = str.replace(' ', 'T');
      if (!hasTz) str += 'Z';
      const d = new Date(str);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch { return ''; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  function goldTickHTML() {
    return `<svg class="chat-gold-tick" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
      <path fill="#f5b400" d="M12 1.5l2.39 2.7 3.59-.42.83 3.52 3.19 1.7-1.39 3.34 1.39 3.34-3.19 1.7-.83 3.52-3.59-.42L12 22.5l-2.39-2.7-3.59.42-.83-3.52L2 14.99l1.39-3.34L2 8.31l3.19-1.7.83-3.52 3.59.42L12 1.5z"/>
      <path fill="#0d0d14" d="M10.6 15.1L17 8.7l-1.4-1.4-5 5-2-2L7.2 11.7z"/>
    </svg>`;
  }
  function avatarHTML(username, avatar) {
    if (avatar) return `<img class="chat-avatar-img" src="${esc(avatar)}" alt="" />`;
    const initial = (username || '?')[0].toUpperCase();
    let h = 0;
    for (const c of (username || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const hue = h % 360;
    const bg = `hsl(${hue}, 55%, 35%)`;
    return `<span class="chat-avatar-fallback" style="background:${bg}">${esc(initial)}</span>`;
  }

  function renderBubble({ mine, sender, avatar, verified, fingerprint, verifiedSig, kind, content, created_at, msg_group, reply }) {
    const row = document.createElement('div');
    row.className = 'chat-bubble-row' + (mine ? ' mine' : '');
    if (msg_group) row.dataset.group = msg_group;

    const av = document.createElement('div');
    av.className = 'chat-avatar';
    av.innerHTML = avatarHTML(sender, avatar);
    row.appendChild(av);

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';

    if (!mine) {
      const s = document.createElement('div');
      s.className = 'chat-bubble-sender';
      s.innerHTML = `<span class="cb-name">@${esc(sender || '')}</span>${verified ? goldTickHTML() : ''}`;
      bubble.appendChild(s);
    }

    if (reply && reply.sender && reply.text) {
      const rq = document.createElement('div');
      rq.className = 'chat-reply-quote';
      rq.innerHTML = `<span class="rq-sender">@${esc(reply.sender)}</span><span class="rq-text">${esc(reply.text.slice(0,80))}${reply.text.length > 80 ? '...' : ''}</span>`;
      if (reply.msgGroup) {
        rq.style.cursor = 'pointer';
        rq.addEventListener('click', () => {
          const target = messagesBox.querySelector(`[data-group="${reply.msgGroup}"]`);
          if (target) {
            target.scrollIntoView({ behavior:'smooth', block:'center' });
            target.classList.add('flash');
            setTimeout(() => target.classList.remove('flash'), 1000);
          }
        });
      }
      bubble.appendChild(rq);
    }

    if (kind === 'image') {
      const url = URL.createObjectURL(new Blob([content], { type:'image/jpeg' }));
      const img = document.createElement('img');
      img.className = 'chat-img'; img.src = url;
      img.addEventListener('click', () => window.open(url,'_blank'));
      bubble.appendChild(img);
    } else {
      const txt = document.createElement('div');
      txt.className = 'chat-bubble-text';
      txt.innerHTML = esc(bufToStr(content)).replace(/\n/g,'<br>');
      bubble.appendChild(txt);
    }

    const meta = document.createElement('div');
    meta.className = 'chat-bubble-meta';
    const tick = verifiedSig
      ? '<span class="verified" title="Signature verified">✓</span>'
      : (mine ? '' : '<span class="unverified" title="Unverified signature">!</span>');
    meta.innerHTML = `${tick}<span class="bubble-time">${fmtTime(created_at)}</span>`;

    if (kind === 'text' && content) {
      const replyBtn = document.createElement('button');
      replyBtn.className = 'bubble-reply-btn';
      replyBtn.title = 'Reply';
      replyBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>';
      replyBtn.addEventListener('click', () => {
        const textContent = bufToStr(content);
        chatState.replyTo = {
          sender: mine ? (chatState.username || '') : sender,
          text: textContent,
          msgGroup: msg_group
        };
        replyText.textContent = `@${chatState.replyTo.sender}: ${textContent.slice(0,60)}${textContent.length>60?'...':''}`;
        replyBar.style.display = 'flex';
        inputEl.focus();
      });
      meta.appendChild(replyBtn);
    }

    bubble.appendChild(meta);
    row.appendChild(bubble);
    messagesBox.appendChild(row);
    messagesBox.scrollTop = messagesBox.scrollHeight;

    if (msg_group) chatState.msgMap.set(msg_group, row);
  }

  function systemLine(text) {
    const line = document.createElement('div');
    line.className = 'chat-system-line';
    line.textContent = text;
    messagesBox.appendChild(line);
    messagesBox.scrollTop = messagesBox.scrollHeight;
  }

  async function compressImage(file) {
    const img = await new Promise((res,rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = rej;
      i.src = URL.createObjectURL(file);
    });
    let { width, height } = img;
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
      const s = MAX_IMAGE_SIDE / Math.max(width, height);
      width = Math.round(width * s); height = Math.round(height * s);
    }
    const cv = document.createElement('canvas');
    cv.width = width; cv.height = height;
    cv.getContext('2d').drawImage(img, 0, 0, width, height);
    const blob = await new Promise(r => cv.toBlob(r,'image/jpeg',MAX_IMAGE_QUALITY));
    if (!blob) throw new Error('Image encoding failed.');
    return await blob.arrayBuffer();
  }

  function autosize() {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + 'px';
  }
  inputEl.addEventListener('input', autosize);
  inputEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendBtn.click(); }
    if (e.key === 'Escape') cancelReply();
  });

  if (attachBtn) attachBtn.addEventListener('click', () => fileInput.click());
  if (fileInput) fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0]; fileInput.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) { systemLine('Only images can be attached.'); return; }
    try {
      const buf = await compressImage(f);
      chatState.pendingImage = buf;
      attachThumb.src = URL.createObjectURL(new Blob([buf],{type:'image/jpeg'}));
      attachName.textContent = `${f.name} (${(buf.byteLength/1024).toFixed(0)} KB)`;
      attachPrev.style.display = 'flex';
    } catch { systemLine('Could not process image.'); }
  });

  if (attachClear) attachClear.addEventListener('click', () => {
    chatState.pendingImage = null; attachPrev.style.display = 'none';
  });

  function cancelReply() {
    chatState.replyTo = null;
    if (replyBar) replyBar.style.display = 'none';
  }
  if (replyCancel) replyCancel.addEventListener('click', cancelReply);

  sendBtn.addEventListener('click', async () => {
    const text  = inputEl.value.trim();
    const image = chatState.pendingImage;
    if (!text && !image) return;
    sendBtn.disabled = true;
    const replyContext = chatState.replyTo ? { ...chatState.replyTo } : null;
    cancelReply();

    try {
      if (image) {
        await sendMessage({ kind:'image', plaintextBuf:image, displayPlaintextBuf:image, replyContext });
        chatState.pendingImage = null; attachPrev.style.display = 'none';
      }
      if (text) {
        const buf = strToBuf(text);
        await sendMessage({ kind:'text', plaintextBuf:buf, displayPlaintextBuf:buf, replyContext });
      }
      inputEl.value = ''; autosize();
    } catch (e) { systemLine('Send failed: ' + (e.message || e)); }
    finally { sendBtn.disabled = false; }
  });

  if (btnSettings && settingsBox) {
    btnSettings.addEventListener('click', () => settingsBox.classList.toggle('open'));
    if (btnSettClose) btnSettClose.addEventListener('click', () => settingsBox.classList.remove('open'));

    const soundToggle = $('chat-setting-sound');
    if (soundToggle) {

      soundToggle.checked = !(T.Sound && T.Sound.isMuted && T.Sound.isMuted());
      soundToggle.addEventListener('change', () => {
        if (T.Sound && T.Sound.setMuted) T.Sound.setMuted(!soundToggle.checked);
      });
    }
    const compactToggle = $('chat-setting-compact');
    if (compactToggle) {
      const isCompact = localStorage.getItem('gm_chat_compact') === '1';
      compactToggle.checked = isCompact;
      if (isCompact) messagesBox.classList.add('compact');
      compactToggle.addEventListener('change', () => {
        const on = compactToggle.checked;
        localStorage.setItem('gm_chat_compact', on ? '1' : '0');
        messagesBox.classList.toggle('compact', on);
      });
    }
  }

  function showLoading(text) {
    if (loadingTxt) loadingTxt.textContent = text;
    if (loadingBox) loadingBox.classList.remove('hidden');
    messagesBox.style.display = 'none';
    composerBox.style.display = 'none';
  }
  function hideLoading() {
    if (loadingBox) loadingBox.classList.add('hidden');
    messagesBox.style.display = 'flex';
    composerBox.style.display = 'flex';
  }

  async function existingKeyOnDevice() {
    const enc = await dbGet('enc'), sig = await dbGet('sig');
    if (enc && sig) return { enc, sig };
    return null;
  }
  async function ensureKeyPair() {
    const found = await existingKeyOnDevice();
    if (found) {
      chatState.keyPair = { encrypt: found.enc, sign: found.sig };
      return;
    }
    const kp = await generateKeyPair();
    chatState.keyPair = kp;
    await dbSet('enc', kp.encrypt);
    await dbSet('sig', kp.sign);
  }

  async function joinAndShow() {
    showLoading('Setting up encryption…');
    try {
      await ensureKeyPair();
      showLoading('Opening encrypted chat…');
      await registerKey();

      try {
        await loadPeers();
      } catch (peerErr) {

        hideLoading();
        messagesBox.innerHTML = '';
        systemLine(peerErr.message || 'Chat unavailable for this deal.');
        composerBox.style.display = 'none';
        return;
      }
      hideLoading();
      messagesBox.innerHTML = '';

      const me = window.__gmUser || {};
      const meName = me.username || chatState.username || 'you';
      systemLine(`End-to-end encrypted · @${meName} ↔ @${chatState.counterpartyName || 'counterparty'} · Messages auto-delete after 48h`);

      chatState.lastMsgId = 0;

      if (!chatState.historyLoaded) {
        await loadHistory();
        chatState.historyLoaded = true;
      } else {
        await poll();
      }

      if (chatState.pollHandle) clearInterval(chatState.pollHandle);
      chatState.pollHandle = setInterval(async () => {
        if (document.hidden) return;
        try { await loadPeers(); await poll(); } catch {}
      }, POLL_INTERVAL_MS);

      chatState.joined = true;
      setTimeout(() => inputEl.focus(), 200);

      if (btnReset) btnReset.style.display = '';
    } catch (e) {
      console.warn('Chat setup failed:', e);
      hideLoading();
      messagesBox.innerHTML = '';
      systemLine('Could not open chat: ' + (e.message || e));
    }
  }

  if (btnReset) {
    btnReset.addEventListener('click', async () => {
      const okReset = await T.Modal.confirm({ title: 'Reset chat keys?', body: 'Existing messages will be removed from the server and you will get a fresh fingerprint.', ok: 'Reset', cancel: 'Keep' });
      if (!okReset) return;
      try { await T.apiCall(T.API.room, { action:'reset_key', token: T.getToken() }); await dbClear(); } catch {}
      Object.assign(chatState, {
        keyPair:null, fingerprint:null,
        lastMsgId:0, historyLoaded:false, replyTo:null, joined:false,
      });
      chatState.seenGroups.clear(); chatState.msgMap.clear();
      btnReset.style.display = 'none';
      if (replyBar) replyBar.style.display = 'none';
      await joinAndShow();
    });
  }

  if (btnInfo) {
    btnInfo.addEventListener('click', () => {
      const fpr = chatState.fingerprint || '(no key yet)';
      const me  = window.__gmUser || {};
      T.Modal.alert({
        title: 'Deal Chat Info',
        body:
          `Deal: ${dealPublicId}\n` +
          `You: @${me.username || '—'}${me.verified ? ' ✓' : ''}\n` +
          `With: @${chatState.counterpartyName || '—'}\n` +
          `Status: ${chatState.dealStatus || '—'}\n` +
          `Your fingerprint: ${fpr}\n\n` +
          'Messages are end-to-end encrypted (RSA-OAEP + AES-GCM). The server never sees plaintext. Messages auto-delete after 48h.',
        ok: 'Got it',
      });
    });
  }

  if (T.Live && T.Live.onChange) {
    T.Live.onChange(detail => {
      if (!detail || !detail.deals) return;
      const d = detail.deals.find(x => x.public_id === dealPublicId);
      if (!d) return;
      const wasOpen = ['accepted','funded','delivered','completed','disputed','resolved'].indexOf(d.status) !== -1;
      chatState.dealStatus = d.status;
      updateTopbar();
      if (!wasOpen && composerBox) {
        composerBox.style.display = 'none';
        systemLine('Deal status changed to "' + d.status + '" — chat closed.');
      }
    });
  }

  window.addEventListener('beforeunload', () => {
    if (chatState.pollHandle) clearInterval(chatState.pollHandle);
  });

  await joinAndShow();
})();

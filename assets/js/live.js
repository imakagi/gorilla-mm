'use strict';

window.GM = window.GM || {};

(function (T) {

  var POLL_MS_VISIBLE = 3000;

  var POLL_MS_HIDDEN  = 30000;

  var pollHandle    = null;
  var lastStateHash = null;
  var lastEventId   = 0;
  var lastDeals     = [];
  var started       = false;
  var inFlight      = false;
  var eventsAlreadySeen = new Set();

  var baselineEstablished = false;

  function dispatch(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail: detail || null }));
    } catch (_) {
      // Ancient browser fallback — should never trigger in our target set
      var ev = document.createEvent('Event');
      ev.initEvent(name, true, true);
      ev.detail = detail || null;
      window.dispatchEvent(ev);
    }
  }

  function diffDeals(prev, curr) {

    var prevMap = {};
    for (var i = 0; i < (prev || []).length; i++) prevMap[prev[i].public_id] = prev[i];
    var changes = [];
    for (var j = 0; j < curr.length; j++) {
      var c = curr[j];
      var p = prevMap[c.public_id];
      if (!p) {
        changes.push({ public_id: c.public_id, before: null, after: c });
      } else if (p.status !== c.status || !!p.tx_verified !== !!c.tx_verified) {
        changes.push({ public_id: c.public_id, before: p, after: c });
      }
    }
    return changes;
  }

  async function pollOnce() {
    if (inFlight) return;
    if (!T.getToken || !T.getToken()) return;
    inFlight = true;
    try {
      var res = await T.apiCall(T.API.deals, {
        action: 'live_state',
        token: T.getToken(),
        since_event_id: lastEventId,
      });
      if (!res || !res.success) return;

      var newHash = res.state_hash;
      var deals = res.deals || [];
      var newEvents = res.new_events || [];

      if (typeof res.max_event_id === 'number' && res.max_event_id > lastEventId) {
        lastEventId = res.max_event_id;
      }

      if (!baselineEstablished) {
        baselineEstablished = true;
        lastStateHash = newHash;
        lastDeals = deals;

        for (var i = 0; i < newEvents.length; i++) eventsAlreadySeen.add(newEvents[i].id);
        return;
      }

      var changed = (newHash !== lastStateHash);
      var changes = changed ? diffDeals(lastDeals, deals) : [];

      for (var k = 0; k < newEvents.length; k++) {
        var ev = newEvents[k];
        if (eventsAlreadySeen.has(ev.id)) continue;
        eventsAlreadySeen.add(ev.id);
        dispatch('gm:event', ev);
        _maybeReactToEvent(ev, deals);
      }

      if (changed || newEvents.length > 0) {
        dispatch('gm:deals-changed', { deals: deals, changes: changes });
      }

      lastStateHash = newHash;
      lastDeals = deals;
    } catch (e) {

    } finally {
      inFlight = false;
    }
  }

  function _shortDealId(dealPublic) {
    if (!dealPublic) return '';
    return String(dealPublic).length > 14
      ? String(dealPublic).slice(0, 8) + '…' + String(dealPublic).slice(-4)
      : String(dealPublic);
  }
  function _notify(kind, title, msg) {
    if (T.Notify && T.Notify.show) {
      T.Notify.show({ kind: kind, title: title, message: msg });
    } else if (T.toast) {

      T.toast(msg, kind === 'ok' ? 'ok' : (kind === 'err' ? 'err' : ''));
    }
  }

  function _maybeReactToEvent(ev, deals) {
    if (!ev || !ev.event_kind) return;

    if (ev.event_kind === 'chat_unlocked') {
      _showChatUnlockedFor(ev.deal_public);
      return;
    }

    var dealRef = _shortDealId(ev.deal_public);

    if (ev.event_kind === 'tx_verified') {
      _notify('ok', 'Payment verified', 'On-chain confirmation received for ' + dealRef);
    } else if (ev.event_kind === 'completed') {
      _notify('ok', 'Deal completed', dealRef + ' is sealed and settled.');
    } else if (ev.event_kind === 'disputed') {
      _notify('err', 'Dispute opened', 'A dispute was filed on ' + dealRef);
    } else if (ev.event_kind === 'cancelled') {
      _notify('warn', 'Deal cancelled', dealRef + ' was cancelled.');
    } else if (ev.event_kind === 'funded') {
      _notify('info', 'Payment reported', 'Buyer reported a tx hash for ' + dealRef);
      if (T.Sound) T.Sound.play('received');
    } else if (ev.event_kind === 'delivered') {
      _notify('info', 'Marked delivered', 'Seller marked ' + dealRef + ' delivered.');
      if (T.Sound) T.Sound.play('received');
    } else if (ev.event_kind === 'signed') {
      _notify('info', 'Counterparty signed', 'They signed the terms on ' + dealRef);
    } else if (ev.event_kind === 'created') {
      _notify('info', 'New deal proposed', 'A new deal proposal awaits your review.');
    }
  }

  async function _showChatUnlockedFor(dealPublicId) {
    if (!dealPublicId) return;
    if (T.Notify && T.Notify.show) {
      T.Notify.show({
        kind: 'ok',
        title: 'Chat unlocked',
        message: 'Open the deal to message the counterparty.',

        sound: false,
      });
    }

    try {
      var res = await T.apiCall(T.API.deals, {
        action: 'get', token: T.getToken(), public_id: dealPublicId,
      });
      if (!res || !res.success) return;
      var d = res.deal;

      var me = T.user || window.__gmUser || {};

      var iAmBuyer = (d.i_am === 'buyer');
      var meCard   = iAmBuyer ? d.buyer  : d.seller;
      var themCard = iAmBuyer ? d.seller : d.buyer;

      if (!meCard.avatar && me.avatar) meCard.avatar = me.avatar;
      if (!meCard.username && me.username) meCard.username = me.username;

      showAcceptanceCircle({
        me: meCard, them: themCard, dealPublicId: dealPublicId,
      });
    } catch (_) {}
  }

  function _avatarMarkup(card, sizePx) {
    var size = sizePx || 88;
    if (card && card.avatar) {
      return '<img src="' + _attr(card.avatar) + '" alt="" '
           + 'style="width:' + size + 'px;height:' + size + 'px;border-radius:50%;'
           + 'object-fit:cover;display:block;">';
    }
    var name = (card && card.username) || '?';
    var initial = name.charAt(0).toUpperCase();
    var hue = 0;
    for (var i = 0; i < name.length; i++) hue = (hue * 31 + name.charCodeAt(i)) >>> 0;
    hue = hue % 360;
    return '<span style="width:' + size + 'px;height:' + size + 'px;border-radius:50%;'
         + 'display:flex;align-items:center;justify-content:center;'
         + 'background:linear-gradient(135deg, hsl(' + hue + ',55%,38%), hsl(' + ((hue+30)%360) + ',60%,48%));'
         + 'color:#fff;font-weight:700;font-size:' + Math.round(size * 0.42) + 'px;">'
         + _esc(initial) + '</span>';
  }

  function _esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];
    });
  }
  function _attr(s) { return _esc(s); }

  function showAcceptanceCircle(opts) {
    opts = opts || {};
    var me   = opts.me   || {};
    var them = opts.them || {};
    var dealPublicId = opts.dealPublicId || '';

    if (document.getElementById('gm-accept-overlay')) return;

    var overlay = document.createElement('div');
    overlay.id = 'gm-accept-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Deal commenced');
    overlay.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:99999',
      'display:flex', 'align-items:center', 'justify-content:center',
      'background:rgba(0,0,0,0.78)',
      'backdrop-filter:blur(8px)',
      '-webkit-backdrop-filter:blur(8px)',
      'opacity:0', 'transition:opacity 320ms ease',
      'padding:24px',
    ].join(';') + ';';

    var card = document.createElement('div');
    card.style.cssText = [
      'background:var(--card, #1C1C20)',
      'border:1px solid var(--line, rgba(255,255,255,0.08))',
      'border-radius:24px',
      'padding:36px 28px 30px',
      'max-width:420px', 'width:100%',
      'display:flex', 'flex-direction:column', 'align-items:center', 'gap:18px',
      'box-shadow:0 20px 60px rgba(0,0,0,0.5)',
      'transform:scale(0.94)', 'transition:transform 380ms cubic-bezier(0.2, 0.8, 0.2, 1.05)',
    ].join(';') + ';';

    var circleSize = 230;
    var avatarSize = 86;
    var ringHTML =
      '<div style="position:relative;width:' + circleSize + 'px;height:' + circleSize + 'px;flex-shrink:0">' +

        '<svg width="' + circleSize + '" height="' + circleSize + '" viewBox="0 0 ' + circleSize + ' ' + circleSize + '" ' +
            'style="position:absolute;inset:0;animation:gmAcceptPulse 2.4s ease-in-out infinite;">' +
          '<circle cx="' + (circleSize/2) + '" cy="' + (circleSize/2) + '" r="' + (circleSize/2 - 4) + '" ' +
                  'fill="none" stroke="var(--blue, #3B9EFF)" stroke-width="2" opacity="0.55"></circle>' +
        '</svg>' +

        '<svg width="' + circleSize + '" height="' + circleSize + '" viewBox="0 0 ' + circleSize + ' ' + circleSize + '" ' +
            'style="position:absolute;inset:0;">' +
          '<circle cx="' + (circleSize/2) + '" cy="' + (circleSize/2) + '" r="' + (circleSize/2 - 14) + '" ' +
                  'fill="none" stroke="var(--blue, #3B9EFF)" stroke-width="3" stroke-dasharray="6 4" opacity="0.7"></circle>' +
        '</svg>' +

        '<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:10px;">' +
          '<div style="display:flex;flex-direction:column;align-items:center;gap:6px;">' +
            _avatarMarkup(me, avatarSize) +
            '<div style="font-size:13px;font-weight:600;color:var(--ink, #fff);max-width:80px;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">@' + _esc(me.username || 'you') + '</div>' +
          '</div>' +
          '<div style="color:var(--blue, #3B9EFF);">' +
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>' +
          '</div>' +
          '<div style="display:flex;flex-direction:column;align-items:center;gap:6px;">' +
            _avatarMarkup(them, avatarSize) +
            '<div style="font-size:13px;font-weight:600;color:var(--ink, #fff);max-width:80px;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">@' + _esc(them.username || 'them') + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var headlineHTML =
      '<div style="font-size:22px;font-weight:700;color:var(--ink, #fff);text-align:center;letter-spacing:-0.01em;">' +
        'The deal has commenced' +
      '</div>';

    var bodyHTML =
      '<div style="font-size:14px;color:var(--ink-3, #8E8E97);text-align:center;line-height:1.55;max-width:340px;">' +
        'Ensure you follow our rules and the rules of <b style="color:var(--ink-2, #D4D4DA)">Gorilla MM</b> ' +
        'to securely settle this deal.' +
      '</div>';

    var dealHintHTML = dealPublicId ? (
      '<div style="font-size:11px;color:var(--ink-4, #5E5E68);font-family:ui-monospace, SFMono-Regular, Menlo, monospace;letter-spacing:0.02em;">' +
        _esc(dealPublicId) +
      '</div>'
    ) : '';

    // so we never collide with the rest of the app's CSS. Removed when the

    var styleEl = document.createElement('style');
    styleEl.id = 'gm-accept-overlay-style';
    styleEl.textContent =
      '@keyframes gmAcceptPulse {' +
        '0%   { transform: scale(0.94); opacity: 0.45; }' +
        '50%  { transform: scale(1.04); opacity: 0.85; }' +
        '100% { transform: scale(0.94); opacity: 0.45; }' +
      '}';
    document.head.appendChild(styleEl);

    card.innerHTML = ringHTML + headlineHTML + bodyHTML + dealHintHTML;
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    if (T.Sound && typeof T.Sound.play === 'function') T.Sound.play('commence');

    requestAnimationFrame(function () {
      overlay.style.opacity = '1';
      card.style.transform = 'scale(1)';
    });

    setTimeout(function () {
      overlay.style.opacity = '0';
      card.style.transform = 'scale(0.96)';
      setTimeout(function () {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        if (styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
      }, 360);
    }, 6000);
  }

  function _scheduleNext(delay) {
    if (pollHandle) clearTimeout(pollHandle);
    pollHandle = setTimeout(_tick, delay);
  }

  async function _tick() {
    await pollOnce();
    if (!started) return;
    _scheduleNext(document.hidden ? POLL_MS_HIDDEN : POLL_MS_VISIBLE);
  }

  function start() {
    if (started) return;
    started = true;

    requestAnimationFrame(function () { _tick(); });
  }
  function stop() {
    started = false;
    if (pollHandle) { clearTimeout(pollHandle); pollHandle = null; }
  }
  function forceRefresh() {
    if (pollHandle) { clearTimeout(pollHandle); pollHandle = null; }
    _tick();
  }

  document.addEventListener('visibilitychange', function () {
    if (!started) return;
    if (!document.hidden) forceRefresh();
  });

  function onChange(fn) {
    if (typeof fn !== 'function') return function () {};
    var wrapped = function (e) { try { fn(e.detail); } catch (_) {} };
    window.addEventListener('gm:deals-changed', wrapped);
    return function () { window.removeEventListener('gm:deals-changed', wrapped); };
  }
  function onEvent(fn) {
    if (typeof fn !== 'function') return function () {};
    var wrapped = function (e) { try { fn(e.detail); } catch (_) {} };
    window.addEventListener('gm:event', wrapped);
    return function () { window.removeEventListener('gm:event', wrapped); };
  }

  T.Live = {
    start: start,
    stop: stop,
    forceRefresh: forceRefresh,
    onChange: onChange,
    onEvent: onEvent,
    showAcceptanceCircle: showAcceptanceCircle,
  };
})(window.GM);

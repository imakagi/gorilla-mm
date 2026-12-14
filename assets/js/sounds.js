'use strict';

window.GM = window.GM || {};

(function (T) {

  var MAX_MASTER = 0.22;
  var DEFAULT_VOLUME = 0.65;

  var MIN_GAP_MS = 80;

  var KEY_MUTED  = 'gm_sound_muted';
  var KEY_VOLUME = 'gm_sound_volume';

  var ctx = null;
  var masterGain = null;
  var lastFiredAt = {};
  var muted   = false;
  var volume  = DEFAULT_VOLUME;

  try {
    var m = localStorage.getItem(KEY_MUTED);
    if (m === '1') muted = true;
    var v = parseFloat(localStorage.getItem(KEY_VOLUME));
    if (!isNaN(v) && v >= 0 && v <= 1) volume = v;
  } catch (_) {}

  function ensureCtx() {
    if (ctx) return ctx;
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor();
      masterGain = ctx.createGain();
      masterGain.gain.value = MAX_MASTER * volume;
      masterGain.connect(ctx.destination);
    } catch (_) { ctx = null; }
    return ctx;
  }

  function unlockOnGesture() {
    if (!ctx) return;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      ctx.resume().catch(function () {});
    }
  }
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    document.addEventListener(ev, unlockOnGesture, { once: false, passive: true });
  });

  function applyMasterGain() {
    if (!masterGain || !ctx) return;
    var g = muted ? 0 : (MAX_MASTER * volume);

    masterGain.gain.setTargetAtTime(g, ctx.currentTime, 0.02);
  }

  function tone(opts) {
    if (!ensureCtx() || muted) return;
    var freq = opts.freq;
    var dur  = opts.dur || 0.12;
    var gain = (opts.gain != null) ? opts.gain : 0.5;
    var type = opts.type || 'sine';
    var attack  = opts.attack  != null ? opts.attack  : 0.005;
    var decay   = opts.decay   != null ? opts.decay   : 0.04;
    var release = opts.release != null ? opts.release : (dur - attack - 0.01);
    var when = ctx.currentTime + (opts.delay || 0);

    var osc = ctx.createOscillator();
    var g   = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;

    if (opts.slide) {
      osc.frequency.setValueAtTime(freq, when);
      osc.frequency.linearRampToValueAtTime(freq * opts.slide, when + dur);
    }

    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(gain, when + attack);
    g.gain.linearRampToValueAtTime(gain * 0.7, when + attack + decay);
    g.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(0.02, attack + decay + release));

    osc.connect(g);
    g.connect(masterGain);
    osc.start(when);
    osc.stop(when + dur + 0.05);
  }

  var CUES = {

    tap: function () {
      tone({ freq: 784, dur: 0.07, gain: 0.32, type: 'triangle',
             attack: 0.002, decay: 0.02, release: 0.05 });
    },

    success: function () {
      tone({ freq: 494, dur: 0.10, gain: 0.45, type: 'sine' });
      tone({ freq: 587, dur: 0.18, gain: 0.55, type: 'sine', delay: 0.08 });
    },

    sent: function () {
      tone({ freq: 587, dur: 0.08, gain: 0.4, type: 'sine',
             attack: 0.002, decay: 0.02, release: 0.06 });
    },

    received: function () {
      tone({ freq: 494, dur: 0.10, gain: 0.42, type: 'sine',
             attack: 0.003, decay: 0.03, release: 0.07 });
    },

    error: function () {
      tone({ freq: 466, dur: 0.10, gain: 0.40, type: 'sine' });
      tone({ freq: 392, dur: 0.18, gain: 0.45, type: 'sine', delay: 0.07 });
    },

    commence: function () {
      tone({ freq: 392, dur: 0.18, gain: 0.42, type: 'sine' });
      tone({ freq: 494, dur: 0.18, gain: 0.46, type: 'sine', delay: 0.14 });
      tone({ freq: 587, dur: 0.42, gain: 0.50, type: 'sine', delay: 0.30,
             attack: 0.01, decay: 0.06, release: 0.30, slide: 1.005 });
    },

    unlock: function () {
      tone({ freq: 392, dur: 0.09, gain: 0.4, type: 'sine' });
      tone({ freq: 587, dur: 0.16, gain: 0.45, type: 'sine', delay: 0.07 });
    },
  };

  function play(name) {
    if (muted) return;
    if (typeof CUES[name] !== 'function') return;
    var now = Date.now();
    if ((now - (lastFiredAt[name] || 0)) < MIN_GAP_MS) return;
    lastFiredAt[name] = now;
    try { CUES[name](); } catch (_) {}
  }

  function setMuted(on) {
    muted = !!on;
    try { localStorage.setItem(KEY_MUTED, muted ? '1' : '0'); } catch (_) {}
    applyMasterGain();
  }
  function isMuted() { return muted; }

  function setVolume(v) {
    v = Math.max(0, Math.min(1, +v || 0));
    volume = v;
    try { localStorage.setItem(KEY_VOLUME, String(volume)); } catch (_) {}
    applyMasterGain();
  }
  function getVolume() { return volume; }

  T.Sound = {
    play: play,
    setMuted: setMuted,
    isMuted: isMuted,
    setVolume: setVolume,
    getVolume: getVolume,
  };

  var ALIAS = {
    click:   null,
    swoosh:  null,
    pop:     null,
    ok:      'success',
    bad:     'error',
  };
  var origPlay = T.Sound.play;
  T.Sound.play = function (name) {
    if (Object.prototype.hasOwnProperty.call(ALIAS, name)) {
      var mapped = ALIAS[name];
      if (mapped == null) return;
      return origPlay(mapped);
    }
    return origPlay(name);
  };
})(window.GM);

/* Claudia Boxtimer – einfache Rundenuhr, läuft komplett lokal im Browser. */
(() => {
  'use strict';

  const VERSION = '1.8.0';

  // ------------------------------------------------------------------
  // Speicher (nur lokal auf dem Gerät)
  // ------------------------------------------------------------------
  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (_) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* privater Modus o. Ä. */ }
    },
  };

  const DEFAULT_PROFILES = [
    { id: 'p-amateur', name: 'Boxen',    mode: 'equal',   rounds: 3, round: 180, rest: 60, prep: 10, warn: 5 },
    { id: 'p-warmcool', name: 'Training mit Warm-up und Cool-down', mode: 'equal', rounds: 3, round: 180, rest: 60, prep: 10, warn: 5,
      warmup: 300, cooldown: 300 },
    { id: 'p-sparring',name: 'Sparring', mode: 'equal',   rounds: 6, round: 120, rest: 60, prep: 10, warn: 5 },
    { id: 'p-bag',     name: 'Sandsack', mode: 'pyramid', rounds: 5, round: 30, rest: 10, prep: 10, warn: 5,
      pyrStart: 10, pyrStep: 10, pyrPeak: 30, restMode: 'pyramid', restStart: 10, restStep: 10 },
    { id: 'p-tabata',  name: 'HIIT',     mode: 'equal',   rounds: 8, round: 20,  rest: 10, prep: 10, warn: 5 },
    { id: 'p-circuit', name: 'Zirkeltraining', mode: 'circuit', rounds: 3, round: 60, rest: 120, prep: 10, warn: 5,
      stations: 6, station: 60, change: 1, circuits: 3, circuitRest: 120 },
  ];
  const DEFAULT_SETTINGS = { volume: 90, wakeLock: true, endGong: true, mixAudio: true };
  const PROFILE_SCHEMA = 5;

  let profiles = store.get('bt.profiles', null);
  if (!Array.isArray(profiles) || profiles.length === 0) {
    profiles = DEFAULT_PROFILES.map(p => ({ ...p }));
  } else if (store.get('bt.schema', 1) < 2) {
    // Standardprofile auf die neue Auswahl umstellen, eigene Profile bleiben erhalten
    const removed = ['p-pro', 'p-mma', 'p-muaythai'];
    const defaultIds = DEFAULT_PROFILES.map(p => p.id);
    const custom = profiles.filter(p => !defaultIds.includes(p.id) && !removed.includes(p.id));
    profiles = [...DEFAULT_PROFILES.map(p => ({ ...p })), ...custom];
  }
  if (store.get('bt.schema', 1) < 3) {
    // Sandsack: Pyramide 10-20-30-20-10 mit Pausen 10-20-20-10
    const bag = DEFAULT_PROFILES.find(p => p.id === 'p-bag');
    profiles = profiles.map(p => (p.id === 'p-bag' ? { ...bag } : p));
  }
  if (store.get('bt.schema', 1) < 4 && !profiles.some(p => p.id === 'p-circuit')) {
    // Zirkeltraining hinter den übrigen Standardprofilen einfügen
    const circuit = { ...DEFAULT_PROFILES.find(p => p.id === 'p-circuit') };
    const lastDefault = profiles.reduce((acc, p, i) => (p.id.startsWith('p-') && DEFAULT_PROFILES.some(d => d.id === p.id) ? i : acc), -1);
    profiles.splice(lastDefault + 1, 0, circuit);
  }
  if (store.get('bt.schema', 1) < 5 && !profiles.some(p => p.id === 'p-warmcool')) {
    // „Training mit Warm-up und Cool-down“ direkt hinter „Boxen“ einfügen
    const warmcool = { ...DEFAULT_PROFILES.find(p => p.id === 'p-warmcool') };
    const boxen = profiles.findIndex(p => p.id === 'p-amateur');
    profiles.splice(boxen + 1, 0, warmcool);
  }
  store.set('bt.schema', PROFILE_SCHEMA);
  let activeId = store.get('bt.activeId', profiles[0].id);
  let settings = { ...DEFAULT_SETTINGS, ...store.get('bt.settings', {}) };

  const saveProfiles = () => store.set('bt.profiles', profiles);
  const saveActive = () => store.set('bt.activeId', activeId);
  const saveSettings = () => store.set('bt.settings', settings);

  const activeProfile = () => profiles.find(p => p.id === activeId) || profiles[0];

  // ------------------------------------------------------------------
  // Hilfsfunktionen
  // ------------------------------------------------------------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function fmt(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }
  function fmtLong(sec) {
    const m = Math.floor(sec / 60), s = sec % 60;
    if (m && s) return `${m} min ${s} s`;
    if (m) return `${m} min`;
    return `${s} s`;
  }
  const isPyramid = p => p.mode === 'pyramid';
  const isCircuit = p => p.mode === 'circuit';
  const isFree = p => p.mode === 'free';
  const isEqual = p => !isPyramid(p) && !isCircuit(p) && !isFree(p);
  const MAX_STEPS = 500;
  const KIND_TYPE = { work: 'round', rest: 'rest', other: 'change' };
  const DEFAULT_STEPS = [
    { name: 'Belastung', dur: 30, kind: 'work' },
    { name: 'Pause', dur: 15, kind: 'rest' },
  ];

  // Rundenzeiten eines Profils, z. B. Pyramide 10, 20, 30, 20, 10
  function roundTimes(p) {
    if (!isPyramid(p)) return Array(p.rounds).fill(p.round);
    const start = p.pyrStart, step = Math.max(1, p.pyrStep), peak = Math.max(p.pyrStart, p.pyrPeak);
    const up = [];
    for (let t = start; t < peak && up.length < 49; t += step) up.push(t);
    return [...up, peak, ...up.slice().reverse()];
  }
  // Pausen zwischen den Runden; als Pyramide steigen sie zur Mitte an, z. B. 10, 20, 20, 10
  function restTimes(p) {
    const count = Math.max(0, roundTimes(p).length - 1);
    if (p.restMode !== 'pyramid') return Array(count).fill(p.rest);
    return Array.from({ length: count }, (_, i) => p.restStart + p.restStep * Math.min(i, count - 1 - i));
  }
  const sum = list => list.reduce((a, b) => a + b, 0);
  function restLabel(p) {
    const rests = restTimes(p);
    if (!rests.length) return fmt(p.rest);
    const lo = Math.min(...rests), hi = Math.max(...rests);
    return lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
  }
  function totalSeconds(p) {
    return sum(buildPhases(p).map(ph => ph.dur));
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  // ------------------------------------------------------------------
  // Töne – werden live auf dem Gerät synthetisiert (keine Audiodateien)
  // ------------------------------------------------------------------
  const Sound = {
    ctx: null,
    master: null,

    unlock() {
      this.applySession();
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 10;
        comp.ratio.value = 4;
        comp.attack.value = 0.002;
        comp.release.value = 0.25;
        this.master = this.ctx.createGain();
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
        this.setVolume(settings.volume);
        // stillen Puffer abspielen, um Audio unter iOS freizuschalten
        const buf = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.ctx.destination);
        src.start(0);
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    },

    // iOS 17+: 'ambient' = Musik anderer Apps (Spotify …) läuft weiter,
    // Stummschalter schaltet den Timer aber stumm. 'playback' = Timer immer
    // hörbar, unterbricht aber andere Musik.
    applySession() {
      try {
        if (navigator.audioSession) navigator.audioSession.type = settings.mixAudio ? 'ambient' : 'playback';
      } catch (_) { /* nicht unterstützt */ }
    },

    setVolume(v) {
      if (!this.master) return;
      const g = Math.pow(clamp(v, 0, 100) / 100, 1.6) * 1.6;
      this.master.gain.setTargetAtTime(g, this.ctx.currentTime, 0.02);
    },

    ready() {
      if (!this.ctx) return false;
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
      return true;
    },

    noiseBuffer(seconds) {
      const len = Math.floor(this.ctx.sampleRate * seconds);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      return buf;
    },

    // Ein einzelnes „Klopfen" wie Holzklapper auf dem Ringboden
    knockOnce(t) {
      const ctx = this.ctx;
      const out = ctx.createGain();
      out.gain.value = 1;
      out.connect(this.master);

      // Holzton (Resonanz)
      [[880, 0.9, 0.07], [1530, 0.45, 0.05], [2450, 0.2, 0.03]].forEach(([f, a, d]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(f * 1.06, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.02);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(a, t + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g); g.connect(out);
        o.start(t); o.stop(t + d + 0.02);
      });

      // dumpfer Schlag
      const thump = ctx.createOscillator();
      const tg = ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(220, t);
      thump.frequency.exponentialRampToValueAtTime(90, t + 0.08);
      tg.gain.setValueAtTime(0.0001, t);
      tg.gain.exponentialRampToValueAtTime(0.8, t + 0.003);
      tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
      thump.connect(tg); tg.connect(out);
      thump.start(t); thump.stop(t + 0.13);

      // Anschlaggeräusch
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer(0.04);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2200;
      bp.Q.value = 1.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.7, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
      n.connect(bp); bp.connect(ng); ng.connect(out);
      n.start(t); n.stop(t + 0.04);
    },

    // einzelner Klopfer (Start einer Station nach dem Wechsel)
    tick() {
      if (!this.ready()) return;
      this.knockOnce(this.ctx.currentTime + 0.02);
    },

    // Klopfsignal: drei schnelle Schläge
    knock() {
      if (!this.ready()) return;
      const t = this.ctx.currentTime + 0.02;
      for (let i = 0; i < 3; i++) this.knockOnce(t + i * 0.16);
    },

    // Gong/Ringglocke mit metallischen Obertönen
    gongOnce(t, base = 392) {
      const ctx = this.ctx;
      const out = ctx.createGain();
      out.connect(this.master);
      const partials = [
        // [Verhältnis, Lautstärke, Abklingzeit]
        [0.5,  0.35, 4.5],
        [1.0,  0.60, 3.8],
        [1.19, 0.30, 2.6],
        [1.5,  0.28, 2.4],
        [2.0,  0.42, 2.2],
        [2.52, 0.20, 1.6],
        [3.01, 0.16, 1.3],
        [4.16, 0.10, 0.9],
        [5.43, 0.07, 0.6],
      ];
      partials.forEach(([r, a, d], i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = base * r * (1 + (i % 2 ? 0.0015 : -0.001));
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(a, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g); g.connect(out);
        o.start(t); o.stop(t + d + 0.05);
      });
      // Anschlag
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer(0.05);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3000;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.35, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      n.connect(hp); hp.connect(ng); ng.connect(out);
      n.start(t); n.stop(t + 0.05);
    },

    gong(times = 1) {
      if (!this.ready()) return;
      const t = this.ctx.currentTime + 0.02;
      for (let i = 0; i < times; i++) this.gongOnce(t + i * 0.55);
    },
  };

  // ------------------------------------------------------------------
  // Display wach halten (Screen Wake Lock API)
  // ------------------------------------------------------------------
  const Wake = {
    lock: null,
    async request() {
      if (!settings.wakeLock || !('wakeLock' in navigator) || this.lock) return;
      try {
        this.lock = await navigator.wakeLock.request('screen');
        this.lock.addEventListener('release', () => { this.lock = null; });
      } catch (_) { this.lock = null; }
    },
    release() {
      if (this.lock) { this.lock.release().catch(() => {}); this.lock = null; }
    },
  };

  // ------------------------------------------------------------------
  // Timer-Logik (zeitstempelbasiert, damit nichts driftet)
  // ------------------------------------------------------------------
  const T = {
    state: 'idle',  // idle | running | paused | done
    phases: [],
    idx: 0,
    endAt: 0,        // performance.now() Zeitpunkt, an dem die Phase endet
    remainingMs: 0,  // bei Pause
    warned: false,
    profile: null,
  };

  // Ablauf eines Profils als Liste von Phasen (Typ bestimmt Farbe und Ton)
  function buildPhases(p) {
    const list = [];
    const add = (type, dur, label, name, counter, extra = {}) => {
      if (dur > 0) list.push({ type, dur, label, name, counter, ...extra });
    };
    let firstCounter;

    if (isFree(p)) {
      const steps = (p.steps && p.steps.length ? p.steps : DEFAULT_STEPS);
      firstCounter = `Phase 1/${steps.length}`;
      add('prep', p.prep, 'VORBEREITUNG', 'Vorbereitung', firstCounter);
      steps.forEach((st, k) => {
        const name = (st.name || '').trim() || `Phase ${k + 1}`;
        add(KIND_TYPE[st.kind] || 'round', st.dur, name.toUpperCase(), name, `Phase ${k + 1}/${steps.length}`, { free: true });
      });
    } else if (isCircuit(p)) {
      // Zirkel: Stationen mit Wechselzeit, nach jedem Durchgang eine Pause
      firstCounter = `Durchgang 1/${p.circuits}`;
      add('prep', p.prep, 'VORBEREITUNG', 'Vorbereitung', firstCounter);
      for (let c = 1; c <= p.circuits; c++) {
        const counter = `Durchgang ${c}/${p.circuits}`;
        for (let st = 1; st <= p.stations; st++) {
          add('round', p.station, `STATION ${st}/${p.stations}`, `Station ${st}`, counter, { station: true });
          if (st < p.stations) add('change', p.change, 'WECHSEL', 'Wechsel', counter);
        }
        if (c < p.circuits) add('rest', p.circuitRest, 'PAUSE', 'Pause', counter);
      }
    } else {
      const times = roundTimes(p);
      const rests = restTimes(p);
      const n = times.length;
      firstCounter = `Runde 1/${n}`;
      add('prep', p.prep, 'VORBEREITUNG', 'Vorbereitung', firstCounter);
      if (isEqual(p)) add('warmup', p.warmup || 0, 'WARM-UP', 'Warm-up', `0/${n} Runden`);
      times.forEach((dur, k) => {
        const i = k + 1;
        add('round', dur, `RUNDE ${i}`, `Runde ${i}`, `Runde ${i}/${n}`);
        if (i < n) add('rest', rests[k], 'PAUSE', 'Pause', `Runde ${i}/${n}`);
      });
      if (isEqual(p)) add('cooldown', p.cooldown || 0, 'COOL-DOWN', 'Cool-down', `${n}/${n} Runden`);
    }
    if (!list.length) add('round', 10, 'RUNDE 1', 'Runde 1', firstCounter || '');
    return list;
  }

  function resetTimer() {
    T.state = 'idle';
    T.profile = { ...activeProfile() };
    T.phases = buildPhases(T.profile);
    T.idx = 0;
    T.remainingMs = T.phases[0].dur * 1000;
    T.warned = false;
    Wake.release();
    render();
  }

  // Gong bei jedem Wechsel; nach einer kurzen Wechselzeit nur ein Klopfer als Startsignal
  function phaseStartSound(phase, prev) {
    if (phase.type === 'prep') return;
    if (phase.station && prev && prev.type === 'change') Sound.tick();
    else Sound.gong(1);
  }

  function start() {
    Sound.unlock();
    if (T.state === 'done') resetTimer();
    if (T.state === 'idle') {
      T.idx = 0;
      T.remainingMs = T.phases[0].dur * 1000;
      T.warned = false;
      phaseStartSound(T.phases[0]);
    }
    T.endAt = performance.now() + T.remainingMs;
    T.state = 'running';
    Wake.request();
    loop();
  }

  function pause() {
    if (T.state !== 'running') return;
    T.remainingMs = Math.max(0, T.endAt - performance.now());
    T.state = 'paused';
    Wake.release();
    render();
  }

  function finish() {
    T.state = 'done';
    T.remainingMs = 0;
    Wake.release();
    if (settings.endGong) Sound.gong(3); else Sound.gong(1);
    render();
  }

  // Zur nächsten Phase wechseln; overshootMs = wie weit wir schon drüber sind
  function advance(now, overshootMs) {
    let idx = T.idx + 1;
    let over = overshootMs;
    // Falls die App im Hintergrund war: verpasste Phasen überspringen
    while (idx < T.phases.length && over >= T.phases[idx].dur * 1000) {
      over -= T.phases[idx].dur * 1000;
      idx++;
    }
    if (idx >= T.phases.length) { T.idx = T.phases.length - 1; finish(); return; }
    T.idx = idx;
    T.endAt = now - over + T.phases[idx].dur * 1000;
    T.warned = false;
    phaseStartSound(T.phases[idx], T.phases[idx - 1]);
  }

  function skip() {
    Sound.unlock();
    if (T.state === 'idle' || T.state === 'done') return;
    const now = performance.now();
    if (T.idx + 1 >= T.phases.length) { finish(); return; }
    T.idx++;
    T.warned = false;
    T.remainingMs = T.phases[T.idx].dur * 1000;
    T.endAt = now + T.remainingMs;
    phaseStartSound(T.phases[T.idx], T.phases[T.idx - 1]);
    render();
  }

  function tick() {
    if (T.state !== 'running') return;
    const now = performance.now();
    let rem = T.endAt - now;
    const phase = T.phases[T.idx];
    const warnMs = (T.profile.warn || 0) * 1000;

    if (!T.warned && warnMs > 0 && rem <= warnMs && rem > 0) {
      T.warned = true;
      // nur klopfen, wenn die Phase länger als die Warnzeit ist und der Moment nicht verpasst wurde
      if (phase.dur * 1000 > warnMs && rem > warnMs - 1500) Sound.knock();
    }
    if (rem <= 0) {
      advance(now, -rem);
    }
  }

  let rafId = 0;
  function loop() {
    cancelAnimationFrame(rafId);
    const step = () => {
      tick();
      render();
      if (T.state === 'running') rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }
  // Fallback, falls requestAnimationFrame gedrosselt wird (z. B. im Hintergrund)
  setInterval(() => { if (T.state === 'running') tick(); }, 200);

  // ------------------------------------------------------------------
  // Darstellung Timer
  // ------------------------------------------------------------------
  const el = {
    view: $('#view-timer'),
    time: $('#time'),
    label: $('#phaseLabel'),
    rounds: $('#roundCount'),
    bar: $('#progressBar'),
    next: $('#nextInfo'),
    total: $('#totalInfo'),
    pname: $('#profileName'),
    start: $('#btnStart'),
  };
  let lastKey = '';

  function idleSummary(p) {
    if (isFree(p)) {
      const steps = p.steps || [];
      return `${steps.length} ${steps.length === 1 ? 'Phase' : 'Phasen'}: ` +
        steps.slice(0, 4).map(st => st.name).join(' · ') + (steps.length > 4 ? ' …' : '');
    }
    if (isCircuit(p)) {
      return `${p.circuits} × ${p.stations} Stationen à ${fmt(p.station)}  ·  Wechsel ${fmt(p.change)}  ·  Pause ${fmt(p.circuitRest)}`;
    }
    const times = roundTimes(p);
    if (isPyramid(p)) {
      return `Pyramide ${fmt(times[0])} → ${fmt(Math.max(...times))} → ${fmt(times[times.length - 1])}  ·  Pause ${restLabel(p)}`;
    }
    let text = `${times.length} × ${fmt(times[0])}  ·  Pause ${restLabel(p)}`;
    if (p.warmup > 0) text = `Warm-up ${fmt(p.warmup)}  ·  ` + text;
    if (p.cooldown > 0) text += `  ·  Cool-down ${fmt(p.cooldown)}`;
    return text;
  }

  function render() {
    const p = T.profile;
    const phase = T.phases[T.idx];
    let remMs;
    if (T.state === 'running') remMs = Math.max(0, T.endAt - performance.now());
    else remMs = T.remainingMs;
    const remSec = Math.ceil(remMs / 1000 - 1e-6);
    const firstWork = T.phases.find(ph => ph.type !== 'prep') || T.phases[0];

    let phaseAttr, label, timeText, progress, nextText, roundText;
    if (T.state === 'idle') {
      phaseAttr = 'idle';
      label = 'BEREIT';
      timeText = fmt(firstWork.dur);
      progress = 0;
      nextText = idleSummary(p);
      roundText = firstWork.counter;
    } else if (T.state === 'done') {
      phaseAttr = 'done';
      label = 'FERTIG';
      timeText = '0:00';
      progress = 1;
      nextText = 'Starke Leistung! 🥊';
      roundText = T.phases[T.phases.length - 1].counter;
    } else {
      phaseAttr = phase.type;
      label = phase.label;
      if (T.state === 'paused') label += ' – PAUSIERT';
      timeText = fmt(remSec);
      progress = 1 - remMs / (phase.dur * 1000);
      const nxt = T.phases[T.idx + 1];
      nextText = nxt ? `Danach: ${nxt.name} (${fmt(nxt.dur)})` : 'Gleich geschafft!';
      roundText = phase.counter;
    }

    // verbleibende Gesamtzeit
    let totalRem = 0;
    if (T.state === 'idle') totalRem = totalSeconds(p);
    else if (T.state !== 'done') {
      totalRem = remMs / 1000;
      for (let i = T.idx + 1; i < T.phases.length; i++) totalRem += T.phases[i].dur;
    }
    const totalText = T.state === 'done' ? `Gesamt ${fmt(totalSeconds(p))}` : `Restzeit gesamt ${fmt(Math.ceil(totalRem - 1e-6))}`;

    const warnActive = T.state === 'running' && phase && p.warn > 0 && remMs <= p.warn * 1000 && phase.dur > p.warn;

    // Breite des Fortschrittsbalkens jedes Frame aktualisieren
    el.bar.style.width = `${(clamp(progress, 0, 1) * 100).toFixed(2)}%`;

    const key = [phaseAttr, label, timeText, nextText, roundText, totalText, warnActive, T.state, p.name].join('|');
    if (key === lastKey) return;
    lastKey = key;

    el.view.dataset.phase = phaseAttr;
    el.view.classList.toggle('running', T.state === 'running');
    el.view.classList.toggle('warn', !!warnActive);
    el.label.textContent = label;
    el.time.textContent = timeText;
    el.time.classList.toggle('long', timeText.length > 4);
    el.next.textContent = nextText;
    el.rounds.textContent = roundText;
    el.total.textContent = totalText;
    el.pname.textContent = p.name;
    el.start.setAttribute('aria-label', T.state === 'running' ? 'Pause' : 'Start');

    const meta = document.querySelector('meta[name="theme-color"]');
    const colors = { round: '#17a34a', rest: '#dc2626', prep: '#d99a00', change: '#2563eb', warmup: '#0f766e', cooldown: '#0f766e', done: '#2b3340', idle: '#111418' };
    if (meta && currentView === 'timer') meta.setAttribute('content', colors[phaseAttr] || '#111418');
  }

  el.start.addEventListener('click', () => {
    if (T.state === 'running') pause(); else start();
  });
  $('#btnSkip').addEventListener('click', skip);
  $('#btnReset').addEventListener('click', () => {
    if ((T.state === 'running' || T.state === 'paused') && !confirm('Timer zurücksetzen?')) return;
    resetTimer();
  });
  $('#profileChip').addEventListener('click', () => { location.hash = '#/profile'; });
  // Querformat: Menü-Quadrat in der Ecke blendet die Navigation ein/aus
  $('#menuBtn').addEventListener('click', e => {
    e.stopPropagation();
    document.body.classList.toggle('menu-open');
  });
  el.view.addEventListener('click', () => document.body.classList.remove('menu-open'));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (Sound.ctx && Sound.ctx.state !== 'running') Sound.ctx.resume().catch(() => {});
      if (T.state === 'running') { Wake.request(); tick(); loop(); }
    }
  });

  // ------------------------------------------------------------------
  // Profile
  // ------------------------------------------------------------------
  function renderProfiles() {
    const ul = $('#profileList');
    ul.textContent = '';
    profiles.forEach(p => {
      const li = document.createElement('li');
      li.className = 'profile-item' + (p.id === activeId ? ' active' : '');

      const sel = document.createElement('button');
      sel.type = 'button';
      sel.className = 'profile-select';
      const name = document.createElement('span');
      name.className = 'p-name';
      name.textContent = (p.id === activeId ? '✓ ' : '') + p.name;
      const meta = document.createElement('span');
      meta.className = 'p-meta';
      const times = roundTimes(p);
      if (isFree(p)) {
        const steps = p.steps || [];
        meta.innerHTML =
          `<span>Frei · ${steps.length} ${steps.length === 1 ? 'Phase' : 'Phasen'}</span>` +
          `<span>≈ ${fmt(totalSeconds(p))}</span>`;
      } else if (isCircuit(p)) {
        meta.innerHTML =
          `<span>Zirkel · ${p.circuits} × ${p.stations} Stationen</span>` +
          `<span class="g">${fmt(p.station)}</span>` +
          `<span class="b">${fmt(p.change)}</span>` +
          `<span class="r">${fmt(p.circuitRest)}</span>` +
          `<span>≈ ${fmt(totalSeconds(p))}</span>`;
      } else {
        const roundInfo = isPyramid(p)
          ? `${fmt(p.pyrStart)}–${fmt(Math.max(...times))}`
          : fmt(p.round);
        const extras = isEqual(p) && (p.warmup > 0 || p.cooldown > 0) ? ' + Warm-up/Cool-down' : '';
        meta.innerHTML =
          `<span>${isPyramid(p) ? 'Pyramide · ' : ''}${times.length} ${times.length === 1 ? 'Runde' : 'Runden'}${extras}</span>` +
          `<span class="g">${roundInfo}</span>` +
          `<span class="r">${restLabel(p)}</span>` +
          `<span>≈ ${fmt(totalSeconds(p))}</span>`;
      }
      sel.append(name, meta);
      sel.addEventListener('click', () => selectProfile(p.id));

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'profile-edit';
      edit.textContent = 'Bearbeiten';
      edit.addEventListener('click', () => { location.hash = `#/profil/${encodeURIComponent(p.id)}`; });

      li.append(sel, edit);
      ul.append(li);
    });
  }

  function selectProfile(id) {
    if ((T.state === 'running' || T.state === 'paused') && id !== activeId &&
        !confirm('Der Timer läuft. Profil wechseln und Timer zurücksetzen?')) return;
    activeId = id;
    saveActive();
    resetTimer();
    location.hash = '#/timer';
  }

  // --- Editor ---
  let editing = null;   // Kopie des Profils
  let editingIsNew = false;
  let editMode = 'equal';
  let restMode = 'equal';

  function setRestMode(mode) {
    restMode = mode === 'pyramid' ? 'pyramid' : 'equal';
    $$('#restModeSwitch button').forEach(b => b.classList.toggle('active', b.dataset.mode === restMode));
    $('#restEqualFields').hidden = restMode !== 'equal';
    $('#restPyramidFields').hidden = restMode !== 'pyramid';
    updateEditTotal();
  }
  $$('#restModeSwitch button').forEach(b => b.addEventListener('click', () => setRestMode(b.dataset.mode)));

  function setEditMode(mode) {
    editMode = ['pyramid', 'circuit', 'free'].includes(mode) ? mode : 'equal';
    $$('#modeSwitch button').forEach(b => b.classList.toggle('active', b.dataset.mode === editMode));
    $('#equalFields').hidden = editMode !== 'equal';
    $('#pyramidFields').hidden = editMode !== 'pyramid';
    $('#circuitFields').hidden = editMode !== 'circuit';
    $('#freeFields').hidden = editMode !== 'free';
    $('#restSection').hidden = editMode === 'circuit' || editMode === 'free';
    $('#cooldownField').hidden = editMode !== 'equal';
    if (editMode === 'free') renderSteps();
    updateEditTotal();
  }
  $$('#modeSwitch button').forEach(b => b.addEventListener('click', () => setEditMode(b.dataset.mode)));

  function readTimefield(tf) {
    const m = parseInt($('.tf-min', tf).value, 10) || 0;
    const s = parseInt($('.tf-sec', tf).value, 10) || 0;
    return m * 60 + s;
  }
  function writeTimefield(tf, sec) {
    $('.tf-min', tf).value = Math.floor(sec / 60);
    $('.tf-sec', tf).value = String(sec % 60).padStart(2, '0');
  }
  function fieldValue(name) {
    const tf = $(`.timefield[data-field="${name}"]`);
    if (tf) return readTimefield(tf);
    const st = $(`.stepper[data-field="${name}"] input`);
    return parseInt(st.value, 10) || 0;
  }
  function setField(name, v) {
    const box = $(`[data-field="${name}"]`);
    v = clamp(Math.round(v), +box.dataset.min, +box.dataset.max);
    if (box.classList.contains('timefield')) writeTimefield(box, v);
    else $('input', box).value = v;
    updateEditTotal();
  }
  function normalizeField(name) { setField(name, fieldValue(name)); }

  function collectEdit() {
    return {
      ...editing,
      name: $('#fName').value.trim() || 'Profil',
      mode: editMode,
      rounds: clamp(fieldValue('rounds'), 1, 99),
      round: clamp(fieldValue('round'), 10, 5940),
      pyrStart: clamp(fieldValue('pyrStart'), 10, 5940),
      pyrStep: clamp(fieldValue('pyrStep'), 10, 1800),
      pyrPeak: clamp(fieldValue('pyrPeak'), 10, 5940),
      rest: clamp(fieldValue('rest'), 0, 5940),
      restMode,
      restStart: clamp(fieldValue('restStart'), 0, 5940),
      restStep: clamp(fieldValue('restStep'), 0, 1800),
      stations: clamp(fieldValue('stations'), 1, 50),
      station: clamp(fieldValue('station'), 10, 5940),
      change: clamp(fieldValue('change'), 0, 600),
      circuits: clamp(fieldValue('circuits'), 1, 20),
      circuitRest: clamp(fieldValue('circuitRest'), 0, 5940),
      warmup: clamp(fieldValue('warmup'), 0, 3600),
      cooldown: clamp(fieldValue('cooldown'), 0, 3600),
      steps: editSteps.map(st => ({ name: st.name.trim() || 'Phase', dur: clamp(st.dur, 1, 5940), kind: st.kind })),
      prep: clamp(fieldValue('prep'), 0, 300),
      warn: clamp(fieldValue('warn'), 0, 30),
    };
  }
  function updateEditTotal() {
    if (!editing) return;
    const p = collectEdit();
    const times = roundTimes(p);
    $('#pyrPreview').textContent = `${times.length} Runden: ${times.map(fmt).join(' · ')}`;
    const rests = restTimes(p);
    $('#restPreview').textContent = rests.length
      ? `${rests.length} Pausen: ${rests.map(fmt).join(' · ')}`
      : 'Keine Pausen (nur 1 Runde)';
    $('#circuitPreview').textContent =
      `${p.circuits} ${p.circuits === 1 ? 'Durchgang' : 'Durchgänge'} × ${p.stations} Stationen à ${fmt(p.station)}, ` +
      `Wechsel ${fmt(p.change)}, Pause ${fmt(p.circuitRest)}`;
    const sumKind = kind => sum(p.steps.filter(st => st.kind === kind).map(st => st.dur));
    $('#freePreview').textContent =
      `${p.steps.length} ${p.steps.length === 1 ? 'Phase' : 'Phasen'} · ` +
      `Belastung ${fmt(sumKind('work'))} · Pause ${fmt(sumKind('rest'))}` +
      (sumKind('other') ? ` · Sonstiges ${fmt(sumKind('other'))}` : '');
    $('#editTotal').textContent = `Gesamtdauer: ${fmtLong(totalSeconds(p))}`;
  }

  // --- Freies Workout: Phasenliste bearbeiten ---
  let editSteps = [];
  const KIND_LABEL = { work: 'Belastung', rest: 'Pause', other: 'Sonstiges' };

  function renderSteps() {
    const ol = $('#stepList');
    ol.textContent = '';
    editSteps.forEach((st, i) => {
      const li = document.createElement('li');
      li.className = 'step-card';
      li.dataset.kind = st.kind;
      li.dataset.i = i;
      const options = Object.entries(KIND_LABEL)
        .map(([k, v]) => `<option value="${k}"${k === st.kind ? ' selected' : ''}>${v}</option>`).join('');
      li.innerHTML = `
        <div class="step-row">
          <input type="text" class="step-name" maxlength="30" aria-label="Name der Phase">
          <select class="step-kind" aria-label="Art der Phase">${options}</select>
        </div>
        <div class="step-row">
          <button type="button" class="mini-btn" data-act="minus" aria-label="weniger">−</button>
          <div class="step-time">
            <input type="number" inputmode="numeric" class="st-min" min="0" max="99" aria-label="Minuten"><span class="colon">:</span><input type="number" inputmode="numeric" class="st-sec" min="0" max="59" aria-label="Sekunden">
          </div>
          <button type="button" class="mini-btn" data-act="plus" aria-label="mehr">+</button>
          <button type="button" class="mini-btn" data-act="up" aria-label="nach oben"${i === 0 ? ' disabled' : ''}>↑</button>
          <button type="button" class="mini-btn" data-act="down" aria-label="nach unten"${i === editSteps.length - 1 ? ' disabled' : ''}>↓</button>
          <button type="button" class="mini-btn" data-act="copy" aria-label="duplizieren">⧉</button>
          <button type="button" class="mini-btn danger" data-act="remove" aria-label="entfernen"${editSteps.length <= 1 ? ' disabled' : ''}>✕</button>
        </div>`;
      $('.step-name', li).value = st.name;
      writeStepTime(li, st.dur);
      ol.append(li);
    });
    $('#btnAddStep').disabled = editSteps.length >= MAX_STEPS;
    updateEditTotal();
  }
  function writeStepTime(li, sec) {
    $('.st-min', li).value = Math.floor(sec / 60);
    $('.st-sec', li).value = String(sec % 60).padStart(2, '0');
  }
  function readStepTime(li) {
    return (parseInt($('.st-min', li).value, 10) || 0) * 60 + (parseInt($('.st-sec', li).value, 10) || 0);
  }

  // Zeit in 5-Sekunden-Schritten, Reihenfolge ändern, duplizieren, entfernen
  const STEP_SECONDS = 5;
  const stepActions = {
    plus: (st, i, li) => { st.dur = clamp(Math.floor(st.dur / STEP_SECONDS) * STEP_SECONDS + STEP_SECONDS, 1, 5940); writeStepTime(li, st.dur); return false; },
    minus: (st, i, li) => { st.dur = clamp(Math.ceil(st.dur / STEP_SECONDS) * STEP_SECONDS - STEP_SECONDS, 1, 5940); writeStepTime(li, st.dur); return false; },
    up: (st, i) => { [editSteps[i - 1], editSteps[i]] = [editSteps[i], editSteps[i - 1]]; return true; },
    down: (st, i) => { [editSteps[i + 1], editSteps[i]] = [editSteps[i], editSteps[i + 1]]; return true; },
    copy: (st, i) => { if (editSteps.length < MAX_STEPS) editSteps.splice(i + 1, 0, { ...st }); return true; },
    remove: (st, i) => { if (editSteps.length > 1) editSteps.splice(i, 1); return true; },
  };
  $('#stepList').addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const li = btn.closest('.step-card');
    const i = +li.dataset.i;
    const rerender = stepActions[btn.dataset.act](editSteps[i], i, li);
    if (rerender) renderSteps(); else updateEditTotal();
  });
  $('#stepList').addEventListener('input', e => {
    const li = e.target.closest('.step-card');
    if (!li) return;
    const st = editSteps[+li.dataset.i];
    if (e.target.classList.contains('step-name')) st.name = e.target.value;
    else if (e.target.classList.contains('step-kind')) { st.kind = e.target.value; li.dataset.kind = st.kind; }
    else st.dur = readStepTime(li);
    updateEditTotal();
  });
  $('#stepList').addEventListener('change', e => {
    const li = e.target.closest('.step-card');
    if (!li) return;
    const st = editSteps[+li.dataset.i];
    if (e.target.classList.contains('step-kind')) { st.kind = e.target.value; li.dataset.kind = st.kind; }
    if (e.target.matches('.st-min, .st-sec')) {
      st.dur = clamp(readStepTime(li), 1, 5940);
      writeStepTime(li, st.dur);
    }
    updateEditTotal();
  });
  $('#stepList').addEventListener('focusin', e => { if (e.target.matches('input[type=number]')) e.target.select(); });
  $('#btnAddStep').addEventListener('click', () => {
    if (editSteps.length >= MAX_STEPS) return;
    const last = editSteps[editSteps.length - 1];
    editSteps.push(last && last.kind === 'work'
      ? { name: 'Pause', dur: 15, kind: 'rest' }
      : { name: 'Belastung', dur: 30, kind: 'work' });
    renderSteps();
    const cards = $$('#stepList .step-card');
    const input = cards.length && $('.step-name', cards[cards.length - 1]);
    if (input) { input.focus(); input.select(); }
  });

  function openEditor(id) {
    const existing = profiles.find(p => p.id === id);
    editingIsNew = !existing;
    editing = existing ? { ...existing } : {
      id: 'p-' + Date.now().toString(36),
      name: '', rounds: 3, round: 180, rest: 60, prep: 10, warn: 5,
    };
    fillEditor(editing);
    $('#editTitle').textContent = editingIsNew ? 'Neues Profil' : 'Profil bearbeiten';
    $('#btnDelete').hidden = editingIsNew;
    $('#btnDuplicate').hidden = editingIsNew;
    $('#btnResetProfile').hidden = editingIsNew || !DEFAULT_PROFILES.some(d => d.id === editing.id);
    updateEditTotal();
  }

  function fillEditor(source) {
    editing = { mode: 'equal', pyrStart: 10, pyrStep: 10, pyrPeak: 30, restMode: 'equal', restStart: 10, restStep: 10,
      stations: 6, station: 60, change: 1, circuits: 3, circuitRest: 120, warmup: 0, cooldown: 0, ...source };
    editSteps = (editing.steps && editing.steps.length ? editing.steps : DEFAULT_STEPS).map(st => ({ ...st }));
    $('#fName').value = editing.name;
    ['rounds', 'round', 'rest', 'prep', 'warn', 'pyrStart', 'pyrStep', 'pyrPeak', 'restStart', 'restStep',
      'stations', 'station', 'change', 'circuits', 'circuitRest', 'warmup', 'cooldown'].forEach(f => setField(f, editing[f]));
    setEditMode(editing.mode);
    setRestMode(editing.restMode);
  }

  // Ein Standardprofil im Editor auf seine ursprünglichen Werte setzen (übernommen erst beim Speichern)
  $('#btnResetProfile').addEventListener('click', () => {
    const original = DEFAULT_PROFILES.find(d => d.id === editing.id);
    if (!original) return;
    fillEditor({ ...original });
    updateEditTotal();
    toast('Standardwerte eingesetzt – zum Übernehmen „Speichern“ tippen');
  });

  // Alle Standardprofile wiederherstellen, eigene Profile behalten
  $('#btnResetDefaults').addEventListener('click', () => {
    if (!confirm('Alle Standardprofile auf ihre ursprünglichen Werte zurücksetzen? Gelöschte Standardprofile kommen zurück, eigene Profile bleiben erhalten.')) return;
    const defaultIds = DEFAULT_PROFILES.map(d => d.id);
    const custom = profiles.filter(p => !defaultIds.includes(p.id));
    profiles = [...DEFAULT_PROFILES.map(d => ({ ...d })), ...custom];
    if (!profiles.some(p => p.id === activeId)) activeId = profiles[0].id;
    saveProfiles();
    saveActive();
    if (T.state !== 'running') resetTimer();
    renderProfiles();
    toast('Standardprofile zurückgesetzt');
  });

  // Plus/Minus-Tasten mit Gedrückthalten
  $$('#editForm [data-field]').forEach(box => {
    const name = box.dataset.field;
    const step = +box.dataset.step;
    $$('.step-btn', box).forEach(btn => {
      const dir = +btn.dataset.dir;
      let holdT, repT;
      const bump = () => {
        const cur = fieldValue(name);
        // auf Schrittweite einrasten
        const next = dir > 0 ? Math.floor(cur / step) * step + step : Math.ceil(cur / step) * step - step;
        setField(name, next);
      };
      const stop = () => { clearTimeout(holdT); clearInterval(repT); };
      btn.addEventListener('pointerdown', e => {
        e.preventDefault();
        bump();
        holdT = setTimeout(() => { repT = setInterval(bump, 90); }, 450);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, stop));
      btn.addEventListener('click', e => e.preventDefault());
    });
    $$('input', box).forEach(inp => {
      inp.addEventListener('change', () => normalizeField(name));
      inp.addEventListener('input', updateEditTotal);
      inp.addEventListener('focus', () => inp.select());
    });
  });
  $('#fName').addEventListener('input', updateEditTotal);

  $('#editForm').addEventListener('submit', e => {
    e.preventDefault();
    const p = collectEdit();
    const i = profiles.findIndex(x => x.id === p.id);
    if (i >= 0) profiles[i] = p; else profiles.push(p);
    saveProfiles();
    if (p.id === activeId || editingIsNew) {
      activeId = p.id;
      saveActive();
      // Timer sofort auf das gespeicherte Profil umstellen; nur ein laufender Timer fragt vorher nach
      if (T.state !== 'running' || confirm('Der Timer läuft. Jetzt auf das gespeicherte Profil umstellen? Der Timer wird zurückgesetzt.')) {
        resetTimer();
      }
    }
    toast('Profil gespeichert');
    editing = null;
    location.hash = '#/profile';
  });
  $('#btnCancelEdit').addEventListener('click', () => { editing = null; location.hash = '#/profile'; });
  $('#btnDelete').addEventListener('click', () => {
    if (profiles.length <= 1) { toast('Das letzte Profil kann nicht gelöscht werden.'); return; }
    if (!confirm(`Profil „${editing.name}“ löschen?`)) return;
    profiles = profiles.filter(p => p.id !== editing.id);
    saveProfiles();
    if (activeId === editing.id) {
      activeId = profiles[0].id;
      saveActive();
      resetTimer();
    }
    editing = null;
    toast('Profil gelöscht');
    location.hash = '#/profile';
  });
  $('#btnDuplicate').addEventListener('click', () => {
    const p = collectEdit();
    const copy = { ...p, id: 'p-' + Date.now().toString(36), name: `${p.name} (Kopie)`.slice(0, 40) };
    profiles.push(copy);
    saveProfiles();
    toast('Profil dupliziert');
    location.hash = `#/profil/${encodeURIComponent(copy.id)}`;
  });
  $('#btnNewProfile').addEventListener('click', () => { location.hash = '#/profil/neu'; });

  // ------------------------------------------------------------------
  // Einstellungen
  // ------------------------------------------------------------------
  const sVolume = $('#sVolume'), sWake = $('#sWake'), sEndGong = $('#sEndGong'), sMix = $('#sMix');
  sVolume.value = settings.volume;
  sWake.checked = settings.wakeLock;
  sEndGong.checked = settings.endGong;
  sMix.checked = settings.mixAudio;
  sMix.addEventListener('change', () => { settings.mixAudio = sMix.checked; saveSettings(); Sound.applySession(); });
  sVolume.addEventListener('input', () => {
    settings.volume = +sVolume.value;
    Sound.setVolume(settings.volume);
    saveSettings();
  });
  sWake.addEventListener('change', () => {
    settings.wakeLock = sWake.checked;
    saveSettings();
    if (!settings.wakeLock) Wake.release();
    else if (T.state === 'running') Wake.request();
  });
  sEndGong.addEventListener('change', () => { settings.endGong = sEndGong.checked; saveSettings(); });
  $('#btnTestKnock').addEventListener('click', () => { Sound.unlock(); Sound.knock(); });
  $('#btnTestGong').addEventListener('click', () => { Sound.unlock(); Sound.gong(1); });
  $('#btnResetAll').addEventListener('click', () => {
    if (!confirm('Alle eigenen Profile löschen und Standardprofile wiederherstellen?')) return;
    profiles = DEFAULT_PROFILES.map(p => ({ ...p }));
    activeId = profiles[0].id;
    saveProfiles(); saveActive();
    resetTimer();
    toast('Standardprofile wiederhergestellt');
  });

  $('#appVersion').textContent = VERSION;

  // ------------------------------------------------------------------
  // Updates: version.json vom Server mit der installierten Version vergleichen
  // ------------------------------------------------------------------
  const newer = (a, b) => {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
  };
  let latestVersion = null;

  async function checkForUpdate(manual) {
    const status = $('#updateStatus');
    if (manual) status.textContent = 'Suche nach Updates …';
    try {
      const res = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      latestVersion = data.version;
    } catch (_) {
      if (manual) status.textContent = `Installierte Version: ${VERSION} – keine Internetverbindung.`;
      return;
    }
    const available = newer(latestVersion, VERSION);
    $('#btnUpdate').hidden = !available;
    $('#updateDot').hidden = !available;
    $('#updateBox').classList.toggle('has-update', available);
    if (available) {
      $('#btnUpdate').textContent = `Version ${latestVersion} installieren`;
      status.innerHTML = `Installiert: <strong>${VERSION}</strong> · Neu verfügbar: <strong>${latestVersion}</strong>`;
    } else {
      status.innerHTML = `Installierte Version: <strong>${VERSION}</strong>` + (manual ? ' – das ist die neueste.' : '');
    }
  }

  async function installUpdate() {
    if ((T.state === 'running' || T.state === 'paused') && !confirm('Der Timer läuft. Trotzdem jetzt aktualisieren?')) return;
    $('#updateStatus').textContent = 'Update wird installiert …';
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update().catch(() => {});
      }
    } catch (_) { /* trotzdem neu laden */ }
    location.replace(`./?v=${encodeURIComponent(latestVersion || Date.now())}#/info`);
  }

  $('#btnCheckUpdate').addEventListener('click', () => checkForUpdate(true));
  $('#btnUpdate').addEventListener('click', installUpdate);
  setTimeout(() => checkForUpdate(false), 1500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && T.state !== 'running') checkForUpdate(false);
  });

  // ------------------------------------------------------------------
  // Navigation (Hash-Routing)
  // ------------------------------------------------------------------
  let currentView = 'timer';
  const views = {
    timer: '#view-timer', profiles: '#view-profiles', edit: '#view-edit',
    settings: '#view-settings', info: '#view-info', privacy: '#view-privacy',
  };
  const tabOf = { timer: 'timer', profiles: 'profiles', edit: 'profiles', settings: 'settings', info: 'info', privacy: 'info' };

  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    let view = 'timer';
    if (h === 'profile') { view = 'profiles'; renderProfiles(); }
    else if (h.startsWith('profil/')) {
      view = 'edit';
      const id = decodeURIComponent(h.slice(7));
      openEditor(id === 'neu' ? null : id);
    }
    else if (h === 'einstellungen') view = 'settings';
    else if (h === 'info') view = 'info';
    else if (h === 'datenschutz') view = 'privacy';

    currentView = view;
    document.body.classList.toggle('on-timer', view === 'timer');
    document.body.classList.remove('menu-open');
    Object.entries(views).forEach(([k, sel]) => { $(sel).hidden = k !== view; });
    $$('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tabOf[view]));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && view !== 'timer') meta.setAttribute('content', '#111418');
    if (view === 'timer') { lastKey = ''; render(); }
    else window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  // ------------------------------------------------------------------
  // Start
  // ------------------------------------------------------------------
  if (!profiles.some(p => p.id === activeId)) { activeId = profiles[0].id; saveActive(); }
  saveProfiles();
  resetTimer();
  route();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
})();

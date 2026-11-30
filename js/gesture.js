// Hands-free control — drive the whole site with hand gestures, no mouse required.
//
// Uses the same on-device MediaPipe HandLandmarker already vendored for the Live Mirror
// (/training-4D/rt/vendor/mediapipe + /rt/models/hand_landmarker.task, two hands, 21 landmarks each).
// Tracking runs in WebAssembly in this browser: no camera frames ever leave this machine.
//
// It works on every tab without per-tab wiring by SYNTHESISING real input events
// (pointermove / pointerdown+up / click / wheel) at the cursor position, so whatever is
// under the cursor — a 3D canvas with OrbitControls, a button, a slider, a scroll area —
// reacts exactly as it would to a mouse.
//
// Camera is OFF until the person clicks the "✋ Hands-free" header chip and grants permission.
//
// Gestures (see the in-app Gesture Guide for the illustrated version):
//   • Point (index finger out)            → move the cursor
//   • Pinch (thumb + index tap)            → click what the cursor is on
//   • Pinch and hold, then move            → drag (rotate a 3D model, drag a slider)
//   • Open palm, move up / down            → scroll the panel under the cursor
//   • Open palm, quick flick left / right  → previous / next tab
//   • Two hands, move apart / together     → zoom in / out
//   • Two hands pinch, make a box          → select / frame that area
//   • Both open palms, hold ~1.5 s         → turn hands-free OFF (hands-free)

const LS = 'gx-settings';
const DEF = {
  on: false,          // master enable (camera running)
  preview: true,      // show the small camera preview
  mirror: true,       // mirror the camera (natural "my right = screen right")
  sens: 1,            // overall sensitivity multiplier
  g: { cursor: true, click: true, drag: true, scroll: true, tabs: true, zoom: true, area: true, offgesture: true },
};
const load = () => { try { return { ...DEF, ...(JSON.parse(localStorage.getItem(LS) || 'null') || {}), g: { ...DEF.g, ...(JSON.parse(localStorage.getItem(LS) || '{}').g || {}) } }; } catch { return { ...DEF }; } };
const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch { /* storage blocked */ } };

// MediaPipe hand-landmark indices
const WRIST = 0, THUMB_TIP = 4, THUMB_IP = 3, INDEX_MCP = 5, INDEX_PIP = 6, INDEX_TIP = 8,
  MID_MCP = 9, MID_PIP = 10, MID_TIP = 12, RING_PIP = 14, RING_TIP = 16, PINKY_PIP = 18, PINKY_TIP = 20;

let S = load();
let hl = null, video = null, stream = null, raf = 0, booting = false, lastDetect = 0;
const el = {};          // overlay DOM elements
let onToggleStart = 0;   // timestamp both-palms-off gesture began

// ---- small helpers -------------------------------------------------------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const d2 = (a, b) => { const dx = a.x - b.x, dy = a.y - b.y; return Math.hypot(dx, dy); };
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const now = () => performance.now();

// exponential smoothing on the cursor to kill jitter
const sm = { x: null, y: null };
function smooth(x, y, a) { sm.x = sm.x == null ? x : sm.x + (x - sm.x) * a; sm.y = sm.y == null ? y : sm.y + (y - sm.y) * a; return [sm.x, sm.y]; }

// ---- gesture reading from 21 landmarks -----------------------------------
function readHand(lm) {
  const scale = d2(lm[WRIST], lm[MID_MCP]) || 1e-3;         // hand size, for scale-free thresholds
  const ext = (tip, pip) => d2(lm[tip], lm[WRIST]) > d2(lm[pip], lm[WRIST]) * 1.02; // finger straightened out
  const index = ext(INDEX_TIP, INDEX_PIP), middle = ext(MID_TIP, MID_PIP), ring = ext(RING_TIP, RING_PIP), pinky = ext(PINKY_TIP, PINKY_PIP);
  const thumb = d2(lm[THUMB_TIP], lm[INDEX_MCP]) > d2(lm[THUMB_IP], lm[INDEX_MCP]) * 1.05;
  const openCount = (index ? 1 : 0) + (middle ? 1 : 0) + (ring ? 1 : 0) + (pinky ? 1 : 0) + (thumb ? 1 : 0);
  const pinchDist = d2(lm[THUMB_TIP], lm[INDEX_TIP]) / scale;
  const pinch = pinchDist < 0.55;                            // thumb + index tips together
  let g = 'rest';
  if (pinch) g = 'pinch';
  else if (openCount >= 4) g = 'palm';
  else if (index && !middle && !ring && !pinky) g = 'point';
  else if (openCount <= 1) g = 'fist';
  // cursor anchor: index fingertip when pointing/pinching, else palm centre (middle MCP)
  const a = (g === 'point' || g === 'pinch') ? lm[INDEX_TIP] : lm[MID_MCP];
  return { g, openCount, pinch, pinchDist, ax: a.x, ay: a.y, wrist: lm[WRIST] };
}

// map a normalised landmark coord (0..1 in the video) to a viewport pixel
function toView(nx, ny) {
  const x = (S.mirror ? 1 - nx : nx);
  // use a slightly zoomed-in active box so the edges are reachable without going off-frame
  const pad = 0.12;
  const vx = clamp((x - pad) / (1 - 2 * pad), 0, 1) * innerWidth;
  const vy = clamp((ny - pad) / (1 - 2 * pad), 0, 1) * innerHeight;
  return [vx, vy];
}

// ---- synthesised input events (this is what makes it work site-wide) -----
function elAt(x, y) { el.cursor.style.pointerEvents = 'none'; return document.elementFromPoint(x, y); }
function fire(type, x, y, opts = {}) {
  const t = elAt(x, y); if (!t) return null;
  const common = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window, ...opts };
  if (type === 'wheel') t.dispatchEvent(new WheelEvent('wheel', common));
  else t.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, ...common }));
  // mouse-event twin for listeners that only bind mouse*
  if (type === 'pointermove') t.dispatchEvent(new MouseEvent('mousemove', common));
  if (type === 'pointerdown') t.dispatchEvent(new MouseEvent('mousedown', { ...common, button: 0 }));
  if (type === 'pointerup') t.dispatchEvent(new MouseEvent('mouseup', { ...common, button: 0 }));
  return t;
}
function doClick(x, y) {
  const t = elAt(x, y); if (!t) return;
  const c = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window, button: 0 };
  t.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1, ...c }));
  t.dispatchEvent(new MouseEvent('mousedown', c));
  t.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0, ...c }));
  t.dispatchEvent(new MouseEvent('mouseup', c));
  t.dispatchEvent(new MouseEvent('click', c));
  const f = t.closest?.('a,button,[tabindex],input,select,textarea,summary'); if (f?.focus) try { f.focus(); } catch { /* ignore */ }
  flash(x, y);
}

// ---- interaction state machine -------------------------------------------
const I = {
  cx: innerWidth / 2, cy: innerHeight / 2,     // current cursor
  mode: 'idle',                                 // idle | drag | scroll
  dragT: 0, dragMoved: 0, dragX: 0, dragY: 0,   // pinch timing
  dragEl: null,
  palmY: null, palmX: null, palmT: 0,           // palm swipe/scroll tracking
  twoBase: null, swipeLock: 0, zoomAccum: 0,
  areaStart: null,
};

function handleOne(h) {
  const [vx, vy] = toView(h.ax, h.ay);
  const [cx, cy] = smooth(vx, vy, 0.4 * S.sens + 0.2);
  I.cx = cx; I.cy = cy;
  moveCursor(cx, cy, h.g);
  if (S.g.cursor) fire('pointermove', cx, cy, { buttons: I.mode === 'drag' ? 1 : 0 });

  // ---- pinch: click (tap) or drag (hold + move) ----
  if (h.g === 'pinch') {
    if (I.mode !== 'drag') {
      if (!I.dragT) { I.dragT = now(); I.dragX = cx; I.dragY = cy; I.dragMoved = 0; }
      I.dragMoved = Math.max(I.dragMoved, Math.hypot(cx - I.dragX, cy - I.dragY));
      if (S.g.drag && (now() - I.dragT > 160) && I.dragMoved > 10) {       // becomes a drag
        I.mode = 'drag'; I.dragEl = elAt(I.dragX, I.dragY);
        fire('pointerdown', I.dragX, I.dragY, { buttons: 1 });
        hud('drag');
      }
    } else if (S.g.drag) {
      fire('pointermove', cx, cy, { buttons: 1 });
    }
    return;
  }
  // pinch released
  if (I.dragT) {
    if (I.mode === 'drag') { fire('pointerup', cx, cy, { buttons: 0 }); I.mode = 'idle'; }
    else if (S.g.click && now() - I.dragT < 400 && I.dragMoved < 18) { doClick(I.dragX, I.dragY); hud('click'); }
    I.dragT = 0; I.dragMoved = 0; I.dragEl = null;
  }

  // ---- open palm: scroll (vertical) + flick to change tab (horizontal) ----
  if (h.g === 'palm') {
    const t = now();
    if (I.palmY != null && t - I.palmT < 120) {
      const dy = cy - I.palmY, dx = cx - I.palmX;
      if (S.g.tabs && Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 1.6 && t - I.swipeLock > 650) {
        changeTab(dx > 0 ? 1 : -1); I.swipeLock = t; hud(dx > 0 ? 'next tab' : 'prev tab');
      } else if (S.g.scroll && Math.abs(dy) > 2) {
        const t2 = elAt(cx, cy); if (t2) t2.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -dy * 2.4 * S.sens, clientX: cx, clientY: cy }));
        hud('scroll');
      }
    }
    I.palmY = cy; I.palmX = cx; I.palmT = t; I.mode = 'scroll';
  } else { I.palmY = null; if (I.mode === 'scroll') I.mode = 'idle'; }

  if (h.g === 'point') hud('point');
  else if (h.g === 'rest' || h.g === 'fist') hud(h.g === 'fist' ? 'hold' : 'ready');
}

function handleTwo(hands) {
  // midpoint cursor between the two palms
  const a = toView(hands[0].ax, hands[0].ay), b = toView(hands[1].ax, hands[1].ay);
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  moveCursor(mx, my, 'two'); I.cx = mx; I.cy = my;
  const span = Math.hypot(a[0] - b[0], a[1] - b[1]);
  const bothPinch = hands[0].pinch && hands[1].pinch;
  const bothPalm = hands[0].g === 'palm' && hands[1].g === 'palm';

  // both open palms held ~1.5s → turn hands-free off
  if (S.g.offgesture && bothPalm) { if (!onToggleStart) onToggleStart = now(); else if (now() - onToggleStart > 1500) { onToggleStart = 0; stop(); return; } hud('release to stay · hold to turn off'); }
  else onToggleStart = 0;

  // both pinch → area select box spanning the two index tips
  if (S.g.area && bothPinch) {
    I.areaStart = true; I.areaA = a; I.areaB = b;
    showBox(a[0], a[1], b[0], b[1]); hud('select area'); I.twoBase = null; return;
  } else if (I.areaStart) { commitBox(I.areaA, I.areaB); I.areaStart = false; }

  // otherwise → zoom by change in hand separation
  if (S.g.zoom) {
    if (I.twoBase == null) I.twoBase = span;
    const dz = span - I.twoBase;
    if (Math.abs(dz) > 6) {
      const t = elAt(mx, my);
      if (t) t.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -dz * 1.8 * S.sens, clientX: mx, clientY: my, ctrlKey: true }));
      pageZoom(dz > 0 ? 1 : -1, mx, my);           // fallback magnifier for plain pages
      I.twoBase = span; hud(dz > 0 ? 'zoom in' : 'zoom out');
    }
  }
}

// CSS-zoom fallback so plain content pages (not just 3D canvases) respond to the zoom gesture
let pz = 1;
function pageZoom(dir, x, y) {
  const host = document.elementFromPoint(x, y);
  const canvas = host?.closest?.('canvas');
  if (canvas) return;                                // 3D/2D canvases handle their own wheel zoom
  pz = clamp(pz + dir * 0.04 * S.sens, 1, 2.2);
  const main = document.querySelector('main.mode:not([hidden])') || document.body;
  main.style.transformOrigin = `${x}px ${y}px`;
  main.style.transform = pz > 1.01 ? `scale(${pz.toFixed(3)})` : '';
}

function changeTab(dir) {
  const tabs = [...document.querySelectorAll('.tabs button')].filter((b) => b.offsetParent !== null);
  const i = tabs.findIndex((b) => b.getAttribute('aria-selected') === 'true');
  const n = tabs[clamp((i < 0 ? 0 : i) + dir, 0, tabs.length - 1)];
  if (n) n.click();
}

// ---------------------------------------------------------------- overlay UI
function moveCursor(x, y, g) {
  el.cursor.style.transform = `translate(${x}px,${y}px)`;
  el.cursor.dataset.g = g;
}
function flash(x, y) {
  const r = document.createElement('div'); r.className = 'gx-ripple'; r.style.left = x + 'px'; r.style.top = y + 'px';
  el.root.appendChild(r); setTimeout(() => r.remove(), 450);
}
let hudT = 0;
function hud(txt) { el.hud.textContent = txt; el.hud.classList.add('on'); clearTimeout(hudT); hudT = setTimeout(() => el.hud.classList.remove('on'), 900); }
function showBox(x0, y0, x1, y1) { const b = el.box; b.hidden = false; b.style.left = Math.min(x0, x1) + 'px'; b.style.top = Math.min(y0, y1) + 'px'; b.style.width = Math.abs(x1 - x0) + 'px'; b.style.height = Math.abs(y1 - y0) + 'px'; }
function commitBox(a, b) {
  el.box.hidden = true;
  const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]);
  if (w < 24 && h < 24) { doClick(x, y); return; }        // tiny box = a click
  const host = document.elementFromPoint(x, y);
  const canvas = host?.closest?.('canvas');
  if (canvas) { for (let i = 0; i < 6; i++) canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -40, clientX: x, clientY: y })); return; }
  pz = clamp(1 + 420 / Math.max(120, Math.max(w, h)) * 0.22, 1, 2.4);
  const main = document.querySelector('main.mode:not([hidden])') || document.body;
  main.style.transformOrigin = `${x}px ${y}px`; main.style.transform = `scale(${pz.toFixed(3)})`;
}

// ---------------------------------------------------------------- main loop
function tick() {
  if (!S.on) return;
  raf = requestAnimationFrame(tick);
  if (!video || video.readyState < 2) return;
  const t = now(); if (t - lastDetect < 33) return; lastDetect = t;    // cap ~30fps
  let res; try { res = hl.detectForVideo(video, t); } catch { return; }
  const hands = (res?.landmarks || []).map(readHand);
  el.dot.textContent = hands.length ? '●'.repeat(hands.length) : '○';
  if (hands.length >= 2) { el.cursor.classList.add('two'); handleTwo(hands); }
  else { el.cursor.classList.remove('two'); I.twoBase = null; if (I.areaStart) { commitBox(I.areaA || [I.cx, I.cy], I.areaB || [I.cx, I.cy]); I.areaStart = false; } if (hands.length === 1) handleOne(hands[0]); else { onToggleStart = 0; hud('show a hand'); } }
}

// ---------------------------------------------------------------- start/stop
async function start() {
  if (booting || S.on) return; booting = true;
  setChip('starting…');
  try {
    if (!hl) {
      const { FilesetResolver, HandLandmarker } = await import('/training-4D/rt/vendor/mediapipe/vision_bundle.mjs');
      const fs = await FilesetResolver.forVisionTasks('/training-4D/rt/vendor/mediapipe/wasm');
      hl = await HandLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: '/training-4D/rt/models/hand_landmarker.task', delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2 });
    }
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
    video = el.video; video.srcObject = stream; await video.play();
    S.on = true; save();
    el.root.classList.add('on'); el.preview.hidden = !S.preview;
    setChip('on');
    lastDetect = 0; raf = requestAnimationFrame(tick);
    hud('hands-free on — point to move');
  } catch (e) {
    setChip('off');
    el.root.classList.remove('on');
    alert('Hands-free needs camera access in this browser.\n\n' + (e?.message || e) + '\n\nNothing leaves your device — tracking runs on-device in WebAssembly.');
  } finally { booting = false; }
}
function stop() {
  S.on = false; save(); cancelAnimationFrame(raf); raf = 0;
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  if (video) video.srcObject = null;
  el.root.classList.remove('on'); el.box.hidden = true;
  const main = document.querySelector('main.mode'); if (main) main.style.transform = ''; pz = 1;
  setChip('off');
}
function setChip(state) {
  const b = $('#gx-open'); if (!b) return;
  b.classList.toggle('active', state === 'on');
  b.innerHTML = `✋ Hands-free${state === 'on' ? ' <span class="gx-live">● live</span>' : state === 'starting…' ? ' …' : ''}`;
}

// ---------------------------------------------------------------- guide panel
const STEPS = [
  ['👉', 'Point', 'Hold up just your index finger. The ring cursor follows your fingertip anywhere on screen.'],
  ['🤏', 'Pinch = click', 'Touch thumb and index tip together and release — a quick tap clicks whatever the cursor is on.'],
  ['🤏➡', 'Pinch-hold = drag', 'Pinch and keep holding while you move: drags. Use it to rotate a 3D model, move a slider, or pan.'],
  ['🖐↕', 'Palm up / down = scroll', 'Open your whole hand and move it up or down to scroll the panel under the cursor.'],
  ['🖐↔', 'Palm flick = change tab', 'Open hand, quick flick left or right → previous / next tab across the top.'],
  ['🙌↔', 'Two hands apart / together = zoom', 'Show both hands; move them apart to zoom in, together to zoom out (3D views and the page).'],
  ['🙌🤏', 'Two-hand pinch box = select area', 'Pinch with both hands and spread them into a box to frame and zoom an area; a tiny box is a click.'],
  ['🖐🖐', 'Both palms, hold = turn OFF', 'Show both open palms and hold ~1.5 s to switch hands-free off without touching the mouse.'],
];
function guideHtml() {
  return `<div class="gx-guide-in">
    <div class="gx-guide-hd"><h2>Hands-free — gesture guide</h2><button class="gx-x" id="gx-guide-x" aria-label="Close">✕</button></div>
    <p class="fine">Drive the whole site with your hands — no mouse. Tracking runs on-device in WebAssembly; <b>no camera frames ever leave this machine</b>. Camera starts only when you turn it on.</p>
    <div class="gx-cards">${STEPS.map(([i, t, d]) => `<div class="gx-card"><div class="gx-ic">${i}</div><div><b>${esc(t)}</b><p class="fine">${esc(d)}</p></div></div>`).join('')}</div>
    <div class="gx-set">
      <h3>Switch things on and off</h3>
      <label class="gx-row"><span>Hands-free (camera)</span><input type="checkbox" id="gx-on"></label>
      <label class="gx-row"><span>Show camera preview</span><input type="checkbox" id="gx-prev"></label>
      <label class="gx-row"><span>Mirror the camera</span><input type="checkbox" id="gx-mir"></label>
      <label class="gx-row"><span>Sensitivity</span><input type="range" id="gx-sens" min="0.4" max="2" step="0.1"></label>
      <div class="gx-grid">
        ${Object.entries({ cursor: 'Point → move cursor', click: 'Pinch → click', drag: 'Pinch-hold → drag', scroll: 'Palm → scroll', tabs: 'Flick → change tab', zoom: 'Two hands → zoom', area: 'Two-hand box → select', offgesture: 'Both palms → turn off' }).map(([k, label]) => `<label class="gx-row"><span>${label}</span><input type="checkbox" data-g="${k}"></label>`).join('')}
      </div>
    </div>
  </div>`;
}
function openGuide() {
  el.guide.innerHTML = guideHtml(); el.guide.hidden = false;
  const r = () => {
    $('#gx-on').checked = S.on; $('#gx-prev').checked = S.preview; $('#gx-mir').checked = S.mirror; $('#gx-sens').value = S.sens;
    el.guide.querySelectorAll('[data-g]').forEach((c) => { c.checked = !!S.g[c.dataset.g]; });
  };
  r();
  $('#gx-guide-x').onclick = () => { el.guide.hidden = true; };
  el.guide.onclick = (e) => { if (e.target === el.guide) el.guide.hidden = true; };
  $('#gx-on').onchange = (e) => { e.target.checked ? start() : stop(); };
  $('#gx-prev').onchange = (e) => { S.preview = e.target.checked; save(); el.preview.hidden = !(S.preview && S.on); };
  $('#gx-mir').onchange = (e) => { S.mirror = e.target.checked; save(); el.video.style.transform = S.mirror ? 'scaleX(-1)' : ''; };
  $('#gx-sens').oninput = (e) => { S.sens = +e.target.value; save(); };
  el.guide.querySelectorAll('[data-g]').forEach((c) => (c.onchange = () => { S.g[c.dataset.g] = c.checked; save(); }));
}

// ---------------------------------------------------------------- build UI
function build() {
  // header chip (next to Search / Draw / Player)
  const chips = document.querySelector('header .chips');
  if (chips && !$('#gx-open')) {
    const b = document.createElement('button');
    b.className = 'chip mp-btn'; b.id = 'gx-open'; b.title = 'Hands-free control — drive the site with hand gestures (camera, on-device)';
    b.innerHTML = '✋ Hands-free';
    b.onclick = () => (S.on ? openGuide() : start());
    b.oncontextmenu = (e) => { e.preventDefault(); openGuide(); };
    const sq = document.querySelector('header .chips .sq-btn'); chips.insertBefore(b, sq ? sq.nextSibling : chips.firstChild);
    // long-press / right-click opens the guide; normal click starts. Add a tiny "guide" affordance:
    b.addEventListener('dblclick', openGuide);
  }
  // overlay root
  const root = document.createElement('div'); root.id = 'gx-root'; root.innerHTML = `
    <div id="gx-cursor"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="13"/><circle cx="20" cy="20" r="2.5"/></svg></div>
    <div id="gx-box" hidden></div>
    <div id="gx-hud"></div>
    <div id="gx-preview" hidden>
      <video id="gx-video" playsinline muted></video>
      <div id="gx-dot">○</div>
      <div class="gx-ptitle">on-device · no frames leave this device</div>
      <button id="gx-guidebtn" title="Gesture guide">?</button>
      <button id="gx-stop" title="Turn hands-free off">✕</button>
    </div>
    <div id="gx-guide" hidden></div>`;
  document.body.appendChild(root);
  Object.assign(el, {
    root, cursor: $('#gx-cursor'), box: $('#gx-box'), hud: $('#gx-hud'),
    preview: $('#gx-preview'), video: $('#gx-video'), dot: $('#gx-dot'), guide: $('#gx-guide'),
  });
  el.video.style.transform = S.mirror ? 'scaleX(-1)' : '';
  $('#gx-guidebtn').onclick = openGuide;
  $('#gx-stop').onclick = stop;
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.guide.hidden) el.guide.hidden = true; });
  // first-time hint on the chip
  try { if (!localStorage.getItem('gx-seen')) { const b = $('#gx-open'); if (b) b.classList.add('gx-pulse'); localStorage.setItem('gx-seen', '1'); } } catch { /* ignore */ }
}

export function initGestures() {
  if (window.__gxInit) return; window.__gxInit = true;
  const go = () => { build(); S.on = false; }; // never auto-start the camera
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', go); else go();
}

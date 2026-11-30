// Pointer-based navigation for every 3D view (Atlas, Motion Lab, Brain):
//   - wheel / pinch zooms toward the point under the pointer (not the screen centre)
//   - pressing on a structure makes it the rotation centre: the view glides so
//     that point becomes the pivot, then dragging rotates around it
//   - double-click flies in to the point under the pointer
//   - right-drag (or Shift+drag) pans; keys: + / - zoom, arrows rotate, 0 resets
// pick(event) returns a THREE.Vector3 on a visible surface, or null.

import * as THREE from 'three';

export function pointerControls({ controls, camera, canvas, pick, onReset }) {
  controls.zoomToCursor = true;          // three r160: dolly toward the cursor ray
  controls.screenSpacePanning = true;
  controls.minDistance = 0.005;          // close enough to read a single foramen
  controls.maxDistance = 30;
  controls.zoomSpeed = 1.2;
  controls.rotateSpeed = 0.8;
  let anim = null, orbitAtPointer = true;
  const home = { p: camera.position.clone(), t: controls.target.clone() };

  const glide = (newTarget, newPos, ms = 200) => {
    const t0 = performance.now(), fromT = controls.target.clone(), fromP = camera.position.clone();
    anim = () => {
      const k = Math.min(1, (performance.now() - t0) / ms), e = 1 - (1 - k) ** 3;
      controls.target.lerpVectors(fromT, newTarget, e); camera.position.lerpVectors(fromP, newPos, e);
      if (k >= 1) anim = null;
    };
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!orbitAtPointer || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
    const hit = pick(e); if (!hit) return;
    // pan (camera and target move together) so the pressed point becomes the pivot; view direction is unchanged
    const delta = hit.clone().sub(controls.target);
    if (delta.length() < 1e-4) return;
    glide(hit, camera.position.clone().add(delta));
  });
  canvas.addEventListener('dblclick', (e) => {
    const hit = pick(e); if (!hit) return;
    const dir = camera.position.clone().sub(controls.target).normalize();
    const dist = Math.max(0.06, camera.position.distanceTo(hit) * 0.45);
    glide(hit, hit.clone().add(dir.multiplyScalar(dist)), 380);
  });
  canvas.tabIndex = canvas.tabIndex >= 0 ? canvas.tabIndex : 0;
  canvas.addEventListener('keydown', (e) => {
    const off = camera.position.clone().sub(controls.target);
    if (e.key === '+' || e.key === '=') camera.position.copy(controls.target.clone().add(off.multiplyScalar(0.8)));
    else if (e.key === '-') camera.position.copy(controls.target.clone().add(off.multiplyScalar(1.25)));
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { off.applyAxisAngle(new THREE.Vector3(0, 1, 0), (e.key === 'ArrowLeft' ? 1 : -1) * 0.12); camera.position.copy(controls.target.clone().add(off)); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { const ax = new THREE.Vector3().crossVectors(camera.up, off).normalize(); off.applyAxisAngle(ax, (e.key === 'ArrowUp' ? 1 : -1) * 0.12); camera.position.copy(controls.target.clone().add(off)); }
    else if (e.key === '0') { glide(home.t.clone(), home.p.clone(), 300); onReset?.(); }
    else return;
    e.preventDefault();
  });
  return {
    tick() { anim?.(); },
    setHome() { home.p.copy(camera.position); home.t.copy(controls.target); },
    set orbitAtPointer(v) { orbitAtPointer = v; }, get orbitAtPointer() { return orbitAtPointer; },
    flyTo(target, dist) { const dir = camera.position.clone().sub(controls.target).normalize(); glide(target.clone(), target.clone().add(dir.multiplyScalar(dist)), 380); },
  };
}

// surface point under the pointer for a list of meshes (respecting clipping when given)
export function surfacePicker(camera, canvas, meshesFn, accept = () => true) {
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  return (e) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(meshesFn(), false).find((h) => accept(h.point));
    return hit ? hit.point.clone() : null;
  };
}

// Auto centre, for every 3D view: a floating "⌖ Centre" button (top right of the view, key C on the view) that glides
// the camera so everything currently visible is centred and fills the view, keeping the current viewing angle; and a
// "Follow" toggle that keeps the visible model centred while it moves (walks, jumps, animates). objects() returns the
// Object3D roots to frame; only meshes/lines/points that are actually visible count (halos and userData.noFit skipped).
export function autoCentre({ canvas, camera, controls, objects, host = canvas.parentElement, margin = 1.08, before }) {
  const box = new THREE.Box3(), tmp = new THREE.Box3();
  const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const measure = () => {
    box.makeEmpty();
    for (const root of objects() || []) {
      if (!root || !shown(root)) continue;
      root.traverseVisible((o) => {
        if (!(o.isMesh || o.isLine || o.isPoints) || o.isSprite || o.userData.halo || o.userData.noFit) return;
        let bb;
        if (o.isInstancedMesh) { if (!o.boundingBox) o.computeBoundingBox(); bb = o.boundingBox; }
        else { const g = o.geometry; if (!g?.attributes?.position) return; if (!g.boundingBox) g.computeBoundingBox(); bb = g.boundingBox; }
        if (!bb || bb.isEmpty()) return;
        o.updateWorldMatrix(true, false);
        box.union(tmp.copy(bb).applyMatrix4(o.matrixWorld));
      });
    }
    return box;
  };
  let raf = 0;
  const glide = (t1, p1, ms) => {
    cancelAnimationFrame(raf);
    const t0 = performance.now(), ft = controls.target.clone(), fp = camera.position.clone();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / ms), e = 1 - (1 - k) ** 3;
      controls.target.lerpVectors(ft, t1, e); camera.position.lerpVectors(fp, p1, e);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    step();
    clearTimeout(glide.to); glide.to = setTimeout(() => { cancelAnimationFrame(raf); controls.target.copy(t1); camera.position.copy(p1); }, ms + 150); // slow GPU: land anyway
  };
  const centre = (ms = 450) => {
    before?.();
    const b = measure(); if (b.isEmpty()) return null;
    const c = b.getCenter(new THREE.Vector3()), r = Math.max(1e-3, b.getSize(new THREE.Vector3()).length() / 2);
    const v = THREE.MathUtils.degToRad(camera.fov || 40) / 2, h = Math.atan(Math.tan(v) * (camera.aspect || 1));
    let dist = (r * margin) / Math.sin(Math.min(v, h));
    dist = THREE.MathUtils.clamp(dist, controls.minDistance || 0, Number.isFinite(controls.maxDistance) ? controls.maxDistance : dist);
    const dir = camera.position.clone().sub(controls.target); if (dir.lengthSq() < 1e-12) dir.set(0, 0, 1); dir.normalize();
    glide(c, c.clone().add(dir.multiplyScalar(dist)), ms);
    return { center: c, radius: r, dist };
  };
  // follow: shift camera + target together toward the visible centre (view angle and distance unchanged)
  let follow = false, goal = null, lastM = 0;
  const followStep = () => {
    if (!follow) return;
    requestAnimationFrame(followStep);
    if (!canvas.offsetParent && !canvas.getClientRects().length) return; // view hidden
    const now = performance.now();
    if (now - lastM > 120) { lastM = now; const b = measure(); goal = b.isEmpty() ? null : b.getCenter(goal || new THREE.Vector3()); }
    if (!goal) return;
    const d = goal.clone().sub(controls.target).multiplyScalar(0.12);
    if (d.lengthSq() > 1e-12) { controls.target.add(d); camera.position.add(d); }
  };
  const setFollow = (on) => { follow = !!on; fb.classList.toggle('on', follow); fb.setAttribute('aria-pressed', String(follow)); if (follow) { before?.(); followStep(); } };

  if (host && getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const bar = document.createElement('div'); bar.className = 'vc-bar';
  bar.innerHTML = '<button type="button" class="vc-btn vc-centre" title="Auto centre: fit everything visible in the middle of the view (key C)">⌖ Centre</button>'
    + '<button type="button" class="vc-btn vc-follow" aria-pressed="false" title="Keep the model centred while it moves">Follow</button>';
  host?.appendChild(bar);
  const cb = bar.querySelector('.vc-centre'), fb = bar.querySelector('.vc-follow');
  for (const b of [cb, fb]) b.addEventListener('pointerdown', (e) => e.stopPropagation());
  cb.onclick = () => centre();
  fb.onclick = () => setFollow(!follow);
  if (!(canvas.tabIndex >= 0)) canvas.tabIndex = 0;
  canvas.addEventListener('keydown', (e) => { if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey) { centre(); e.preventDefault(); } });
  const api = { centre, measure, setFollow, get follow() { return follow; }, bar, canvas, camera, controls };
  (window.__vc ||= []).push(api); // test/debug handle: one per 3D view
  return api;
}

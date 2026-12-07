// ROM tracker: every joint, every plane and axis, one movement or many at a time.
//
// Shared by the Live mirror (camera) and Motion Lab (camera, Demo, Biomechanics Studio). Pure geometry on the 33
// pose landmarks (MediaPipe order); works on any object with x, y, z, in any world frame and either handedness,
// because every axis is built from the body itself:
//   thorax frame  up = mid-hip -> mid-shoulder, right = left -> right shoulder (made perpendicular), forward = the
//                 side the nose and toes are on
//   pelvis frame  right = left -> right hip, up = trunk up made perpendicular, forward on the chest side
//   gravity       `down` from the caller (camera world: +y; Motion Lab: -y)
// Cross products are taken in the body's own (right, up, forward) coordinates, so a mirrored or y-down world gives
// the same numbers. Each movement is the angle of a segment inside one anatomical plane of its parent segment, with
// the plane's axis named (sagittal plane / frontal axis, frontal plane / sagittal axis, transverse plane / vertical
// or long axis). A reading only counts toward range of motion when:
//   - every landmark it needs is seen (visibility >= 0.5)
//   - the segment stays within the plane tolerance (out-of-plane angle), so a flexion reading is not an abduction
//   - the test position holds where one is needed (rotation needs the elbow / knee bent 60-120 degrees)
//   - strict mode: no compensation over its limit (for example trunk lean during shoulder flexion)
// "Held" end range = the furthest position kept still (within 1.5 degrees) for 0.6 s, the goniometer equivalent;
// "peak" is the furthest filtered reading. Trials are detected automatically (out of neutral and back).
// Single-camera depth is estimated, so a movement whose motion is mostly toward / away from the camera reads less
// reliably: the view-quality figure says how much of the movement is across the image. Not validated against a
// goniometer or motion capture (gate V1). Reference / learning tool, not a clinical measurement.

import { OneEuro } from './kinematics.js';

// ------------------------------------------------------------------ vector maths (arrays)
const P = (p) => (p && Number.isFinite(p.x) ? [p.x, p.y, p.z ?? 0] : null);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const n = len(a); return n > 1e-12 ? sc(a, 1 / n) : [0, 0, 0]; };
const perp = (v, a) => sub(v, sc(a, dot(v, a))); // v without its component along unit a
const neg = (a) => sc(a, -1);
const mid = (a, b) => sc(add(a, b), 0.5);
const D = 180 / Math.PI;
const clamp1 = (x) => Math.max(-1, Math.min(1, x));
const inPlane = (v, e0, e1) => Math.atan2(dot(v, e1), dot(v, e0)) * D; // angle from e0 toward e1
const outOf = (v, n) => Math.asin(Math.min(1, Math.abs(dot(unit(v), n)))) * D; // angle of v out of the plane with normal n
const between = (a, b) => Math.acos(clamp1(dot(unit(a), unit(b)))) * D;
const wrapFlex = (a) => (a < -100 ? a + 360 : a); // past 180 overhead the angle keeps counting instead of jumping to -180

export function bodyFrame(w, opt = {}) {
  const ls = P(w[11]), rs = P(w[12]), lh = P(w[23]), rh = P(w[24]);
  if (!ls || !rs || !lh || !rh) return null;
  const mS = mid(ls, rs), mH = mid(lh, rh);
  const up = unit(sub(mS, mH));
  const right = unit(perp(sub(rs, ls), up));
  let fwd = unit(cross(up, right));
  let s = 0; // anatomical forward: nose and toes are in front
  if (P(w[0])) s += dot(sub(P(w[0]), mS), fwd);
  for (const [h, t] of [[29, 31], [30, 32]]) if (P(w[h]) && P(w[t])) s += dot(sub(P(w[t]), P(w[h])), fwd);
  if (s < 0) fwd = neg(fwd);
  const pRight = unit(sub(rh, lh)), pUp = unit(perp(up, pRight));
  let pFwd = unit(cross(pUp, pRight)); if (dot(pFwd, fwd) < 0) pFwd = neg(pFwd);
  const gUp = unit(neg(opt.down || [0, 1, 0]));
  return { mS, mH, up, right, fwd, pRight, pUp, pFwd, gUp, view: opt.view ? unit(opt.view) : null, camX: opt.camX ? unit(opt.camX) : null };
}
const toC = (v, F) => [dot(v, F.right), dot(v, F.up), dot(v, F.fwd)];
const fromC = (c, F) => add(add(sc(F.right, c[0]), sc(F.up, c[1])), sc(F.fwd, c[2]));
const crossBody = (a, b, F) => fromC(cross(toC(a, F), toC(b, F)), F); // handedness-safe cross product

const IDX = (k) => (k === 'l'
  ? { sh: 11, el: 13, wr: 15, pk: 17, ix: 19, hp: 23, kn: 25, an: 27, he: 29, to: 31, ear: 7 }
  : { sh: 12, el: 14, wr: 16, pk: 18, ix: 20, hp: 24, kn: 26, an: 28, he: 30, to: 32, ear: 8 });
const TRUNK = [11, 12, 23, 24];

// ------------------------------------------------------------------ the movements
// plane: sagittal (axis: frontal / mediolateral), frontal (axis: sagittal / anteroposterior), transverse (axis:
// vertical, or the segment's own long axis for rotations). pos / neg = what a positive / negative reading means.
export const PLANES = {
  sagittal: { name: 'Sagittal', axis: 'frontal (mediolateral) axis', colour: '#ff6b81', view: 'side-on to the camera' },
  frontal: { name: 'Frontal', axis: 'sagittal (anteroposterior) axis', colour: '#6fd3ff', view: 'facing the camera' },
  transverse: { name: 'Transverse', axis: 'vertical / long axis', colour: '#7dff9a', view: 'a camera above is ideal; facing the camera this motion is mostly in depth' },
};
export const JOINTS = [
  ['neck', 'Neck (head on thorax)'], ['girdle', 'Shoulder girdle'], ['shoulder', 'Shoulder (glenohumeral, arm on thorax)'], ['elbow', 'Elbow'],
  ['forearm', 'Forearm (radioulnar)'], ['wrist', 'Wrist'], ['trunk', 'Trunk (thoracolumbar)'], ['pelvis', 'Pelvis'], ['hip', 'Hip'], ['knee', 'Knee'], ['ankle', 'Ankle & foot'],
];

const M = (o) => ({ unit: '°', zero: 'geom', comp: [], tol: 15, ...o });
export const MOVES = [
  // ---- neck: head relative to the thorax
  M({ id: 'neck_flex', joint: 'neck', label: 'Flexion / extension', plane: 'sagittal', pos: 'flexion', neg: 'extension', zero: 'tare',
    how: 'Chin to chest, then look up. Side-on to the camera.', need: () => [0, 7, 8, ...TRUNK],
    comp: [['trunk_flex', 10]], d2: { at: 'E', ref: ['S', 'E'], cur: ['E', 0] },
    calc(w, F) { const h = sub(P(w[0]), mid(P(w[7]), P(w[8]))); return { v: inPlane(h, F.fwd, neg(F.up)), oop: outOf(h, F.right), axis: F.right, at: mid(P(w[7]), P(w[8])), ref: F.fwd, cur: h }; } }),
  M({ id: 'neck_side', joint: 'neck', label: 'Lateral flexion', plane: 'frontal', pos: 'to the right', neg: 'to the left',
    how: 'Ear toward each shoulder in turn, facing the camera.', need: () => [7, 8, ...TRUNK], comp: [['trunk_side', 10]], d2: { at: 'E', ref: [11, 12], cur: [7, 8] },
    calc(w, F) { const e = sub(P(w[8]), P(w[7])); return { v: inPlane(e, F.right, neg(F.up)), oop: outOf(e, F.fwd), axis: F.fwd, at: mid(P(w[7]), P(w[8])), ref: F.right, cur: e }; } }),
  M({ id: 'neck_rot', joint: 'neck', label: 'Rotation', plane: 'transverse', pos: 'to the right', neg: 'to the left',
    how: 'Turn the head fully to each side, shoulders still.', need: () => [7, 8, ...TRUNK], comp: [['trunk_rot', 10]], d2: { at: 'E', ref: [11, 12], cur: [7, 8] },
    calc(w, F) { const e = sub(P(w[8]), P(w[7])); return { v: inPlane(e, F.right, neg(F.fwd)), oop: outOf(e, F.up), axis: F.up, at: mid(P(w[7]), P(w[8])), ref: F.right, cur: e }; } }),
  // ---- shoulder girdle
  M({ id: 'scap_elev', joint: 'girdle', side: true, label: 'Elevation / depression (shrug)', plane: 'frontal', pos: 'elevation', neg: 'depression', unit: 'cm', zero: 'tare',
    how: 'Shrug the shoulder up toward the ear, then draw it down. Needs Set neutral first.', need: (k) => [IDX(k).sh, IDX(k).hp, ...TRUNK], d2: { at: 'sh', ref: ['hp', 'sh'], cur: ['hp', 'sh'] },
    calc(w, F, k) { const i = IDX(k); return { v: dot(sub(P(w[i.sh]), P(w[i.hp])), F.pUp) * 100, oop: 0, axis: F.fwd, at: P(w[i.sh]), ref: F.pUp, cur: F.pUp }; } }),
  // ---- shoulder: humerus relative to the thorax
  M({ id: 'sh_flex', joint: 'shoulder', side: true, label: 'Flexion / extension', plane: 'sagittal', pos: 'flexion', neg: 'extension', tol: 20,
    how: 'Arm forward and up overhead, elbow straight, then back behind you. Side-on to the camera.', need: (k) => [IDX(k).sh, IDX(k).el, ...TRUNK],
    comp: [['trunk_flex', 10], ['trunk_side', 10]], d2: { at: 'sh', ref: ['S', 'H'], cur: ['sh', 'el'] },
    calc(w, F, k) { const i = IDX(k), h = sub(P(w[i.el]), P(w[i.sh])), out = sc(F.right, k === 'r' ? 1 : -1);
      return { v: wrapFlex(inPlane(h, neg(F.up), F.fwd)), oop: outOf(h, out), axis: F.right, at: P(w[i.sh]), ref: neg(F.up), cur: h }; } }),
  M({ id: 'sh_abd', joint: 'shoulder', side: true, label: 'Abduction / adduction', plane: 'frontal', pos: 'abduction', neg: 'adduction', tol: 20,
    how: 'Arm out to the side and up overhead, palm up past shoulder height. Face the camera.', need: (k) => [IDX(k).sh, IDX(k).el, ...TRUNK],
    comp: [['trunk_side', 10]], d2: { at: 'sh', ref: ['S', 'H'], cur: ['sh', 'el'] },
    calc(w, F, k) { const i = IDX(k), h = sub(P(w[i.el]), P(w[i.sh])), out = sc(F.right, k === 'r' ? 1 : -1);
      return { v: wrapFlex(inPlane(h, neg(F.up), out)), oop: outOf(h, F.fwd), axis: F.fwd, at: P(w[i.sh]), ref: neg(F.up), cur: h }; } }),
  M({ id: 'sh_hz', joint: 'shoulder', side: true, label: 'Horizontal adduction / abduction', plane: 'transverse', pos: 'horizontal adduction', neg: 'horizontal abduction', tol: 20,
    how: 'Arm out to the side at shoulder height (0°), swing it forward across the chest, then back behind the frontal plane.', need: (k) => [IDX(k).sh, IDX(k).el, ...TRUNK],
    comp: [['trunk_rot', 10]], d2: { at: 'sh', ref: [11, 12], cur: ['sh', 'el'] },
    calc(w, F, k) { const i = IDX(k), h = sub(P(w[i.el]), P(w[i.sh])), out = sc(F.right, k === 'r' ? 1 : -1);
      const elev = between(h, neg(F.up));
      return { v: inPlane(h, out, F.fwd), oop: Math.abs(90 - elev), axis: F.up, at: P(w[i.sh]), ref: out, cur: h }; } }),
  M({ id: 'sh_rot', joint: 'shoulder', side: true, label: 'External / internal rotation', plane: 'transverse', pos: 'external rotation', neg: 'internal rotation', tol: 25,
    how: 'Elbow bent 90°, either by your side or with the arm out at shoulder height (90/90). Forearm forward = 0°.', need: (k) => [IDX(k).sh, IDX(k).el, IDX(k).wr, ...TRUNK],
    comp: [['trunk_rot', 10]], d2: { at: 'el', ref: ['sh', 'el'], cur: ['el', 'wr'] },
    calc(w, F, k) {
      const i = IDX(k), hd = unit(sub(P(w[i.el]), P(w[i.sh]))), fa = sub(P(w[i.wr]), P(w[i.el])), out = sc(F.right, k === 'r' ? 1 : -1);
      const elbow = between(neg(hd), fa) ; const flex = 180 - elbow;
      let cond = null;
      if (flex < 60 || flex > 120) cond = `elbow at ${flex.toFixed(0)}°: bend it to 90° (60–120°)`;
      else if (Math.abs(dot(hd, F.fwd)) > 0.5) cond = 'arm is forward of the body: keep it by your side or out to the side (frontal plane)';
      const ref = unit(perp(F.fwd, hd)), e2 = unit(perp(perp(add(out, F.up), hd), ref));
      const f = perp(fa, hd);
      return { v: inPlane(f, ref, e2), oop: Math.abs(dot(hd, F.fwd)) > 0.5 ? 90 : 0, cond, axis: hd, at: P(w[i.el]), ref, cur: f };
    } }),
  // ---- elbow, forearm, wrist
  M({ id: 'elbow_flex', joint: 'elbow', side: true, label: 'Flexion / extension', plane: 'sagittal', pos: 'flexion', neg: 'extension', norm: 'elbow_flex',
    how: 'Upper arm still, bend the elbow fully, then straighten. Side-on to the camera.', need: (k) => [IDX(k).sh, IDX(k).el, IDX(k).wr], d2: { at: 'el', ref: ['sh', 'el'], cur: ['el', 'wr'] },
    note: 'Unsigned: hyperextension reads as a small flexion.',
    calc(w, F, k) { const i = IDX(k), a = sub(P(w[i.el]), P(w[i.sh])), b = sub(P(w[i.wr]), P(w[i.el]));
      const ax = unit(cross(a, b)); return { v: between(a, b), oop: 0, axis: len(ax) ? ax : F.right, at: P(w[i.el]), ref: a, cur: b }; } }),
  M({ id: 'forearm_rot', joint: 'forearm', side: true, label: 'Supination / pronation', plane: 'transverse', pos: 'supination', neg: 'pronation', norm: 'forearm_rot', tol: 25,
    how: 'Elbow by your side bent 90°, thumb up = 0°. Turn the palm up, then down.', need: (k) => [IDX(k).el, IDX(k).wr, IDX(k).ix, IDX(k).pk, IDX(k).sh, ...TRUNK],
    comp: [['sh_abd', 20, true]], d2: { at: 'wr', ref: ['el', 'wr'], cur: ['pk', 'ix'] }, prec: 'low',
    note: 'From the pose model\'s index and little-finger knuckle points: lower precision than the arm angles.',
    calc(w, F, k) {
      const i = IDX(k), a = unit(sub(P(w[i.wr]), P(w[i.el]))), out = sc(F.right, k === 'r' ? 1 : -1);
      const flex = 180 - between(sub(P(w[i.sh]), P(w[i.el])), a);
      let cond = null;
      if (flex < 60 || flex > 120) cond = `elbow at ${flex.toFixed(0)}°: bend it to 90° (60–120°)`;
      else if (Math.abs(dot(a, F.up)) > 0.7) cond = 'forearm is near vertical: hold it level, pointing forward';
      const ref = unit(perp(F.up, a)), e2 = unit(perp(perp(out, a), ref)), v = perp(sub(P(w[i.ix]), P(w[i.pk])), a);
      return { v: inPlane(v, ref, e2), oop: 0, cond, axis: a, at: P(w[i.wr]), ref, cur: v };
    } }),
  M({ id: 'wrist_flex', joint: 'wrist', side: true, label: 'Flexion / extension', plane: 'sagittal', pos: 'flexion', neg: 'extension', norm: 'wrist_flex', tol: 20, prec: 'low',
    how: 'Forearm still, bend the hand toward the palm, then back.', need: (k) => [IDX(k).el, IDX(k).wr, IDX(k).ix, IDX(k).pk, ...TRUNK], d2: { at: 'wr', ref: ['el', 'wr'], cur: ['wr', 'HAND'] },
    note: 'Hand direction from the pose model\'s knuckle points: lower precision; the Hands layer in the mirror tracks the fingers themselves.',
    calc(w, F, k) {
      const i = IDX(k), s = k === 'r' ? 1 : -1, wr = P(w[i.wr]), a = unit(sub(wr, P(w[i.el]))), ix = sub(P(w[i.ix]), wr), pk = sub(P(w[i.pk]), wr);
      const h = sub(mid(P(w[i.ix]), P(w[i.pk])), wr), palm = unit(perp(sc(crossBody(ix, pk, F), -s), a)), rad = unit(perp(sub(ix, pk), a));
      return { v: inPlane(h, a, palm), oop: outOf(h, rad), axis: rad, at: wr, ref: a, cur: h };
    } }),
  M({ id: 'wrist_dev', joint: 'wrist', side: true, label: 'Radial / ulnar deviation', plane: 'frontal', pos: 'radial deviation', neg: 'ulnar deviation', norm: 'wrist_dev', tol: 20, prec: 'low',
    how: 'Palm facing the camera, tilt the hand toward the thumb, then toward the little finger.', need: (k) => [IDX(k).el, IDX(k).wr, IDX(k).ix, IDX(k).pk, ...TRUNK], d2: { at: 'wr', ref: ['el', 'wr'], cur: ['wr', 'HAND'] },
    calc(w, F, k) {
      const i = IDX(k), s = k === 'r' ? 1 : -1, wr = P(w[i.wr]), a = unit(sub(wr, P(w[i.el]))), ix = sub(P(w[i.ix]), wr), pk = sub(P(w[i.pk]), wr);
      const h = sub(mid(P(w[i.ix]), P(w[i.pk])), wr), palm = unit(perp(sc(crossBody(ix, pk, F), -s), a)), rad = unit(perp(sub(ix, pk), a));
      return { v: inPlane(h, a, rad), oop: outOf(h, palm), axis: palm, at: wr, ref: a, cur: h };
    } }),
  // ---- trunk and pelvis
  M({ id: 'trunk_flex', joint: 'trunk', label: 'Flexion / extension (vs vertical)', plane: 'sagittal', pos: 'flexion', neg: 'extension', norm: 'trunk_flex', tol: 20,
    how: 'Bend forward, then lean back. Side-on to the camera.', need: () => TRUNK, d2: { at: 'H', ref: ['H', 'UP'], cur: ['H', 'S'] },
    note: 'Trunk line (mid-hip to mid-shoulder) against vertical: it includes hip flexion, because pelvic tilt cannot be seen from the hip-joint landmarks.',
    calc(w, F) { const hf = unit(perp(F.pFwd, F.gUp)), hr = unit(perp(F.pRight, F.gUp)), t = sub(F.mS, F.mH);
      return { v: inPlane(t, F.gUp, hf), oop: outOf(t, hr), axis: hr, at: F.mH, ref: F.gUp, cur: t }; } }),
  M({ id: 'trunk_side', joint: 'trunk', label: 'Lateral flexion (vs vertical)', plane: 'frontal', pos: 'to the right', neg: 'to the left', norm: 'trunk_side', tol: 20,
    how: 'Slide a hand down the side of each leg in turn. Face the camera.', need: () => TRUNK, comp: [['trunk_flex', 15]], d2: { at: 'H', ref: ['H', 'UP'], cur: ['H', 'S'] },
    calc(w, F) { const hf = unit(perp(F.pFwd, F.gUp)), hr = unit(perp(F.pRight, F.gUp)), t = sub(F.mS, F.mH);
      return { v: inPlane(t, F.gUp, hr), oop: outOf(t, hf), axis: hf, at: F.mH, ref: F.gUp, cur: t }; } }),
  M({ id: 'trunk_rot', joint: 'trunk', label: 'Rotation (shoulders on hips)', plane: 'transverse', pos: 'to the right', neg: 'to the left', norm: 'trunk_rot',
    how: 'Arms crossed, turn the shoulders to each side, hips still.', need: () => TRUNK, comp: [['pelvis_rot', 10]], d2: { at: 'S', ref: [23, 24], cur: [11, 12] },
    calc(w, F) { const sl = perp(sub(P(w[12]), P(w[11])), F.up), e0 = unit(perp(F.pRight, F.up)), e1 = unit(perp(F.pFwd, F.up));
      return { v: inPlane(sl, e0, neg(e1)), oop: 0, axis: F.up, at: F.mS, ref: e0, cur: sl }; } }),
  M({ id: 'pelvis_obl', joint: 'pelvis', label: 'Obliquity (hip hike / drop)', plane: 'frontal', pos: 'right side up', neg: 'left side up',
    how: 'Stand on one leg, then the other; or hitch each hip up. Face the camera.', need: () => [23, 24], d2: { at: 'H', ref: ['H', 'RIGHTX'], cur: [23, 24] },
    calc(w, F) { const hl = sub(P(w[24]), P(w[23])), hr = unit(perp(hl, F.gUp));
      return { v: inPlane(hl, hr, F.gUp), oop: 0, axis: unit(cross(hr, F.gUp)), at: F.mH, ref: hr, cur: hl }; } }),
  M({ id: 'pelvis_rot', joint: 'pelvis', label: 'Rotation (vs facing the camera, or vs neutral)', plane: 'transverse', pos: 'to the right', neg: 'to the left', zero: 'tare',
    how: 'Turn the hips to each side. Until you Set neutral, 0° = hips square to the camera.', need: () => [23, 24, ...TRUNK], d2: { at: 'H', ref: ['H', 'RIGHTX'], cur: [23, 24] },
    calc(w, F) {
      const hl = perp(sub(P(w[24]), P(w[23])), F.gUp);
      let e0 = F.camX ? unit(perp(F.camX, F.gUp)) : unit(perp(F.pRight, F.gUp)); if (dot(e0, hl) < 0) e0 = neg(e0);
      let e1 = unit(perp(F.pFwd, F.gUp)); e1 = unit(perp(e1, e0)); if (dot(e1, F.pFwd) < 0) e1 = neg(e1);
      return { v: inPlane(hl, e0, neg(e1)), oop: 0, axis: F.gUp, at: F.mH, ref: e0, cur: hl };
    } }),
  // ---- hip: femur relative to the pelvis
  M({ id: 'hip_flex', joint: 'hip', side: true, label: 'Flexion / extension', plane: 'sagittal', pos: 'flexion', neg: 'extension', tol: 20,
    how: 'Lift the knee toward the chest, then take the leg back. Side-on to the camera.', need: (k) => [IDX(k).hp, IDX(k).kn, ...TRUNK],
    comp: [['trunk_flex', 15]], d2: { at: 'hp', ref: ['S', 'H'], cur: ['hp', 'kn'] }, note: 'Pelvic tilt is not visible to the camera model, so it is counted as hip motion.',
    calc(w, F, k) { const i = IDX(k), t = sub(P(w[i.kn]), P(w[i.hp])), out = sc(F.pRight, k === 'r' ? 1 : -1);
      return { v: wrapFlex(inPlane(t, neg(F.pUp), F.pFwd)), oop: outOf(t, out), axis: F.pRight, at: P(w[i.hp]), ref: neg(F.pUp), cur: t }; } }),
  M({ id: 'hip_abd', joint: 'hip', side: true, label: 'Abduction / adduction', plane: 'frontal', pos: 'abduction', neg: 'adduction', tol: 20,
    how: 'Leg out to the side, toes forward, then across the midline. Face the camera.', need: (k) => [IDX(k).hp, IDX(k).kn, ...TRUNK],
    comp: [['trunk_side', 10]], d2: { at: 'hp', ref: ['S', 'H'], cur: ['hp', 'kn'] },
    calc(w, F, k) { const i = IDX(k), t = sub(P(w[i.kn]), P(w[i.hp])), out = sc(F.pRight, k === 'r' ? 1 : -1);
      return { v: inPlane(t, neg(F.pUp), out), oop: outOf(t, F.pFwd), axis: F.pFwd, at: P(w[i.hp]), ref: neg(F.pUp), cur: t }; } }),
  M({ id: 'hip_rot', joint: 'hip', side: true, label: 'Internal / external rotation', plane: 'transverse', pos: 'internal rotation', neg: 'external rotation', tol: 25,
    how: 'Knee bent 90°: sitting (thigh forward) or standing / prone (thigh down). Shank straight = 0°; foot swinging outward = internal rotation.',
    need: (k) => [IDX(k).hp, IDX(k).kn, IDX(k).an, ...TRUNK], comp: [['pelvis_rot', 10]], d2: { at: 'kn', ref: ['hp', 'kn'], cur: ['kn', 'an'] },
    calc(w, F, k) {
      const i = IDX(k), td = unit(sub(P(w[i.kn]), P(w[i.hp]))), sh = sub(P(w[i.an]), P(w[i.kn])), out = sc(F.pRight, k === 'r' ? 1 : -1);
      const knee = 180 - between(neg(td), sh);
      const cond = knee < 60 || knee > 120 ? `knee at ${knee.toFixed(0)}°: bend it to 90° (60–120°)` : (Math.abs(dot(td, out)) > 0.5 ? 'thigh is out to the side: keep it forward or down' : null);
      const ref = unit(perp(sub(neg(F.pUp), F.pFwd), td)), e2 = unit(perp(perp(out, td), ref)), f = perp(sh, td);
      return { v: inPlane(f, ref, e2), oop: 0, cond, axis: td, at: P(w[i.kn]), ref, cur: f };
    } }),
  // ---- knee, ankle, foot
  M({ id: 'knee_flex', joint: 'knee', side: true, label: 'Flexion / extension', plane: 'sagittal', pos: 'flexion', neg: 'hyperextension', norm: 'knee_flex',
    how: 'Hold a support, heel toward the buttock, then straighten fully. Side-on to the camera.', need: (k) => [IDX(k).hp, IDX(k).kn, IDX(k).an, ...TRUNK], d2: { at: 'kn', ref: ['hp', 'kn'], cur: ['kn', 'an'] },
    calc(w, F, k) {
      const i = IDX(k), a = sub(P(w[i.kn]), P(w[i.hp])), b = sub(P(w[i.an]), P(w[i.kn])), mag = between(a, b);
      const tt = inPlane(a, neg(F.pUp), F.pFwd), ts = inPlane(b, neg(F.pUp), F.pFwd); // shank in front of the thigh line = hyperextension
      const ax = unit(cross(a, b));
      return { v: mag < 25 && ts - tt > 1 ? -mag : mag, oop: 0, axis: len(ax) ? ax : F.pRight, at: P(w[i.kn]), ref: a, cur: b };
    } }),
  M({ id: 'knee_fppa', joint: 'knee', side: true, label: 'Frontal-plane projection angle (valgus / varus)', plane: 'frontal', pos: 'valgus (knee inward)', neg: 'varus (knee outward)',
    how: 'Face the camera; squat or step down and watch the knee track over the foot.', need: (k) => [IDX(k).hp, IDX(k).kn, IDX(k).an, ...TRUNK], d2: { at: 'kn', ref: ['hp', 'kn'], cur: ['kn', 'an'] },
    note: 'A 2D projection measure (FPPA), not knee abduction itself.',
    calc(w, F, k) {
      const i = IDX(k), pr = (p) => perp(P(p), F.pFwd), hp = pr(w[i.hp]), kn = pr(w[i.kn]), an = pr(w[i.an]), out = sc(F.pRight, k === 'r' ? 1 : -1);
      const mag = between(sub(kn, hp), sub(an, kn)), line = sub(an, hp), tt = dot(sub(kn, hp), line) / Math.max(1e-12, dot(line, line));
      const off = sub(kn, add(hp, sc(line, tt)));
      return { v: dot(off, out) > 0 ? -mag : mag, oop: 0, axis: F.pFwd, at: P(w[i.kn]), ref: sub(kn, hp), cur: sub(an, kn) };
    } }),
  M({ id: 'ankle_df', joint: 'ankle', side: true, label: 'Dorsiflexion / plantarflexion', plane: 'sagittal', pos: 'dorsiflexion', neg: 'plantarflexion', norm: 'ankle_df',
    how: 'Toes up toward the shin, then point the foot. Side-on to the camera. Foot at 90° to the shin = 0°.', need: (k) => [IDX(k).kn, IDX(k).an, IDX(k).he, IDX(k).to],
    d2: { at: 'an', ref: ['kn', 'an'], cur: ['he', 'to'] },
    calc(w, F, k) { const i = IDX(k), su = sub(P(w[i.kn]), P(w[i.an])), f = sub(P(w[i.to]), P(w[i.he]));
      const ax = unit(cross(su, f)); return { v: 90 - between(su, f), oop: 0, axis: len(ax) ? ax : F.pRight, at: P(w[i.an]), ref: su, cur: f }; } }),
  M({ id: 'foot_prog', joint: 'ankle', side: true, label: 'Toe-out / toe-in (foot progression)', plane: 'transverse', pos: 'toe-out', neg: 'toe-in',
    tareable: false, how: 'Foot direction against the pelvis forward direction, in the horizontal plane. Not zeroed by Set neutral (your natural toe-out is the reading).', need: (k) => [IDX(k).he, IDX(k).to, 23, 24, 11, 12], d2: { at: 'an', ref: ['he', 'to'], cur: ['he', 'to'] },
    note: 'Sum of hip rotation and the shank\'s own twist; not a single joint.',
    calc(w, F, k) { const i = IDX(k), f = perp(sub(P(w[i.to]), P(w[i.he])), F.gUp), out = sc(F.pRight, k === 'r' ? 1 : -1);
      const e0 = unit(perp(F.pFwd, F.gUp)), e1 = unit(perp(perp(out, F.gUp), e0));
      return { v: inPlane(f, e0, e1), oop: 0, axis: F.gUp, at: P(w[i.an]), ref: e0, cur: f }; } }),
];
// what the camera model cannot measure, said plainly instead of left out
export const NOT_MEASURED = [
  { joint: 'girdle', label: 'Protraction / retraction, upward / downward rotation', plane: 'transverse', why: 'the scapula has no landmark in the pose model' },
  { joint: 'elbow', label: 'Hyperextension (sign)', plane: 'sagittal', why: 'three points give the bend, not which way past straight' },
  { joint: 'pelvis', label: 'Anterior / posterior tilt', plane: 'sagittal', why: 'two hip-joint centres define a line, not the pelvis\'s tilt' },
  { joint: 'knee', label: 'Tibial rotation', plane: 'transverse', why: 'needs a landmark off the shank\'s axis; the model has only knee and ankle centres' },
  { joint: 'ankle', label: 'Inversion / eversion', plane: 'frontal', why: 'no first / fifth metatarsal landmarks, so the sole\'s tilt cannot be resolved' },
  { joint: 'neck', label: 'Protraction / retraction (chin poke)', plane: 'sagittal', why: 'a translation of the head, not an angle the head landmarks resolve' },
];

// one raw reading per movement and side for this frame
export function computeAll(w, opt = {}) {
  const F = bodyFrame(w, opt); if (!F) return null;
  const out = {};
  for (const m of MOVES) for (const k of m.side ? ['l', 'r'] : [null]) {
    const key = k ? `${m.id}_${k}` : m.id;
    try {
      const need = m.need(k);
      if (need.some((i) => !P(w[i]))) { out[key] = { v: NaN, why: 'landmarks missing' }; continue; }
      const r = m.calc(w, F, k);
      out[key] = { ...r, need };
    } catch (e) { out[key] = { v: NaN, why: String(e.message || e) }; }
  }
  return { F, raw: out };
}

// ------------------------------------------------------------------ per-movement live state
const HOLD = { '°': { start: 8, end: 4, steady: 1.5 }, cm: { start: 1, end: 0.5, steady: 0.3 } };
export class MoveTrack {
  constructor(m, k) { this.m = m; this.k = k; this.key = k ? `${m.id}_${k}` : m.id; this.f = new OneEuro(0.6, 0.03, 1); this.reset(); }
  reset() {
    this.raw5 = []; this.v = NaN; this.sd = NaN; this.maxP = -Infinity; this.maxN = Infinity; this.heldP = NaN; this.heldN = NaN;
    this.hist = []; this.nOk = 0; this.n = 0; this.trials = []; this.cur = null; this.lastT = -1; this.ok = false; this.why = 'not seen yet'; this.comp = []; this.q = NaN; this.oop = NaN;
    this.f.reset?.();
  }
  push(rel, t, ok, why, comp, oop, q) {
    this.n++;
    if (!Number.isFinite(rel)) { this.ok = false; this.why = why || 'not measured'; return; }
    if (this.lastT >= 0 && t - this.lastT > 0.5) { this.f.reset(); this.raw5 = []; this.cur = null; }
    this.lastT = t;
    this.raw5.push(rel); if (this.raw5.length > 5) this.raw5.shift();
    const med = [...this.raw5].sort((a, b) => a - b)[this.raw5.length >> 1];
    const v = this.f.filter(med, t); this.v = v; this.ok = ok; this.why = why; this.comp = comp; this.oop = oop; this.q = q;
    this.hist.push([t, v, ok]); while (this.hist.length && t - this.hist[0][0] > 10) this.hist.shift();
    const s1 = this.hist.filter((h) => t - h[0] <= 1).map((h) => h[1]); const mu = s1.reduce((a, b) => a + b, 0) / (s1.length || 1);
    this.sd = s1.length > 4 ? Math.sqrt(s1.reduce((a, b) => a + (b - mu) ** 2, 0) / s1.length) : NaN;
    const H = HOLD[this.m.unit] || HOLD['°'];
    let held = NaN;
    if (ok) {
      this.nOk++;
      if (v > this.maxP) this.maxP = v; if (v < this.maxN) this.maxN = v;
      const win = this.hist.filter((h) => t - h[0] <= RomSettings.hold);
      if (win.length >= 4 && t - win[0][0] >= RomSettings.hold * 0.8 && win.every((h) => h[2])) {
        const vs = win.map((h) => h[1]);
        if (Math.max(...vs) - Math.min(...vs) <= RomSettings.steady * (H.steady / 1.5)) {
          held = vs.reduce((a, b) => a + b, 0) / vs.length;
          if (held > 0 && !(held <= this.heldP)) this.heldP = held;
          if (held < 0 && !(held >= this.heldN)) this.heldN = held;
        }
      }
    }
    // automatic trials: leave neutral (past `start`), come back (inside `end`) or change direction
    const dir = Math.sign(v);
    if (!this.cur && Math.abs(v) > H.start) this.cur = { dir, t0: t, peak: NaN, held: NaN, n: 0, nOk: 0, comp: 0, compTxt: '' };
    if (this.cur) {
      const c = this.cur;
      if (Math.abs(v) < H.end || (dir && dir !== c.dir && Math.abs(v) > H.start)) {
        if (t - c.t0 > 0.3 && Number.isFinite(c.peak)) { this.trials.push({ ...c, dur: t - c.t0 }); if (this.trials.length > 20) this.trials.shift(); }
        this.cur = Math.abs(v) > H.start ? { dir, t0: t, peak: NaN, held: NaN, n: 0, nOk: 0, comp: 0, compTxt: '' } : null;
      } else {
        c.n++;
        if (ok) { c.nOk++; if (!(Math.abs(c.peak) >= Math.abs(v))) c.peak = v; if (Number.isFinite(held) && Math.sign(held) === c.dir && !(Math.abs(c.held) >= Math.abs(held))) c.held = held; }
        for (const x of comp) if (x.over > c.comp) { c.comp = x.over; c.compTxt = x.txt; }
      }
    }
  }
  fresh(t) { return this.lastT >= 0 && t - this.lastT < 0.5; }
}
export const RomSettings = { tol: null, hold: 0.6, steady: 1.5, strict: false };

// ------------------------------------------------------------------ the engine: all movements, tares, neutral capture
export class RomEngine {
  constructor(storeKey) {
    this.storeKey = storeKey; this.tracks = new Map(); this.tare = {}; this.capture = null; this.last = null;
    for (const m of MOVES) for (const k of m.side ? ['l', 'r'] : [null]) { const t = new MoveTrack(m, k); this.tracks.set(t.key, t); }
    try { this.tare = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch { this.tare = {}; }
  }
  saveTare() { try { localStorage.setItem(this.storeKey, JSON.stringify(this.tare)); } catch { /* storage blocked */ } }
  // w: 33 landmarks; vis: visibility per index or null (exact source); opt: { down, view, camX, exact }
  feed(w, vis, t, opt = {}) {
    const all = computeAll(w, opt); if (!all) return null;
    this.last = { ...all, t, opt };
    const seen = (ids) => !vis || ids.every((i) => (vis[i] ?? 0) >= 0.5);
    const rel = (key) => { const r = all.raw[key]; return r && Number.isFinite(r.v) ? r.v - (this.tare[key] ?? 0) : NaN; };
    const now = performance.now() / 1000, cap = this.capture && now >= this.capture.from ? this.capture : null;
    if (cap) for (const [key, r] of Object.entries(all.raw)) {
      const m = this.tracks.get(key)?.m;
      if (m && m.tareable !== false && Number.isFinite(r.v) && !r.cond && r.oop <= (RomSettings.tol ?? m.tol) && seen(r.need || [])) (cap.s[key] ||= []).push(r.v);
    }
    for (const tr of this.tracks.values()) {
      const r = all.raw[tr.key], m = tr.m;
      if (!r || !Number.isFinite(r.v)) { tr.push(NaN, t, false, r?.why || 'not measured'); continue; }
      const why = [];
      if (!seen(r.need)) why.push('not clearly seen by the camera');
      if (r.cond) why.push(r.cond);
      const tol = RomSettings.tol ?? m.tol;
      if (r.oop > tol) why.push(`${r.oop.toFixed(0)}° out of the ${m.plane} plane (limit ${tol}°)`);
      if (m.zero === 'tare' && m.unit === 'cm' && this.tare[tr.key] == null) why.push('press Set neutral first (a distance needs a starting point)');
      const comp = [];
      for (const [cid, lim, sameSide] of m.comp) {
        const ck = sameSide && tr.k ? `${cid}_${tr.k}` : cid, cv = rel(ck);
        if (Number.isFinite(cv) && Math.abs(cv) > lim) { const cm = MOVES.find((x) => x.id === cid); comp.push({ over: Math.abs(cv) - lim, txt: `${cm.joint} ${cm.label.toLowerCase()} ${cv.toFixed(1)}° (limit ${lim}°)` }); }
      }
      if (RomSettings.strict && comp.length) why.push('compensation (strict mode)');
      const q = opt.exact || !all.F.view ? NaN : Math.abs(dot(unit(r.axis), all.F.view));
      tr.push(rel(tr.key), t, why.length === 0, why.join('; '), comp, r.oop, q);
    }
    if (cap && now >= cap.from + cap.sec) this.finishNeutral();
    return all;
  }
  // the averaging window opens `delay` seconds after the button (countdown in the panel) and lasts `sec` seconds
  startNeutral(sec = 1.5, delay = 3, done) { this.capture = { s: {}, from: performance.now() / 1000 + delay, sec, done, delay }; }
  finishNeutral() {
    const c = this.capture; this.capture = null; let n = 0;
    for (const [key, arr] of Object.entries(c.s)) {
      if (arr.length < 5) continue;
      const s = [...arr].sort((a, b) => a - b); this.tare[key] = s[s.length >> 1]; n++;
    }
    this.saveTare(); this.tracks.forEach((t) => t.reset());
    c.done?.(n);
  }
  zeroHere(key) { const r = this.last?.raw[key]; if (r && Number.isFinite(r.v)) { this.tare[key] = r.v; this.saveTare(); this.tracks.get(key)?.reset(); return true; } return false; }
  clearZero(key) { if (key) delete this.tare[key]; else this.tare = {}; this.saveTare(); (key ? [this.tracks.get(key)] : [...this.tracks.values()]).forEach((t) => t?.reset()); }
}

// ------------------------------------------------------------------ self-test: synthetic bodies with known angles
// A stick body is built in body coordinates (x = subject's right, y = up, z = forward) with each test movement set
// exactly, then moved into a random world (random rotation, and half the time a mirrored / y-down axis as in the
// camera's world), and measured. Every movement must read back its commanded angle.
function rotM(axis, a) { // Rodrigues rotation matrix as row arrays
  const [x, y, z] = unit(axis), c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]];
}
const mulV = (Mx, v) => [dot(Mx[0], v), dot(Mx[1], v), dot(Mx[2], v)];
function synth(p = {}) {
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], dn = [0, -1, 0], pts = [];
  const put = (i, v) => { pts[i] = v; };
  const pr = p.pelvisRight || X, mH = [0, 1, 0];
  const t = p.trunkUp || Y, sr = p.shRight || unit(perp(X, unit(t))), mS = add(mH, sc(unit(t), 0.5));
  put(23, sub(mH, sc(pr, 0.1))); put(24, add(mH, sc(pr, 0.1)));
  put(11, sub(mS, sc(sr, 0.18))); put(12, add(mS, sc(sr, 0.18)));
  const tf = unit(perp(p.thoraxFwd || Z, unit(t))), head = add(mS, sc(unit(t), 0.15)), er = p.earRight || sr, hf = p.headFwd || tf;
  put(7, sub(head, sc(er, 0.07))); put(8, add(head, sc(er, 0.07))); put(0, add(head, sc(hf, 0.1)));
  for (const k of ['l', 'r']) {
    const s = k === 'r' ? 1 : -1, i = IDX(k), g = (n, d) => p[k + n] || d;
    if (p[k + 'Shrug']) pts[i.sh] = add(pts[i.sh], sc(Y, p[k + 'Shrug']));
    const hum = g('Hum', dn), el = add(pts[i.sh], sc(hum, 0.3)), fa = g('Fa', hum), wr = add(el, sc(fa, 0.25)), h = g('Hand', fa), r = g('Rad', unit(perp(sc(X, s), h)));
    put(i.el, el); put(i.wr, wr); put(i.ix, add(add(wr, sc(h, 0.08)), sc(r, 0.03))); put(i.pk, sub(add(wr, sc(h, 0.08)), sc(r, 0.03))); put(i.wr + 6, add(wr, sc(r, 0.04)));
    const th = g('Th', dn), kn = add(pts[i.hp], sc(th, 0.42)), sh = g('Sh', th), an = add(kn, sc(sh, 0.4)), fd = g('Foot', Z);
    const he = sub(add(an, sc(unit(sh), 0.06)), sc(fd, 0.05));
    put(i.kn, kn); put(i.an, an); put(i.he, he); put(i.to, add(he, sc(fd, 0.22)));
  }
  for (const i of [1, 2, 3, 4, 5, 6, 9, 10]) put(i, add(head, [0, 0.02, 0.05]));
  if (p.bodyTurn) { const R = rotM(Y, p.bodyTurn / D); for (let i = 0; i < 33; i++) if (pts[i]) pts[i] = add(mH, mulV(R, sub(pts[i], mH))); }
  return pts;
}
const cs = (a, e0, e1) => add(sc(e0, Math.cos(a / D)), sc(e1, Math.sin(a / D)));
export function selfTestCases() {
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], dn = [0, -1, 0], bk = [0, 0, -1], C = [];
  const add1 = (key, exp, p, tare) => C.push({ key, exp, p, tare });
  for (const k of ['l', 'r']) {
    const o = [k === 'r' ? 1 : -1, 0, 0];
    for (const a of [-40, 30, 90, 150, 175]) add1(`sh_flex_${k}`, a, { [k + 'Hum']: cs(a, dn, Z) });
    for (const a of [-15, 45, 90, 170]) add1(`sh_abd_${k}`, a, { [k + 'Hum']: cs(a, dn, o) });
    for (const a of [-30, 0, 60, 120]) add1(`sh_hz_${k}`, a, { [k + 'Hum']: cs(a, o, Z) });
    for (const a of [-60, 0, 45, 80]) add1(`sh_rot_${k}`, a, { [k + 'Fa']: cs(a, Z, o) });
    for (const a of [-60, 30, 90]) add1(`sh_rot_${k}`, a, { [k + 'Hum']: o, [k + 'Fa']: cs(a, Z, Y) });
    for (const a of [10, 90, 140]) add1(`elbow_flex_${k}`, a, { [k + 'Fa']: cs(a, dn, Z) });
    for (const a of [-80, 0, 45, 90]) add1(`forearm_rot_${k}`, a, { [k + 'Fa']: Z, [k + 'Rad']: cs(a, Y, o) });
    for (const a of [-60, 30, 70]) add1(`wrist_flex_${k}`, a, { [k + 'Hand']: cs(a, dn, Z), [k + 'Rad']: o });
    for (const a of [-35, 20]) add1(`wrist_dev_${k}`, a, { [k + 'Hand']: cs(a, dn, o), [k + 'Rad']: cs(a, o, Y) });
    for (const a of [-20, 45, 110]) add1(`hip_flex_${k}`, a, { [k + 'Th']: cs(a, dn, Z) });
    for (const a of [-20, 40]) add1(`hip_abd_${k}`, a, { [k + 'Th']: cs(a, dn, o) });
    for (const a of [-40, 35]) add1(`hip_rot_${k}`, a, { [k + 'Th']: Z, [k + 'Sh']: cs(a, dn, o) });
    for (const a of [-30, 25]) add1(`hip_rot_${k}`, a, { [k + 'Sh']: cs(a, bk, o) });
    for (const a of [-8, 30, 120]) add1(`knee_flex_${k}`, a, { [k + 'Sh']: cs(-a, dn, Z) });
    for (const a of [5, -4]) add1(`knee_fppa_${k}`, 2 * a, { [k + 'Th']: cs(a, dn, sc(o, -1)), [k + 'Sh']: cs(a, dn, o) });
    for (const a of [-40, 0, 15]) add1(`ankle_df_${k}`, a, { [k + 'Foot']: cs(a, Z, Y) });
    for (const a of [-10, 15]) add1(`foot_prog_${k}`, a, { [k + 'Foot']: cs(a, Z, o) });
    add1(`scap_elev_${k}`, 3, { [k + 'Shrug']: 0.03 }, true);
  }
  for (const a of [-25, 40, 80]) add1('trunk_flex', a, { trunkUp: cs(a, Y, Z) });
  for (const a of [-30, 20]) add1('trunk_side', a, { trunkUp: cs(a, Y, X) });
  for (const a of [-40, 30]) add1('trunk_rot', a, { shRight: cs(a, X, bk), thoraxFwd: cs(a, Z, X) });
  for (const a of [-8, 6]) add1('pelvis_obl', a, { pelvisRight: cs(a, X, Y) });
  add1('pelvis_rot', 25, { bodyTurn: 25 }, true);
  for (const a of [-40, 50]) add1('neck_flex', a, { headFwd: cs(a, Z, dn) });
  for (const a of [-30, 25]) add1('neck_side', a, { earRight: cs(a, X, dn) });
  for (const a of [-60, 70]) add1('neck_rot', a, { earRight: cs(a, X, bk), headFwd: cs(a, Z, X) });
  return C;
}
export function runSelfTest(seed = 1) {
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const rows = []; let worst = 0;
  for (const c of selfTestCases()) {
    for (const mirror of [false, true]) {
      const R = rotM([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], rnd() * Math.PI * 2), flip = mirror ? [1, -1, 1] : [1, 1, 1];
      const T = (v) => { const r = mulV(R, v); return [r[0] * flip[0], r[1] * flip[1], r[2] * flip[2]]; };
      const toW = (pts) => pts.map((v) => (v ? (([x, y, z]) => ({ x, y, z }))(add(T(v), [0.3, -0.2, 2])) : v));
      const opt = { down: T([0, -1, 0]), camX: T([1, 0, 0]), view: T([0, 0, -1]) };
      let got = computeAll(toW(synth(c.p)), opt).raw[c.key];
      let v = got.v;
      if (c.tare) v -= computeAll(toW(synth({})), opt).raw[c.key].v;
      const err = Math.abs(v - c.exp); worst = Math.max(worst, err);
      rows.push({ key: c.key, exp: c.exp, got: v, err, mirror, cond: got.cond || '' });
    }
  }
  return { rows, worst, pass: worst < 0.01 && rows.every((r) => !r.cond), n: rows.length };
}

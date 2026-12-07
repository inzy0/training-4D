// Embryology 4D: a schematic three.js embryo that is rebuilt for any day after fertilisation (day 0 -> 266).
// The shapes are drawn in code and are SCHEMATIC (not a scan). What appears on which day is driven by the sourced
// stage table passed in (Flierman et al. 2023 Carnegie features + HsapDv definitions): e.g. somite pairs follow
// HsapDv CS9-CS13 counts, the neuropores close on the HsapDv/Flierman days, limb buds, hand/foot plates, digital
// rays, elbow bend and inward-turned hands appear at their Carnegie stages. Every mesh carries its germ layer so the
// layer toggles, the cut-open view and the hover labels can say what each part is and where it comes from.
import * as THREE from 'three';

export const LAYER = {
  plur: { n: 'Pluripotent cells', c: '#f7768e' }, ecto: { n: 'Ectoderm', c: '#bb9af7' }, crest: { n: 'Neural crest', c: '#ff9e64' },
  meso: { n: 'Mesoderm', c: '#7dcfff' }, endo: { n: 'Endoderm', c: '#e0af68' }, extra: { n: 'Extra-embryonic', c: '#a9b1d6' },
  mom: { n: 'Mother (uterine wall)', c: '#c0566e' },
};

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ramp = (d, d0, d1) => clamp((d - d0) / (d1 - d0));
// piecewise-linear lookup in [[day, value], ...]
const pw = (pts, d) => { if (d <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (d <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (d - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0])); return pts[pts.length - 1][1]; };

// Somite pairs by day: HsapDv CS9 "somites 1-3", CS10 "4-12", CS11 "13-20", CS12 "21-29", CS13 "somite 30 appears".
const SOMITES = [[18.9, 0], [19, 1], [21.9, 3], [22, 4], [22.9, 12], [23, 13], [25.9, 20], [26, 21], [27.9, 29], [28, 30]];

export function makeModel({ stages }) {
  const csAt = (d) => { let s = stages[0]; for (const x of stages) if (x.day <= d + 1e-6) s = x; return s; };
  const csDay = (n) => stages.find((s) => s.cs === n).day;
  const D = { // the day each Carnegie stage starts, from the stage table (post-ovulation days as stated by Flierman 2023)
    cs2: csDay(2), cs3: csDay(3), cs4: csDay(4), cs5: csDay(5), cs6: csDay(6), cs7: csDay(7), cs8: csDay(8), cs9: csDay(9), cs10: csDay(10),
    cs11: csDay(11), cs12: csDay(12), cs13: csDay(13), cs14: csDay(14), cs15: csDay(15), cs16: csDay(16), cs17: csDay(17), cs18: csDay(18),
    cs19: csDay(19), cs20: csDay(20), cs21: csDay(21), cs22: csDay(22), cs23: csDay(23),
  };

  const mats = {};
  const opts = { cut: false, explode: 0, membranes: true, hidden: new Set(), highlight: null };
  const clip = [new THREE.Plane(new THREE.Vector3(0, 0, -1), 0)];
  function mat(layer, o = {}) {
    const key = layer + JSON.stringify(o);
    if (!mats[key]) {
      mats[key] = new THREE.MeshStandardMaterial({ color: o.color || LAYER[layer].c, roughness: 0.55, metalness: 0.05, transparent: (o.op ?? 1) < 1,
        opacity: o.op ?? 1, side: THREE.DoubleSide, depthWrite: (o.op ?? 1) >= 0.6, emissive: new THREE.Color(o.color || LAYER[layer].c).multiplyScalar(0.12) });
      mats[key].userData = { layer, base: o.op ?? 1 };
    }
    mats[key].clippingPlanes = opts.cut && !o.noclip ? clip : [];
    return mats[key];
  }

  let root = null;
  function add(g, geo, layer, label, region, o = {}) {
    const m = new THREE.Mesh(geo, mat(layer, o));
    m.userData = { layer, label, region: region || null, beat: o.beat || 0, noFit: !!o.nofit };
    g.add(m); return m;
  }
  const sph = (r, s = 20) => new THREE.SphereGeometry(r, s, Math.max(10, s * 0.7 | 0));
  const fib = (n, R) => { const out = []; const ga = Math.PI * (3 - Math.sqrt(5)); for (let i = 0; i < n; i++) { const y = n === 1 ? 0 : 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), t = ga * i; out.push(new THREE.Vector3(Math.cos(t) * r * R, y * R, Math.sin(t) * r * R)); } return out; };

  // ---------- day 0 - 7: zygote, cleavage, morula, blastocyst, attachment ----------
  function early(g, d) {
    const zona = d < D.cs4 + 0.5;
    if (zona && opts.membranes) add(g, sph(1.18, 40), 'extra', 'Zona pellucida (protective coat around the egg)', 'whole', { op: 0.16, color: '#dfe8ff' });
    if (d < D.cs2) { // one cell with two pronuclei
      add(g, sph(1, 40), 'plur', 'Zygote: the single fertilised cell (totipotent)', 'whole', { op: 0.55 });
      const pn = Math.min(1, d / 0.8) * 0.28;
      add(g, sph(0.22, 20), 'plur', 'Pronucleus (from the egg)', 'whole', { color: '#ffd0da' }).position.set(-pn, 0, 0);
      add(g, sph(0.2, 20), 'plur', 'Pronucleus (from the sperm)', 'whole', { color: '#cfe0ff' }).position.set(pn, 0, 0);
      add(g, sph(0.12, 12), 'extra', 'Polar body', 'whole', { color: '#cfd6e6' }).position.set(0, 1.07, 0.1);
      return;
    }
    if (d < D.cs3) { // cleavage: 2 -> 4 -> 8 -> 16+ cells, compaction near the end
      const k = (d - D.cs2) / (D.cs3 - D.cs2), n = [2, 4, 8, 16, 16][Math.min(4, Math.floor(k * 4))];
      const comp = ramp(k, 0.55, 1), rc = 0.98 * Math.pow(n, -1 / 3) * lerp(1, 1.18, comp);
      fib(n, n === 2 ? 0.5 : lerp(0.62, 0.55, comp)).forEach((p) => add(g, sph(rc, 20), 'plur', `Blastomere (${n}-cell stage; cells are still totipotent)`, 'whole', { op: 0.9 }).position.copy(p));
      return;
    }
    // blastocyst: trophoblast shell + inner cell mass + cavity; hatching and attachment at CS4
    const exp = ramp(d, D.cs3, D.cs4), R = lerp(0.95, 1.12, exp);
    const hatch = ramp(d, D.cs4, D.cs4 + 0.5);
    fib(54, R).forEach((p) => {
      const m = add(g, sph(0.2, 12), 'extra', 'Trophoblast (outer cells; becomes the placenta side)', 'whole', { op: 0.92 });
      m.position.copy(p); m.scale.set(1, 0.55, 1); m.lookAt(0, 0, 0);
    });
    fib(12, 0.28).forEach((p) => add(g, sph(0.19, 14), 'plur', 'Inner cell mass (embryoblast): pluripotent cells that become the embryo', 'whole').position.copy(p.add(new THREE.Vector3(0, R - 0.42, 0))));
    add(g, sph(R * 0.9, 30), 'extra', 'Blastocyst cavity (fluid)', 'whole', { op: 0.1, color: '#7dcfff' });
    if (hatch > 0) { // attaching to the uterine wall (CS4)
      const w = add(g, new THREE.BoxGeometry(5, 0.6, 3.4), 'mom', 'Uterine lining (endometrium) of the mother', null, { op: 0.35 });
      w.position.y = R + 0.3 + (1 - hatch) * 0.6;
    }
  }

  // ---------- day 7 - 19: implantation, two-layer disc, gastrulation ----------
  function disc(g, d) {
    const tri = d >= D.cs6, k3 = ramp(d, D.cs6, D.cs8 + 1);
    const rx = lerp(0.75, 1.15, ramp(d, D.cs5, D.cs8 + 1)), rz = lerp(0.75, 0.82, ramp(d, D.cs6, D.cs8 + 1));
    const ex = opts.explode;
    const plate = (y, h, layer, label, op = 1) => { const m = add(g, new THREE.CylinderGeometry(1, 1, h, 48), layer, label, 'disc', { op }); m.scale.set(rx, 1, rz); m.position.y = y; return m; };
    // top: epiblast -> ectoderm; middle: mesoderm (spreads from the streak); bottom: hypoblast -> endoderm
    plate(0.09 + ex * 0.5, 0.08, tri && k3 > 0.5 ? 'ecto' : 'plur', tri && k3 > 0.5 ? 'Ectoderm (from the epiblast): skin, brain, nerves, neural crest' : 'Epiblast: pluripotent layer that will make all three germ layers');
    if (tri) { const m = plate(0, 0.07 * k3 + 0.001, 'meso', 'Mesoderm: cells that moved in through the primitive streak (muscle, bone, heart, blood, kidney)'); m.scale.set(rx * lerp(0.3, 0.98, k3), 1, rz * lerp(0.3, 0.98, k3)); }
    plate(-0.09 - ex * 0.5, 0.08, tri && k3 > 0.35 ? 'endo' : 'extra', tri && k3 > 0.35 ? 'Endoderm (replaced the hypoblast): lining of gut, lungs, liver, pancreas' : 'Hypoblast: lower layer of the two-layer disc', tri && k3 > 0.35 ? 1 : 0.95);
    if (tri) { // primitive streak, node, notochord
      const len = lerp(0.2, 1.0, ramp(d, D.cs6, D.cs7)) * rx * (1 - 0.5 * ramp(d, D.cs9, D.cs10));
      const s = add(g, new THREE.CylinderGeometry(0.045, 0.045, len, 10), 'meso', 'Primitive streak: where epiblast cells dive in to form mesoderm and endoderm (gastrulation)', 'disc', { color: '#ffffff' });
      s.rotation.z = Math.PI / 2; s.position.set(-rx + len / 2, 0.14 + ex * 0.5, 0);
      add(g, sph(0.08, 14), 'meso', 'Primitive node: organiser at the head end of the streak', 'disc', { color: '#ffffff' }).position.set(-rx + len, 0.15 + ex * 0.5, 0);
      if (d >= D.cs7) {
        const nl = lerp(0.05, 0.95, ramp(d, D.cs7, D.cs9)) * rx;
        const n = add(g, new THREE.CylinderGeometry(0.05, 0.05, nl, 10), 'meso', 'Notochord (axial mesoderm): the signalling rod that tells the ectoderm above to become the neural plate', 'spine', { color: '#2ac3de' });
        n.rotation.z = Math.PI / 2; n.position.set(-rx + len + nl / 2, 0, 0);
      }
    }
    if (opts.membranes) {
      const amn = add(g, new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), 'ecto', 'Amnion and amniotic cavity (fluid-filled sac above the disc)', null, { op: 0.16, color: '#9ecbff' });
      amn.scale.set(rx * 1.02, lerp(0.35, 0.8, ramp(d, D.cs5, D.cs8)), rz * 1.02); amn.position.y = 0.13 + ex * 0.5;
      const ys = add(g, new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 'endo', d < D.cs6 ? 'Primary yolk sac' : 'Secondary yolk sac (first blood cells form in its wall)', null, { op: 0.2, color: '#ffd27a' });
      ys.scale.set(rx * 1.02, lerp(0.7, 1.0, ramp(d, D.cs5, D.cs8)), rz * 1.02); ys.position.y = -0.13 - ex * 0.5;
      const ch = add(g, sph(2.05, 40), 'extra', d >= D.cs6 ? 'Chorion with chorionic villi (future placenta, exchanges with the mother\'s blood)' : 'Trophoblast: cytotrophoblast inside, syncytiotrophoblast invading the uterine wall', null, { op: 0.1, color: '#c7b7ff' });
      ch.position.y = 0.1;
      if (d >= D.cs6) fib(70, 2.05).forEach((p) => { const v = add(g, new THREE.ConeGeometry(0.06, 0.32, 6), 'extra', 'Chorionic villus', null, { op: 0.5, color: '#c7b7ff' }); v.position.copy(p).add(new THREE.Vector3(0, 0.1, 0)); v.lookAt(p.clone().multiplyScalar(2)); v.rotateX(Math.PI / 2); });
      if (d >= D.cs5 + 1.5) fib(24, 2.3).forEach((p) => add(g, sph(0.09, 8), 'mom', 'Trophoblastic lacuna filled with the mother\'s blood', null, { color: '#d0405a', op: 0.8 }).position.copy(p).add(new THREE.Vector3(0, 0.1, 0)));
      const w = add(g, new THREE.BoxGeometry(7, 0.5, 5), 'mom', 'Uterine lining (endometrium)', null, { op: 0.18 });
      w.position.y = 2.6;
    }
  }

  // ---------- day 19+: neurulation, folding, organs, limbs, fetus ----------
  function bodyCurve(d) {
    const fold = d < D.cs10 ? 0.15 * ramp(d, D.cs9, D.cs10) : d < D.cs19 ? lerp(0.15, 1, ramp(d, D.cs10, D.cs13 + 2)) : lerp(1, 0.55, ramp(d, D.cs19, D.cs23));
    const A = fold * Math.PI * 1.55 + 1e-4, L = 3.2, R = L / A;
    const P = (u) => { const f = (0.5 - u) * A; return new THREE.Vector3(R * Math.sin(f), -R + R * Math.cos(f), 0); };
    const T = (u) => { const f = (0.5 - u) * A; return new THREE.Vector3(Math.cos(f), -Math.sin(f), 0).negate(); }; // head -> tail direction
    const N = (u) => { const f = (0.5 - u) * A; return new THREE.Vector3(Math.sin(f), Math.cos(f), 0); };     // dorsal
    return { P, T, N, fold };
  }
  function radius(u, d) {
    const head = lerp(0.42, 0.62, ramp(d, D.cs10, D.cs16)) * (d > 56 ? lerp(1, 0.86, ramp(d, 56, 266)) : 1);
    const trunk = lerp(0.2, 0.42, ramp(d, D.cs10, D.cs18));
    const tail = 1 - ramp(d, D.cs19, D.cs23 + 6) * 0.9;
    if (u < 0.28) return lerp(trunk, head, Math.sin(clamp((0.28 - u) / 0.28) * Math.PI / 2)) * (u < 0.03 ? Math.sqrt(u / 0.03) : 1);
    if (u < 0.8) return trunk;
    return lerp(trunk, 0.03 + 0.05 * tail, (u - 0.8) / 0.2) * (u > 0.97 ? tail * 0.6 + 0.2 : 1);
  }
  function tubeAlong(g, C, f, u0, u1, r, layer, label, region, o = {}) {
    const pts = []; for (let i = 0; i <= 24; i++) { const u = lerp(u0, u1, i / 24); pts.push(C.P(u).add(C.N(u).multiplyScalar(f(u)))); }
    return add(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, r, 12, false), layer, label, region, o);
  }

  function embryo(g, d) {
    const C = bodyCurve(d), early19 = d < D.cs10;
    const skinOp = opts.cut ? 1 : opts.highlight && opts.highlight !== 'whole' ? 0.16 : 0.42;
    // 1) the body (surface ectoderm skin around mesoderm), as a chain of overlapping spheres along the curved axis
    const n = 90;
    for (let i = 0; i <= n; i++) {
      const u = i / n, r = radius(u, d) * (early19 ? 0.45 : 1);
      if (r < 0.02) continue;
      const m = add(g, sph(r, 18), 'ecto', u < 0.28 ? 'Head: surface ectoderm (skin) over the brain' : u > 0.8 ? 'Tail region (regresses from about Carnegie stage 19)' : 'Body wall: surface ectoderm (skin) over mesoderm', u < 0.28 ? 'head' : u > 0.8 ? 'spine' : 'belly', { op: skinOp, color: '#d7c6ff' });
      m.position.copy(C.P(u)); if (early19) m.scale.set(1, 0.35, 1.6);
    }
    // 2) neural plate -> folds -> tube: closes first in the middle (CS10 day), rostral neuropore (CS11), caudal neuropore (CS12)
    const segN = 22;
    for (let i = 0; i < segN; i++) {
      const u0 = 0.04 + (i / segN) * 0.86, u1 = 0.04 + ((i + 1) / segN) * 0.86, um = (u0 + u1) / 2;
      const closeDay = um < 0.45 ? lerp(D.cs10, D.cs11 + 1, (0.45 - um) / 0.41) : lerp(D.cs10, D.cs12 + 1.5, (um - 0.45) / 0.45);
      const fold = d < D.cs9 ? 0 : clamp((d - D.cs9) / Math.max(0.5, closeDay - D.cs9));
      const theta = lerp(0.55, 2, fold) * Math.PI;
      const r = (um < 0.25 ? lerp(0.1, 0.2, (0.25 - um) / 0.25) * lerp(1, 1.9, ramp(d, D.cs12, D.cs18)) : 0.09) * (early19 ? 0.8 : 1);
      const a = C.P(u0), b = C.P(u1), mid = C.P(um);
      const off = radius(um, d) * (early19 ? 0.16 : 0.62) - r * 0.3;
      const geo = new THREE.CylinderGeometry(r, r, a.distanceTo(b) * 1.04, 18, 1, true, Math.PI - theta / 2, theta);
      const closed = fold >= 1;
      const label = closed ? (um < 0.25 ? 'Brain (neural tube, head end) - from ectoderm' : 'Spinal cord (closed neural tube) - from ectoderm')
        : fold > 0.05 ? 'Neural folds rising (neural groove) - neural tube not yet closed here' : 'Neural plate (ectoderm thickened by notochord signals)';
      const m = add(g, geo, 'ecto', label, um < 0.25 ? 'head' : 'spine', { color: '#a77bf3' });
      m.position.copy(mid.add(C.N(um).multiplyScalar(off)));
      // local Y along the body axis, local +Z (the open gap of the folds) facing dorsally
      const Ty = C.T(um), Nz = C.N(um);
      m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(Ty.clone().cross(Nz), Ty, Nz));
      if (!closed && fold > 0.2 && d >= D.cs10 - 1) { // neural crest cells leave the fold tips
        const t = add(g, sph(0.035, 8), 'crest', 'Neural crest cells at the fold tips (they migrate to make face bones, nerves, pigment cells, heart outflow septum)', 'face');
        t.position.copy(C.P(um).add(C.N(um).multiplyScalar(off + r)));
      }
      if (closed && d < D.cs16 && i % 2 === 0 && um > 0.15) { // migrating neural crest after closure
        for (const s of [-1, 1]) { const t = add(g, sph(0.03, 8), 'crest', 'Migrating neural crest cells', um < 0.3 ? 'face' : 'gut'); t.position.copy(C.P(um).add(C.N(um).multiplyScalar(off * 0.6)).add(new THREE.Vector3(0, 0, s * (r + 0.12)))); }
      }
    }
    // 3) notochord under the tube
    tubeAlong(g, C, (u) => radius(u, d) * (early19 ? 0.05 : 0.38), 0.1, 0.9, 0.03, 'meso', 'Notochord (axial mesoderm) - later the centre of the discs between vertebrae', 'spine', { color: '#2ac3de' });
    // 4) somite pairs (paraxial mesoderm) - HsapDv counts
    const ns = Math.round(pw(SOMITES, d));
    for (let k = 0; k < ns; k++) {
      const u = 0.2 + (k / 34) * 0.62;
      for (const s of [-1, 1]) {
        const m = add(g, new THREE.BoxGeometry(0.075, 0.08, 0.075), 'meso', `Somite pair ${k + 1} (paraxial mesoderm: vertebrae, back muscles, dermis)`, 'spine', { color: '#56b6f7' });
        m.position.copy(C.P(u).add(C.N(u).multiplyScalar(radius(u, d) * (early19 ? 0.12 : 0.42))).add(new THREE.Vector3(0, 0, s * (early19 ? 0.18 : radius(u, d) * 0.55))));
        m.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), C.T(u));
      }
    }
    if (d < D.cs10 - 0.01) return { C, ns };
    // 5) gut tube (endoderm), heart (lateral plate mesoderm), liver bud, lung bud, kidney (intermediate mesoderm)
    tubeAlong(g, C, (u) => -radius(u, d) * 0.15, 0.2, 0.92, 0.055, 'endo', 'Gut tube (endoderm lining): foregut, midgut, hindgut', 'gut');
    const hp = C.P(0.27).add(C.N(0.27).multiplyScalar(-radius(0.27, d) * 0.75));
    const loop = ramp(d, D.cs10, D.cs13);
    const hpts = [0, 1, 2, 3, 4].map((i) => new THREE.Vector3((i - 2) * 0.14, Math.sin(i * 1.4) * 0.12 * loop, Math.cos(i * 1.1) * 0.14 * loop - 0.07 * loop));
    const heart = add(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hpts), 40, lerp(0.07, 0.12 + 0.12 * ramp(d, D.cs13, D.cs23), ramp(d, D.cs10, D.cs13)), 12, false),
      'meso', loop < 0.4 ? 'Heart tube (lateral plate mesoderm) - starts beating around day 22-23' : loop < 1 ? 'Heart tube looping into the future chambers' : 'Heart (septa dividing into four chambers)', 'heart', { color: '#ff6b81', beat: 1 });
    heart.position.copy(hp);
    if (d >= D.cs12) { add(g, sph(0.05, 10), 'endo', 'Lung bud (from the foregut endoderm)', 'gut').position.copy(C.P(0.31).add(C.N(0.31).multiplyScalar(-radius(0.31, d) * 0.2))); }
    if (d >= D.cs11) { const lv = add(g, sph(lerp(0.06, 0.2, ramp(d, D.cs11, D.cs19)), 14), 'endo', 'Liver (endoderm bud in the septum transversum)', 'gut', { color: '#c98b4a' }); lv.position.copy(C.P(0.38).add(C.N(0.38).multiplyScalar(-radius(0.38, d) * 0.55))); }
    if (d >= D.cs11) for (const s of [-1, 1]) { const k = add(g, new THREE.CapsuleGeometry(0.05, lerp(0.15, 0.5, ramp(d, D.cs11, D.cs16)), 4, 8), 'meso', d < D.cs14 ? 'Mesonephros (intermediate mesoderm, temporary kidney)' : 'Metanephros / ureteric bud: the permanent kidney (intermediate mesoderm)', 'kidney', { color: '#4fd6be' }); const u = d < D.cs14 ? 0.5 : 0.62; k.position.copy(C.P(u).add(C.N(u).multiplyScalar(radius(u, d) * 0.1)).add(new THREE.Vector3(0, 0, s * radius(u, d) * 0.45))); k.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), C.T(u)); }
    // 6) head: pharyngeal arches, eye, ear, face
    const nArch = d < D.cs11 ? 1 : d < D.cs12 ? 2 : d < D.cs13 ? 3 : d < D.cs17 ? 4 : 0;
    for (let a = 0; a < nArch; a++) for (const s of [-1, 1]) {
      const u = 0.17 + a * 0.028; const m = add(g, new THREE.TorusGeometry(radius(u, d) * 0.7, 0.03, 8, 20, Math.PI * 0.6), 'crest', `Pharyngeal arch ${a + 1} (neural crest + mesoderm; makes jaw, ear bones, throat structures)`, 'face', { color: '#ffb37a' });
      m.position.copy(C.P(u).add(C.N(u).multiplyScalar(-radius(u, d) * 0.25))); m.rotation.set(0, s * 0.35, Math.atan2(C.T(u).y, C.T(u).x)); m.rotateY(Math.PI / 2);
    }
    if (d >= D.cs11) for (const s of [-1, 1]) {
      const u = 0.09, base = C.P(u).add(new THREE.Vector3(0, 0, s * radius(u, d) * 0.92)).add(C.N(u).multiplyScalar(-radius(u, d) * 0.15));
      const stage = d < D.cs13 ? 'Optic vesicle (outgrowth of the forebrain)' : d < D.cs14 ? 'Lens placode (surface ectoderm induced by the optic vesicle)' : d < D.cs15 ? 'Optic cup and lens pit' : d < D.cs16 ? 'Lens vesicle in the optic cup' : d < D.cs22 ? 'Eye with pigmented retina' : 'Eye with eyelids (eyelids appear at Carnegie stage 22)';
      add(g, sph(lerp(0.07, 0.13, ramp(d, D.cs11, D.cs23)), 14), 'ecto', stage, 'face', { color: d >= D.cs16 ? '#1b1f2e' : '#a77bf3' }).position.copy(base);
      if (d >= D.cs11) add(g, sph(0.045, 10), 'ecto', d < D.cs12 ? 'Otic placode (inner ear begins)' : d < D.cs13 ? 'Otic pit' : d < D.cs16 ? 'Otic vesicle (inner ear)' : 'Auricular hillocks forming the outer ear', 'face', { color: '#c3a6ff' })
        .position.copy(C.P(0.19).add(new THREE.Vector3(0, 0, s * radius(0.19, d) * 0.95)).add(C.N(0.19).multiplyScalar(radius(0.19, d) * 0.2)));
    }
    // 7) limbs: upper bud CS12, lower bud CS13; hand plate CS15, foot plate CS16; digital rays CS17 (hand) / CS18 (toes);
    //    elbow bend CS20; hands and feet turned inward CS21; separated fingers CS22-23
    const limb = (upper, s) => {
      const t0 = upper ? D.cs12 : D.cs13; if (d < t0) return;
      const lag = upper ? 0 : 3;
      const u = upper ? 0.33 : 0.72, base = C.P(u).add(new THREE.Vector3(0, 0, s * radius(u, d) * 0.8)).add(C.N(u).multiplyScalar(-radius(u, d) * 0.2));
      const grp = new THREE.Group(); grp.position.copy(base); g.add(grp);
      const len = lerp(0.12, upper ? 1.05 : 0.95, ramp(d, t0, D.cs23 + 6)) * (d > 56 ? lerp(1, 1.45, ramp(d, 56, 266)) : 1);
      const bend = ramp(d, D.cs20 + lag * 0.5, D.cs22) * (upper ? 0.9 : -0.7);
      const plate = ramp(d, (upper ? D.cs15 : D.cs16), (upper ? D.cs16 : D.cs17) + 1);
      const rays = ramp(d, upper ? D.cs17 : D.cs18, upper ? D.cs18 : D.cs19);
      const sep = ramp(d, upper ? D.cs20 : D.cs21, upper ? D.cs22 : D.cs23 + 2);
      // in the body's own frame: ventral (-N), a little towards the tail (+T), and outwards (z)
      const dir = C.N(u).clone().multiplyScalar(-0.62).add(C.T(u).clone().multiplyScalar(0.3)).add(new THREE.Vector3(0, 0, s * 0.72)).normalize();
      grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      const L = upper ? 'Upper limb' : 'Lower limb';
      if (len < 0.3) { const b = add(grp, sph(0.16, 16), 'meso', `${L} bud: lateral plate mesoderm under an ectoderm cap (apical ectodermal ridge)`, 'limb', { color: '#7dcfff' }); b.scale.set(1, 1.2, 0.7); b.position.y = 0.08; const aer = add(grp, new THREE.TorusGeometry(0.13, 0.018, 6, 20, Math.PI), 'ecto', 'Apical ectodermal ridge (AER): ectoderm signal (FGF) that drives limb outgrowth', 'limb', { color: '#c3a6ff' }); aer.position.y = 0.2; aer.rotation.y = Math.PI / 2; return; }
      const seg1 = len * 0.42, seg2 = len * 0.36, r0 = 0.07 + 0.02 * ramp(d, t0, D.cs23);
      const p1 = add(grp, new THREE.CapsuleGeometry(r0, seg1, 4, 10), 'meso', upper ? 'Upper arm (mesoderm: bone/cartilage from lateral plate, muscle from somites)' : 'Thigh (mesoderm)', 'limb', { color: '#7dcfff' }); p1.position.y = seg1 / 2;
      const j = new THREE.Group(); j.position.y = seg1; j.rotation.z = bend; grp.add(j);
      const p2 = add(j, new THREE.CapsuleGeometry(r0 * 0.9, seg2, 4, 10), 'meso', upper ? (bend > 0.2 ? 'Forearm, bent at the elbow (Carnegie stage 20)' : 'Forearm') : (bend < -0.2 ? 'Leg, bent at the knee' : 'Leg'), 'limb', { color: '#7dcfff' }); p2.position.y = seg2 / 2;
      const h = new THREE.Group(); h.position.y = seg2 + r0 * 0.6; h.rotation.y = ramp(d, D.cs21, D.cs22) * s * (upper ? 0.9 : -0.9); j.add(h);
      const pw2 = lerp(0.09, upper ? 0.24 : 0.22, plate) * (d > 56 ? 1.3 : 1);
      const palm = add(h, sph(pw2, 18), 'meso', `${upper ? 'Hand' : 'Foot'} plate${rays > 0 ? ' with digital rays (future digits)' : ''}${sep > 0 && sep < 1 ? ' - webbing between digits is removed by programmed cell death (apoptosis)' : ''}`, 'limb', { color: '#8fd3ff', op: lerp(1, 0.7, sep) });
      palm.scale.set(1, lerp(0.7, 0.55, rays), 0.38); palm.position.y = pw2 * 0.5;
      if (rays > 0) for (let f = 0; f < 5; f++) {
        const a = (f - 2) * lerp(0.28, 0.33, sep), fl = pw2 * lerp(0.5, 1.15, sep) * (f === 0 || f === 4 ? 0.8 : 1);
        const fg = add(h, new THREE.CapsuleGeometry(pw2 * 0.16, fl, 3, 8), 'meso', `${upper ? 'Finger' : 'Toe'} ray ${f + 1}${sep >= 1 ? ' (separated digit)' : ''}`, 'limb', { color: '#a9e1ff' });
        fg.position.set(Math.sin(a) * pw2 * 0.9, pw2 * 0.9 + Math.cos(a) * fl * 0.3 * sep, 0); fg.rotation.z = -a; fg.scale.setScalar(lerp(0.6, 1, rays));
      }
    };
    for (const s of [-1, 1]) { limb(true, s); limb(false, s); }
    // 8) umbilical cord with the normal gut herniation (gut loops enter the cord in the 6th week and return by the 12th)
    if (d >= D.cs12) {
      const cb = C.P(0.55).add(C.N(0.55).multiplyScalar(-radius(0.55, d) * 0.95));
      const cord = add(g, new THREE.CylinderGeometry(0.07, 0.09, 1.3, 12), 'extra', 'Umbilical cord (connecting stalk: 2 arteries, 1 vein)', 'belly', { color: '#c7b7ff' });
      cord.position.copy(cb).add(new THREE.Vector3(0, -0.65, 0));
      const hern = d >= D.cs16 && d < 70 ? Math.min(ramp(d, D.cs16, D.cs18), 1 - ramp(d, 63, 70)) : 0;
      if (hern > 0.05) add(g, sph(0.16 * hern + 0.05, 14), 'endo', 'Midgut loops in the umbilical cord (physiological herniation - normal; they return by about 12 weeks of gestation)', 'belly', { color: '#e0af68' }).position.copy(cb).add(new THREE.Vector3(0, -0.22, 0));
      if (opts.membranes && d < 70) add(g, sph(lerp(0.3, 0.12, ramp(d, D.cs12, 70)), 14), 'endo', 'Yolk sac (shrinking; joined to the gut by the vitelline duct)', null, { op: 0.35, color: '#ffd27a', nofit: true }).position.copy(cb).add(new THREE.Vector3(0.5, -1.4, 0));
    }
    // fetal features: ears, closed eyelids are folded into the labels; ossification centres (CS18+)
    if (d >= D.cs18) for (let k = 0; k < Math.min(ns, 30); k += 3) { const u = 0.22 + (k / 34) * 0.62; add(g, sph(0.035, 8), 'meso', 'Ossification centre: bone forming in cartilage (ossification commences at Carnegie stage 18)', 'spine', { color: '#ffffff' }).position.copy(C.P(u).add(C.N(u).multiplyScalar(radius(u, d) * 0.45))); }
    return { C, ns };
  }

  function build(day) {
    const g = new THREE.Group();
    let info = {};
    if (day < D.cs5) early(g, day);
    else if (day < D.cs9) disc(g, day);
    else info = embryo(g, day) || {};
    if (opts.membranes && day >= D.cs9 && day < 120) {
      const am = add(g, sph(day < D.cs10 ? 1.9 : 2.6, 36), 'ecto', 'Amnion: the fluid-filled sac that surrounds the embryo', null, { op: 0.07, color: '#9ecbff', noclip: true, nofit: true });
      am.position.y = day < D.cs10 ? 0 : -0.6;
    }
    g.traverse((o) => {
      if (!o.isMesh) return;
      o.visible = !opts.hidden.has(o.userData.layer);
      if (opts.highlight && o.userData.region && (o.userData.region === opts.highlight || opts.highlight === 'whole')) o.userData.hl = true;
    });
    return { group: g, somites: info.ns ?? 0 };
  }

  return { build, opts, csAt, D, mats, setCut(on) { opts.cut = on; Object.values(mats).forEach((m) => { m.clippingPlanes = on ? clip : []; }); } };
}

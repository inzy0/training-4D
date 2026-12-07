// Original schematic development scenes (drawn in code, nothing copied). Moved here from life.js so the embryology
// atlas does not depend on life.js internals.
const C = { ecto: '#bb9af7', meso: '#7dcfff', endo: '#e0af68', cell: '#9ece6a', zona: 'rgba(255,255,255,.25)', ink: '#cfe3ff' };
const circ = (cx, cy, r, f, cls = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${f}" class="${cls}"/>`;
function ring(cx, cy, r, rr, n, f, cls = '') { let o = ''; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; o += circ(cx + Math.cos(a) * r, cy + Math.sin(a) * r, rr, f, cls); } return o; }
const SCENES = [
  () => circ(200, 130, 46, C.cell, 'pulse') + circ(200, 130, 16, 'rgba(0,0,0,.35)'),                                   // zygote
  () => `<circle cx="200" cy="130" r="74" fill="none" stroke="${C.zona}" stroke-width="2"/>` + ring(200, 130, 30, 26, 4, C.cell, 'div'), // cleavage
  () => `<circle cx="200" cy="130" r="74" fill="none" stroke="${C.zona}" stroke-width="2"/>` + ring(200, 130, 36, 13, 10, C.cell) + ring(200, 130, 14, 13, 3, C.cell), // morula
  () => `<circle cx="200" cy="130" r="74" fill="none" stroke="${C.zona}" stroke-width="2"/>` + ring(200, 130, 60, 9, 18, C.cell) + `<circle cx="200" cy="140" r="46" fill="rgba(125,207,255,.12)"/>` + `<ellipse cx="170" cy="100" rx="26" ry="18" fill="${C.ecto}"/><text x="128" y="96" class="sc-t">inner cell mass</text>`, // blastocyst
  () => `<rect x="20" y="150" width="360" height="90" rx="8" fill="rgba(224,175,104,.18)"/><text x="30" y="175" class="sc-t">uterine wall</text>` + ring(210, 150, 44, 8, 14, C.cell) + `<ellipse cx="200" cy="140" rx="22" ry="15" fill="${C.ecto}"/>`, // implantation
  () => `<ellipse cx="200" cy="108" rx="120" ry="22" fill="${C.ecto}"/><text x="150" y="112" class="sc-t">epiblast</text><ellipse cx="200" cy="150" rx="120" ry="22" fill="${C.endo}"/><text x="146" y="155" class="sc-t">hypoblast</text>`, // bilaminar
  () => `<ellipse cx="200" cy="100" rx="130" ry="20" fill="${C.ecto}"/><ellipse cx="200" cy="135" rx="130" ry="18" fill="${C.meso}" class="fade"/><ellipse cx="200" cy="168" rx="130" ry="20" fill="${C.endo}"/><path d="M200 86 L200 182" stroke="#fff" stroke-dasharray="4 4"/><text x="206" y="80" class="sc-t">primitive streak</text>`, // gastrulation
  () => [['ectoderm', C.ecto, 92], ['mesoderm', C.meso, 130], ['endoderm', C.endo, 168]].map(([n, c, y]) => `<rect x="70" y="${y - 16}" width="260" height="30" rx="6" fill="${c}"/><text x="186" y="${y + 4}" class="sc-t" fill="#0b1220">${n}</text>`).join(''), // germ layers
  () => `<path d="M90 160 Q110 90 150 100 L200 110 L250 100 Q290 90 310 160" fill="none" stroke="${C.ecto}" stroke-width="10"/><ellipse cx="200" cy="150" rx="26" ry="22" fill="${C.ecto}" class="pulse"/><text x="150" y="200" class="sc-t">neural tube</text>`, // neurulation
  () => `<path d="M160 70 Q250 70 255 140 Q255 210 175 205 Q210 160 170 120 Q150 95 160 70Z" fill="${C.cell}" class="fade"/><text x="150" y="235" class="sc-t">embryo (C-shape)</text>`, // organogenesis
];
const fetus = (scale) => `<g transform="translate(200 140) scale(${scale})"><path d="M-10 -55 Q35 -55 38 -15 Q40 25 5 45 Q-25 60 -40 35 Q-20 40 -18 10 Q-45 10 -40 -20 Q-35 -50 -10 -55Z" fill="${C.cell}"/><circle cx="12" cy="-38" r="16" fill="${C.cell}"/></g>`;
export function scene(i) {
  const inner = i < SCENES.length ? SCENES[i]() : fetus(0.7 + (i - SCENES.length) * 0.13); // fetal silhouette grows with time
  return `<svg viewBox="0 0 400 260" class="life-scene" role="img" aria-label="development stage">${inner}</svg>`;
}

// "Life: molecule -> human" tab. One connected view across the levels of organisation, a cell family tree,
// an embryology timeline, and DNA -> biomolecules. Data: /rt/life/life.json (tools/life_build.py). Every sentence
// is quoted from a named open chapter (OpenStax CC BY-NC-SA, StatPearls CC BY-NC-ND); cell names/IDs from the
// Cell Ontology (CC BY 4.0). Nothing is written by a model. Education and research only; not medical advice.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KIND = { totipotent: '#ff9e64', pluripotent: '#f7768e', 'germ layer': '#bb9af7', 'multipotent stem': '#7dcfff', progenitor: '#7aa2f7', cell: '#9ece6a' };

function quoteHtml(q) {
  if (!q) return '';
  return `<blockquote class="life-q">“${esc(q.quote)}”<cite>${esc(q.src)}${q.section ? ' · ' + esc(q.section) : ''} · ${esc(q.licence)}</cite></blockquote>`;
}

function levels(D) {
  return `<section class="card life-sec" id="life-levels"><div class="card-h"><h2>🪜 Levels of organisation</h2><small>molecule → organism</small></div>
    <p class="fine">A human is built in nested levels: each level is made of the one below it and does something the parts alone cannot. Tap a level for what it is, what it needs, and what it is built from — each sentence quoted from its source.</p>
    <div class="life-ladder">${D.levels.map((l, i) => `<button class="life-rung" data-rung="${i}" style="--c:${['#7dcfff', '#7aa2f7', '#9ece6a', '#73daca', '#e0af68', '#ff9e64', '#f7768e'][i]}">
      <span class="life-ic">${l.icon}</span><b>${esc(l.label)}</b></button>${i < D.levels.length - 1 ? '<span class="life-up">↑</span>' : ''}`).join('')}</div>
    <div id="life-rung-detail" class="life-detail"></div></section>`;
}

function treeSvg(D) {
  // columns by depth from the root; rows packed per column. Lines drawn parent -> child.
  const byId = Object.fromEntries(D.tree.map((n) => [n.id, { ...n, children: [] }]));
  D.tree.forEach((n) => { if (n.parent && byId[n.parent]) byId[n.parent].children.push(byId[n.id]); });
  const roots = D.tree.filter((n) => !n.parent).map((n) => byId[n.id]);
  const depth = (n, d = 0) => { n.d = d; let leaves = 0; if (!n.children.length) { n.row = rowCount[d] = (rowCount[d] || 0); return 1; } n.children.forEach((c) => { leaves += depth(c, d + 1); }); n.row = n.children.reduce((a, c) => a + c.row, 0) / n.children.length; return leaves; };
  const rowCount = {}; let leafY = 0;
  const assignLeaf = (n) => { if (!n.children.length) { n.row = leafY++; } else { n.children.forEach(assignLeaf); n.row = (n.children[0].row + n.children[n.children.length - 1].row) / 2; } };
  roots.forEach((r) => { depth(r); });
  leafY = 0; roots.forEach(assignLeaf);
  const ROWH = 44, R = 8; const maxD = Math.max(0, ...Object.values(byId).map((n) => n.d || 0)); // depth lives on the byId copies, not D.tree
  const colX = []; let cx = 20; for (let d = 0; d <= maxD; d++) { colX[d] = cx; cx += d < 2 ? 104 : 178; }  // tighten sparse early columns
  const W = cx + 40, H = leafY * ROWH + 30;
  const X = (n) => colX[n.d], Y = (n) => 20 + n.row * ROWH;
  const nodes = Object.values(byId), lines = [];
  nodes.forEach((n) => n.children.forEach((c) => lines.push(`<path d="M${X(n) + 70} ${Y(n)} C${X(n) + 130} ${Y(n)}, ${X(c) - 60} ${Y(c)}, ${X(c)} ${Y(c)}" class="life-edge"/>`)));
  const dots = nodes.map((n) => `<g class="life-node" data-node="${n.id}" transform="translate(${X(n)},${Y(n)})">
    <circle r="${R}" fill="${KIND[n.kind] || '#9ece6a'}"/><text x="${R + 6}" y="4">${esc(n.name)}</text></g>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="life-tree-svg" role="img" aria-label="Cell family tree">${lines.join('')}${dots}</svg>`;
}

function tree(D) {
  return `<section class="card life-sec" id="life-tree"><div class="card-h"><h2>🌳 Cell family tree</h2><small>one stem cell → every cell type</small></div>
    <p class="fine">From one fertilised cell, divisions branch into the three germ layers and then into every specialised cell. Colours mark potency: <span class="life-k" style="--c:#ff9e64">totipotent</span> <span class="life-k" style="--c:#f7768e">pluripotent</span> <span class="life-k" style="--c:#bb9af7">germ layer</span> <span class="life-k" style="--c:#7dcfff">stem</span> <span class="life-k" style="--c:#7aa2f7">progenitor</span> <span class="life-k" style="--c:#9ece6a">specialised cell</span>. The whole tree is shown at once (scroll sideways on a narrow screen). Tap a node for its sourced description and Cell Ontology ID. Cell names and IDs are from the Cell Ontology; this is a sourced teaching subset (${D.tree.length} cell types), not every one of the body's ~200.</p>
    <div class="life-tree-wrap">${treeSvg(D)}</div>
    <div id="life-node-detail" class="life-detail"></div></section>`;
}

// --- original schematic scenes for the 4D development player (drawn here, not copied from anywhere) ---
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
function scene(i) {
  const inner = i < SCENES.length ? SCENES[i]() : fetus(0.7 + (i - SCENES.length) * 0.13); // fetal silhouette grows with time
  return `<svg viewBox="0 0 400 260" class="life-scene" role="img" aria-label="development stage">${inner}</svg>`;
}

function embryo(D) {
  const phases = [...new Set(D.embryo.map((e) => e.phase))];
  return `<section class="card life-sec" id="life-embryo"><div class="card-h"><h2>🥚 Embryology — 4D development</h2><small>one cell → a baby, across time</small></div>
    <p class="fine">Press play to watch development advance through time (the “4D” axis), or drag the slider. The drawings are schematic; every caption is quoted from a StatPearls Embryology or OpenStax chapter.</p>
    <div class="life-player"><div class="life-stage" id="life-scene">${scene(0)}</div>
      <div class="life-vids" id="life-vids"></div>
      <div class="life-imgs" id="life-imgs"></div>
      <div class="life-stage-cap" id="life-cap"></div>
      <div class="life-controls"><button class="ghost-btn" id="life-play">▶ Play</button>
        <input type="range" id="life-slider" min="0" max="${D.embryo.length - 1}" value="0" step="1">
        <span class="life-when" id="life-when"></span></div>
      <div class="life-ticks">${D.embryo.map((e, i) => `<button class="life-tick" data-i="${i}" title="${esc(e.when)} · ${esc(e.title)}"></button>`).join('')}</div></div>
    ${phases.map((ph) => `<h3>${esc(ph)} period</h3><ol class="life-timeline">${D.embryo.filter((e) => e.phase === ph).map((e) => `<li data-stage="${D.embryo.indexOf(e)}"><span class="life-when">${esc(e.when)}</span><div><b>${esc(e.title)}</b>${quoteHtml(e.quote)}</div></li>`).join('')}</ol>`).join('')}
    <h3>The three germ layers</h3><p class="fine">At gastrulation the embryo forms three layers; everything in the body grows from one of them.</p>
    <div class="ext-grid">${D.germ.map((g) => `<div class="ext-card" style="border-left:4px solid ${C[g.layer.toLowerCase()] || '#7dcfff'}"><b>${esc(g.layer)}</b>${quoteHtml(g.quote)}<p class="fine muted">Becomes</p>${quoteHtml(g.becomes)}</div>`).join('')}</div></section>`;
}

function dna(D) {
  return `<section class="card life-sec" id="life-dna"><div class="card-h"><h2>🧬 DNA → the molecules of the body</h2><small>one genome, every building block</small></div>
    <p class="fine">The same DNA is read to build proteins, and to run the pathways that make carbohydrates, fats, nucleic acids and blood cells. Each line quoted from its source.</p>
    <div class="ext-grid">${D.dna.map((x) => `<div class="ext-card"><b>${esc(x.icon)} ${esc(x.class)}</b>${quoteHtml(x.quote)}</div>`).join('')}</div>
    <h3>How the body builds them (pathways)</h3><p class="fine">Demand-driven: the body reads genes and runs these pathways when it needs the product.</p>
    <div class="ext-grid">${(D.pathways || []).map((x) => `<div class="ext-card"><b>${esc(x.icon)} ${esc(x.name)}</b>${quoteHtml(x.quote)}</div>`).join('')}</div></section>`;
}

function film(D, VID) {
  const groups = Object.entries(VID || {}).filter(([, v]) => v && v.length);
  if (!groups.length) return '';
  const label = { mitosis: 'Cell division (mitosis)', cleavage: 'Cleavage', morula: 'Morula', blastocyst: 'Blastocyst', gastrulation: 'Gastrulation', neural: 'Neural tube', organogenesis: 'Organogenesis / beating heart', fetal20: 'Development' };
  const n = groups.reduce((a, [, v]) => a + v.length, 0);
  return `<section class="card life-sec" id="life-film"><div class="card-h"><h2>🎬 Development on film</h2><small>${n} openly-licensed clips</small></div>
    <p class="fine">Real microscopy and animation clips, each checked at Wikimedia Commons to be public domain or Creative Commons (CC BY / CC BY-SA). They play in your browser; click a clip to enlarge. Many show model organisms or cultured cells — standard teaching footage for a process, not a specific human pregnancy. Education and research only.</p>
    ${groups.map(([k, vids]) => `<h3>${esc(label[k] || k)}</h3><div class="life-vgrid">${vids.map((v) => `<figure class="life-vid">
      <video src="/training-4D/rt/life/vid/${esc(v.file)}" controls preload="metadata" loop muted playsinline></video>
      <figcaption>${esc(v.description || v.title)}${v.author ? ' · ' + esc(v.author) : ''} · <a href="${esc(v.page)}" target="_blank" rel="noopener noreferrer">${esc(v.licence)} ↗</a></figcaption></figure>`).join('')}</div>`).join('')}</section>`;
}

function heal(D) {
  if (!D.heal?.length) return '';
  return `<section class="card life-sec" id="life-heal"><div class="card-h"><h2>🩺 Disease → healing → recovery</h2><small>how the body repairs itself</small></div>
    <p class="fine">When tissue is injured, the body runs an ordered repair programme — inflammation, clotting, rebuilding, remodelling. Each stage quoted from its source. Education and research only; not treatment advice.</p>
    <ol class="life-timeline">${D.heal.map((h) => `<li><span class="life-when">${esc(h.icon)}</span><div><b>${esc(h.stage)}</b>${quoteHtml(h.quote)}</div></li>`).join('')}</ol></section>`;
}

export async function startLife() {
  const host = document.querySelector('#life-body'); if (!host || host.dataset.ok) return;
  const D = await fetch('/training-4D/rt/life/life.json').then((r) => r.json()).catch(() => null);
  if (!D) { host.innerHTML = '<p class="muted">Life data not available.</p>'; return; }
  host.dataset.ok = '1';
  const [IMG, VID] = await Promise.all([
    fetch('/training-4D/rt/life/img/images.json').then((r) => r.json()).catch(() => ({})),
    fetch('/training-4D/rt/life/vid/videos.json').then((r) => r.json()).catch(() => ({})),
  ]);
  const hasFilm = Object.values(VID || {}).some((v) => v && v.length);
  host.innerHTML = `<div class="life-head"><h1>Life: from a molecule to a human</h1>
    <p class="fine">One connected picture, basic to advanced: the levels a body is built in, the family tree of its cells, how an embryo forms, and how one genome makes every kind of molecule. Sources read ${esc(D.checked)}. Every sentence is quoted — ${esc(D.sources.library)}; cell names ${esc(D.sources.cell_ontology)}. Education and research only, not medical advice.</p>
    <nav class="life-nav">${[['life-levels', 'Levels'], ['life-tree', 'Cell tree'], ['life-embryo', 'Embryology 4D'], ...(hasFilm ? [['life-film', 'On film']] : []), ['life-dna', 'DNA → molecules'], ['life-heal', 'Healing']].map(([id, n]) => `<a href="#life/${id}">${n}</a>`).join('')}</nav></div>
    ${levels(D)}${tree(D)}${embryo(D)}${film(D, VID)}${dna(D)}${heal(D)}`;

  const ld = host.querySelector('#life-rung-detail');
  host.querySelectorAll('.life-rung').forEach((b) => (b.onclick = () => {
    host.querySelectorAll('.life-rung').forEach((x) => x.classList.toggle('on', x === b));
    const l = D.levels[+b.dataset.rung];
    ld.innerHTML = `<h3>${l.icon} ${esc(l.label)}</h3><p class="fine muted">What it is</p>${quoteHtml(l.define)}
      <p class="fine muted">What it needs</p>${quoteHtml(l.needs)}<p class="fine muted">What it is built from</p>${quoteHtml(l.source)}`;
    ld.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }));
  host.querySelector('.life-rung')?.click();

  const nd = host.querySelector('#life-node-detail');
  const nodeMap = Object.fromEntries(D.tree.map((n) => [n.id, n]));
  host.querySelectorAll('.life-node').forEach((g) => (g.onclick = () => {
    host.querySelectorAll('.life-node').forEach((x) => x.classList.toggle('sel', x === g));
    const n = nodeMap[g.dataset.node];
    nd.innerHTML = `<h3>${esc(n.name)} <small class="muted">${esc(n.kind)}${n.cl ? ' · ' + esc(n.cl) : ''}</small></h3>${quoteHtml(n.quote)}
      ${n.cl ? `<p class="fine"><a href="https://www.ebi.ac.uk/ols4/ontologies/cl/classes?obo_id=${esc(n.cl)}" target="_blank" rel="noopener noreferrer">${esc(n.cl)} in the Cell Ontology ↗</a></p>` : ''}`;
    nd.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }));

  // 4D development player: scrub or autoplay through the 16 stages
  const sceneEl = host.querySelector('#life-scene'), cap = host.querySelector('#life-cap');
  const slider = host.querySelector('#life-slider'), whenEl = host.querySelector('#life-when'), playBtn = host.querySelector('#life-play');
  let timer = null;
  const imgsEl = host.querySelector('#life-imgs'), vidsEl = host.querySelector('#life-vids');
  const render = (i) => {
    sceneEl.innerHTML = scene(i); sceneEl.firstChild?.classList.add('enter');
    const e = D.embryo[i];
    whenEl.textContent = `${e.when} · ${e.phase}`;
    cap.innerHTML = `<b>${esc(e.title)}</b>${quoteHtml(e.quote)}`;
    const clips = VID[e.imgkey] || [];
    vidsEl.innerHTML = clips.map((v) => `<figure class="life-vid sm"><video src="/training-4D/rt/life/vid/${esc(v.file)}" autoplay loop muted playsinline preload="metadata"></video>
      <figcaption>${esc(v.title)} · <a href="${esc(v.page)}" target="_blank" rel="noopener noreferrer">${esc(v.licence)} ↗</a></figcaption></figure>`).join('');
    const pics = IMG[e.imgkey] || [];
    imgsEl.innerHTML = pics.map((m) => `<figure class="life-fig"><img loading="lazy" src="/training-4D/rt/life/img/${esc(m.file)}" alt="${esc(m.title)}">
      <figcaption>${esc(m.title)}${m.author ? ' · ' + esc(m.author) : ''} · <a href="${esc(m.page)}" target="_blank" rel="noopener noreferrer">${esc(m.licence)} ↗</a></figcaption></figure>`).join('')
      || '<p class="fine muted">Schematic above. (No openly-licensed photo found for this stage.)</p>';
    slider.value = i;
    host.querySelectorAll('.life-tick').forEach((t) => t.classList.toggle('on', +t.dataset.i === i));
  };
  const stop = () => { if (timer) { clearInterval(timer); timer = null; playBtn.textContent = '▶ Play'; } };
  slider.oninput = () => { stop(); render(+slider.value); };
  host.querySelectorAll('.life-tick').forEach((t) => (t.onclick = () => { stop(); render(+t.dataset.i); }));
  playBtn.onclick = () => {
    if (timer) return stop();
    playBtn.textContent = '⏸ Pause'; if (+slider.value >= D.embryo.length - 1) render(0);
    timer = setInterval(() => { const n = +slider.value + 1; if (n >= D.embryo.length) { render(D.embryo.length - 1); stop(); } else render(n); }, 1700);
  };
  host.querySelectorAll('.life-timeline li[data-stage]').forEach((li) => (li.onclick = () => { stop(); render(+li.dataset.stage); host.querySelector('.life-player').scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
  render(0);

  if (location.hash.startsWith('#life/')) host.querySelector(`#${CSS.escape(location.hash.slice(6))}`)?.scrollIntoView();
}

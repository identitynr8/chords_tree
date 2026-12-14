// Chord Compass — play chords on a MIDI keyboard, see the most probable continuations as a tree.
// Data: chords.json = { chordName: { "2": ["X Y", ...], "3": ["X Y Z", ...], ... } }
// Each list is ordered from most to least frequent.

/* ======================================================================
 * Chord theory: parsing names from the dictionary, pitch classes, voicings
 * ==================================================================== */

const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const PC_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

// Interval templates (semitones above root; compound intervals are used for voicing only).
const TEMPLATES = {
  '': [0, 4, 7],
  min: [0, 3, 7],
  no3d: [0, 7],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  '7': [0, 4, 7, 10],
  min7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  minmaj7: [0, 3, 7, 11],
  dim7: [0, 3, 6, 9],
  dimb7: [0, 3, 6, 10],
  augmaj7: [0, 4, 8, 11],
  '7sus4': [0, 5, 7, 10],
  '7sus2': [0, 2, 7, 10],
  maj7sus2: [0, 2, 7, 11],
  maj7sus4: [0, 5, 7, 11],
  add9: [0, 4, 7, 14],
  minadd9: [0, 3, 7, 14],
  add11: [0, 4, 7, 17],
  minadd11: [0, 3, 7, 17],
  add13: [0, 4, 7, 9],
  minadd13: [0, 3, 7, 9],
  dimadd13: [0, 3, 6, 21],
  '9': [0, 4, 7, 10, 14],
  min9: [0, 3, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  minmaj9: [0, 3, 7, 11, 14],
  augmaj9: [0, 4, 8, 11, 14],
  dim9: [0, 3, 6, 9, 14],
  majs9: [0, 4, 7, 11, 15],
  '7b9': [0, 4, 7, 10, 13],
  '11': [0, 7, 10, 14, 17],
  '11b9': [0, 7, 10, 13, 17],
  min11: [0, 3, 7, 10, 14, 17],
  maj11: [0, 4, 7, 11, 14, 17],
  maj911s: [0, 4, 7, 11, 14, 18],
  '13': [0, 4, 7, 10, 14, 21],
  min13: [0, 3, 7, 10, 14, 21],
  maj13: [0, 4, 7, 11, 14, 21],
  '13b': [0, 4, 7, 10, 20],
  '13b9': [0, 4, 7, 10, 13, 21],
};

const PRETTY_SUFFIX = {
  '': '', min: 'm', no3d: '5', add13: '6', minadd13: 'm6', min7: 'm7', min9: 'm9', min11: 'm11',
  min13: 'm13', minadd9: 'm(add9)', minadd11: 'm(add11)', minmaj7: 'm(maj7)', minmaj9: 'm(maj9)',
  dimb7: 'ø7', majs9: 'maj7♯9', maj911s: 'maj9♯11', '7b9': '7♭9', '13b': '7♭13', '13b9': '13♭9',
  '11b9': '11♭9', augmaj7: '+maj7', augmaj9: '+maj9', aug: '+', dim: '°', dim7: '°7', dim9: '°9',
  dimadd13: '°(add13)',
};

const NAME_RE = /^([A-G])(s(?!us)|b)?([^/]*)(?:\/(?:([A-G])(s|b)?)?)?$/;
const acc = (a) => (a === 's' ? 1 : a === 'b' ? -1 : 0);
const prettyNote = (letter, a) => letter + (a === 's' ? '♯' : a === 'b' ? '♭' : '');

const parseCache = new Map();
function parseChord(name) {
  if (parseCache.has(name)) return parseCache.get(name);
  const m = NAME_RE.exec(name);
  let c = null;
  if (m) {
    const root = (LETTER[m[1]] + acc(m[2]) + 12) % 12;
    const suffix = m[3];
    let bass = m[4] ? (LETTER[m[4]] + acc(m[5]) + 12) % 12 : null;
    if (bass === root) bass = null;
    const ivs = TEMPLATES[suffix] || TEMPLATES[''];
    const pcs = new Set(ivs.map((i) => (root + i) % 12));
    if (bass !== null) pcs.add(bass);
    c = {
      name, root, suffix, bass, ivs, pcs,
      canon: `${root}|${suffix}|${bass ?? ''}`,
      pretty: prettyNote(m[1], m[2]) + (PRETTY_SUFFIX[suffix] ?? suffix) +
        (m[4] && bass !== null ? '/' + prettyNote(m[4], m[5]) : ''),
    };
  }
  parseCache.set(name, c);
  return c;
}
const canonOf = (name) => parseChord(name)?.canon ?? name;

function voicing(c) {
  const base = 48 + c.root; // root in octave 3
  const notes = c.ivs.map((i) => base + i);
  notes.unshift(c.bass !== null ? 36 + c.bass : base - 12);
  return notes;
}

const noteName = (n) => PC_NAMES[n % 12] + (Math.floor(n / 12) - 1);

/* ======================================================================
 * Dictionary model
 * ==================================================================== */

const MAX_DEPTH = 4;    // levels of the tree below the current chord
const MAX_CONTEXT = 5;  // how many previous chords may be used as context
const CONTEXT_BOOST = 4;

const DB = {
  seqs: new Map(),        // key -> [{toks: [canon...], w}]
  keysByCanon: new Map(), // canon -> [keys of dictionary with this chord identity]
  canonInfo: new Map(),   // canon -> {name, chord, pop}
  candidates: [],         // chords that can be detected (have continuations)
  maxPop: 1,
};

function loadDictionary(data) {
  const spellingCount = new Map(); // canon -> Map(name -> count)
  const bump = (name, w) => {
    const cn = canonOf(name);
    if (!spellingCount.has(cn)) spellingCount.set(cn, new Map());
    const m = spellingCount.get(cn);
    m.set(name, (m.get(name) || 0) + w);
  };

  for (const [key, byLen] of Object.entries(data)) {
    const list = [];
    for (const seqs of Object.values(byLen)) {
      seqs.forEach((s, rank) => {
        const names = s.split(' ').filter(Boolean);
        names.forEach((n) => bump(n, 1));
        list.push({ toks: names.map(canonOf), w: 1 / (rank + 1) });
      });
    }
    DB.seqs.set(key, list);
    const cn = canonOf(key);
    if (!DB.keysByCanon.has(cn)) DB.keysByCanon.set(cn, []);
    DB.keysByCanon.get(cn).push(key);
    bump(key, 1);
  }

  for (const [cn, spellings] of spellingCount) {
    let best = null, total = 0;
    for (const [n, cnt] of spellings) {
      total += cnt;
      if (!best || cnt > spellings.get(best) || (cnt === spellings.get(best) && DB.keysByCanon.get(cn)?.includes(n))) best = n;
    }
    DB.canonInfo.set(cn, { name: best, chord: parseChord(best), pop: total });
    DB.maxPop = Math.max(DB.maxPop, total);
  }
  for (const cn of DB.keysByCanon.keys()) {
    const info = DB.canonInfo.get(cn);
    if (info.chord) DB.candidates.push(info);
  }
}

const infoOf = (cn) => DB.canonInfo.get(cn) || { name: cn, chord: null, pop: 0 };
const prettyOf = (cn) => infoOf(cn).chord?.pretty ?? infoOf(cn).name;

/* ======================================================================
 * Chord detection from a set of MIDI notes
 * ==================================================================== */

function detectChord(notes) {
  if (notes.length === 0) return null;
  const sorted = [...notes].sort((a, b) => a - b);
  const P = new Set(sorted.map((n) => n % 12));
  const bass = sorted[0] % 12;
  if (P.size < 2) return null;

  let best = null;
  for (const info of DB.candidates) {
    const c = info.chord;
    if (P.size === 2 && c.suffix !== 'no3d') continue;
    if (!P.has(c.root)) continue;
    let inter = 0, penalty = 0;
    for (const pc of c.pcs) {
      if (P.has(pc)) inter++;
      else penalty += pc === (c.root + 7) % 12 ? 0.5 : 1.5;
    }
    for (const pc of P) if (!c.pcs.has(pc)) penalty += 2;
    if (inter < 2) continue;
    let score = inter - penalty;
    const chordBass = c.bass ?? c.root;
    if (chordBass === bass) score += 0.6;
    else if (c.bass !== null) score -= 1.5;
    if (c.bass !== null) score -= 0.2; // prefer simpler names
    score += 0.05 * Math.log1p(info.pop) / Math.log1p(DB.maxPop);
    if (!best || score > best.score) best = { info, score, exact: penalty === 0 };
  }
  if (!best || best.score < P.size * 0.5) return null;
  return best;
}

/* ======================================================================
 * Continuation tree
 * ==================================================================== */

function buildTree(history) {
  const current = history[history.length - 1];
  const root = { canon: current, w: 0, children: new Map() };
  let contextUsed = 1;

  for (let L = 1; L <= Math.min(MAX_CONTEXT, history.length); L++) {
    const prefix = history.slice(-L);
    const boost = CONTEXT_BOOST ** (L - 1);
    let found = false;
    for (const key of DB.keysByCanon.get(prefix[0]) || []) {
      for (const s of DB.seqs.get(key)) {
        const t = s.toks;
        if (t.length <= L) continue;
        let ok = true;
        for (let i = 1; i < L; i++) if (t[i] !== prefix[i]) { ok = false; break; }
        if (!ok) continue;
        found = true;
        insertPath(root, t.slice(L, L + MAX_DEPTH), s.w * boost);
      }
    }
    if (found) contextUsed = L;
  }
  return { root, contextUsed };
}

function insertPath(root, path, w) {
  let node = root;
  root.w += w;
  for (const cn of path) {
    if (cn === node.canon) break; // skip degenerate repeats
    let child = node.children.get(cn);
    if (!child) node.children.set(cn, (child = { canon: cn, w: 0, children: new Map() }));
    child.w += w;
    node = child;
  }
}

const CAP_SETS = [[8, 3, 2, 1], [7, 3, 2, 1], [6, 3, 2, 1], [6, 2, 2, 1], [5, 2, 2, 1], [5, 2, 1, 1], [5, 2, 1, 0]];
const MAX_LEAVES = 30;

function prune(node, depth, caps) {
  const kids = [...node.children.values()].sort((a, b) => b.w - a.w);
  const top = kids[0]?.w || 0;
  const thr = depth === 0 ? 0.04 : 0.15;
  node.kids = kids.filter((k, i) => i < (caps[depth] ?? 0) && k.w >= top * thr);
  node.kids.forEach((k) => prune(k, depth + 1, caps));
}
const countLeaves = (n) => (n.kids.length ? n.kids.reduce((s, k) => s + countLeaves(k), 0) : 1);

function pruneToFit(root) {
  for (const caps of CAP_SETS) {
    prune(root, 0, caps);
    if (countLeaves(root) <= MAX_LEAVES) return;
  }
}

/* ======================================================================
 * Tree rendering (SVG, left-to-right) with animated transitions.
 * Every node has a stable key = the chord sequence from the start of the
 * history up to that node. When a suggested chord is played, its node keeps
 * its key, so it smoothly slides into the "current" position and its
 * subtree carries over; the previous chord moves into the history trail.
 * ==================================================================== */

const SVGNS = 'http://www.w3.org/2000/svg';
const BRANCH_COLORS = ['#4f9dff', '#ff7a90', '#5fd38d', '#ffb547', '#b48cff', '#40d0d0', '#ff8f5a', '#d4e157'];
const FONT = [30, 19, 15, 13, 12];
const ROW_H = [60, 54, 40, 32, 28];
const HIST_FONT = 16;
const HIST_SHOWN = 6;
const HIST_GAP = 46;
const COL_GAP = 70;
const DURATION = 700;
const SEP = '>';
const START_KEY = '^';

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};
const textWidth = (label, font) => label.length * font * 0.62;
const childKey = (key, canon) => (key === START_KEY ? canon : key + SEP + canon);

// Position the future tree: x by depth column, y by leaf rows.
function layoutFuture(root) {
  let cursor = 0;
  const nodes = [];
  (function place(n, depth, color) {
    n.depth = depth; n.color = color;
    n.label = prettyOf(n.canon);
    n.font = FONT[depth];
    n.width = textWidth(n.label, n.font) + (depth === 1 ? 62 : 24);
    nodes.push(n);
    const startCursor = cursor;
    const startIdx = nodes.length;
    if (!n.kids.length) {
      n.y = cursor + ROW_H[depth] / 2;
      cursor += ROW_H[depth];
    } else {
      n.kids.forEach((k, i) => place(k, depth + 1, depth === 0 ? BRANCH_COLORS[i % BRANCH_COLORS.length] : color));
      n.y = (n.kids[0].y + n.kids[n.kids.length - 1].y) / 2;
      // A thin subtree (e.g. a single chain of small nodes) must still leave room for this node.
      const span = cursor - startCursor;
      if (depth > 0 && span < ROW_H[depth]) {
        const shift = (ROW_H[depth] - span) / 2;
        for (let i = startIdx; i < nodes.length; i++) nodes[i].y += shift;
        n.y += shift;
        cursor = startCursor + ROW_H[depth];
      }
    }
  })(root, 0, '#7cc4ff');

  const colW = [];
  for (const n of nodes) colW[n.depth] = Math.max(colW[n.depth] || 0, n.width);
  const colX = [0];
  for (let d = 1; d < colW.length; d++) colX[d] = colX[d - 1] + colW[d - 1] / 2 + COL_GAP + colW[d] / 2;
  const ry = root.y;
  for (const n of nodes) { n.x = colX[n.depth]; n.y -= ry; }
}

// Build the target scene: history trail + current chord + future tree.
function buildModel(root, hist) {
  layoutFuture(root);
  const nodes = [], links = [];
  const totalW = root.w || 1;
  const level1Sum = root.kids.reduce((s, k) => s + k.w, 0) || 1;
  const rootKey = hist.length ? hist.join(SEP) : START_KEY;

  // history trail, oldest first so parents precede children
  const first = Math.max(0, hist.length - 1 - HIST_SHOWN);
  const trail = [];
  let x = -root.width / 2;
  for (let i = hist.length - 2; i >= first; i--) {
    const label = prettyOf(hist[i]);
    const w = textWidth(label, HIST_FONT) + 24;
    x -= HIST_GAP + w / 2;
    trail.unshift({ i, label, w, x });
    x -= w / 2;
  }
  trail.forEach((t, j) => {
    const key = hist.slice(0, t.i + 1).join(SEP);
    const age = trail.length - j;
    nodes.push({
      key, role: 'history', canon: hist[t.i], label: t.label, histIndex: t.i,
      parentKey: j > 0 ? hist.slice(0, t.i).join(SEP) : null,
      style: { fill: '#1b2330', fillOp: 1, stroke: '#4a5a72', text: '#aab6c6' },
      target: { x: t.x, y: 0, w: t.w, h: HIST_FONT * 1.75, font: HIST_FONT, op: Math.max(0.35, 1 - age * 0.12), labelDx: 0, probOp: 0 },
    });
    const next = hist.slice(0, t.i + 2).join(SEP);
    links.push({ key: next, parentKey: key, color: '#4a5a72', target: { op: 0.8, sw: 3 } });
  });

  (function walk(n, key, parentKey, path) {
    const depth = n.depth;
    const share = depth === 0 ? 1 : n.w / totalW;
    nodes.push({
      key, parentKey, path, canon: n.canon, label: n.label, color: n.color,
      role: depth === 0 ? 'current' : 'future',
      prob: depth === 1 ? Math.round((100 * n.w) / level1Sum) + '%' : '',
      style: depth === 0
        ? { fill: '#1d3550', fillOp: 1, stroke: '#7cc4ff', text: '#ffffff' }
        : { fill: n.color, fillOp: 0.25 + 0.6 * Math.sqrt(share), stroke: n.color, text: '#ffffff' },
      target: {
        x: n.x, y: n.y, w: n.width, h: n.font * 1.75, font: n.font, op: 1,
        labelDx: depth === 1 ? -20 : 0, probOp: depth === 1 ? 1 : 0,
      },
    });
    for (const k of n.kids) {
      const kk = childKey(key, k.canon);
      const s = Math.sqrt(k.w / totalW);
      links.push({ key: kk, parentKey: key, color: k.color, target: { op: 0.35 + 0.55 * s, sw: 1.5 + 12 * s } });
      walk(k, kk, key, [...path, k.canon]);
    }
  })(root, rootKey, hist.length > 1 ? hist.slice(0, -1).join(SEP) : null, []);

  return { nodes, links };
}

/* ---------- scene graph with tweening ---------- */

const svg = document.getElementById('tree');
const camG = el('g', {}, svg);
const linksG = el('g', {}, camG);
const nodesG = el('g', {}, camG);

const scene = {
  nodes: new Map(), // key -> view
  links: new Map(), // child key -> view
  cam: null, camFrom: null, camTo: null,
  t0: 0, raf: 0,
};

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const lerpState = (a, b, t) => {
  const o = {};
  for (const k in b) o[k] = lerp(a[k] ?? b[k], b[k], t);
  return o;
};

function createNodeView(key) {
  const outer = el('g', {}, nodesG);
  const g = el('g', { class: 'node', 'data-key': key }, outer);
  const rect = el('rect', {}, g);
  const label = el('text', { class: 'label', 'dominant-baseline': 'central', 'text-anchor': 'middle' }, g);
  const prob = el('text', { class: 'prob', 'font-size': 12, 'dominant-baseline': 'central', 'text-anchor': 'end' }, g);
  const v = { key, outer, g, rect, label, prob, cur: null, from: null, to: null, model: null };
  g.addEventListener('mouseenter', () => onNodeEnter(v));
  g.addEventListener('mouseleave', onNodeLeave);
  g.addEventListener('click', () => onNodeClick(v));
  return v;
}

function renderScene(model) {
  const first = scene.cam === null;
  const seen = new Set();

  for (const m of model.nodes) {
    seen.add(m.key);
    let v = scene.nodes.get(m.key);
    if (!v) {
      v = createNodeView(m.key);
      const anchor = m.parentKey && scene.nodes.get(m.parentKey)?.cur;
      v.cur = first
        ? { ...m.target }
        : anchor
          ? { ...m.target, x: anchor.x, y: anchor.y, w: m.target.w * 0.6, op: 0, probOp: 0 }
          : { ...m.target, x: m.target.x + (m.role === 'history' ? -40 : 40), op: 0, probOp: 0 };
      v.entering = !first;
      scene.nodes.set(m.key, v);
    } else {
      v.entering = v.exiting; // revived nodes fade back in
    }
    v.exiting = false;
    v.model = m;
    v.from = { ...v.cur };
    v.to = m.target;
    v.g.setAttribute('class', `node ${m.role}`);
    v.label.textContent = m.label;
    v.prob.textContent = m.prob || '';
    v.rect.style.fill = m.style.fill;
    v.rect.style.fillOpacity = m.style.fillOp;
    v.rect.style.stroke = m.style.stroke;
    v.label.style.fill = m.style.text;
    nodesG.appendChild(v.outer); // keep paint order: history, current, future
  }
  for (const [key, v] of scene.nodes) {
    if (seen.has(key)) continue;
    v.from = { ...v.cur };
    v.to = { ...v.cur, op: 0 };
    v.exiting = true;
    v.entering = false;
  }

  const seenLinks = new Set();
  for (const m of model.links) {
    seenLinks.add(m.key);
    let l = scene.links.get(m.key);
    if (!l) {
      l = { key: m.key, path: el('path', { class: 'link', 'data-key': m.key }, linksG) };
      l.cur = first ? { ...m.target } : { ...m.target, op: 0 };
      l.entering = !first;
      scene.links.set(m.key, l);
    } else {
      l.entering = l.exiting;
    }
    l.exiting = false;
    l.parentKey = m.parentKey;
    l.from = { ...l.cur };
    l.to = m.target;
    l.path.style.stroke = m.color;
  }
  for (const [key, l] of scene.links) {
    if (seenLinks.has(key)) continue;
    l.from = { ...l.cur };
    l.to = { ...l.cur, op: 0 };
    l.exiting = true;
    l.entering = false;
  }

  scene.camTo = fitCamera(model);
  scene.camFrom = scene.cam || scene.camTo;
  scene.t0 = performance.now();
  if (first) { scene.cam = scene.camTo; frame(scene.t0 + DURATION); return; }
  cancelAnimationFrame(scene.raf);
  scene.raf = requestAnimationFrame(frame);
}

function fitCamera(model) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const m of model.nodes) {
    const t = m.target;
    minX = Math.min(minX, t.x - t.w / 2); maxX = Math.max(maxX, t.x + t.w / 2);
    minY = Math.min(minY, t.y - t.h / 2); maxY = Math.max(maxY, t.y + t.h / 2);
  }
  const { width: W, height: H } = svg.getBoundingClientRect();
  const padX = 40, padTop = 60, padBottom = 20;
  const s = Math.min(1.25, (W - 2 * padX) / (maxX - minX || 1), (H - padTop - padBottom) / (maxY - minY || 1));
  return {
    s,
    tx: (W - (maxX - minX) * s) / 2 - minX * s,
    ty: padTop + (H - padTop - padBottom - (maxY - minY) * s) / 2 - minY * s,
  };
}

function frame(now) {
  const t = clamp01((now - scene.t0) / DURATION);
  const e = ease(t);
  const eIn = ease(clamp01((t - 0.3) / 0.7));   // entering elements appear after the movement starts
  const eOut = ease(clamp01(t / 0.45));         // leaving elements fade quickly

  scene.cam = lerpState(scene.camFrom, scene.camTo, e);
  camG.setAttribute('transform', `translate(${scene.cam.tx},${scene.cam.ty}) scale(${scene.cam.s})`);

  for (const v of scene.nodes.values()) {
    const c = lerpState(v.from, v.to, e);
    if (v.entering) { c.op = lerp(v.from.op, v.to.op, eIn); c.probOp = lerp(v.from.probOp, v.to.probOp, eIn); }
    if (v.exiting) c.op = lerp(v.from.op, 0, eOut);
    v.cur = c;
    v.outer.setAttribute('transform', `translate(${c.x},${c.y})`);
    v.outer.setAttribute('opacity', c.op.toFixed(3));
    v.rect.setAttribute('x', -c.w / 2);
    v.rect.setAttribute('y', -c.h / 2);
    v.rect.setAttribute('width', c.w);
    v.rect.setAttribute('height', c.h);
    v.rect.setAttribute('rx', c.h / 2);
    v.label.setAttribute('font-size', c.font);
    v.label.setAttribute('x', c.labelDx);
    v.prob.setAttribute('x', c.w / 2 - 12);
    v.prob.setAttribute('opacity', c.probOp.toFixed(3));
  }

  for (const l of scene.links.values()) {
    const c = lerpState(l.from, l.to, e);
    if (l.entering) c.op = lerp(l.from.op, l.to.op, eIn);
    if (l.exiting) c.op = lerp(l.from.op, 0, eOut);
    l.cur = c;
    const p = scene.nodes.get(l.parentKey)?.cur, k = scene.nodes.get(l.key)?.cur;
    if (!p || !k) { l.path.setAttribute('opacity', 0); continue; }
    const x1 = p.x + p.w / 2, y1 = p.y, x2 = k.x - k.w / 2, y2 = k.y;
    const mx = (x1 + x2) / 2;
    l.path.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
    l.path.setAttribute('stroke-width', c.sw.toFixed(2));
    l.path.setAttribute('stroke-opacity', (c.op * Math.min(p.op, k.op, 1)).toFixed(3));
  }

  if (t < 1) { scene.raf = requestAnimationFrame(frame); return; }
  for (const [key, v] of scene.nodes) if (v.exiting) { v.outer.remove(); scene.nodes.delete(key); }
  for (const [key, l] of scene.links) if (l.exiting) { l.path.remove(); scene.links.delete(key); }
}

function refit() {
  if (!scene.cam || !scene.model) return;
  scene.camFrom = scene.camTo = scene.cam = fitCamera(scene.model);
  camG.setAttribute('transform', `translate(${scene.cam.tx},${scene.cam.ty}) scale(${scene.cam.s})`);
}

function showScene(root, hist) {
  const model = buildModel(root, hist);
  scene.model = model;
  unfocus();
  renderScene(model);
}

/* ---------- interaction ---------- */

let hoverTimer;
function onNodeEnter(v) {
  const m = v.model;
  if (!m || v.exiting || m.role === 'current') return;
  svg.classList.add('focus');
  const isRelated = (k) => k === m.key || m.key.startsWith(k + SEP) || k.startsWith(m.key + SEP);
  svg.querySelectorAll('[data-key]').forEach((e) => e.classList.toggle('on', isRelated(e.dataset.key)));
  const c = infoOf(m.canon).chord;
  if (!c) return;
  piano.preview(voicing(c), m.role === 'future' ? m.color : '#8b98a9');
  clearTimeout(hoverTimer);
  if (ui.previewSound.checked) hoverTimer = setTimeout(() => synth.chord(voicing(c), 0.9), 350);
}
function onNodeLeave() {
  clearTimeout(hoverTimer);
  unfocus();
}
function unfocus() {
  svg.classList.remove('focus');
  piano.preview([]);
}
function onNodeClick(v) {
  const m = v.model;
  if (!m || v.exiting) return;
  clearTimeout(hoverTimer);
  if (m.role === 'future') followPath(m.path);
  else if (m.role === 'history') rewindTo(m.histIndex);
}

let followToken = 0;
async function followPath(path) {
  const token = ++followToken;
  for (let i = 0; i < path.length; i++) {
    if (token !== followToken) return;
    const c = infoOf(path[i]).chord;
    if (c && ui.previewSound.checked) synth.chord(voicing(c), 1.1);
    commitChord(path[i], { source: 'click' });
    if (i < path.length - 1) await new Promise((r) => setTimeout(r, DURATION + 150));
  }
}

/* ======================================================================
 * App state, history UI
 * ==================================================================== */

const state = {
  history: [],        // [{canon, followedRank}]
  lastSuggestions: [], // canons of level-1 suggestions of the previous tree
  lastDetection: null,
};

const ui = {
  history: document.getElementById('history'),
  detected: document.getElementById('detected'),
  context: document.getElementById('context'),
  status: document.getElementById('midi-status'),
  liveSound: document.getElementById('opt-live-sound'),
  previewSound: document.getElementById('opt-preview-sound'),
};

function commitChord(canon, { source, detection } = {}) {
  const last = state.history[state.history.length - 1];
  state.lastDetection = detection || null;
  if (last && last.canon === canon) { renderInfo(); return; }
  const rank = state.lastSuggestions.indexOf(canon);
  state.history.push({ canon, followedRank: rank >= 0 ? rank + 1 : null, source });
  update();
}

function update() {
  renderHistory();
  renderInfo();
  if (!state.history.length) { renderStart(); return; }
  const hist = state.history.map((h) => h.canon);
  const { root, contextUsed } = buildTree(hist);
  pruneToFit(root);
  state.lastSuggestions = root.kids.map((k) => k.canon);
  state.contextUsed = contextUsed;
  state.deadEnd = !root.kids.length;
  renderInfo();
  showScene(root, hist);
}

function rewindTo(i) {
  followToken++;
  state.history = state.history.slice(0, i + 1);
  state.lastDetection = null;
  update();
}

function renderStart() {
  // Before any chord: suggest the most common chords to start with.
  const root = { canon: '__start__', w: 0, children: new Map(), kids: [] };
  const top = [...DB.candidates].sort((a, b) => b.pop - a.pop).slice(0, 8);
  root.kids = top.map((info) => ({ canon: info.chord.canon, w: info.pop, children: new Map(), kids: [] }));
  root.w = root.kids.reduce((s, k) => s + k.w, 0);
  DB.canonInfo.set('__start__', { name: 'Start', chord: { pretty: '▶ Play' }, pop: 0 });
  state.lastSuggestions = [];
  state.deadEnd = false;
  showScene(root, []);
}

function renderHistory() {
  ui.history.innerHTML = '';
  if (!state.history.length) {
    ui.history.innerHTML = '<span class="placeholder">Your progression will appear here.</span>';
    return;
  }
  state.history.forEach((h, i) => {
    if (i > 0) {
      const a = document.createElement('span');
      a.className = 'arrow'; a.textContent = '→';
      ui.history.appendChild(a);
    }
    const chip = document.createElement('span');
    chip.className = 'chip' + (i === state.history.length - 1 ? ' current' : '');
    chip.textContent = prettyOf(h.canon);
    chip.title = 'Rewind to this chord';
    if (h.followedRank) {
      const b = document.createElement('span');
      b.className = 'badge'; b.textContent = '#' + h.followedRank;
      b.title = `This was suggestion #${h.followedRank}`;
      chip.appendChild(b);
    }
    chip.addEventListener('click', () => rewindTo(i));
    ui.history.appendChild(chip);
  });
  ui.history.scrollLeft = ui.history.scrollWidth;
}

function renderInfo() {
  const d = state.lastDetection;
  if (d) {
    ui.detected.innerHTML = `Detected <b>${prettyOf(d.info.chord.canon)}</b> ` +
      (d.exact ? '' : '<span class="approx">(closest match)</span> ') +
      `from ${d.notes.map(noteName).join(' ')}`;
  } else if (state.history.length) {
    ui.detected.innerHTML = `Current chord <b>${prettyOf(state.history.at(-1).canon)}</b>`;
  } else {
    ui.detected.innerHTML = 'Play a chord to start — or pick one of the common starting chords.';
  }
  const ctx = state.contextUsed || 1;
  if (state.deadEnd && state.history.length) {
    ui.context.innerHTML = 'No continuations known for this chord — try another one.';
  } else if (state.history.length > 1 && ctx > 1) {
    const chain = state.history.slice(-ctx).map((h) => prettyOf(h.canon)).join(' → ');
    ui.context.innerHTML = `Context-aware: continuations of <b>${chain}</b> weighted up`;
  } else {
    ui.context.innerHTML = '';
  }
}

/* ======================================================================
 * Audio (small poly synth)
 * ==================================================================== */

const synth = (() => {
  let ctx = null, out = null;
  const voices = new Map();
  const audio = () => {
    if (!ctx) {
      ctx = new AudioContext();
      out = ctx.createDynamicsCompressor();
      out.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };
  const freq = (n) => 440 * 2 ** ((n - 69) / 12);

  function voice(n, start, vel = 0.8) {
    const a = audio();
    const g = a.createGain();
    const lp = a.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, start);
    lp.frequency.exponentialRampToValueAtTime(900, start + 1.2);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(0.16 * vel, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.06 * vel, start + 0.5);
    g.connect(lp).connect(out);
    const oscs = [['triangle', 0], ['sine', 6], ['sawtooth', -5]].map(([type, det], i) => {
      const o = a.createOscillator();
      o.type = type; o.frequency.value = freq(n); o.detune.value = det;
      const og = a.createGain(); og.gain.value = i === 2 ? 0.12 : 0.6;
      o.connect(og).connect(g);
      o.start(start);
      return o;
    });
    return {
      release(t = a.currentTime) {
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(Math.max(g.gain.value, 0.0001), t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        oscs.forEach((o) => o.stop(t + 0.45));
      },
    };
  }

  return {
    chord(notes, dur = 1.2) {
      const a = audio();
      const t = a.currentTime + 0.01;
      notes.forEach((n, i) => voice(n, t + i * 0.015, 0.7).release(t + dur));
    },
    noteOn(n, vel) {
      this.noteOff(n);
      const a = audio();
      voices.set(n, voice(n, a.currentTime, vel));
    },
    noteOff(n) {
      const v = voices.get(n);
      if (v) { v.release(); voices.delete(n); }
    },
  };
})();

/* ======================================================================
 * On-screen piano
 * ==================================================================== */

const piano = (() => {
  const LOW = 36, HIGH = 96;
  const root = document.getElementById('piano');
  const keys = new Map();
  const isBlack = (n) => [1, 3, 6, 8, 10].includes(n % 12);
  const whites = [];
  for (let n = LOW; n <= HIGH; n++) if (!isBlack(n)) whites.push(n);
  const ww = 100 / whites.length;
  let wi = 0;
  for (let n = LOW; n <= HIGH; n++) {
    const k = document.createElement('div');
    if (isBlack(n)) {
      k.className = 'key black';
      k.style.left = `${wi * ww - ww * 0.32}%`;
      k.style.width = `${ww * 0.64}%`;
    } else {
      k.className = 'key white';
      k.style.left = `${wi * ww}%`;
      k.style.width = `${ww}%`;
      if (n % 12 === 0) k.innerHTML = `<span class="kname">C${n / 12 - 1}</span>`;
      wi++;
    }
    k.addEventListener('pointerdown', (e) => { e.preventDefault(); input.noteOn(n, 0.8); k.setPointerCapture(e.pointerId); });
    k.addEventListener('pointerup', () => input.noteOff(n));
    k.addEventListener('pointercancel', () => input.noteOff(n));
    keys.set(n, k);
    root.appendChild(k);
  }
  let previewed = [];
  return {
    held(n, on) { keys.get(n)?.classList.toggle('held', on); },
    preview(notes, color) {
      previewed.forEach((n) => keys.get(n)?.classList.remove('preview'));
      previewed = notes.filter((n) => keys.has(n));
      root.style.setProperty('--pv', color || '#7cc4ff');
      previewed.forEach((n) => keys.get(n).classList.add('preview'));
    },
  };
})();

/* ======================================================================
 * Note input → chord commits
 * A "strike" collects notes pressed together (also rolled / staccato chords).
 * The chord is evaluated shortly after the last note-on; releasing notes
 * never triggers a new chord.
 * ==================================================================== */

const input = (() => {
  const held = new Set();
  let strike = new Set();
  let lastOn = 0;
  let timer = null;
  const SETTLE_MS = 90;
  const NEW_STRIKE_MS = 300;

  function evaluate() {
    timer = null;
    if (!DB.candidates.length) return;
    const notes = [...strike].sort((a, b) => a - b);
    const det = detectChord(notes);
    if (!det) {
      ui.detected.innerHTML = `Notes ${notes.map(noteName).join(' ')} — <span class="approx">no chord recognised</span>`;
      return;
    }
    det.notes = notes;
    commitChord(det.info.chord.canon, { source: 'play', detection: det });
  }

  return {
    noteOn(n, vel = 0.8) {
      const now = performance.now();
      if (held.size === 0 || now - lastOn > NEW_STRIKE_MS) strike = new Set(held);
      lastOn = now;
      held.add(n);
      strike.add(n);
      piano.held(n, true);
      if (ui.liveSound.checked) synth.noteOn(n, vel);
      followToken++; // cancel any running path playback
      clearTimeout(timer);
      timer = setTimeout(evaluate, SETTLE_MS);
    },
    noteOff(n) {
      held.delete(n);
      piano.held(n, false);
      synth.noteOff(n);
    },
  };
})();

/* ======================================================================
 * MIDI
 * ==================================================================== */

async function initMidi() {
  if (!navigator.requestMIDIAccess) {
    setStatus('Web MIDI not supported in this browser (use Chrome/Edge/Firefox)', false);
    return;
  }
  try {
    const access = await navigator.requestMIDIAccess();
    const bind = () => {
      const names = [];
      for (const inp of access.inputs.values()) {
        inp.onmidimessage = onMidi;
        if (inp.state === 'connected') names.push(inp.name);
      }
      setStatus(names.length ? `MIDI: ${names.join(', ')}` : 'MIDI: no devices — connect a keyboard', names.length > 0);
    };
    access.onstatechange = bind;
    bind();
  } catch (e) {
    setStatus('MIDI access denied', false);
  }
}

function onMidi({ data }) {
  const [status, note, vel] = data;
  const cmd = status & 0xf0;
  if (cmd === 0x90 && vel > 0) input.noteOn(note, vel / 127);
  else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) input.noteOff(note);
}

function setStatus(text, on) {
  ui.status.textContent = text;
  ui.status.title = text;
  ui.status.className = 'pill ' + (on ? 'on' : 'off');
}

/* ======================================================================
 * Computer keyboard
 * ==================================================================== */

const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16 };
let octave = 60;
const qwertyDown = new Map();

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'backspace') { e.preventDefault(); undo(); return; }
  if (k === 'escape') { reset(); return; }
  if (e.repeat) return;
  if (k === 'z') { octave = Math.max(36, octave - 12); return; }
  if (k === 'x') { octave = Math.min(84, octave + 12); return; }
  if (k in KEYMAP && !qwertyDown.has(k)) {
    const n = octave + KEYMAP[k];
    qwertyDown.set(k, n);
    input.noteOn(n, 0.8);
  }
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (qwertyDown.has(k)) { input.noteOff(qwertyDown.get(k)); qwertyDown.delete(k); }
});

/* ======================================================================
 * Boot
 * ==================================================================== */

function undo() {
  followToken++;
  state.history.pop();
  state.lastDetection = null;
  update();
}
function reset() {
  followToken++;
  state.history = [];
  state.lastDetection = null;
  update();
}

document.getElementById('btn-undo').addEventListener('click', undo);
document.getElementById('btn-reset').addEventListener('click', reset);
ui.liveSound.addEventListener('change', () => ui.liveSound.blur());
ui.previewSound.addEventListener('change', () => ui.previewSound.blur());

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(refit, 150);
});

function start(data) {
  loadDictionary(data);
  document.getElementById('loader').classList.add('hidden');
  update();
}

async function boot() {
  initMidi();
  try {
    const res = await fetch('chords.json');
    if (!res.ok) throw new Error(res.statusText);
    start(await res.json());
  } catch (e) {
    console.warn('fetch chords.json failed', e);
    document.getElementById('load-fallback').classList.remove('hidden');
    document.getElementById('file-input').addEventListener('change', async (ev) => {
      const f = ev.target.files[0];
      if (f) start(JSON.parse(await f.text()));
    });
  }
}

boot();

// Handy for debugging from the console: chordCompass.input.noteOn(60) …
window.chordCompass = { input, state, detectChord, buildTree };

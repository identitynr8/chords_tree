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

const CAP_SETS = [[14, 5, 2, 1], [12, 5, 2, 1], [12, 4, 2, 1], [10, 4, 2, 1], [10, 4, 1, 1], [9, 3, 2, 1], [8, 3, 1, 1], [8, 3, 1, 0]];
const MAX_LEAVES = 50;

function prune(node, depth, caps) {
  const kids = [...node.children.values()].sort((a, b) => b.w - a.w);
  const top = kids[0]?.w || 0;
  const thr = depth === 0 ? 0.02 : 0.08;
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
// Radial, self-similar tree: the current chord sits at the centre, its continuations
// fan out to the left, top and right on rings; each ring is SCALE_STEP smaller than
// the previous one. History trails away below. When a suggestion is played the
// camera slides, zooms and rotates so that branch points up and opens into a new fan.
const UP = -Math.PI / 2;
const SCALE_STEP = 0.74;
const BASE_FONT = 30;
const LEAF_BOOST = 1.35;        // leaf labels (no continuations) drawn this much larger than their ring
const BASE_STEP = 170;          // distance from the current chord to the first ring
const FAN_HALF = 2.15;          // half-width of the fan (rad) around "up": ≈ 123°
const HIST_FONT = 16;
const HIST_SHOWN = 3;
const HIST_STEP = 22;           // free space between history pills
const HIST_TURN = 0.45;         // how much of each original turn the history trail keeps
const DURATION = 850;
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
const scaleAt = (depth) => SCALE_STEP ** depth;
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// Stable pseudo-random number in [0, 1) for a key — gives each branch its own length.
function hash01(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10007) / 10007;
}
function ringRadius(depth) {
  let r = 0;
  for (let d = 1; d <= depth; d++) r += BASE_STEP * scaleAt(d - 1);
  return r;
}
// Strongest child in the middle, weaker ones alternating outwards: [4, 2, 0, 1, 3].
function middleOut(arr) {
  const out = [];
  arr.forEach((x, i) => (i % 2 ? out.push(x) : out.unshift(x)));
  return out;
}

function allocate(n, a0, a1, weight) {
  n.angle = (a0 + a1) / 2;
  if (!n.kids.length) return;
  const kids = middleOut(n.kids);
  const total = kids.reduce((s, k) => s + weight(k), 0) || 1;
  let a = a0;
  for (const k of kids) {
    const span = ((a1 - a0) * weight(k)) / total;
    allocate(k, a, a + span, weight);
    a += span;
  }
}

// Positions relative to the current chord at (0, 0), which "points" up.
function layoutFuture(root, rootKey) {
  const all = [];
  (function prep(n, depth, key, color) {
    const s = scaleAt(depth);
    Object.assign(n, { depth, key, color, scale: s });
    n.label = prettyOf(n.canon);
    n.fontK = depth && !n.kids.length ? LEAF_BOOST : 1;
    n.font = BASE_FONT * s * n.fontK;
    n.width = textWidth(n.label, n.font) + 24 * s;
    n.height = n.font * 1.75;
    n.r = depth ? ringRadius(depth) * (0.9 + 0.2 * hash01(key)) : 0;
    all.push(n);
    n.kids.forEach((k, i) => prep(k, depth + 1, childKey(key, k.canon),
      depth === 0 ? BRANCH_COLORS[i % BRANCH_COLORS.length] : color));
  })(root, 0, rootKey, '#7cc4ff');

  const lo = UP - FAN_HALF, hi = UP + FAN_HALF;
  const leaves = (n) => (n.leaves = n.kids.length ? n.kids.reduce((s, k) => s + leaves(k), 0) : 1);
  leaves(root);
  allocate(root, lo, hi, (k) => k.leaves);
  // Refine twice: give every subtree the angle its labels need at their position on the ring.
  for (let pass = 0; pass < 2; pass++) {
    const need = (n) => {
      const own = n.depth
        ? (Math.abs(Math.sin(n.angle)) * n.width + Math.abs(Math.cos(n.angle)) * n.height + 12 * n.scale) / n.r
        : 0;
      return (n.need = Math.max(own, n.kids.reduce((s, k) => s + need(k), 0)));
    };
    need(root);
    allocate(root, lo, hi, (k) => k.need);
  }
  for (const n of all) { n.x = n.r * Math.cos(n.angle); n.y = n.r * Math.sin(n.angle); }
  root.angle = UP;
}

// Build the target scene: history trail + current chord + future tree.
// turns[i] = how far (rad) chord i was turned from "up" in the fan it was picked from.
function buildModel(root, hist, turns = []) {
  const rootKey = hist.length ? hist.join(SEP) : START_KEY;
  layoutFuture(root, rootKey);
  const nodes = [], links = [];

  // history trail: walk backwards (downwards) from the current chord, retracing the turns
  const first = Math.max(0, hist.length - 1 - HIST_SHOWN);
  const trail = [];
  let x = 0, y = 0, heading = UP, prevW = root.width, prevH = root.height;
  for (let i = hist.length - 2; i >= first; i--) {
    const label = prettyOf(hist[i]);
    const w = textWidth(label, HIST_FONT) + 24, h = HIST_FONT * 1.75;
    const step = HIST_STEP + (Math.abs(Math.sin(heading)) * (prevH + h) + Math.abs(Math.cos(heading)) * (prevW + w)) / 2;
    x -= step * Math.cos(heading);
    y -= step * Math.sin(heading);
    heading -= (turns[i + 1] || 0) * HIST_TURN;
    trail.unshift({ i, label, w, h, x, y, heading });
    prevW = w; prevH = h;
  }
  trail.forEach((t, j) => {
    const key = hist.slice(0, t.i + 1).join(SEP);
    const age = trail.length - j;
    nodes.push({
      key, role: 'history', canon: hist[t.i], label: t.label, histIndex: t.i, angle: t.heading,
      parentKey: j > 0 ? hist.slice(0, t.i).join(SEP) : null,
      style: { fill: '#1b2330', fillOp: 1, stroke: '#4a5a72', text: '#aab6c6' },
      target: { x: t.x, y: t.y, w: t.w, h: t.h, font: HIST_FONT, op: Math.max(0.3, 1 - age * 0.22) },
    });
    const next = hist.slice(0, t.i + 2).join(SEP);
    links.push({ key: next, parentKey: key, color: '#4a5a72', target: { op: 0.8, sw: 1.8 } });
  });

  (function walk(n, parentKey, path) {
    const sibSum = n.kids.reduce((s, k) => s + k.w, 0) || 1;
    nodes.push({
      key: n.key, parentKey, path, canon: n.canon, label: n.label, color: n.color, angle: n.angle,
      fontK: n.fontK,
      role: n.depth === 0 ? 'current' : 'future',
      style: n.depth === 0
        ? { fill: '#1d3550', fillOp: 1, stroke: '#7cc4ff', text: '#ffffff' }
        : { fill: n.color, fillOp: 0.3 + 0.45 * Math.sqrt(n.share ?? 1), stroke: n.color, text: '#ffffff' },
      target: { x: n.x, y: n.y, w: n.width, h: n.height, font: n.font, op: 1 },
    });
    for (const k of n.kids) {
      k.share = k.w / sibSum; // share among siblings → same look at any depth
      const s = Math.sqrt(k.share);
      links.push({ key: k.key, parentKey: n.key, color: k.color,
        target: { op: 0.35 + 0.55 * s, sw: n.scale * (0.8 + 4.5 * s) } });
      walk(k, n.key, [...path, k.canon]);
    }
  })(root, hist.length > 1 ? hist.slice(0, -1).join(SEP) : null, []);

  return { nodes, links };
}

/* ---------- scene graph with tweening ---------- */
// World coordinates are mapped to the screen in JS (camera = centre, zoom, rotation),
// so labels stay upright while the view rotates.

const svg = document.getElementById('tree');
const linksG = el('g', {}, svg);
const nodesG = el('g', {}, svg);

const scene = {
  nodes: new Map(), // key -> view
  links: new Map(), // child key -> view
  cam: null, camFrom: null, camTo: null, // {cx, cy, s, th}
  t0: 0, raf: 0, animating: false, model: null,
};

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const lerpState = (a, b, t) => {
  const o = {};
  for (const k in b) o[k] = lerp(a[k] ?? b[k], b[k], t);
  return o;
};

const PAD_X = 30, PAD_TOP = 60, PAD_BOTTOM = 16;
function viewSize() {
  const r = svg.getBoundingClientRect();
  // Fall back to the window size if the SVG has not been laid out yet.
  return {
    W: r.width > 50 ? r.width : window.innerWidth,
    H: r.height > 50 ? r.height : Math.max(300, window.innerHeight - 200),
  };
}

function createNodeView(key) {
  const outer = el('g', {}, nodesG);
  const g = el('g', { class: 'node', 'data-key': key }, outer);
  const bg = el('rect', { class: 'bg' }, g);
  const rect = el('rect', {}, g);
  const label = el('text', { class: 'label', 'dominant-baseline': 'central', 'text-anchor': 'middle' }, g);
  const v = { key, outer, g, bg, rect, label, cur: null, from: null, to: null, model: null };
  g.addEventListener('mouseenter', () => onNodeEnter(v));
  g.addEventListener('mouseleave', onNodeLeave);
  g.addEventListener('click', () => onNodeClick(v));
  return v;
}

// Re-express the whole scene in a frame where the chord that is about to become
// current sits at (0, 0), points up and has scale 1. The camera is compensated, so
// nothing moves on screen; the animation that follows then slides, zooms and rotates.
function renormalize(model) {
  const cur = model.nodes.find((m) => m.role === 'current');
  const v = cur && scene.nodes.get(cur.key);
  if (!v || !v.cur || !v.model) return;
  const role = v.model.role;
  const px = v.cur.x, py = v.cur.y;
  const sc = role === 'future' ? v.cur.font / (BASE_FONT * (v.model.fontK ?? 1)) : 1;
  const d = role === 'current' ? 0 : wrapAngle(UP - (v.model.angle ?? UP));
  if (px === 0 && py === 0 && sc === 1 && d === 0) return;
  const cs = Math.cos(d), sn = Math.sin(d);
  const map = (x, y) => [(cs * (x - px) - sn * (y - py)) / sc, (sn * (x - px) + cs * (y - py)) / sc];
  for (const n of scene.nodes.values()) {
    const c = n.cur;
    [c.x, c.y] = map(c.x, c.y);
    c.w /= sc; c.h /= sc; c.font /= sc;
    if (n.model) n.model = { ...n.model, angle: wrapAngle((n.model.angle ?? UP) + d) };
  }
  for (const l of scene.links.values()) l.cur.sw /= sc;
  const [cx, cy] = map(scene.cam.cx, scene.cam.cy);
  scene.cam = { cx, cy, s: scene.cam.s * sc, th: wrapAngle(scene.cam.th - d) };
}

function renderScene(model) {
  const first = scene.cam === null;
  const seen = new Set();
  if (!first) renormalize(model);

  for (const m of model.nodes) {
    seen.add(m.key);
    let v = scene.nodes.get(m.key);
    if (!v) {
      v = createNodeView(m.key);
      const anchor = m.parentKey && scene.nodes.get(m.parentKey)?.cur;
      v.cur = first
        ? { ...m.target }
        : anchor
          ? { ...m.target, x: anchor.x, y: anchor.y, w: m.target.w * 0.6, op: 0 }
          : { ...m.target, y: m.target.y + 40, op: 0 };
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
  cancelAnimationFrame(scene.raf);
  if (first) { scene.cam = scene.camTo; drawFinal(); return; }
  scene.animating = true;
  scene.raf = requestAnimationFrame(frame);
}

function fitCamera(model) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const m of model.nodes) {
    const t = m.target;
    minX = Math.min(minX, t.x - t.w / 2); maxX = Math.max(maxX, t.x + t.w / 2);
    minY = Math.min(minY, t.y - t.h / 2); maxY = Math.max(maxY, t.y + t.h / 2);
  }
  const { W, H } = viewSize();
  const s = Math.min(1.15, (W - 2 * PAD_X) / (maxX - minX || 1), (H - PAD_TOP - PAD_BOTTOM) / (maxY - minY || 1));
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, s, th: 0 };
}

function drawFinal() {
  scene.t0 = performance.now() - DURATION;
  frame(performance.now());
}

function frame(now) {
  const t = clamp01((now - scene.t0) / DURATION);
  const e = ease(t);
  const eIn = ease(clamp01((t - 0.3) / 0.7));   // entering elements appear after the movement starts
  const eOut = ease(clamp01(t / 0.45));         // leaving elements fade quickly

  const cam = (scene.cam = lerpState(scene.camFrom, scene.camTo, e));
  const { W, H } = viewSize();
  const sx = W / 2, sy = PAD_TOP + (H - PAD_TOP - PAD_BOTTOM) / 2;
  const cs = Math.cos(cam.th), sn = Math.sin(cam.th);
  const project = (x, y) => {
    const dx = x - cam.cx, dy = y - cam.cy;
    return [sx + cam.s * (cs * dx - sn * dy), sy + cam.s * (sn * dx + cs * dy)];
  };

  for (const v of scene.nodes.values()) {
    const c = lerpState(v.from, v.to, e);
    if (v.entering) c.op = lerp(v.from.op, v.to.op, eIn);
    if (v.exiting) c.op = lerp(v.from.op, 0, eOut);
    v.cur = c;
    [v.sx, v.sy] = project(c.x, c.y);
    const w = c.w * cam.s, h = c.h * cam.s;
    v.outer.setAttribute('transform', `translate(${v.sx.toFixed(2)},${v.sy.toFixed(2)})`);
    v.outer.setAttribute('opacity', c.op.toFixed(3));
    for (const r of [v.bg, v.rect]) {
      r.setAttribute('x', -w / 2);
      r.setAttribute('y', -h / 2);
      r.setAttribute('width', w);
      r.setAttribute('height', h);
      r.setAttribute('rx', h / 2);
    }
    v.label.setAttribute('font-size', (c.font * cam.s).toFixed(2));
  }

  const upX = sn, upY = -cs; // "up" of the world, on screen
  for (const l of scene.links.values()) {
    const c = lerpState(l.from, l.to, e);
    if (l.entering) c.op = lerp(l.from.op, l.to.op, eIn);
    if (l.exiting) c.op = lerp(l.from.op, 0, eOut);
    l.cur = c;
    const p = scene.nodes.get(l.parentKey), k = scene.nodes.get(l.key);
    if (!p?.cur || !k?.cur) { l.path.setAttribute('opacity', 0); continue; }
    // The branch leaves the parent in the direction the parent itself grew, then bends to the child.
    const gp = p.model?.parentKey && scene.nodes.get(p.model.parentKey);
    let hx = upX, hy = upY;
    if (gp && gp.sx !== undefined) {
      const dx = p.sx - gp.sx, dy = p.sy - gp.sy, len = Math.hypot(dx, dy);
      if (len > 1) { hx = dx / len; hy = dy / len; }
    }
    const dx = k.sx - p.sx, dy = k.sy - p.sy, d = Math.hypot(dx, dy);
    const c1x = p.sx + hx * d * 0.45, c1y = p.sy + hy * d * 0.45;
    const c2x = k.sx - dx * 0.3, c2y = k.sy - dy * 0.3;
    l.path.setAttribute('d', `M${p.sx.toFixed(2)},${p.sy.toFixed(2)} C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${k.sx.toFixed(2)},${k.sy.toFixed(2)}`);
    l.path.setAttribute('stroke-width', (c.sw * cam.s).toFixed(2));
    l.path.setAttribute('stroke-opacity', (c.op * Math.min(p.cur.op, k.cur.op, 1)).toFixed(3));
  }

  if (t < 1) { scene.raf = requestAnimationFrame(frame); return; }
  scene.animating = false;
  for (const [key, v] of scene.nodes) if (v.exiting) { v.outer.remove(); scene.nodes.delete(key); }
  for (const [key, l] of scene.links) if (l.exiting) { l.path.remove(); scene.links.delete(key); }
}

let lastSize = '';
function refit() {
  const r = svg.getBoundingClientRect();
  const size = `${Math.round(r.width)}x${Math.round(r.height)}`;
  if (size === lastSize) return;
  lastSize = size;
  if (!scene.cam || !scene.model) return;
  scene.camTo = fitCamera(scene.model);
  if (scene.animating) return; // the running transition will glide to the new camera
  scene.camFrom = scene.cam = scene.camTo;
  drawFinal();
}

function showScene(root, hist, turns) {
  const model = buildModel(root, hist, turns);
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
  clearTimeout(hoverTimer);
  if (ui.previewSound.checked) hoverTimer = setTimeout(() => synth.chord(voicing(c), 0.9), 350);
}
function onNodeLeave() {
  clearTimeout(hoverTimer);
  unfocus();
}
function unfocus() {
  svg.classList.remove('focus');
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
  // Remember which way this chord pointed in the previous fan, so the history trail can retrace it.
  const curKey = state.history.length ? state.history.map((h) => h.canon).join(SEP) : START_KEY;
  const v = scene.nodes.get(childKey(curKey, canon));
  const turn = v && !v.exiting && v.model?.role === 'future' ? wrapAngle(v.model.angle - UP) : 0;
  state.history.push({ canon, followedRank: rank >= 0 ? rank + 1 : null, source, turn });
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
  showScene(root, hist, state.history.map((h) => h.turn || 0));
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
      if (ui.liveSound.checked) synth.noteOn(n, vel);
      followToken++; // cancel any running path playback
      clearTimeout(timer);
      timer = setTimeout(evaluate, SETTLE_MS);
    },
    noteOff(n) {
      held.delete(n);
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
 * Keyboard shortcuts
 * ==================================================================== */

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Backspace') { e.preventDefault(); undo(); }
  else if (e.key === 'Escape') reset();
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

ui.liveSound.addEventListener('change', () => ui.liveSound.blur());
ui.previewSound.addEventListener('change', () => ui.previewSound.blur());

// Re-fit the camera whenever the drawing area changes size (window resize, late layout, …).
new ResizeObserver(() => refit()).observe(svg);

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

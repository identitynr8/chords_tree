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
 * Tree rendering (SVG, left-to-right)
 * ==================================================================== */

const SVGNS = 'http://www.w3.org/2000/svg';
const BRANCH_COLORS = ['#4f9dff', '#ff7a90', '#5fd38d', '#ffb547', '#b48cff', '#40d0d0', '#ff8f5a', '#d4e157'];
const FONT = [30, 19, 15, 13, 12];
const ROW_H = [60, 54, 40, 32, 28];

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

function layout(root) {
  let cursor = 0;
  const nodes = [];
  (function place(n, depth, x, id, color) {
    n.depth = depth; n.x = x; n.id = id; n.color = color;
    const label = prettyOf(n.canon);
    n.label = label;
    n.font = FONT[depth];
    n.width = label.length * n.font * 0.62 + (depth === 1 ? 62 : 24);
    nodes.push(n);
    const startCursor = cursor;
    const startIdx = nodes.length;
    if (!n.kids.length) {
      n.y = cursor + ROW_H[depth] / 2;
      cursor += ROW_H[depth];
    } else {
      n.kids.forEach((k, i) => {
        place(k, depth + 1, 0, `${id}-${i}`, depth === 0 ? BRANCH_COLORS[i % BRANCH_COLORS.length] : color);
      });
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
  })(root, 0, 0, 'n', '#7cc4ff');

  // Column x positions: align every depth to a common column so the tree reads as levels.
  const colRight = [];
  for (const n of nodes) colRight[n.depth] = Math.max(colRight[n.depth] || 0, n.width);
  const colX = [0];
  for (let d = 1; d < colRight.length; d++) colX[d] = colX[d - 1] + colRight[d - 1] / 2 + 70 + colRight[d] / 2;
  for (const n of nodes) n.x = colX[n.depth];
  return { nodes, height: cursor, colX, colRight };
}

const svg = document.getElementById('tree');
let currentTree = null;

function renderTree(root) {
  svg.innerHTML = '';
  svg.classList.remove('focus');
  if (!root) return;
  const { nodes, height } = layout(root);
  const totalW = root.w || 1;
  const level1Sum = root.kids.reduce((s, k) => s + k.w, 0) || 1;

  // viewBox: fit the content but never zoom in more than 1.25x
  const minX = -root.width / 2 - 20;
  const maxX = Math.max(...nodes.map((n) => n.x + n.width / 2)) + 20;
  const minY = -10, maxY = height + 10;
  const rect = svg.getBoundingClientRect();
  const z = 1.25;
  let vw = maxX - minX, vh = maxY - minY;
  let vx = minX, vy = minY;
  if (vw < rect.width / z) { vx -= (rect.width / z - vw) / 2; vw = rect.width / z; }
  if (vh < rect.height / z) { vy -= (rect.height / z - vh) / 2; vh = rect.height / z; }
  svg.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  const linksG = el('g', {}, svg);
  const nodesG = el('g', {}, svg);

  for (const n of nodes) {
    for (const k of n.kids) {
      const x1 = n.x + n.width / 2, y1 = n.y, x2 = k.x - k.width / 2, y2 = k.y;
      const mx = (x1 + x2) / 2;
      const share = k.w / totalW;
      el('path', {
        class: 'link',
        'data-id': k.id,
        d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`,
        stroke: k.color,
        'stroke-width': (1.5 + 12 * Math.sqrt(share)).toFixed(2),
        'stroke-opacity': (0.35 + 0.55 * Math.sqrt(share)).toFixed(2),
        pathLength: 1,
        style: `animation-delay:${(k.depth - 1) * 110}ms`,
      }, linksG);
    }
  }

  for (const n of nodes) {
    const outer = el('g', { transform: `translate(${n.x},${n.y})` }, nodesG);
    const g = el('g', {
      class: 'node' + (n.depth === 0 ? ' root' : ''),
      'data-id': n.id,
      style: `animation-delay:${n.depth * 110}ms`,
    }, outer);
    const h = n.font * 1.75;
    const share = n.depth === 0 ? 1 : n.w / totalW;
    el('rect', {
      x: -n.width / 2, y: -h / 2, width: n.width, height: h, rx: h / 2,
      fill: n.depth === 0 ? '' : n.color,
      'fill-opacity': n.depth === 0 ? 1 : (0.25 + 0.6 * Math.sqrt(share)).toFixed(2),
      stroke: n.color, 'stroke-width': 1.5,
    }, g);
    const label = el('text', {
      class: 'label', 'font-size': n.font, 'dominant-baseline': 'central',
      'text-anchor': 'middle', x: n.depth === 1 ? -20 : 0,
    }, g);
    label.textContent = n.label;
    if (n.depth === 1) {
      const p = el('text', {
        class: 'prob', 'font-size': 12, 'dominant-baseline': 'central', 'text-anchor': 'end',
        x: n.width / 2 - 12,
      }, g);
      p.textContent = Math.round((100 * n.w) / level1Sum) + '%';
    }
    if (n.depth > 0) {
      g.addEventListener('mouseenter', () => focusNode(n));
      g.addEventListener('mouseleave', unfocus);
      g.addEventListener('click', () => followPath(n));
    }
    n.el = g;
  }
  currentTree = { root, nodes };
}

function focusNode(n) {
  svg.classList.add('focus');
  const isRelated = (id) => id === n.id || n.id.startsWith(id + '-') || id.startsWith(n.id + '-');
  svg.querySelectorAll('[data-id]').forEach((e) => e.classList.toggle('on', isRelated(e.dataset.id)));
  const c = infoOf(n.canon).chord;
  if (c) piano.preview(voicing(c), n.color);
}
function unfocus() {
  svg.classList.remove('focus');
  piano.preview([]);
}

function pathTo(n) {
  const ids = n.id.split('-').slice(1).map(Number);
  const path = [];
  let cur = currentTree.root;
  for (const i of ids) { cur = cur.kids[i]; path.push(cur.canon); }
  return path;
}

let followToken = 0;
async function followPath(n) {
  const path = pathTo(n);
  const token = ++followToken;
  for (let i = 0; i < path.length; i++) {
    if (token !== followToken) return;
    const c = infoOf(path[i]).chord;
    if (c && ui.previewSound.checked) synth.chord(voicing(c), 1.1);
    commitChord(path[i], { source: 'click' });
    if (i < path.length - 1) await new Promise((r) => setTimeout(r, 650));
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
  empty: document.getElementById('empty'),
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
  renderInfo();
  if (!root.kids.length) {
    renderTree(null);
    ui.empty.classList.remove('hidden');
    ui.empty.innerHTML = `<div class="big">${prettyOf(root.canon)}</div><div>No continuations known for this chord. Try another one.</div>`;
    return;
  }
  ui.empty.classList.add('hidden');
  renderTree(root);
}

function renderStart() {
  // Before any chord: suggest the most common chords to start with.
  const root = { canon: '__start__', w: 0, children: new Map(), kids: [] };
  const top = [...DB.candidates].sort((a, b) => b.pop - a.pop).slice(0, 8);
  root.kids = top.map((info) => ({ canon: info.chord.canon, w: info.pop, children: new Map(), kids: [] }));
  root.w = root.kids.reduce((s, k) => s + k.w, 0);
  DB.canonInfo.set('__start__', { name: 'Start', chord: { pretty: '▶ Play' }, pop: 0 });
  state.lastSuggestions = [];
  ui.empty.classList.add('hidden');
  renderTree(root);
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
    chip.addEventListener('click', () => {
      state.history = state.history.slice(0, i + 1);
      update();
    });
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
  if (state.history.length > 1 && ctx > 1) {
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
  resizeTimer = setTimeout(() => currentTree && renderTree(currentTree.root), 150);
});

// Hover on a node also plays it softly (if enabled) — debounced so sweeping the mouse is quiet.
let hoverTimer;
svg.addEventListener('mouseover', (e) => {
  const g = e.target.closest?.('.node:not(.root)');
  clearTimeout(hoverTimer);
  if (!g || !ui.previewSound.checked) return;
  hoverTimer = setTimeout(() => {
    const n = currentTree?.nodes.find((x) => x.id === g.dataset.id);
    const c = n && infoOf(n.canon).chord;
    if (c) synth.chord(voicing(c), 0.9);
  }, 350);
});
svg.addEventListener('mouseout', () => clearTimeout(hoverTimer));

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

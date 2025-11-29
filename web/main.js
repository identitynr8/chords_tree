// MIDI Grand Staff — vanilla JS + SVG
// Works in browsers with Web MIDI API (Chrome/Edge/Opera). Use a local server (https or http://localhost) for MIDI to be available.

(function () {
  const statusEl = document.getElementById('status');
  const selectIn = document.getElementById('midiIn');
  const container = document.getElementById('staff-container');

  // Geometry
  const W = 900;
  const marginX = 24;
  const staffWidth = W - marginX * 2;
  const lineSpacing = 14; // px between staff lines
  const trebleTopY = 60;
  const staffGap = 60; // gap between the two staves
  const bassTopY = trebleTopY + lineSpacing * 4 + staffGap; // 5 lines total: top is index 0, bottom is 4
  const H = bassTopY + lineSpacing * 4 + 80;
  const unit = lineSpacing / 2; // one diatonic step (line or space)

  // Active notes state: Map<midiNumber, velocity>
  const active = new Map();

  // SVG root
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    width: '100%',
    height: '100%'
  });
  container.appendChild(svg);

  // Layers
  const staffLayer = el('g');
  const notesLayer = el('g');
  svg.append(staffLayer, notesLayer);

  drawStaff();
  renderNotes();

  // Web MIDI
  if (!('requestMIDIAccess' in navigator)) {
    setStatus('Web MIDI not supported in this browser. Try Chrome/Edge.');
    return;
  }

  navigator.requestMIDIAccess({ sysex: false })
    .then(onMIDISuccess, (err) => setStatus('MIDI init failed: ' + err.message));

  function onMIDISuccess(access) {
    setStatus('Select a MIDI input and play.');
    populateInputs(access);
    access.onstatechange = () => populateInputs(access);
  }

  function populateInputs(access) {
    const inputs = Array.from(access.inputs.values());
    selectIn.innerHTML = '';
    inputs.forEach((inp, i) => {
      const opt = document.createElement('option');
      opt.value = inp.id;
      opt.textContent = inp.name || `Input ${i + 1}`;
      selectIn.appendChild(opt);
    });
    if (!inputs.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No inputs detected';
      selectIn.appendChild(opt);
    }

    // Detach previous listeners
    for (const inp of inputs) inp.onmidimessage = null;

    const chosen = inputs.find((i) => i.id === selectIn.value) || inputs[0];
    if (chosen) {
      selectIn.value = chosen.id;
      chosen.onmidimessage = handleMIDIMessage;
    }

    selectIn.onchange = () => {
      for (const inp of inputs) inp.onmidimessage = null;
      const next = inputs.find((i) => i.id === selectIn.value);
      if (next) next.onmidimessage = handleMIDIMessage;
    };
  }

  function handleMIDIMessage(e) {
    const [status, data1, data2] = e.data;
    const cmd = status & 0xf0;
    if (cmd === 0x90) {
      const note = data1;
      const vel = data2;
      if (vel > 0) {
        active.set(note, vel);
      } else {
        active.delete(note);
      }
      renderNotes();
    } else if (cmd === 0x80) {
      active.delete(data1);
      renderNotes();
    }
  }

  // Rendering
  function drawStaff() {
    staffLayer.innerHTML = '';

    // Staff lines (treble and bass)
    for (let i = 0; i < 5; i++) {
      const yTreble = trebleTopY + i * lineSpacing;
      const yBass = bassTopY + i * lineSpacing;
      staffLayer.appendChild(line(marginX, yTreble, marginX + staffWidth, yTreble, 'staff-line'));
      staffLayer.appendChild(line(marginX, yBass, marginX + staffWidth, yBass, 'staff-line'));
    }

    // Brace (simple vertical line) and connecting barline
    staffLayer.appendChild(line(marginX + 6, trebleTopY, marginX + 6, bassTopY + 4 * lineSpacing, 'staff-line'));

    // Labels
    staffLayer.appendChild(text(marginX, trebleTopY - 16, 'Treble', 'title'));
    staffLayer.appendChild(text(marginX, bassTopY - 16, 'Bass', 'title'));
  }

  function renderNotes() {
    notesLayer.innerHTML = '';
    const notes = Array.from(active.keys()).sort((a, b) => a - b);
    // Layout horizontally
    const left = marginX + 60;
    const stepX = 30;

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const x = left + i * stepX;
      drawNote(n, x);
    }
  }

  function drawNote(midi, x) {
    const { stepFromF5, accidental } = midiToStaff(midi);
    const y = trebleTopY + stepFromF5 * unit;

    // Notehead
    const headW = 13;
    const headH = 9.5;
    const notehead = el('ellipse', {
      cx: x,
      cy: y,
      rx: headW / 2,
      ry: headH / 2,
      transform: `rotate(-20 ${x} ${y})`,
      class: 'notehead'
    });
    notesLayer.appendChild(notehead);

    // Accidental
    if (accidental !== '') {
      notesLayer.appendChild(text(x - 18, y + 6, accidental, 'accidental'));
    }

    // Ledger lines if outside staffs
    drawLedgerLines(y, x);
  }

  function drawLedgerLines(y, x) {
    const trebleTop = trebleTopY;
    const trebleBottom = trebleTopY + 4 * lineSpacing;
    const bassTop = bassTopY;
    const bassBottom = bassTopY + 4 * lineSpacing;

    const isInTreble = y >= trebleTop && y <= trebleBottom;
    const isInBass = y >= bassTop && y <= bassBottom;

    if (isInTreble || isInBass) return;

    // Place ledger lines every 2 steps (line positions)
    // Determine the nearest line step from F5 reference
    const stepFromTop = (y - trebleTopY) / unit; // diatonic steps from F5
    const nearestLineStep = Math.round(stepFromTop / 2) * 2;

    const drawOne = (yy) =>
      notesLayer.appendChild(line(x - 14, yy, x + 14, yy, 'ledger-line'));

    if (y < trebleTop) {
      // above treble
      for (let s = nearestLineStep; trebleTopY + s * unit < trebleTop; s += 2) {
        drawOne(trebleTopY + s * unit);
      }
    } else if (y > bassBottom) {
      // below bass
      for (let s = nearestLineStep; trebleTopY + s * unit > bassBottom; s -= 2) {
        drawOne(trebleTopY + s * unit);
      }
    } else {
      // Between staves (e.g., middle C)
      // Draw until crossing into either staff area
      if (y < bassTop) {
        for (let s = nearestLineStep; trebleTopY + s * unit < bassTop; s += 2) {
          drawOne(trebleTopY + s * unit);
        }
      }
    }
  }

  // Pitch helpers
  const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const NAT_INDEX = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

  function midiToStaff(m) {
    const pc = m % 12;
    const name = NOTE_NAMES_SHARP[pc];
    const octave = Math.floor(m / 12) - 1; // 60 -> 4
    const naturalLetter = name[0];
    const naturalsToSemitone = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const naturalPc = naturalsToSemitone[naturalLetter];
    // Signed accidental in semitones relative to natural of same letter
    let acc = pc - naturalPc;
    if (acc > 6) acc -= 12; // prefer flats for cases like Cb (pc 11)
    if (acc < -6) acc += 12;

    const accidental = acc === 0 ? '' : acc === 1 ? '#' : acc === -1 ? 'b' : acc > 1 ? 'x'.repeat(acc) : 'bb'.repeat(-acc / 2) || 'bb';

    // Diatonic absolute index: octave*7 + NAT_INDEX
    const absDiatonic = octave * 7 + NAT_INDEX[naturalLetter];
    const absF5 = 5 * 7 + NAT_INDEX['F']; // reference line (top treble line)
    const stepsDownFromF5 = absF5 - absDiatonic; // positive means lower on page

    return { stepFromF5: stepsDownFromF5, accidental };
  }

  // DOM / SVG helpers
  function el(name, attrs = {}) {
    const e = document.createElementNS(svgNS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  }
  function line(x1, y1, x2, y2, cls) {
    return el('line', { x1, y1, x2, y2, class: cls });
  }
  function text(x, y, str, cls) {
    const t = el('text', { x, y, class: cls });
    t.textContent = str;
    return t;
  }

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }
})();

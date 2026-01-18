export class MidiDataLogger {
  constructor() {
    this.data = [];
    this.pressedNotes = new Map();
  }

  noteOn(note) {
    this.pressedNotes.set(note, performance.now());
  }

  noteOff(note) {
    const ds = performance.now() - this.pressedNotes.get(note);
    this.add(ds);
    this.pressedNotes.delete(note);
  }


  /**
   * Adds a pair of (floating point, timestamp) to the list.
   * @param {number} value - The floating point value (e.g., velocity, frequency).
   */
  add(value) {
    this.data.push(value);
  }

  /**
   * Returns the list of recorded pairs.
   * @returns {Array<{value: number, timestamp: number}>}
   */
  getAll() {
    return this.data;
  }

  /**
   * Clears all recorded data.
   */
  clear() {
    this.data = [];
  }
}

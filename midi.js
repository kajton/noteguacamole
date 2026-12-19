const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function midiToFrequency(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

export function midiToName(note) {
  return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
}

export class MidiInput {
  constructor(onNote, onStatus) {
    this.onNote = onNote;
    this.onStatus = onStatus;
    this.access = null;
    this.activeKeys = new Set();
    this.keyboardEnabled = false;
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
    this.keyMap = new Map([
      ["a", 60], ["w", 61], ["s", 62], ["e", 63], ["d", 64], ["f", 65],
      ["t", 66], ["g", 67], ["y", 68], ["h", 69], ["u", 70], ["j", 71], ["k", 72],
      ["o", 73], ["l", 74], ["p", 75], [";", 76]
    ]);
  }

  enableKeyboard() {
    if (this.keyboardEnabled) return;
    this.keyboardEnabled = true;
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", () => {
      for (const key of this.activeKeys) this.emit(this.keyMap.get(key), 0, false, performance.now());
      this.activeKeys.clear();
    });
  }

  async connect() {
    if (!navigator.requestMIDIAccess) {
      this.onStatus("Web MIDI unavailable — use the computer keyboard");
      return false;
    }
    try {
      this.access = await navigator.requestMIDIAccess();
      this.access.onstatechange = () => this.bindInputs();
      this.bindInputs();
      return true;
    } catch (error) {
      this.onStatus(`MIDI access denied: ${error.message}`);
      return false;
    }
  }

  bindInputs() {
    if (!this.access) return;
    const inputs = [...this.access.inputs.values()];
    inputs.forEach(input => { input.onmidimessage = event => this.handleMidiMessage(event); });
    const connected = inputs.map(input => input.name).filter(Boolean);
    this.onStatus(connected.length ? `Connected: ${connected.join(", ")}` : "No MIDI device — computer keyboard ready", connected.length > 0);
  }

  handleMidiMessage(event) {
    const [status, note, velocity] = event.data;
    const command = status & 0xf0;
    if (command === 0x90 && velocity > 0) this.emit(note, velocity, true, event.timeStamp);
    else if (command === 0x80 || (command === 0x90 && velocity === 0)) this.emit(note, 0, false, event.timeStamp);
  }

  handleKeyDown(event) {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target.matches("input, select, textarea")) return;
    const key = event.key.toLowerCase();
    if (!this.keyMap.has(key)) return;
    event.preventDefault();
    if (this.activeKeys.has(key)) return;
    this.activeKeys.add(key);
    this.emit(this.keyMap.get(key), 96, true, event.timeStamp);
  }

  handleKeyUp(event) {
    const key = event.key.toLowerCase();
    if (!this.activeKeys.has(key)) return;
    this.activeKeys.delete(key);
    this.emit(this.keyMap.get(key), 0, false, event.timeStamp);
  }

  emit(note, velocity, isOn, timeStamp) {
    this.onNote({ note, velocity, isOn, timeStamp });
  }
}

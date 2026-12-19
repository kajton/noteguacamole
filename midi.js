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
    this.connection = null;
    this.boundInputs = new Map();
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
      for (const key of this.activeKeys) {
        this.emit(this.keyMap.get(key), 0, false, performance.now(), "keyboard", "computer-keyboard");
      }
      this.activeKeys.clear();
    });
  }

  async connect() {
    if (!window.isSecureContext) {
      this.onStatus("Web MIDI needs HTTPS or localhost. Open the app at http://localhost.", false);
      return false;
    }
    if (!navigator.requestMIDIAccess) {
      this.onStatus("Web MIDI is unavailable in this browser. Try Chrome or Edge.", false);
      return false;
    }
    if (this.access) {
      this.bindInputs();
      return true;
    }
    if (this.connection) return this.connection;

    this.connection = this.requestAccess();
    try {
      return await this.connection;
    } finally {
      this.connection = null;
    }
  }

  async requestAccess() {
    try {
      this.access = await navigator.requestMIDIAccess();
      this.access.onstatechange = () => this.bindInputs();
      this.bindInputs();
      return true;
    } catch (error) {
      this.onStatus(`MIDI permission was not granted: ${error.message}`, false);
      return false;
    }
  }

  bindInputs() {
    if (!this.access) return;
    const inputs = [...this.access.inputs.values()].filter(input => input.state !== "disconnected");
    const currentInputs = new Map(inputs.map(input => [input.id, input]));
    for (const [id, input] of this.boundInputs) {
      if (!currentInputs.has(id) || currentInputs.get(id) !== input) input.onmidimessage = null;
    }
    this.boundInputs.clear();
    inputs.forEach(input => {
      input.onmidimessage = event => this.handleMidiMessage(event, input.id);
      this.boundInputs.set(input.id, input);
    });
    const names = inputs.map(input => input.name || input.manufacturer || "MIDI keyboard");
    this.onStatus(
      names.length ? `Ready: ${names.join(", ")}` : "No MIDI keyboard found. Connect it by USB, then retry.",
      names.length > 0
    );
  }

  handleMidiMessage(event, deviceId = "midi-device") {
    const [status, note, velocity] = event.data;
    const command = status & 0xf0;
    const channel = status & 0x0f;
    const timeStamp = Number.isFinite(event.timeStamp) ? event.timeStamp : performance.now();
    if (command === 0x90 && velocity > 0) {
      this.emit(note, velocity, true, timeStamp, "midi", deviceId, channel);
    } else if (command === 0x80 || (command === 0x90 && velocity === 0)) {
      this.emit(note, 0, false, timeStamp, "midi", deviceId, channel);
    }
  }

  handleKeyDown(event) {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target.matches("input, select, textarea")) return;
    const key = event.key.toLowerCase();
    if (!this.keyMap.has(key)) return;
    event.preventDefault();
    if (this.activeKeys.has(key)) return;
    this.activeKeys.add(key);
    this.emit(this.keyMap.get(key), 96, true, event.timeStamp, "keyboard", "computer-keyboard");
  }

  handleKeyUp(event) {
    const key = event.key.toLowerCase();
    if (!this.activeKeys.has(key)) return;
    this.activeKeys.delete(key);
    this.emit(this.keyMap.get(key), 0, false, event.timeStamp, "keyboard", "computer-keyboard");
  }

  emit(note, velocity, isOn, timeStamp, source, deviceId, channel = 0) {
    this.onNote({ note, velocity, isOn, timeStamp, source, deviceId, channel });
  }
}

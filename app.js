import { MidiInput, midiToFrequency, midiToName } from "./midi.js";
import { quantizeNotes, measureDuration } from "./quantizer.js";
import { renderNotation } from "./notation.js";

const $ = selector => document.querySelector(selector);
const elements = {
  trackList: $("#trackList"), trackCount: $("#trackCount"), pianoRoll: $("#pianoRoll"),
  scoreCanvas: $("#scoreCanvas"), bpmRange: $("#bpmRange"), bpmInput: $("#bpmInput"),
  meterSelect: $("#meterSelect"), gridSelect: $("#gridSelect"), transportStatus: $("#transportStatus"),
  transportLight: $("#transportLight"), positionReadout: $("#positionReadout"), durationReadout: $("#durationReadout"),
  selectionLabel: $("#selectionLabel"), toast: $("#toast"), deviceStatus: $("#deviceStatus")
};
const state = {
  tracks: [{ id: "track-1", name: "Track 1", notes: [], muted: false }],
  activeTrackId: "track-1", selectedNoteId: null, bpm: 100, meter: "4/4", grid: "eighth",
  recording: false, countInBars: 1, countInEnabled: true, metronome: true, autoQuantize: false,
  loop: false, pendingNotes: new Map(), audioReady: false, raf: 0, toastTimer: 0,
  synth: null, metronomeSynth: null, scheduledIds: [], metronomeId: null, measureSeconds: 2.4,
  songOffset: 0, countInPending: false, lastRollUpdate: 0
};

function activeTrack() {
  return state.tracks.find(track => track.id === state.activeTrackId);
}

function allNotes() {
  return state.tracks.flatMap(track => track.notes);
}

function notify(message, error = false) {
  elements.toast.textContent = message;
  elements.toast.classList.toggle("error", error);
  elements.toast.classList.add("visible");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => elements.toast.classList.remove("visible"), 2800);
}

function updateSettings() {
  state.bpm = Number(elements.bpmInput.value);
  state.meter = elements.meterSelect.value;
  state.grid = elements.gridSelect.value;
  state.measureSeconds = measureDuration(state.bpm, state.meter);
  Tone.Transport.bpm.value = state.bpm;
  Tone.Transport.timeSignature = state.meter.split("/").map(Number);
}

function updateTransportStatus(status) {
  elements.transportStatus.textContent = status;
  elements.transportLight.classList.toggle("active", status !== "Ready" && status !== "Stopped");
  $("#recordButton").classList.toggle("is-recording", state.recording);
}

function renderTracks() {
  elements.trackList.replaceChildren();
  for (const track of state.tracks) {
    const row = document.createElement("div");
    row.className = "track-row";
    const selectButton = document.createElement("button");
    selectButton.className = `track-item${track.id === state.activeTrackId ? " active" : ""}`;
    selectButton.type = "button";
    selectButton.innerHTML = `<span class="track-indicator"></span><span class="track-name"></span><span class="track-mute">${track.notes.length}</span>`;
    selectButton.querySelector(".track-name").textContent = track.name;
    selectButton.addEventListener("click", () => {
      state.activeTrackId = track.id;
      renderTracks();
      renderAll();
    });
    const renameButton = document.createElement("button");
    renameButton.className = "track-rename";
    renameButton.type = "button";
    renameButton.title = `Rename ${track.name}`;
    renameButton.setAttribute("aria-label", `Rename ${track.name}`);
    renameButton.textContent = "✎";
    renameButton.addEventListener("click", () => {
      const name = window.prompt("Name this staff", track.name);
      if (name === null) return;
      if (!name.trim()) {
        notify("Staff name cannot be empty.", true);
        return;
      }
      track.name = name.trim();
      renderAll();
    });
    row.append(selectButton, renameButton);
    elements.trackList.append(row);
  }
  elements.trackCount.textContent = state.tracks.length;
}

function durationLabel(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
}

function renderPianoRoll() {
  const notes = [
    ...allNotes(),
    ...[...state.pendingNotes.values()].map(note => ({
      ...note,
      id: null,
      duration: Math.max(0.08, Tone.Transport.seconds - note.start)
    }))
  ];
  const actualEnd = Math.max(0, ...notes.map(note => note.start + note.duration));
  const maxEnd = Math.max(state.measureSeconds * 4, actualEnd);
  const bars = Math.max(4, Math.ceil(maxEnd / state.measureSeconds));
  const width = Math.max(650, bars * 174 + 36);
  const height = 155;
  elements.pianoRoll.style.width = `${width}px`;
  elements.pianoRoll.style.height = `${height}px`;
  elements.pianoRoll.replaceChildren();
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("roll-grid");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio", "none");
  for (let row = 0; row <= 12; row++) {
    const y = 12 + row * 11;
    const line = document.createElementNS(svg.namespaceURI, "line");
    line.setAttribute("x1", "36"); line.setAttribute("x2", String(width)); line.setAttribute("y1", String(y)); line.setAttribute("y2", String(y));
    line.setAttribute("stroke", row % 3 === 0 ? "#d9dee2" : "#e4e8eb"); line.setAttribute("stroke-width", "1");
    svg.append(line);
  }
  for (let bar = 0; bar <= bars; bar++) {
    const x = 36 + bar * ((width - 36) / bars);
    const line = document.createElementNS(svg.namespaceURI, "line");
    line.setAttribute("x1", String(x)); line.setAttribute("x2", String(x)); line.setAttribute("y1", "0"); line.setAttribute("y2", String(height));
    line.setAttribute("stroke", "#d0d6db"); line.setAttribute("stroke-width", bar % 4 === 0 ? "1.5" : "1");
    svg.append(line);
    if (bar < bars) {
      const label = document.createElementNS(svg.namespaceURI, "text");
      label.setAttribute("x", String(x + 5)); label.setAttribute("y", "10");
      label.setAttribute("fill", "#a0a7ae"); label.setAttribute("font-size", "8"); label.textContent = `BAR ${bar + 1}`;
      svg.append(label);
    }
  }
  elements.pianoRoll.append(svg);
  const secondsPerPixel = maxEnd / Math.max(width - 36, 1);
  for (const note of notes) {
    const trackIndex = state.tracks.findIndex(track => track.id === note.trackId);
    const block = document.createElement("button");
    block.type = "button";
    block.className = `roll-note${note.id === state.selectedNoteId ? " selected" : ""}`;
    block.title = `${midiToName(note.note)} · ${note.duration.toFixed(2)}s`;
    block.style.left = `${36 + note.start / maxEnd * (width - 36)}px`;
    block.style.top = `${Math.max(14, 132 - (note.note - 48) * 4.1 + (trackIndex % 3) * 2)}px`;
    block.style.width = `${Math.max(5, note.duration / secondsPerPixel)}px`;
    if (note.id) block.addEventListener("click", () => selectNote(note.id));
    else block.style.pointerEvents = "none";
    elements.pianoRoll.append(block);
  }
  const playhead = document.createElement("div");
  playhead.className = "roll-playhead";
  playhead.id = "rollPlayhead";
  playhead.style.left = "36px";
  elements.pianoRoll.append(playhead);
  const savedNoteCount = allNotes().length;
  elements.durationReadout.textContent = `${savedNoteCount} ${savedNoteCount === 1 ? "note" : "notes"} · ${durationLabel(actualEnd)}`;
}

function renderAll() {
  updateSettings();
  renderTracks();
  renderPianoRoll();
  try {
    renderNotation(elements.scoreCanvas, state.tracks, { bpm: state.bpm, meter: state.meter }, state.selectedNoteId, selectNote);
  } catch (error) {
    console.error(error);
    elements.scoreCanvas.innerHTML = `<div class="empty-score"><p>Score rendering unavailable</p><small>${error.message}</small></div>`;
  }
  const selected = allNotes().find(note => note.id === state.selectedNoteId);
  elements.selectionLabel.textContent = selected ? `${midiToName(selected.note)} · ${selected.duration.toFixed(2)}s` : "Select a note to edit";
}

function selectNote(id) {
  state.selectedNoteId = id;
  renderPianoRoll();
  const selected = allNotes().find(note => note.id === id);
  if (selected) elements.selectionLabel.textContent = `${midiToName(selected.note)} · ${selected.duration.toFixed(2)}s`;
  try {
    renderNotation(elements.scoreCanvas, state.tracks, { bpm: state.bpm, meter: state.meter }, id, selectNote);
  } catch (error) {
    console.error(error);
  }
}

function setTempo(value) {
  const bpm = Math.max(40, Math.min(220, Math.round(Number(value) || 100)));
  elements.bpmRange.value = bpm;
  elements.bpmInput.value = bpm;
  updateSettings();
  renderAll();
}

function ensureAudio() {
  if (!window.Tone) throw new Error("Tone.js could not be loaded. Check your internet connection.");
  if (!state.synth) {
    state.synth = new Tone.Sampler({
      urls: {
        C2: "C2.mp3", C3: "C3.mp3", C4: "C4.mp3",
        C5: "C5.mp3", C6: "C6.mp3", C7: "C7.mp3"
      },
      baseUrl: "https://tonejs.github.io/audio/salamander/",
      release: 1.2
    }).toDestination();
    state.synth.volume.value = -5;
    state.metronomeSynth = new Tone.MembraneSynth({ pitchDecay: 0.01, octaves: 3, envelope: { attack: 0.001, decay: 0.08, sustain: 0 } }).toDestination();
    state.metronomeSynth.volume.value = -12;
  }
  return Promise.all([Tone.start(), Tone.loaded()]);
}

function startMetronome() {
  if (!state.metronome || state.metronomeId !== null) return;
  const beat = state.meter.endsWith("/8") ? "8n" : "4n";
  let count = 0;
  state.metronomeId = Tone.Transport.scheduleRepeat(time => {
    state.metronomeSynth.triggerAttackRelease(count % Number(state.meter.split("/")[0]) === 0 ? "C3" : "G2", "32n", time);
    count++;
  }, beat);
}

function scheduleSong(offset = state.songOffset, rescheduleCountIn = true) {
  Tone.Transport.cancel(0);
  state.scheduledIds = [];
  state.metronomeId = null;
  updateSettings();
  startMetronome();
  const end = Math.max(state.measureSeconds, ...allNotes().map(note => note.start + note.duration), 0);
  Tone.Transport.loop = state.loop;
  Tone.Transport.loopStart = offset;
  Tone.Transport.loopEnd = offset + Math.ceil(end / state.measureSeconds) * state.measureSeconds;
  for (const note of allNotes()) {
    const track = state.tracks.find(item => item.id === note.trackId);
    if (track && track.muted) continue;
    const startId = Tone.Transport.schedule(time => {
      state.synth.triggerAttack(midiToFrequency(note.note), time, note.velocity / 127);
      setTimeout(() => {
        state.selectedNoteId = note.id;
        renderPianoRoll();
        renderNotation(elements.scoreCanvas, state.tracks, { bpm: state.bpm, meter: state.meter }, note.id, selectNote);
      }, Math.max(0, (time - Tone.now()) * 1000));
    }, offset + Math.max(0, note.start));
    const endId = Tone.Transport.schedule(time => state.synth.triggerRelease(midiToFrequency(note.note), time), offset + Math.max(0, note.start + note.duration));
    state.scheduledIds.push(startId, endId);
  }
  if (state.countInPending && rescheduleCountIn) {
    Tone.Transport.scheduleOnce(beginRecording, offset);
  }
}

function syncTransport() {
  const position = Math.max(0, Tone.Transport.seconds - state.songOffset);
  const beatLength = 60 / state.bpm * (state.meter.endsWith("/8") ? 0.5 : 1);
  const bar = Math.floor(position / state.measureSeconds) + 1;
  const beat = Math.floor((position % state.measureSeconds) / beatLength) + 1;
  elements.positionReadout.textContent = `BAR ${bar} : ${beat}`;
  const playhead = $("#rollPlayhead");
  if (playhead) {
    const width = elements.pianoRoll.clientWidth;
    const duration = Math.max(state.measureSeconds * 4, ...allNotes().map(note => note.start + note.duration), 0);
    const x = 36 + (position % duration) / duration * (width - 36);
    playhead.style.left = `${x}px`;
  }
  if (state.recording && performance.now() - state.lastRollUpdate > 120) {
    state.lastRollUpdate = performance.now();
    renderPianoRoll();
  }
  if (Tone.Transport.state === "started") state.raf = requestAnimationFrame(syncTransport);
  else state.raf = 0;
}

function startTransport() {
  ensureAudio().then(() => {
    state.audioReady = true;
    if (Tone.Transport.state === "started") return;
    if (Tone.Transport.state === "paused") {
      Tone.Transport.start();
      updateTransportStatus(state.countInPending ? "Count-in" : state.recording ? "Recording" : "Playing");
      state.raf = requestAnimationFrame(syncTransport);
      return;
    }
    state.songOffset = 0;
    state.countInPending = false;
    scheduleSong();
    Tone.Transport.start();
    updateTransportStatus(state.recording ? "Recording" : "Playing");
    state.raf = requestAnimationFrame(syncTransport);
  }).catch(error => notify(error.message, true));
}

function beginRecording(audioTime = Tone.context.currentTime) {
  state.recordingOriginPerformance = performance.now() + (audioTime - Tone.context.currentTime) * 1000;
  state.recordingStartSongTime = state.countInPending
    ? 0
    : Math.max(0, Tone.Transport.seconds - state.songOffset);
  state.countInPending = false;
  state.recording = true;
  updateTransportStatus("Recording");
  $("#recordButton").classList.add("is-recording");
}

function record() {
  updateTransportStatus("Connecting MIDI / loading piano");
  Promise.all([midi.connect(), ensureAudio()]).then(() => {
    state.audioReady = true;
    if (Tone.Transport.state === "started") {
      if (state.countInPending) return;
      beginRecording(Tone.context.currentTime);
      notify(`Recording ${activeTrack().name} over the current session`);
      return;
    }
    state.recording = false;
    state.pendingNotes.clear();
    Tone.Transport.stop();
    Tone.Transport.position = 0;
    const countInSeconds = state.countInEnabled ? state.countInBars * state.measureSeconds : 0;
    state.songOffset = countInSeconds;
    state.countInPending = countInSeconds > 0;
    scheduleSong(countInSeconds, false);
    Tone.Transport.scheduleOnce(beginRecording, countInSeconds);
    Tone.Transport.start();
    updateTransportStatus(countInSeconds ? `Count-in · ${state.countInBars} bar${state.countInBars > 1 ? "s" : ""}` : "Recording");
    state.raf = requestAnimationFrame(syncTransport);
  }).catch(error => notify(error.message, true));
}

function noteTime(timestamp) {
  return Math.max(0, state.recordingStartSongTime + (timestamp - state.recordingOriginPerformance) / 1000);
}

function handleNote({ note, velocity, isOn, timeStamp, source = "midi", deviceId = "midi-device", channel = 0 }) {
  if (!state.audioReady) {
    ensureAudio().then(() => { state.audioReady = true; }).catch(error => notify(error.message, true));
  }
  if (isOn) state.synth && state.synth.triggerAttack(midiToFrequency(note), Tone.now(), velocity / 127);
  else state.synth && state.synth.triggerRelease(midiToFrequency(note), Tone.now());
  if (!state.recording) return;
  const time = noteTime(timeStamp);
  const key = `${source}:${deviceId}:${channel}:${note}`;
  if (isOn) {
    state.pendingNotes.set(key, { note, start: time, velocity, trackId: state.activeTrackId });
    const captured = state.pendingNotes.get(key);
    setTimeout(() => {
      if (state.recording && state.pendingNotes.get(key) === captured) renderPianoRoll();
    }, 0);
    return;
  }
  const pending = state.pendingNotes.get(key);
  if (!pending) return;
  state.pendingNotes.delete(key);
  const track = state.tracks.find(item => item.id === pending.trackId);
  if (!track) return;
  track.notes.push({
    id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    note: pending.note,
    start: pending.start,
    duration: Math.max(0.06, time - pending.start),
    velocity: pending.velocity,
    trackId: pending.trackId
  });
  renderAll();
}

function finishRecording() {
  state.recording = false;
  for (const pending of state.pendingNotes.values()) {
    const end = Math.max(pending.start + 0.08, Tone.Transport.seconds - state.songOffset);
    const track = state.tracks.find(item => item.id === pending.trackId);
    if (!track) continue;
    track.notes.push({
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      note: pending.note, start: pending.start, duration: end - pending.start, velocity: pending.velocity, trackId: pending.trackId
    });
  }
  state.pendingNotes.clear();
  if (state.autoQuantize) quantizeActiveTrack();
  renderAll();
}

function quantizeActiveTrack() {
  const track = activeTrack();
  track.notes = quantizeNotes(track.notes, state.bpm, state.grid);
  notify(`${track.name} quantized to ${elements.gridSelect.options[elements.gridSelect.selectedIndex].text}`);
  renderAll();
}

function stop() {
  if (state.recording) finishRecording();
  if (Tone.Transport) {
    Tone.Transport.stop();
    Tone.Transport.position = 0;
  }
  state.songOffset = 0;
  state.countInPending = false;
  cancelAnimationFrame(state.raf);
  state.raf = 0;
  state.selectedNoteId = null;
  elements.positionReadout.textContent = "BAR 1 : 1";
  updateTransportStatus("Stopped");
  renderAll();
}

function pause() {
  if (Tone.Transport.state !== "started") return;
  if (state.recording) finishRecording();
  Tone.Transport.pause();
  cancelAnimationFrame(state.raf);
  state.raf = 0;
  updateTransportStatus("Paused");
  renderAll();
}

function addTrack() {
  const index = state.tracks.length + 1;
  const track = { id: `track-${Date.now()}`, name: `Layer ${index}`, notes: [], muted: false };
  state.tracks.push(track);
  state.activeTrackId = track.id;
  renderAll();
}

function editSelected(action) {
  const selected = allNotes().find(note => note.id === state.selectedNoteId);
  if (!selected) return;
  if (action === "delete") {
    const track = state.tracks.find(item => item.id === selected.trackId);
    track.notes = track.notes.filter(note => note.id !== selected.id);
    state.selectedNoteId = null;
  } else selected.note = Math.max(24, Math.min(108, selected.note + action));
  renderAll();
}

function exportMidi() {
  if (!window.MidiWriter) {
    notify("MIDI export library could not be loaded.", true);
    return;
  }
  if (!allNotes().length) {
    notify("Record at least one note before exporting.", true);
    return;
  }
  try {
    const writer = new MidiWriter.Writer(state.tracks.map(track => {
      const midiTrack = new MidiWriter.Track();
      midiTrack.setTempo(state.bpm);
      midiTrack.setTimeSignature(...state.meter.split("/").map(Number));
      midiTrack.addTrackName(track.name);
      for (const note of track.notes) {
        const tick = Math.round(note.start / (60 / state.bpm) * 128);
        const durationTicks = Math.max(1, Math.round(note.duration / (60 / state.bpm) * 128));
        midiTrack.addEvent(new MidiWriter.NoteEvent({
          pitch: [midiToName(note.note)], duration: `T${durationTicks}`, tick, velocity: Math.max(1, Math.round(note.velocity / 127 * 100))
        }));
      }
      return midiTrack;
    }));
    const link = document.createElement("a");
    link.href = writer.dataUri();
    link.download = "noteguacamole-session.mid";
    link.click();
    notify("MIDI file exported");
  } catch (error) {
    console.error(error);
    notify(`MIDI export failed: ${error.message}`, true);
  }
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, character => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    "\"": "&quot;"
  })[character]);
}

function musicXmlPitch(note) {
  const pitchNames = [
    ["C", 0], ["C", 1], ["D", 0], ["E", -1], ["E", 0], ["F", 0],
    ["F", 1], ["G", 0], ["A", -1], ["A", 0], ["B", -1], ["B", 0]
  ];
  const [step, alter] = pitchNames[note % 12];
  const octave = Math.floor(note / 12) - 1;
  return `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch>`;
}

function musicXmlType(durationBeats) {
  const values = [
    [4, "whole"], [2, "half"], [1, "quarter"], [0.5, "eighth"],
    [0.25, "16th"], [0.125, "32nd"], [0.0625, "64th"]
  ];
  for (const [beats, type] of values) {
    if (Math.abs(durationBeats - beats) < 0.015) return `<type>${type}</type>`;
    if (Math.abs(durationBeats - beats * 1.5) < 0.015) return `<type>${type}</type><dot/>`;
    if (Math.abs(durationBeats - beats * 2 / 3) < 0.015) {
      return `<type>${type}</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes><normal-type>${type}</normal-type></time-modification>`;
    }
  }
  const closest = values.reduce((best, value) =>
    Math.abs(value[0] - durationBeats) < Math.abs(best[0] - durationBeats) ? value : best
  );
  return `<type>${closest[1]}</type>`;
}

function noteMusicXml(pitch, durationTicks, voice, tieStart, tieStop, chord = false) {
  const ties = `${tieStop ? '<tie type="stop"/>' : ""}${tieStart ? '<tie type="start"/>' : ""}`;
  const notations = tieStop || tieStart
    ? `<notations>${tieStop ? '<tied type="stop"/>' : ""}${tieStart ? '<tied type="start"/>' : ""}</notations>`
    : "";
  return `<note>${chord ? "<chord/>" : ""}${musicXmlPitch(pitch)}<duration>${durationTicks}</duration>${ties}<voice>${voice}</voice>${musicXmlType(durationTicks / 480)}${notations}</note>`;
}

function buildMusicXml() {
  const divisions = 480;
  const [numerator, denominator] = state.meter.split("/").map(Number);
  const measureBeats = numerator * 4 / denominator;
  const measureTicks = Math.round(measureBeats * divisions);
  const notesByTrack = state.tracks.map(track => track.notes.map(note => ({
    ...note,
    startBeats: note.start / (60 / state.bpm),
    endBeats: (note.start + note.duration) / (60 / state.bpm)
  })));
  const measureCount = Math.max(1, ...notesByTrack.map(notes =>
    Math.ceil((notes.reduce((end, note) => Math.max(end, note.endBeats), 0) + 0.001) / measureBeats)
  ));
  const parts = state.tracks.map((track, trackIndex) => {
    let measures = "";
    for (let measureIndex = 0; measureIndex < measureCount; measureIndex++) {
      const measureStart = measureIndex * measureBeats;
      const measureEnd = measureStart + measureBeats;
      const grouped = new Map();
      for (const note of notesByTrack[trackIndex]) {
        if (note.startBeats >= measureEnd || note.endBeats <= measureStart) continue;
        const startBeats = Math.max(0, note.startBeats - measureStart);
        const durationBeats = Math.min(note.endBeats, measureEnd) - Math.max(note.startBeats, measureStart);
        const key = `${startBeats.toFixed(6)}:${durationBeats.toFixed(6)}`;
        if (!grouped.has(key)) {
          grouped.set(key, {
            startTicks: Math.round(startBeats * divisions),
            durationTicks: Math.max(1, Math.round(durationBeats * divisions)),
            pitches: [],
            tieStart: note.endBeats > measureEnd + 0.00001,
            tieStop: note.startBeats < measureStart - 0.00001
          });
        }
        grouped.get(key).pitches.push(note.note);
      }

      const events = [...grouped.values()].sort((a, b) => a.startTicks - b.startTicks);
      const voices = [];
      const voiceEnds = [];
      for (const event of events) {
        let voiceIndex = voiceEnds.findIndex(end => end <= event.startTicks);
        if (voiceIndex === -1) {
          voiceIndex = voices.length;
          voices.push([]);
          voiceEnds.push(0);
        }
        voices[voiceIndex].push(event);
        voiceEnds[voiceIndex] = event.startTicks + event.durationTicks;
      }

      let content = measureIndex === 0
        ? `<attributes><divisions>${divisions}</divisions><key><fifths>0</fifths></key><time><beats>${numerator}</beats><beat-type>${denominator}</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`
        : "";
      if (measureIndex === 0 && trackIndex === 0) {
        content += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${state.bpm}</per-minute></metronome></direction-type><sound tempo="${state.bpm}"/></direction>`;
      }
      for (let voiceIndex = 0; voiceIndex < voices.length; voiceIndex++) {
        if (voiceIndex > 0) content += `<backup><duration>${measureTicks}</duration></backup>`;
        let cursor = 0;
        for (const event of voices[voiceIndex]) {
          if (event.startTicks > cursor) {
            content += `<forward><duration>${event.startTicks - cursor}</duration></forward>`;
          }
          event.pitches.forEach((pitch, pitchIndex) => {
            content += noteMusicXml(pitch, event.durationTicks, voiceIndex + 1, event.tieStart, event.tieStop, pitchIndex > 0);
          });
          cursor = event.startTicks + event.durationTicks;
        }
        if (cursor < measureTicks) content += `<forward><duration>${measureTicks - cursor}</duration></forward>`;
      }
      if (voices.length === 0) content += `<forward><duration>${measureTicks}</duration></forward>`;
      measures += `<measure number="${measureIndex + 1}">${content}</measure>`;
    }
    return `<part id="P${trackIndex + 1}">${measures}</part>`;
  }).join("");
  const partList = state.tracks.map((track, index) =>
    `<score-part id="P${index + 1}"><part-name>${escapeXml(track.name)}</part-name></score-part>`
  ).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?><score-partwise version="4.0"><work><work-title>NoteGuacamole session</work-title></work><identification><encoding><software>NoteGuacamole</software></encoding></identification><part-list>${partList}</part-list>${parts}</score-partwise>`;
}

function exportMusicXml() {
  if (!allNotes().length) {
    notify("Record at least one note before exporting.", true);
    return;
  }
  try {
    const blob = new Blob([buildMusicXml()], { type: "application/vnd.recordare.musicxml+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "noteguacamole-score.musicxml";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("MusicXML score exported for MuseScore Studio");
  } catch (error) {
    console.error(error);
    notify(`MusicXML export failed: ${error.message}`, true);
  }
}

function bindEvents() {
  elements.bpmRange.addEventListener("input", event => setTempo(event.target.value));
  elements.bpmInput.addEventListener("change", event => setTempo(event.target.value));
  elements.meterSelect.addEventListener("change", () => {
    renderAll();
    if (Tone.Transport.state === "started") scheduleSong();
  });
  elements.gridSelect.addEventListener("change", () => { state.grid = elements.gridSelect.value; });
  $("#playButton").addEventListener("click", startTransport);
  $("#recordButton").addEventListener("click", record);
  $("#pauseButton").addEventListener("click", pause);
  $("#stopButton").addEventListener("click", stop);
  $("#loopButton").addEventListener("click", event => {
    state.loop = !state.loop;
    event.currentTarget.classList.toggle("active", state.loop);
    event.currentTarget.setAttribute("aria-pressed", String(state.loop));
    if (Tone.Transport.state === "started") scheduleSong();
  });
  $("#addTrackButton").addEventListener("click", addTrack);
  $("#metronomeToggle").addEventListener("change", event => {
    state.metronome = event.target.checked;
    if (Tone.Transport.state === "started") scheduleSong();
  });
  $("#countInToggle").addEventListener("change", event => {
    state.countInEnabled = event.target.checked;
    $("#countChoice").style.opacity = state.countInEnabled ? "1" : ".4";
  });
  document.querySelectorAll(".count-option").forEach(button => button.addEventListener("click", () => {
    state.countInBars = Number(button.dataset.bars);
    document.querySelectorAll(".count-option").forEach(option => option.classList.toggle("active", option === button));
  }));
  $("#autoQuantizeToggle").addEventListener("change", event => { state.autoQuantize = event.target.checked; });
  $("#quantizeButton").addEventListener("click", quantizeActiveTrack);
  $("#midiExportButton").addEventListener("click", exportMidi);
  $("#musicXmlExportButton").addEventListener("click", exportMusicXml);
  $("#printButton").addEventListener("click", () => window.print());
  $("#transposeDownButton").addEventListener("click", () => editSelected(-1));
  $("#transposeUpButton").addEventListener("click", () => editSelected(1));
  $("#deleteNoteButton").addEventListener("click", () => editSelected("delete"));
  $("#clearButton").addEventListener("click", () => {
    if (!allNotes().length) return;
    if (!window.confirm("Clear all notes from every layer?")) return;
    state.tracks.forEach(track => { track.notes = []; });
    state.selectedNoteId = null;
    renderAll();
  });
  $("#midiConnectButton").addEventListener("click", async () => {
    try {
      const results = await Promise.all([midi.connect(), ensureAudio()]);
      state.audioReady = true;
      if (results[0]) notify("MIDI keyboard scan complete");
    } catch (error) {
      notify(`Could not prepare MIDI input: ${error.message}`, true);
    }
  });
}

const midi = new MidiInput(handleNote, (message, connected = false) => {
  elements.deviceStatus.textContent = message;
  $("#midiStatusIndicator").classList.toggle("connected", connected);
  $("#midiButtonIndicator").classList.toggle("connected", connected);
  $("#midiConnectLabel").textContent = connected ? "MIDI keyboard connected" : "Connect USB piano";
});

function init() {
  Tone.Transport.bpm.value = state.bpm;
  Tone.Transport.timeSignature = [4, 4];
  midi.enableKeyboard();
  bindEvents();
  renderAll();
  Tone.Transport.on("stop", () => {
    if (state.recording) finishRecording();
    if (Tone.Transport.position === 0) updateTransportStatus("Stopped");
  });
}

init();

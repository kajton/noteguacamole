import { durationNotation, midiToVexKey, splitIntoMeasures } from "./quantizer.js";

const VF = window.Vex && window.Vex.Flow ? window.Vex.Flow : window.VexFlow;

function makeRests(seconds, bpm) {
  const beatSeconds = 60 / bpm;
  const values = [4, 3, 2, 1.5, 1, 0.75, 2 / 3, 0.5, 1 / 3, 0.375, 0.25, 1 / 6, 0.125];
  const rests = [];
  let remaining = seconds / beatSeconds;
  while (remaining > 0.02) {
    const value = values.find(beats => beats <= remaining + 0.005);
    if (!value) break;
    const notation = durationNotation(value * beatSeconds, bpm);
    rests.push({
      tickable: new VF.StaveNote({ keys: ["b/4"], duration: `${notation}r`, clef: "treble" }),
      seconds: value * beatSeconds
    });
    remaining -= value;
  }
  return rests;
}

function groupByStart(notes) {
  const grouped = new Map();
  for (const note of notes) {
    const key = `${note.startInMeasure.toFixed(5)}:${note.durationInMeasure.toFixed(5)}`;
    if (!grouped.has(key)) grouped.set(key, { ...note, pitches: [] });
    grouped.get(key).pitches.push(note.note);
  }
  return [...grouped.values()].sort((a, b) => a.startInMeasure - b.startInMeasure);
}

function createTrackVoice(notes, measureSeconds, bpm, numerator, denominator) {
  const events = groupByStart(notes);
  const tickables = [];
  const noteEvents = [];
  const rhythmicItems = [];
  let cursor = 0;
  for (const event of events) {
    const gap = event.startInMeasure - cursor;
    if (gap > 0.025) {
      let restStart = cursor;
      for (const rest of makeRests(gap, bpm)) {
        tickables.push(rest.tickable);
        rhythmicItems.push({ tickable: rest.tickable, start: restStart, duration: rest.seconds });
        restStart += rest.seconds;
      }
    }
    const duration = durationNotation(event.durationInMeasure, bpm);
    const tickable = new VF.StaveNote({
      keys: event.pitches.map(midiToVexKey),
      duration,
      clef: "treble",
      autoStem: true
    });
    tickables.push(tickable);
    noteEvents.push({ tickable, event });
    rhythmicItems.push({ tickable, start: event.startInMeasure, duration: event.durationInMeasure });
    cursor = Math.max(cursor, event.startInMeasure + event.durationInMeasure);
  }
  if (measureSeconds - cursor > 0.025) {
    let restStart = cursor;
    for (const rest of makeRests(measureSeconds - cursor, bpm)) {
      tickables.push(rest.tickable);
      rhythmicItems.push({ tickable: rest.tickable, start: restStart, duration: rest.seconds });
      restStart += rest.seconds;
    }
  }
  if (!tickables.length) tickables.push(new VF.StaveNote({ keys: ["b/4"], duration: "wr", clef: "treble" }));
  const voice = new VF.Voice({ num_beats: numerator, beat_value: denominator }).setStrict(false);
  voice.addTickables(tickables);
  const tuplets = [];
  for (let index = 0; index + 2 < rhythmicItems.length; index++) {
    const first = rhythmicItems[index];
    const durationBeats = first.duration / (60 / bpm);
    if (Math.abs(durationBeats - 1 / 3) > 0.015 && Math.abs(durationBeats - 2 / 3) > 0.015) continue;
    const group = rhythmicItems.slice(index, index + 3);
    if (group.every((item, offset) =>
      Math.abs(item.duration - first.duration) < 0.015 &&
      Math.abs(item.start - (first.start + offset * first.duration)) < 0.015
    )) {
      tuplets.push(group.map(item => item.tickable));
      index += 2;
    }
  }
  for (let index = 0; index + 2 < noteEvents.length; index++) {
    const group = noteEvents.slice(index, index + 3);
    const first = group[0].event;
    const durationBeats = first.durationInMeasure / (60 / bpm);
    if (Math.abs(durationBeats - 1 / 3) > 0.015 && Math.abs(durationBeats - 2 / 3) > 0.015) continue;
    if (group.every(({ event }, offset) =>
      Math.abs(event.durationInMeasure - first.durationInMeasure) < 0.015 &&
      Math.abs(event.startInMeasure - (first.startInMeasure + offset * first.durationInMeasure)) < 0.015
    )) {
      const tickablesInGroup = group.map(item => item.tickable);
      if (!tuplets.some(tuplet => tuplet[0] === tickablesInGroup[0])) tuplets.push(tickablesInGroup);
      index += 2;
    }
  }
  return { voice, noteEvents, tuplets };
}

export function renderNotation(container, tracks, settings, selectedId, onSelect) {
  if (!VF) throw new Error("VexFlow could not be loaded. Check your internet connection.");
  const { bpm, meter } = settings;
  const [numerator, denominator] = meter.split("/").map(Number);
  const measureSeconds = (60 / bpm) * numerator * (4 / denominator);
  const allNotes = tracks.flatMap(track => track.notes);
  if (!allNotes.length) {
    container.innerHTML = '<div class="empty-score"><span>𝄞</span><p>Your score will appear here</p><small>Record a performance or play notes on your keyboard</small></div>';
    return;
  }

  const bars = Math.max(1, ...tracks.map(track => splitIntoMeasures(track.notes, bpm, meter).length));
  const barWidth = 250;
  const barsPerSystem = 3;
  const systemsPerTrack = Math.ceil(bars / barsPerSystem);
  const trackHeight = systemsPerTrack * 145 + 22;
  const width = Math.max(660, Math.min(bars, barsPerSystem) * barWidth + 32);
  const height = Math.max(185, 35 + tracks.length * trackHeight);
  container.replaceChildren();
  const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
  renderer.resize(width, height);
  const context = renderer.getContext();
  context.setFont("Inter", 10, "400");

  tracks.forEach((track, trackIndex) => {
    const measures = splitIntoMeasures(track.notes, bpm, meter);
    for (let system = 0; system < systemsPerTrack; system++) {
      for (let column = 0; column < barsPerSystem; column++) {
        const barIndex = system * barsPerSystem + column;
        if (barIndex >= bars) break;
        const x = 14 + column * barWidth;
        const y = 42 + trackIndex * trackHeight + system * 145;
        const stave = new VF.Stave(x, y, barWidth - 13);
        if (column === 0) {
          stave.addClef("treble").addTimeSignature(meter);
          context.save();
          context.setFont("Inter", 10, "500");
          context.fillText(track.name, x + 4, y - 17);
          context.restore();
        }
        if (barIndex > 0) stave.setBegBarType(VF.Barline.type.SINGLE);
        stave.setContext(context).draw();
        context.save();
        context.setFont("Inter", 9, "400");
        context.fillText(String(barIndex + 1).padStart(2, "0"), x + barWidth - 30, y - 17);
        context.restore();

        const built = createTrackVoice(measures[barIndex] || [], measureSeconds, bpm, numerator, denominator);
        try {
          const tuplets = built.tuplets.map(notes =>
            new VF.Tuplet(notes, { num_notes: 3, notes_occupied: 2, bracketed: true, ratioed: true })
          );
          new VF.Formatter().joinVoices([built.voice]).format([built.voice], barWidth - (column === 0 ? 72 : 39));
          built.voice.draw(context, stave);
          tuplets.forEach(tuplet => tuplet.setContext(context).draw());
        } catch (error) {
          console.error("Could not render a measure:", error);
        }

        built.noteEvents.forEach(({ tickable, event }) => {
          const source = track.notes.find(note =>
            event.pitches.includes(note.note) &&
            Math.abs(note.start - (barIndex * measureSeconds + event.startInMeasure)) < 0.01
          );
          if (!source) return;
          const group = tickable.getSVGElement && tickable.getSVGElement();
          if (!group) return;
          group.dataset.noteId = source.id;
          group.style.cursor = "pointer";
          if (source.id === selectedId) group.classList.add("selected");
          group.addEventListener("click", event => {
            event.stopPropagation();
            onSelect(source.id);
          });
        });
      }
    }
  });
}

export function findNotationBarCount(tracks, bpm, meter) {
  return Math.max(1, ...tracks.map(track => splitIntoMeasures(track.notes, bpm, meter).length));
}

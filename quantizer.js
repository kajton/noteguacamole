const GRID_BEATS = {
  quarter: 1,
  eighth: 0.5,
  sixteenth: 0.25,
  thirtysecond: 0.125,
  triplet: 1 / 3
};

export function beatDuration(bpm) {
  return 60 / bpm;
}

export function measureDuration(bpm, meter) {
  const [numerator, denominator] = meter.split("/").map(Number);
  return beatDuration(bpm) * numerator * (4 / denominator);
}

export function quantizeNotes(notes, bpm, grid) {
  const step = beatDuration(bpm) * (GRID_BEATS[grid] || GRID_BEATS.eighth);
  return notes.map(note => {
    const start = Math.max(0, Math.round(note.start / step) * step);
    const end = Math.max(start + step, Math.round((note.start + note.duration) / step) * step);
    return { ...note, start, duration: end - start };
  });
}

export function getGridSeconds(bpm, grid) {
  return beatDuration(bpm) * (GRID_BEATS[grid] || GRID_BEATS.eighth);
}

export function durationNotation(durationSeconds, bpm) {
  const beats = durationSeconds / beatDuration(bpm);
  if (Math.abs(beats - 2 / 3) < 0.015) return "q";
  if (Math.abs(beats - 1 / 3) < 0.015) return "8";
  if (Math.abs(beats - 1 / 6) < 0.015) return "16";
  const values = [
    { beats: 4, value: "w" }, { beats: 3, value: "hd" }, { beats: 2, value: "h" },
    { beats: 1.5, value: "qd" }, { beats: 1, value: "q" }, { beats: 0.75, value: "8d" },
    { beats: 0.5, value: "8" }, { beats: 0.375, value: "16d" }, { beats: 0.25, value: "16" },
    { beats: 0.125, value: "32" }, { beats: 1 / 3, value: "8" }, { beats: 1 / 6, value: "16" }
  ];
  return values.reduce((closest, candidate) =>
    Math.abs(candidate.beats - beats) < Math.abs(closest.beats - beats) ? candidate : closest
  ).value;
}

export function durationBeatsFromNotation(value) {
  const durations = { w: 4, hd: 3, h: 2, qd: 1.5, q: 1, "8d": 0.75, "8": 0.5, "16d": 0.375, "16": 0.25, "32": 0.125 };
  return durations[value] || 0.5;
}

export function midiToVexKey(note) {
  const names = ["c", "c#", "d", "eb", "e", "f", "f#", "g", "ab", "a", "bb", "b"];
  return `${names[note % 12]}/${Math.floor(note / 12) - 1}`;
}

export function splitIntoMeasures(notes, bpm, meter) {
  const measureSeconds = measureDuration(bpm, meter);
  const bars = Math.max(1, Math.ceil((notes.reduce((end, note) => Math.max(end, note.start + note.duration), 0) + 0.001) / measureSeconds));
  return Array.from({ length: bars }, (_, index) => {
    const start = index * measureSeconds;
    const end = start + measureSeconds;
    return notes.filter(note => note.start < end && note.start + note.duration > start)
      .map(note => ({
        ...note,
        startInMeasure: Math.max(0, note.start - start),
        durationInMeasure: Math.min(note.start + note.duration, end) - Math.max(note.start, start)
      }));
  });
}

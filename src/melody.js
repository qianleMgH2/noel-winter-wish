/**
 * Jingle Bells — the modern, public-domain chorus in C major (51 notes).
 *
 * Pitch and rhythm were checked against the public-domain MIDI
 * "Jingle Bells refrain vector.mid" from Wikimedia Commons, transposed from
 * G major to C major. The long note at the end of the chorus is kept, and a
 * click advances exactly one note. Durations are stored in sixteenth-note
 * units and converted to beats below.
 */
const MIDI = {
  C4: 60, D4: 62, E4: 64, F4: 65, G4: 67, A4: 69, B4: 71,
  C5: 72, D5: 74, E5: 76, F5: 77, G5: 79, A5: 81, B5: 83,
  C6: 84, D6: 86, E6: 88, G6: 91,
};

const SOLFEGE = {
  C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si',
};

export function midiToFrequency(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function noteLabel(note) {
  return note;
}

export function solfege(note) {
  return SOLFEGE[note[0]];
}

// 51 pitches, grouped by the four sung phrases.
const PHRASES = [
  // Jingle bells, jingle bells, jingle all the way
  'E E E E E E E G C D E',
  // Oh, what fun it is to ride in a one-horse open sleigh
  'F F F F F E E E E E D D E D G',
  // Jingle bells, jingle bells, jingle all the way
  'E E E E E E E G C D E',
  // Oh, what fun it is to ride in a one-horse open sleigh
  'F F F F F E E E E G G F D C',
];

// Note lengths in sixteenth-note units, read from the same MIDI reference.
const SIXTEENTHS = [
  2, 2, 4, 2, 2, 4, 2, 2, 3, 1, 4,
  2, 2, 3, 1, 2, 2, 2, 1, 1, 2, 2, 2, 2, 4, 4,
  2, 2, 4, 2, 2, 4, 2, 2, 3, 1, 4,
  2, 2, 3, 1, 2, 2, 2, 1, 1, 2, 2, 2, 2, 6,
];

const NOTE_NAMES = PHRASES.flatMap((phrase) => phrase.split(' ').map((name) => `${name}4`));
if (NOTE_NAMES.length !== 51 || SIXTEENTHS.length !== 51) {
  throw new Error('Jingle Bells melody data is incomplete');
}

export const BPM = 132;
export const BEAT_SECONDS = 60 / BPM;

export const JINGLE_BELLS = NOTE_NAMES.map((note, index) => {
  const sixteenths = SIXTEENTHS[index];
  const beats = sixteenths / 4;
  return {
    index,
    note,
    label: noteLabel(note),
    solfege: solfege(note),
    midi: MIDI[note],
    frequency: midiToFrequency(MIDI[note]),
    sixteenths,
    beats,
    seconds: beats * BEAT_SECONDS,
  };
});

let cursor = 0;
for (const item of JINGLE_BELLS) {
  item.startBeat = cursor;
  cursor += item.beats;
}
export const TOTAL_BEATS = cursor;

export const OPEN_CHIME_NOTES = [79, 84, 88, 91, 96].map((midi) => ({
  frequency: midiToFrequency(midi),
}));

export const ASCEND_CHIME_NOTES = ['D5', 'E5', 'G5', 'B5', 'D6', 'G6', 'B6'].map((name) => {
  const expanded = { ...MIDI, B6: 95 };
  return { frequency: midiToFrequency(expanded[name]) };
});

export const FINALE_NOTES = ['E5', 'G5', 'C6', 'E6', 'G6', 'E6', 'C6', 'G5'];

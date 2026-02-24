// ============================================================
// Music Theory Engine
// Scales, chords, intervals, and weather-to-music mapping
// ============================================================

// Scale definitions: intervals from root in semitones
export const SCALES = {
  phrygian:      [0, 1, 3, 5, 7, 8, 10],   // Very dark, exotic
  aeolian:       [0, 2, 3, 5, 7, 8, 10],   // Natural minor, melancholic
  dorian:        [0, 2, 3, 5, 7, 9, 10],   // Minor but warm
  mixolydian:    [0, 2, 4, 5, 7, 9, 10],   // Bright, bluesy
  ionian:        [0, 2, 4, 5, 7, 9, 11],   // Major, bright
  lydian:        [0, 2, 4, 6, 7, 9, 11],   // Dreamy, floating
  wholeTone:     [0, 2, 4, 6, 8, 10],      // Surreal
  pentatonicMin: [0, 3, 5, 7, 10],         // Minor pentatonic
  pentatonicMaj: [0, 2, 4, 7, 9],          // Major pentatonic
};

// Note names
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Scale mode names for display (Japanese-friendly)
export const SCALE_DISPLAY_NAMES = {
  phrygian: 'Phrygian',
  aeolian: 'Natural Minor',
  dorian: 'Dorian',
  mixolydian: 'Mixolydian',
  ionian: 'Major',
  lydian: 'Lydian',
  wholeTone: 'Whole Tone',
  pentatonicMin: 'Minor Pentatonic',
  pentatonicMaj: 'Major Pentatonic',
};

// Circle of fifths for time-based root note selection
// Creates smooth key transitions throughout the day
const CIRCLE_OF_FIFTHS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5]; // C, G, D, A, E, B, F#, Db, Ab, Eb, Bb, F

// Temperature to scale mapping
// Cold = darker modes, warm = brighter modes
export function getScaleForTemperature(tempC) {
  if (tempC < -10) return 'phrygian';
  if (tempC < 0)   return 'aeolian';
  if (tempC < 8)   return 'dorian';
  if (tempC < 16)  return 'mixolydian';
  if (tempC < 26)  return 'ionian';
  if (tempC < 35)  return 'lydian';
  return 'wholeTone';
}

// Time-of-day to root note (using circle of fifths for smooth modulation)
export function getRootForTime() {
  const now = new Date();
  const hour = now.getHours();
  const minute = now.getMinutes();
  // 12 keys over 24 hours = 1 key every 2 hours
  const index = Math.floor((hour + minute / 60) / 2) % 12;
  return CIRCLE_OF_FIFTHS[index];
}

// Get all notes of a scale within a MIDI note range
export function getScaleNotes(root, scaleIntervals, lowNote = 0, highNote = 127) {
  const notes = [];
  for (let octave = -1; octave <= 9; octave++) {
    for (const interval of scaleIntervals) {
      const note = root + (octave + 1) * 12 + interval;
      if (note >= lowNote && note <= highNote) {
        notes.push(note);
      }
    }
  }
  return notes.sort((a, b) => a - b);
}

// Snap a note to the nearest scale note
export function snapToScale(note, scaleNotes) {
  let closest = scaleNotes[0];
  let minDist = Math.abs(note - closest);
  for (const sn of scaleNotes) {
    const dist = Math.abs(note - sn);
    if (dist < minDist) {
      minDist = dist;
      closest = sn;
    }
    if (sn > note + 6) break; // optimization
  }
  return closest;
}

// Build a triad from scale degrees
// degree: 0-based index into scale notes array
export function buildTriad(scaleNotes, rootNote) {
  const rootIdx = scaleNotes.indexOf(rootNote);
  if (rootIdx === -1) return [rootNote, rootNote + 4, rootNote + 7];
  const third = scaleNotes[rootIdx + 2] !== undefined ? scaleNotes[rootIdx + 2] : rootNote + 4;
  const fifth = scaleNotes[rootIdx + 4] !== undefined ? scaleNotes[rootIdx + 4] : rootNote + 7;
  return [rootNote, third, fifth];
}

// Build a seventh chord from scale degrees
export function buildSeventh(scaleNotes, rootNote) {
  const triad = buildTriad(scaleNotes, rootNote);
  const rootIdx = scaleNotes.indexOf(rootNote);
  const seventh = (rootIdx !== -1 && scaleNotes[rootIdx + 6] !== undefined)
    ? scaleNotes[rootIdx + 6]
    : rootNote + 11;
  return [...triad, seventh];
}

// Chord progression generator
// Uses Markov-chain-like transitions weighted by weather
export class ChordProgressionEngine {
  constructor() {
    this.currentDegree = 0; // Start on I (tonic)
    this.barCounter = 0;
    this.barsPerChord = 4;
  }

  // Transition weights for each scale degree (0-6)
  // Higher weather intensity = more tension
  getTransitionWeights(fromDegree, intensity) {
    // Base transitions (common progressions across modes)
    const transitions = {
      0: [0.05, 0.10, 0.10, 0.25, 0.25, 0.15, 0.10], // I -> favors IV, V
      1: [0.10, 0.05, 0.10, 0.15, 0.35, 0.15, 0.10], // ii -> favors V
      2: [0.10, 0.10, 0.05, 0.25, 0.15, 0.25, 0.10], // iii -> favors IV, vi
      3: [0.20, 0.15, 0.05, 0.05, 0.30, 0.15, 0.10], // IV -> favors V, I
      4: [0.35, 0.10, 0.10, 0.15, 0.05, 0.20, 0.05], // V -> favors I, vi
      5: [0.15, 0.15, 0.10, 0.25, 0.20, 0.05, 0.10], // vi -> favors IV, V
      6: [0.30, 0.10, 0.10, 0.15, 0.15, 0.10, 0.10], // vii -> favors I
    };

    const weights = [...(transitions[fromDegree] || transitions[0])];

    // Intensity increases probability of tension chords (ii, vii)
    // and decreases probability of resting on tonic
    if (intensity > 0.5) {
      const tensionBoost = (intensity - 0.5) * 0.3;
      weights[0] -= tensionBoost * 0.5; // less tonic
      weights[1] += tensionBoost * 0.2; // more ii
      weights[6] += tensionBoost * 0.3; // more vii
      // Normalize
      const sum = weights.reduce((a, b) => a + b, 0);
      for (let i = 0; i < weights.length; i++) weights[i] = Math.max(0, weights[i]) / sum;
    }

    return weights;
  }

  // Advance chord progression
  nextChord(weatherIntensity) {
    const weights = this.getTransitionWeights(this.currentDegree, weatherIntensity);
    this.currentDegree = weightedRandom(weights);
    return this.currentDegree;
  }

  // Get current chord root as scale degree index
  getCurrentDegree() {
    return this.currentDegree;
  }
}

// Weather parameters to musical parameters mapping
export class WeatherMusicMapper {
  constructor() {
    this.smoothedParams = {};
    this.targetParams = {};
    this.lastUpdateTime = performance.now();
  }

  // Convert raw weather data to musical parameters
  mapWeather(weather) {
    const temp = weather.temperature ?? 20;
    const humidity = weather.humidity ?? 50;
    const windSpeed = weather.windSpeed ?? 0;
    const windDirection = weather.windDirection ?? 0;
    const cloudCover = weather.cloudCover ?? 0;
    const pressure = weather.pressure ?? 1013;
    const precipitation = weather.precipitation ?? 0;
    const weatherCode = weather.weatherCode ?? 0;

    // Scale selection
    const scaleName = getScaleForTemperature(temp);
    const scaleIntervals = SCALES[scaleName];

    // Root note
    const root = getRootForTime();

    // BPM: wind speed maps to tempo
    // 0 km/h = 55 BPM, 50+ km/h = 145 BPM
    const bpm = Math.round(clamp(55 + windSpeed * 1.8, 55, 145));

    // Velocity base: humidity affects softness (high humidity = softer)
    const velocityBase = Math.round(clamp(100 - humidity * 0.4, 40, 110));

    // Note density: cloud cover + precipitation
    // 0 = sparse, 1 = dense
    const density = clamp((cloudCover / 100) * 0.6 + Math.min(precipitation * 0.1, 0.4), 0, 1);

    // Musical register: temperature affects pitch range
    // Cold = lower, warm = higher
    const registerShift = Math.round(clamp((temp - 15) * 0.3, -12, 12));

    // Tension/Intensity: derived from weather severity
    const intensity = getWeatherIntensity(weatherCode, windSpeed, precipitation);

    // Swing amount: humidity
    const swing = clamp(humidity / 200, 0, 0.3);

    // Direction tendency: wind direction
    // 0-180 = ascending tendency, 180-360 = descending tendency
    const directionBias = Math.sin((windDirection * Math.PI) / 180) * 0.3;

    // Staccato vs legato: wind speed
    // High wind = more staccato
    const articulationRatio = clamp(1.0 - windSpeed * 0.01, 0.3, 1.0);

    // Octave range for arpeggios: wind speed
    const arpOctaves = windSpeed > 30 ? 3 : windSpeed > 15 ? 2 : 1;

    // Weather condition pattern
    const conditionPattern = getConditionPattern(weatherCode);

    return {
      scaleName,
      scaleIntervals,
      root,
      bpm,
      velocityBase,
      density,
      registerShift,
      intensity,
      swing,
      directionBias,
      articulationRatio,
      arpOctaves,
      conditionPattern,
      weatherCode,
      raw: { temp, humidity, windSpeed, windDirection, cloudCover, pressure, precipitation },
    };
  }
}

// Get weather intensity (0-1) from weather code and conditions
function getWeatherIntensity(code, windSpeed, precipitation) {
  let base = 0;
  if (code === 0) base = 0;                          // Clear
  else if (code <= 3) base = 0.1;                    // Partly cloudy
  else if (code <= 48) base = 0.2;                   // Fog
  else if (code <= 57) base = 0.3;                   // Drizzle
  else if (code <= 67) base = 0.5;                   // Rain
  else if (code <= 77) base = 0.4;                   // Snow
  else if (code <= 82) base = 0.6;                   // Rain showers
  else if (code <= 86) base = 0.5;                   // Snow showers
  else if (code >= 95) base = 0.9;                   // Thunderstorm

  // Add wind and precipitation influence
  const windFactor = clamp(windSpeed / 60, 0, 0.3);
  const precipFactor = clamp(precipitation / 20, 0, 0.2);
  return clamp(base + windFactor + precipFactor, 0, 1);
}

// Weather condition to pattern type
function getConditionPattern(code) {
  if (code === 0) return 'clear';
  if (code <= 3) return 'cloudy';
  if (code <= 48) return 'fog';
  if (code <= 57) return 'drizzle';
  if (code <= 67) return 'rain';
  if (code <= 77) return 'snow';
  if (code <= 82) return 'showers';
  if (code <= 86) return 'snowShowers';
  if (code >= 95) return 'thunderstorm';
  return 'clear';
}

// Utility: weighted random selection
export function weightedRandom(weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * sum;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

// Utility: clamp value
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// Utility: random integer in range [min, max]
export function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// Utility: random float in range [min, max]
export function randFloat(min, max) {
  return Math.random() * (max - min) + min;
}

// Get MIDI note name
export function noteName(midiNote) {
  const octave = Math.floor(midiNote / 12) - 1;
  const name = NOTE_NAMES[midiNote % 12];
  return `${name}${octave}`;
}

// ============================================================
// Pattern Generators
// Each generator produces MIDI events for a musical layer
// ============================================================

import {
  getScaleNotes, snapToScale, buildTriad, buildSeventh,
  ChordProgressionEngine, weightedRandom, clamp, randInt, randFloat, noteName
} from './music.js';

// Base class for all generators
class Generator {
  constructor(channel, name, color) {
    this.channel = channel;
    this.name = name;
    this.color = color;
    this.muted = false;
    this.volumeScale = 1.0; // 0-1 multiplier
    this.activeNotes = new Set(); // Track active notes for cleanup
  }

  // Override in subclasses. Returns array of MIDI events.
  // tick: current 16th-note tick
  // params: musical parameters from WeatherMusicMapper
  // scaleNotes: pre-computed scale notes array
  // chordNotes: current chord notes array
  tick(tick, params, scaleNotes, chordNotes) {
    return [];
  }

  // Create a note-on event
  noteOn(note, velocity, durationTicks) {
    if (this.muted) return null;
    const vel = Math.round(clamp(velocity * this.volumeScale, 1, 127));
    this.activeNotes.add(note);
    return { type: 'noteOn', channel: this.channel, note, velocity: vel, durationTicks };
  }

  // Create a note-off event
  noteOff(note) {
    this.activeNotes.delete(note);
    return { type: 'noteOff', channel: this.channel, note, velocity: 0 };
  }

  // Get all-notes-off events (for cleanup)
  allNotesOff() {
    const events = [];
    for (const note of this.activeNotes) {
      events.push({ type: 'noteOff', channel: this.channel, note, velocity: 0 });
    }
    this.activeNotes.clear();
    return events;
  }

  reset() {
    this.activeNotes.clear();
  }
}

// ============================================================
// PAD GENERATOR (MIDI Channel 1)
// Sustained chord voicings, slow-moving harmony
// ============================================================
export class PadGenerator extends Generator {
  constructor() {
    super(0, 'Pad', '#4a6fa5');
    this.currentChordNotes = [];
    this.nextChangeAt = 0;
    this.barsPerChord = 4;
  }

  tick(tick, params, scaleNotes, chordNotes) {
    const events = [];
    const ticksPerBar = 16; // 16 sixteenth-notes per bar (4/4)
    const changeTicks = this.barsPerChord * ticksPerBar;

    // Change chord at phrase boundaries
    if (tick >= this.nextChangeAt) {
      // Release old notes
      events.push(...this.allNotesOff());

      // Build new voicing in a comfortable range (48-72 = C3-C5)
      const baseOctave = 48 + params.registerShift;
      const low = clamp(baseOctave - 6, 36, 72);
      const high = clamp(baseOctave + 18, 48, 84);
      const rangeNotes = scaleNotes.filter(n => n >= low && n <= high);

      // Use chord tones with extensions
      this.currentChordNotes = [];
      for (const cn of chordNotes) {
        // Find this chord tone in our range
        for (const rn of rangeNotes) {
          if (rn % 12 === cn % 12 && !this.currentChordNotes.includes(rn)) {
            this.currentChordNotes.push(rn);
            break;
          }
        }
      }

      // Add notes with gentle velocity
      const vel = clamp(params.velocityBase * 0.6, 30, 85);
      for (const note of this.currentChordNotes) {
        const e = this.noteOn(note, vel + randInt(-3, 3), changeTicks - 1);
        if (e) events.push(e);
      }

      // Determine bars per chord: calm = longer, intense = shorter
      this.barsPerChord = params.intensity > 0.6 ? 2 : params.intensity > 0.3 ? 4 : 8;
      this.nextChangeAt = tick + this.barsPerChord * ticksPerBar;
    }

    return events;
  }

  reset() {
    super.reset();
    this.currentChordNotes = [];
    this.nextChangeAt = 0;
  }
}

// ============================================================
// BASS GENERATOR (MIDI Channel 2)
// Root-based patterns that anchor the harmony
// ============================================================
export class BassGenerator extends Generator {
  constructor() {
    super(1, 'Bass', '#e88d4a');
    this.pattern = 'whole';
    this.lastNote = -1;
    this.walkDirection = 1;
    this.walkPosition = 0;
  }

  tick(tick, params, scaleNotes, chordNotes) {
    const events = [];

    // Determine bass pattern based on weather
    if (params.intensity < 0.15) this.pattern = 'whole';       // Very calm: whole notes
    else if (params.intensity < 0.35) this.pattern = 'half';   // Moderate: half notes
    else if (params.intensity < 0.6) this.pattern = 'walking'; // Active: walking bass
    else this.pattern = 'driving';                              // Stormy: driving eighths

    // Bass range: octave 2-3 (36-59)
    const bassRange = scaleNotes.filter(n => n >= 36 && n <= 59);
    if (bassRange.length === 0) return events;

    // Find root note in bass range
    const chordRoot = chordNotes[0] % 12;
    const bassRoot = bassRange.find(n => n % 12 === chordRoot) || bassRange[0];
    const bassFifth = bassRange.find(n => n % 12 === (chordRoot + 7) % 12) || bassRoot;

    const vel = clamp(params.velocityBase * 0.8, 40, 110);
    const tickInBar = tick % 16;

    switch (this.pattern) {
      case 'whole':
        // Play root on beat 1 only
        if (tickInBar === 0) {
          this._releaseLastNote(events);
          const e = this.noteOn(bassRoot, vel, 15);
          if (e) { events.push(e); this.lastNote = bassRoot; }
        }
        break;

      case 'half':
        // Root on beat 1, fifth on beat 3
        if (tickInBar === 0) {
          this._releaseLastNote(events);
          const e = this.noteOn(bassRoot, vel, 7);
          if (e) { events.push(e); this.lastNote = bassRoot; }
        } else if (tickInBar === 8) {
          this._releaseLastNote(events);
          const e = this.noteOn(bassFifth, vel * 0.85, 7);
          if (e) { events.push(e); this.lastNote = bassFifth; }
        }
        break;

      case 'walking':
        // Walking bass: one note per beat
        if (tickInBar % 4 === 0) {
          this._releaseLastNote(events);
          let note;
          if (tickInBar === 0) {
            note = bassRoot; // Always root on beat 1
            this.walkPosition = bassRange.indexOf(note);
            if (this.walkPosition === -1) this.walkPosition = 0;
          } else {
            // Walk through scale
            this.walkPosition += this.walkDirection;
            if (this.walkPosition >= bassRange.length - 1) this.walkDirection = -1;
            if (this.walkPosition <= 0) this.walkDirection = 1;
            this.walkPosition = clamp(this.walkPosition, 0, bassRange.length - 1);
            note = bassRange[this.walkPosition];
            // Occasionally change direction
            if (Math.random() < 0.2) this.walkDirection *= -1;
          }
          const e = this.noteOn(note, vel + randInt(-5, 5), 3);
          if (e) { events.push(e); this.lastNote = note; }
        }
        break;

      case 'driving':
        // Driving eighth notes
        if (tickInBar % 2 === 0) {
          this._releaseLastNote(events);
          const isDownbeat = tickInBar % 4 === 0;
          let note;
          if (tickInBar === 0 || tickInBar === 8) {
            note = bassRoot;
          } else if (tickInBar === 4 || tickInBar === 12) {
            note = Math.random() < 0.5 ? bassFifth : bassRoot;
          } else {
            // Chromatic approach notes on off-beats
            const target = (tickInBar < 8) ? bassFifth : bassRoot;
            note = Math.random() < 0.3 ? target - 1 : target;
            note = snapToScale(note, bassRange);
          }
          const accent = isDownbeat ? 1.0 : 0.75;
          const e = this.noteOn(note, vel * accent, 1);
          if (e) { events.push(e); this.lastNote = note; }
        }
        break;
    }

    return events;
  }

  _releaseLastNote(events) {
    if (this.lastNote >= 0) {
      events.push(this.noteOff(this.lastNote));
      this.lastNote = -1;
    }
  }

  reset() {
    super.reset();
    this.lastNote = -1;
    this.walkPosition = 0;
  }
}

// ============================================================
// MELODY GENERATOR (MIDI Channel 3)
// Scale-based melodic patterns with phrase structure
// ============================================================
export class MelodyGenerator extends Generator {
  constructor() {
    super(2, 'Melody', '#4aeaed');
    this.currentNote = 60; // Start at middle C
    this.restTicks = 0;
    this.phraseLength = 32; // 2 bars
    this.motif = []; // Recorded short motif for repetition
    this.motifPlayback = -1;
    this.state = 'hover'; // hover, ascending, descending, leap, rest
  }

  tick(tick, params, scaleNotes, chordNotes) {
    const events = [];

    // Melody range: octave 4-6 (60-96) shifted by register
    const baseMid = 66 + params.registerShift;
    const low = clamp(baseMid - 12, 48, 84);
    const high = clamp(baseMid + 12, 60, 96);
    const melodyNotes = scaleNotes.filter(n => n >= low && n <= high);
    if (melodyNotes.length === 0) return events;

    const tickInPhrase = tick % this.phraseLength;

    // Phrase boundary: rest for a beat, reset
    if (tickInPhrase === 0) {
      this.restTicks = randInt(2, 6); // Brief rest at phrase start
      // Occasionally repeat motif
      if (this.motif.length > 0 && Math.random() < 0.3) {
        this.motifPlayback = 0;
      }
      // Set phrase length based on intensity
      this.phraseLength = params.intensity > 0.5 ? 16 : 32;
      // Choose state for this phrase
      this._chooseState(params);
    }

    // Resting
    if (this.restTicks > 0) {
      this.restTicks--;
      return events;
    }

    // Determine rhythm: should we play on this tick?
    if (!this._shouldPlay(tick, params)) {
      return events;
    }

    // Motif playback
    if (this.motifPlayback >= 0 && this.motifPlayback < this.motif.length) {
      const motifNote = this.motif[this.motifPlayback];
      const note = snapToScale(motifNote + params.registerShift, melodyNotes);
      this.motifPlayback++;
      if (this.motifPlayback >= this.motif.length) this.motifPlayback = -1;
      return this._playNote(events, note, params);
    }

    // Generate new note
    const interval = this._chooseInterval(params, melodyNotes);
    let newNote = this.currentNote + interval;

    // Constrain to range
    if (newNote > high) newNote = high - randInt(0, 4);
    if (newNote < low) newNote = low + randInt(0, 4);

    newNote = snapToScale(newNote, melodyNotes);

    // Gravity: pull toward chord tones occasionally
    if (Math.random() < 0.25) {
      const chordInRange = chordNotes
        .flatMap(cn => {
          const notes = [];
          for (let o = -1; o <= 9; o++) {
            const n = (cn % 12) + (o + 1) * 12;
            if (n >= low && n <= high) notes.push(n);
          }
          return notes;
        })
        .sort((a, b) => Math.abs(a - this.currentNote) - Math.abs(b - this.currentNote));
      if (chordInRange.length > 0) {
        newNote = chordInRange[0];
      }
    }

    this.currentNote = newNote;

    // Record to motif (max 6 notes)
    if (this.motif.length < 6) {
      this.motif.push(newNote);
    } else if (Math.random() < 0.05) {
      // Occasionally start a new motif
      this.motif = [newNote];
    }

    return this._playNote(events, newNote, params);
  }

  _playNote(events, note, params) {
    const vel = clamp(params.velocityBase + randInt(-8, 8), 30, 120);
    // Duration based on articulation
    const baseDuration = params.intensity > 0.5 ? 2 : 4;
    const duration = Math.max(1, Math.round(baseDuration * params.articulationRatio));
    const e = this.noteOn(note, vel, duration);
    if (e) events.push(e);
    return events;
  }

  _shouldPlay(tick, params) {
    // Density determines how often melody plays
    // Low density: quarter notes, high density: eighth/sixteenth
    const density = params.density;

    if (density < 0.2) {
      // Very sparse: half notes
      return tick % 8 === 0;
    } else if (density < 0.4) {
      // Sparse: quarter notes
      return tick % 4 === 0;
    } else if (density < 0.6) {
      // Moderate: quarter + some eighths
      if (tick % 4 === 0) return true;
      return tick % 2 === 0 && Math.random() < 0.3;
    } else if (density < 0.8) {
      // Active: eighth notes with some sixteenths
      if (tick % 2 === 0) return true;
      return Math.random() < 0.2;
    } else {
      // Dense: eighth notes + many sixteenths
      if (tick % 2 === 0) return true;
      return Math.random() < 0.4;
    }
  }

  _chooseState(params) {
    const weights = {
      hover: 0.3,
      ascending: 0.2 + params.directionBias * 0.3,
      descending: 0.2 - params.directionBias * 0.3,
      leap: params.intensity * 0.3,
      rest: 0.1 * (1 - params.density),
    };
    const states = Object.keys(weights);
    const vals = Object.values(weights).map(v => Math.max(0, v));
    this.state = states[weightedRandom(vals)];
    if (this.state === 'rest') {
      this.restTicks = randInt(4, 16);
    }
  }

  _chooseInterval(params, melodyNotes) {
    let interval;
    const idx = melodyNotes.indexOf(snapToScale(this.currentNote, melodyNotes));

    switch (this.state) {
      case 'hover':
        // Small movements: -2, -1, 0, 1, 2 scale steps
        interval = randInt(-2, 2);
        break;
      case 'ascending':
        interval = randInt(1, 3);
        break;
      case 'descending':
        interval = randInt(-3, -1);
        break;
      case 'leap':
        interval = (Math.random() < 0.5 ? 1 : -1) * randInt(3, 7);
        break;
      default:
        interval = 0;
    }

    // Convert scale steps to semitones
    if (idx >= 0 && idx + interval >= 0 && idx + interval < melodyNotes.length) {
      return melodyNotes[idx + interval] - this.currentNote;
    }
    return interval * 2; // fallback: approximate with whole steps
  }

  reset() {
    super.reset();
    this.currentNote = 60;
    this.restTicks = 0;
    this.motif = [];
    this.motifPlayback = -1;
  }
}

// ============================================================
// ARPEGGIO GENERATOR (MIDI Channel 4)
// Chord tone arpeggios with various patterns
// ============================================================
export class ArpGenerator extends Generator {
  constructor() {
    super(3, 'Arpeggio', '#b44aed');
    this.pattern = 'up';
    this.position = 0;
    this.arpNotes = [];
    this.tickDivisor = 4; // Play every N ticks
    this.lastNote = -1;
  }

  tick(tick, params, scaleNotes, chordNotes) {
    const events = [];

    // Build arp notes: chord tones spread across octaves
    const baseOctave = 54 + params.registerShift;
    const arpLow = clamp(baseOctave, 36, 72);
    const arpHigh = clamp(baseOctave + params.arpOctaves * 12, 48, 96);

    // Rebuild arp notes when chord changes (every 64 ticks or so)
    if (tick % 64 === 0 || this.arpNotes.length === 0) {
      this.arpNotes = [];
      for (const cn of chordNotes) {
        const pc = cn % 12;
        for (let oct = 0; oct <= 9; oct++) {
          const n = pc + (oct + 1) * 12;
          if (n >= arpLow && n <= arpHigh) {
            this.arpNotes.push(n);
          }
        }
      }
      this.arpNotes.sort((a, b) => a - b);
      // Remove duplicates
      this.arpNotes = [...new Set(this.arpNotes)];
      this.position = 0;

      // Choose pattern based on weather
      this._choosePattern(params);
    }

    if (this.arpNotes.length === 0) return events;

    // Speed: intensity affects tick divisor
    this.tickDivisor = params.intensity > 0.6 ? 1 :
                       params.intensity > 0.4 ? 2 :
                       params.intensity > 0.2 ? 3 : 4;

    // Should we play?
    if (tick % this.tickDivisor !== 0) return events;

    // Release previous note
    if (this.lastNote >= 0) {
      events.push(this.noteOff(this.lastNote));
      this.lastNote = -1;
    }

    // Get next note from pattern
    const note = this._getNextNote();
    if (note === null) return events;

    const vel = clamp(params.velocityBase * 0.7 + randInt(-5, 5), 25, 100);
    // Accent pattern: louder on beat positions
    const accentedVel = (this.position % this.arpNotes.length === 0)
      ? vel + 15 : vel;
    const duration = Math.max(1, this.tickDivisor - 1);
    const e = this.noteOn(note, clamp(accentedVel, 25, 110), duration);
    if (e) {
      events.push(e);
      this.lastNote = note;
    }

    return events;
  }

  _choosePattern(params) {
    const patterns = ['up', 'down', 'upDown', 'random', 'spread'];
    const weights = [0.25, 0.2, 0.3, 0.15, 0.1];
    if (params.conditionPattern === 'rain' || params.conditionPattern === 'drizzle') {
      weights[1] += 0.3; // More descending in rain
    }
    if (params.intensity > 0.5) {
      weights[3] += 0.2; // More random in intense weather
    }
    this.pattern = patterns[weightedRandom(weights)];
    this.position = 0;
    this._direction = 1;
  }

  _getNextNote() {
    if (this.arpNotes.length === 0) return null;

    let note;
    switch (this.pattern) {
      case 'up':
        note = this.arpNotes[this.position % this.arpNotes.length];
        this.position++;
        break;

      case 'down':
        note = this.arpNotes[(this.arpNotes.length - 1) - (this.position % this.arpNotes.length)];
        this.position++;
        break;

      case 'upDown':
        note = this.arpNotes[this.position];
        this.position += this._direction;
        if (this.position >= this.arpNotes.length - 1) this._direction = -1;
        if (this.position <= 0) this._direction = 1;
        this.position = clamp(this.position, 0, this.arpNotes.length - 1);
        break;

      case 'random':
        this.position = randInt(0, this.arpNotes.length - 1);
        note = this.arpNotes[this.position];
        break;

      case 'spread':
        // 1-5-3-8 pattern (root, fifth, third, octave)
        const spreadPattern = [0, 2, 1, Math.min(3, this.arpNotes.length - 1)];
        const spreadIdx = spreadPattern[this.position % spreadPattern.length];
        note = this.arpNotes[clamp(spreadIdx, 0, this.arpNotes.length - 1)];
        this.position++;
        break;

      default:
        note = this.arpNotes[0];
    }

    return note;
  }

  reset() {
    super.reset();
    this.position = 0;
    this.arpNotes = [];
    this.lastNote = -1;
  }
}

// ============================================================
// TEXTURE GENERATOR (MIDI Channel 5)
// Ambient textures driven by weather conditions
// ============================================================
export class TextureGenerator extends Generator {
  constructor() {
    super(4, 'Texture', '#4aed8d');
    this.nextEventAt = 0;
  }

  tick(tick, params, scaleNotes, chordNotes) {
    const events = [];

    switch (params.conditionPattern) {
      case 'clear':
        return this._clearTexture(tick, params, scaleNotes);
      case 'cloudy':
        return this._cloudyTexture(tick, params, scaleNotes);
      case 'fog':
        return this._fogTexture(tick, params, scaleNotes, chordNotes);
      case 'drizzle':
        return this._rainTexture(tick, params, scaleNotes, 0.3);
      case 'rain':
      case 'showers':
        return this._rainTexture(tick, params, scaleNotes, 0.7);
      case 'snow':
      case 'snowShowers':
        return this._snowTexture(tick, params, scaleNotes);
      case 'thunderstorm':
        return this._stormTexture(tick, params, scaleNotes, chordNotes);
      default:
        return this._clearTexture(tick, params, scaleNotes);
    }
  }

  // Clear sky: occasional high sparkle notes
  _clearTexture(tick, params, scaleNotes) {
    const events = [];
    if (tick < this.nextEventAt) return events;

    // Very sparse
    this.nextEventAt = tick + randInt(16, 64);

    const highNotes = scaleNotes.filter(n => n >= 84 && n <= 108);
    if (highNotes.length === 0) return events;
    const note = highNotes[randInt(0, highNotes.length - 1)];
    const e = this.noteOn(note, randInt(20, 45), randInt(4, 12));
    if (e) events.push(e);
    return events;
  }

  // Cloudy: gentle mid-range notes
  _cloudyTexture(tick, params, scaleNotes) {
    const events = [];
    if (tick < this.nextEventAt) return events;

    this.nextEventAt = tick + randInt(8, 32);

    const midNotes = scaleNotes.filter(n => n >= 60 && n <= 84);
    if (midNotes.length === 0) return events;
    const note = midNotes[randInt(0, midNotes.length - 1)];
    const e = this.noteOn(note, randInt(25, 50), randInt(2, 8));
    if (e) events.push(e);
    return events;
  }

  // Fog: cluster chords, mysterious
  _fogTexture(tick, params, scaleNotes, chordNotes) {
    const events = [];
    if (tick < this.nextEventAt) return events;

    this.nextEventAt = tick + randInt(12, 48);

    // Play 2-3 close notes together
    const midNotes = scaleNotes.filter(n => n >= 60 && n <= 84);
    if (midNotes.length < 3) return events;
    const startIdx = randInt(0, midNotes.length - 3);
    const count = randInt(2, 3);
    for (let i = 0; i < count; i++) {
      const e = this.noteOn(midNotes[startIdx + i], randInt(20, 40), randInt(8, 24));
      if (e) events.push(e);
    }
    return events;
  }

  // Rain: stochastic drops
  _rainTexture(tick, params, scaleNotes, intensity) {
    const events = [];
    // Probability per tick
    if (Math.random() > intensity * 0.15) return events;

    const highNotes = scaleNotes.filter(n => n >= 72 && n <= 108);
    if (highNotes.length === 0) return events;
    const note = highNotes[randInt(0, highNotes.length - 1)];
    const vel = randInt(15, Math.round(35 + intensity * 50));
    const e = this.noteOn(note, vel, randInt(1, 3));
    if (e) events.push(e);
    return events;
  }

  // Snow: gentle, crystalline, sparse high notes
  _snowTexture(tick, params, scaleNotes) {
    const events = [];
    if (tick < this.nextEventAt) return events;

    this.nextEventAt = tick + randInt(12, 48);

    const highNotes = scaleNotes.filter(n => n >= 84 && n <= 108);
    if (highNotes.length === 0) return events;
    const note = highNotes[randInt(0, highNotes.length - 1)];
    const e = this.noteOn(note, randInt(15, 35), randInt(8, 24));
    if (e) events.push(e);
    return events;
  }

  // Thunderstorm: dramatic bursts
  _stormTexture(tick, params, scaleNotes, chordNotes) {
    const events = [];

    // Random thunder (low, loud)
    if (Math.random() < 0.02) {
      const lowNotes = scaleNotes.filter(n => n >= 24 && n <= 48);
      if (lowNotes.length > 0) {
        // Thunder: cluster of low notes
        for (let i = 0; i < randInt(2, 4); i++) {
          const note = lowNotes[randInt(0, lowNotes.length - 1)];
          const e = this.noteOn(note, randInt(90, 127), randInt(4, 12));
          if (e) events.push(e);
        }
      }
    }

    // Rain drops
    if (Math.random() < 0.2) {
      const highNotes = scaleNotes.filter(n => n >= 72 && n <= 108);
      if (highNotes.length > 0) {
        const note = highNotes[randInt(0, highNotes.length - 1)];
        const e = this.noteOn(note, randInt(30, 70), randInt(1, 3));
        if (e) events.push(e);
      }
    }

    return events;
  }

  reset() {
    super.reset();
    this.nextEventAt = 0;
  }
}

// ============================================================
// Factory function to create all generators
// ============================================================
export function createGenerators() {
  return {
    pad: new PadGenerator(),
    bass: new BassGenerator(),
    melody: new MelodyGenerator(),
    arp: new ArpGenerator(),
    texture: new TextureGenerator(),
  };
}

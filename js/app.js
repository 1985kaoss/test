// ============================================================
// Main Application
// Orchestrates weather, music generation, MIDI output, and UI
// ============================================================

import { searchCities, fetchWeather, WEATHER_DESCRIPTIONS, WEATHER_ICONS } from './weather.js';
import { WeatherMusicMapper, getScaleNotes, buildTriad, buildSeventh, ChordProgressionEngine, NOTE_NAMES, SCALE_DISPLAY_NAMES, SCALES, clamp } from './music.js';
import { MIDIController } from './midi.js';
import { Clock } from './clock.js';
import { createGenerators } from './generators.js';
import { Visualizer } from './visualizer.js';

// ============================================================
// Application State
// ============================================================
const state = {
  location: null,        // { name, country, latitude, longitude }
  weather: null,         // Raw weather data
  musicParams: null,     // Mapped musical parameters
  playing: false,
  generators: null,
  chordProgression: null,
  currentChordNotes: [],
  scaleNotes: [],
  weatherFetchInterval: null,
  noteOffTimers: [],     // Track scheduled note-off events
};

// ============================================================
// Modules
// ============================================================
const midi = new MIDIController();
const clock = new Clock(100);
const mapper = new WeatherMusicMapper();
let visualizer = null;

// ============================================================
// Initialization
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
  // Initialize generators
  state.generators = createGenerators();
  state.chordProgression = new ChordProgressionEngine();

  // Initialize visualizer
  const pianoCanvas = document.getElementById('piano-roll');
  if (pianoCanvas) {
    visualizer = new Visualizer(pianoCanvas);
  }

  // Initialize MIDI
  await initMIDI();

  // Set up UI event listeners
  setupUI();

  // Set up clock callback
  clock.onTick = onTick;

  // Show setup instructions
  updateStatus('Select a city and MIDI device to begin');
});

// ============================================================
// MIDI Initialization
// ============================================================
async function initMIDI() {
  const statusEl = document.getElementById('midi-status');
  const selectEl = document.getElementById('midi-device');

  if (!midi.supported) {
    statusEl.textContent = 'Web MIDI not supported. Use Chrome or Edge.';
    statusEl.classList.add('error');
    return;
  }

  try {
    const outputs = await midi.init();
    populateMIDIDevices(outputs);

    // Listen for device changes
    midi.onDeviceChange = (outputs) => {
      populateMIDIDevices(outputs);
    };

    if (outputs.length === 0) {
      statusEl.textContent = 'No MIDI devices found. Enable IAC Driver in Audio MIDI Setup.';
      statusEl.classList.add('warning');
    } else {
      statusEl.textContent = `${outputs.length} MIDI device(s) found`;
      statusEl.classList.remove('error', 'warning');
      // Auto-select first device
      selectEl.dispatchEvent(new Event('change'));
    }
  } catch (err) {
    statusEl.textContent = err.message;
    statusEl.classList.add('error');
  }
}

function populateMIDIDevices(outputs) {
  const selectEl = document.getElementById('midi-device');
  selectEl.innerHTML = '<option value="">-- Select Device --</option>';
  for (const out of outputs) {
    const opt = document.createElement('option');
    opt.value = out.id;
    opt.textContent = out.name;
    selectEl.appendChild(opt);
  }
  // Auto-select IAC Driver if available
  const iac = outputs.find(o => o.name.toLowerCase().includes('iac'));
  if (iac) {
    selectEl.value = iac.id;
    midi.selectOutput(iac.id);
  }
}

// ============================================================
// UI Setup
// ============================================================
function setupUI() {
  // City search
  const searchInput = document.getElementById('city-search');
  const searchResults = document.getElementById('search-results');
  let searchTimeout;

  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    const query = searchInput.value.trim();
    if (query.length < 2) {
      searchResults.classList.remove('visible');
      return;
    }
    searchTimeout = setTimeout(async () => {
      const cities = await searchCities(query);
      displaySearchResults(cities);
    }, 300);
  });

  searchInput.addEventListener('focus', () => {
    if (searchResults.children.length > 0) {
      searchResults.classList.add('visible');
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-container')) {
      searchResults.classList.remove('visible');
    }
  });

  // MIDI device selection
  document.getElementById('midi-device').addEventListener('change', (e) => {
    if (e.target.value) {
      midi.selectOutput(e.target.value);
      document.getElementById('midi-status').textContent = `Connected: ${midi.getSelectedOutput()?.name || 'Unknown'}`;
    }
  });

  // Transport controls
  document.getElementById('btn-play').addEventListener('click', startPlaying);
  document.getElementById('btn-stop').addEventListener('click', stopPlaying);
  document.getElementById('btn-panic').addEventListener('click', () => {
    midi.panic();
    // Also clear all active notes from generators
    if (state.generators) {
      for (const gen of Object.values(state.generators)) {
        gen.allNotesOff().forEach(evt => {
          midi.noteOff(evt.channel, evt.note);
        });
      }
    }
  });

  // Layer controls
  setupLayerControls();
}

function setupLayerControls() {
  const layers = document.querySelectorAll('.layer-control');
  layers.forEach(layerEl => {
    const name = layerEl.dataset.layer;
    const gen = state.generators?.[name];
    if (!gen) return;

    const muteBtn = layerEl.querySelector('.layer-mute');
    const volSlider = layerEl.querySelector('.layer-volume');

    muteBtn.addEventListener('click', () => {
      gen.muted = !gen.muted;
      muteBtn.classList.toggle('muted', gen.muted);
      muteBtn.textContent = gen.muted ? 'OFF' : 'ON';
      if (gen.muted) {
        // Send note-off for all active notes in this layer
        gen.allNotesOff().forEach(evt => {
          midi.noteOff(evt.channel, evt.note);
        });
      }
    });

    // Sync volume label with slider
    const volLabel = layerEl.querySelector('.layer-vol-label');
    volSlider.addEventListener('input', () => {
      const val = parseInt(volSlider.value);
      gen.volumeScale = val / 100;
      if (volLabel) volLabel.textContent = val;
    });

    // Initialize generator volume from slider
    gen.volumeScale = parseInt(volSlider.value) / 100;
  });
}

function displaySearchResults(cities) {
  const resultsEl = document.getElementById('search-results');
  resultsEl.innerHTML = '';

  if (cities.length === 0) {
    resultsEl.classList.remove('visible');
    return;
  }

  for (const city of cities) {
    const div = document.createElement('div');
    div.className = 'search-result-item';
    const locationParts = [city.name];
    if (city.admin1) locationParts.push(city.admin1);
    locationParts.push(city.country);
    div.textContent = locationParts.join(', ');
    div.addEventListener('click', () => {
      selectCity(city);
      resultsEl.classList.remove('visible');
      document.getElementById('city-search').value = city.name;
    });
    resultsEl.appendChild(div);
  }
  resultsEl.classList.add('visible');
}

async function selectCity(city) {
  state.location = city;
  document.getElementById('location-name').textContent = `${city.name}, ${city.country}`;
  await updateWeather();
}

// ============================================================
// Weather Updates
// ============================================================
async function updateWeather() {
  if (!state.location) return;

  const weather = await fetchWeather(state.location.latitude, state.location.longitude);
  if (!weather) {
    updateStatus('Failed to fetch weather data');
    return;
  }

  state.weather = weather;
  state.musicParams = mapper.mapWeather(weather);

  // Update weather display
  updateWeatherDisplay(weather);
  updateMusicDisplay(state.musicParams);

  // Update clock BPM
  clock.setBPM(state.musicParams.bpm);
  clock.setSwing(state.musicParams.swing);

  // Update scale notes and chord
  updateMusicState();
}

function updateWeatherDisplay(w) {
  const icon = WEATHER_ICONS[w.weatherCode] || '🌡️';
  const desc = WEATHER_DESCRIPTIONS[w.weatherCode] || 'Unknown';

  document.getElementById('weather-icon').textContent = icon;
  document.getElementById('weather-desc').textContent = desc;
  document.getElementById('weather-temp').textContent = `${w.temperature}°C`;
  document.getElementById('weather-humidity').textContent = `${w.humidity}%`;
  document.getElementById('weather-wind').textContent = `${w.windSpeed} km/h`;
  document.getElementById('weather-wind-dir').textContent = `${getWindDirection(w.windDirection)}`;
  document.getElementById('weather-clouds').textContent = `${w.cloudCover}%`;
  document.getElementById('weather-pressure').textContent = `${w.pressure} hPa`;
  document.getElementById('weather-precip').textContent = `${w.precipitation} mm`;
}

function updateMusicDisplay(params) {
  document.getElementById('music-key').textContent =
    `${NOTE_NAMES[params.root]} ${SCALE_DISPLAY_NAMES[params.scaleName]}`;
  document.getElementById('music-bpm').textContent = `${params.bpm} BPM`;
  document.getElementById('music-intensity').textContent =
    `${Math.round(params.intensity * 100)}%`;
  document.getElementById('music-density').textContent =
    `${Math.round(params.density * 100)}%`;
}

function getWindDirection(degrees) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
                'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(degrees / 22.5) % 16];
}

function updateMusicState() {
  if (!state.musicParams) return;
  const p = state.musicParams;

  // Get all scale notes
  state.scaleNotes = getScaleNotes(p.root, p.scaleIntervals, 24, 108);

  // Update chord
  const degree = state.chordProgression.getCurrentDegree();
  const scaleInOneOctave = p.scaleIntervals.map(i => (p.root + i) % 12);
  const chordRootPC = scaleInOneOctave[degree % scaleInOneOctave.length];

  // Build chord in mid range
  const chordScaleNotes = getScaleNotes(p.root, p.scaleIntervals, 48, 84);
  const chordRoot = chordScaleNotes.find(n => n % 12 === chordRootPC) || 60;
  state.currentChordNotes = buildTriad(chordScaleNotes, chordRoot);
}

// ============================================================
// Playback Control
// ============================================================
function startPlaying() {
  if (state.playing) return;
  if (!state.weather) {
    updateStatus('Please select a city first');
    return;
  }
  if (!midi.output) {
    updateStatus('Please select a MIDI device');
    return;
  }

  state.playing = true;
  document.getElementById('btn-play').classList.add('active');
  document.getElementById('btn-stop').classList.remove('active');

  // Reset generators
  for (const gen of Object.values(state.generators)) {
    gen.reset();
  }

  // Start clock
  clock.start();

  // Start visualizer
  if (visualizer) visualizer.start();

  // Start weather polling (every 5 minutes)
  state.weatherFetchInterval = setInterval(() => updateWeather(), 5 * 60 * 1000);

  updateStatus('Playing');
}

function stopPlaying() {
  if (!state.playing) return;

  state.playing = false;
  document.getElementById('btn-play').classList.remove('active');
  document.getElementById('btn-stop').classList.add('active');

  // Stop clock
  clock.stop();

  // Stop visualizer
  if (visualizer) visualizer.stop();

  // Clear weather polling
  if (state.weatherFetchInterval) {
    clearInterval(state.weatherFetchInterval);
    state.weatherFetchInterval = null;
  }

  // Clear all scheduled note-offs
  for (const timer of state.noteOffTimers) {
    clearTimeout(timer);
  }
  state.noteOffTimers = [];

  // All notes off
  midi.panic();
  for (const gen of Object.values(state.generators)) {
    gen.allNotesOff();
  }

  updateStatus('Stopped');
}

// ============================================================
// Main Tick Handler
// Called every 16th note by the clock
// ============================================================
function onTick(tick, tickTimeMs) {
  if (!state.playing || !state.musicParams) return;

  const params = state.musicParams;

  // Chord progression: advance every N bars
  const ticksPerBar = 16;
  const barsPerChord = params.intensity > 0.6 ? 2 : params.intensity > 0.3 ? 4 : 8;
  if (tick % (barsPerChord * ticksPerBar) === 0 && tick > 0) {
    state.chordProgression.nextChord(params.intensity);
    updateMusicState();
  }

  // Process each generator
  for (const gen of Object.values(state.generators)) {
    const events = gen.tick(tick, params, state.scaleNotes, state.currentChordNotes);

    for (const evt of events) {
      if (evt.type === 'noteOn') {
        midi.noteOn(evt.channel, evt.note, evt.velocity);

        // Schedule note-off
        const durationMs = evt.durationTicks * clock.getTickMs();
        const timer = setTimeout(() => {
          midi.noteOff(evt.channel, evt.note);
        }, durationMs);
        state.noteOffTimers.push(timer);

        // Clean up old timers periodically
        if (state.noteOffTimers.length > 200) {
          state.noteOffTimers = state.noteOffTimers.slice(-100);
        }

        // Visualize
        if (visualizer) {
          visualizer.addNote(evt.channel, evt.note, evt.velocity, durationMs);
        }
      } else if (evt.type === 'noteOff') {
        midi.noteOff(evt.channel, evt.note);
      }
    }
  }

  // Update tick counter display
  const bar = Math.floor(tick / 16) + 1;
  const beat = Math.floor((tick % 16) / 4) + 1;
  const tickDisplay = document.getElementById('transport-position');
  if (tickDisplay) {
    tickDisplay.textContent = `${bar}.${beat}`;
  }
}

// ============================================================
// Status Updates
// ============================================================
function updateStatus(message) {
  const el = document.getElementById('app-status');
  if (el) el.textContent = message;
}

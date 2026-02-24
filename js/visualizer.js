// ============================================================
// Piano Roll Visualizer
// Canvas-based real-time visualization of generated MIDI notes
// ============================================================

export class Visualizer {
  constructor(canvasElement) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext('2d');
    this.notes = []; // Active/recent notes for display
    this.maxNotes = 500;
    this.scrollSpeed = 2; // pixels per frame
    this.noteHeight = 4;
    this.running = false;
    this._rafId = null;

    // Colors per channel
    this.channelColors = {
      0: '#4a6fa5', // Pad: blue
      1: '#e88d4a', // Bass: orange
      2: '#4aeaed', // Melody: cyan
      3: '#b44aed', // Arp: purple
      4: '#4aed8d', // Texture: green
    };

    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  _resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.canvas.style.width = rect.width + 'px';
    this.canvas.style.height = rect.height + 'px';
    this.ctx.scale(dpr, dpr);
    this.width = rect.width;
    this.height = rect.height;
  }

  // Add a note event to the visualizer
  addNote(channel, note, velocity, durationMs) {
    const now = performance.now();
    this.notes.push({
      channel,
      note,
      velocity,
      startTime: now,
      endTime: now + durationMs,
      color: this.channelColors[channel] || '#ffffff',
    });

    // Prune old notes
    if (this.notes.length > this.maxNotes) {
      this.notes = this.notes.slice(-this.maxNotes);
    }
  }

  start() {
    this.running = true;
    this._draw();
  }

  stop() {
    this.running = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _draw() {
    if (!this.running) return;

    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    if (w === 0 || h === 0) {
      this._rafId = requestAnimationFrame(() => this._draw());
      return;
    }
    const now = performance.now();

    // Clear with dark background
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h);

    // Draw subtle grid lines for octaves
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    // MIDI note range we display: 24-108 (C1-C8)
    const noteMin = 24;
    const noteMax = 108;
    const noteRange = noteMax - noteMin;

    for (let n = noteMin; n <= noteMax; n += 12) {
      const y = h - ((n - noteMin) / noteRange) * h;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Draw note labels on left edge
    ctx.font = '9px monospace';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    const noteLabels = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8'];
    for (let i = 0; i < noteLabels.length; i++) {
      const n = 24 + i * 12;
      const y = h - ((n - noteMin) / noteRange) * h;
      ctx.fillText(noteLabels[i], 4, y - 2);
    }

    // Time window: show last 8 seconds
    const timeWindow = 8000; // ms
    const timeStart = now - timeWindow;

    // Draw notes
    const barWidth = w - 30; // Leave space for labels
    const xOffset = 30;

    // Prune notes older than display window
    this.notes = this.notes.filter(n => n.endTime > timeStart);

    for (const note of this.notes) {
      const x1 = xOffset + ((note.startTime - timeStart) / timeWindow) * barWidth;
      const x2 = xOffset + ((Math.min(note.endTime, now) - timeStart) / timeWindow) * barWidth;
      const y = h - ((note.note - noteMin) / noteRange) * h;

      const noteW = Math.max(2, x2 - x1);
      const noteH = Math.max(2, (this.noteHeight / noteRange) * h * 3);

      // Opacity based on age
      const age = now - note.startTime;
      const fadeStart = (note.endTime - note.startTime);
      let alpha = 1;
      if (age > fadeStart) {
        alpha = Math.max(0, 1 - (age - fadeStart) / 2000);
      }

      // Velocity affects brightness
      const velBrightness = 0.4 + (note.velocity / 127) * 0.6;

      ctx.globalAlpha = alpha * velBrightness;
      ctx.fillStyle = note.color;

      // Draw note rectangle
      ctx.beginPath();
      ctx.rect(x1, y - noteH / 2, noteW, noteH);
      ctx.fill();

      // Glow effect for active notes
      if (now < note.endTime) {
        ctx.shadowColor = note.color;
        ctx.shadowBlur = 8;
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }

    ctx.globalAlpha = 1;

    // Draw playhead line
    const playheadX = xOffset + barWidth;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, h);
    ctx.stroke();

    this._rafId = requestAnimationFrame(() => this._draw());
  }
}

// ============================================================
// Waveform / Weather Atmosphere Visualizer
// Background ambient visualization
// ============================================================
export class AtmosphereVisualizer {
  constructor(canvasElement) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext('2d');
    this.particles = [];
    this.weatherCode = 0;
    this.running = false;
    this._rafId = null;

    this._resize();
    window.addEventListener('resize', () => this._resize());
    this._initParticles();
  }

  _resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.canvas.style.width = rect.width + 'px';
    this.canvas.style.height = rect.height + 'px';
    this.ctx.scale(dpr, dpr);
    this.width = rect.width;
    this.height = rect.height;
  }

  _initParticles() {
    this.particles = [];
    for (let i = 0; i < 60; i++) {
      this.particles.push({
        x: Math.random() * 400,
        y: Math.random() * 200,
        vx: (Math.random() - 0.5) * 0.5,
        vy: (Math.random() - 0.5) * 0.3,
        size: Math.random() * 3 + 1,
        alpha: Math.random() * 0.3 + 0.1,
      });
    }
  }

  setWeatherCode(code) {
    this.weatherCode = code;
  }

  start() {
    this.running = true;
    this._animate();
  }

  stop() {
    this.running = false;
    if (this._rafId) cancelAnimationFrame(this._rafId);
  }

  _animate() {
    if (!this.running) return;
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.clearRect(0, 0, w, h);

    // Update and draw particles
    for (const p of this.particles) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.x < 0) p.x = w;
      if (p.x > w) p.x = 0;
      if (p.y < 0) p.y = h;
      if (p.y > h) p.y = 0;

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${p.alpha})`;
      ctx.fill();
    }

    this._rafId = requestAnimationFrame(() => this._animate());
  }
}

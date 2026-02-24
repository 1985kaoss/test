// ============================================================
// Sequencer Clock
// High-precision timing using requestAnimationFrame +
// lookahead scheduling for accurate MIDI timing
// ============================================================

export class Clock {
  constructor(bpm = 120) {
    this.bpm = bpm;
    this.running = false;
    this.tick = 0;             // Current 16th-note tick
    this.lastTickTime = 0;     // performance.now() of last tick
    this.tickDuration = this._calcTickDuration(bpm);
    this.onTick = null;        // Callback: (tick, tickTimeMs) => void
    this._rafId = null;
    this._swing = 0;           // 0 = no swing, 0.3 = max swing
  }

  _calcTickDuration(bpm) {
    // Duration of a 16th note in ms
    return (60000 / bpm) / 4;
  }

  setBPM(bpm) {
    this.bpm = bpm;
    this.tickDuration = this._calcTickDuration(bpm);
  }

  setSwing(amount) {
    this._swing = Math.max(0, Math.min(0.5, amount));
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTickTime = performance.now();
    this.tick = 0;
    this._loop();
  }

  stop() {
    this.running = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _loop() {
    if (!this.running) return;

    const now = performance.now();

    // Process all ticks that should have fired by now
    while (now >= this.lastTickTime + this._getNextTickDuration()) {
      this.lastTickTime += this._getNextTickDuration();
      this.tick++;

      if (this.onTick) {
        this.onTick(this.tick, this.lastTickTime);
      }
    }

    this._rafId = requestAnimationFrame(() => this._loop());
  }

  _getNextTickDuration() {
    // Apply swing to odd-numbered 16th notes (every other tick)
    if (this._swing > 0 && this.tick % 2 === 1) {
      return this.tickDuration * (1 + this._swing);
    } else if (this._swing > 0 && this.tick % 2 === 0) {
      return this.tickDuration * (1 - this._swing);
    }
    return this.tickDuration;
  }

  // Get tick duration in ms (useful for note duration calculation)
  getTickMs() {
    return this.tickDuration;
  }
}

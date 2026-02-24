// ============================================================
// MIDI Output Controller
// Web MIDI API wrapper for sending notes to external devices
// ============================================================

export class MIDIController {
  constructor() {
    this.midiAccess = null;
    this.output = null;
    this.outputs = [];
    this.supported = !!navigator.requestMIDIAccess;
  }

  // Initialize Web MIDI API
  async init() {
    if (!this.supported) {
      throw new Error('Web MIDI API is not supported in this browser. Please use Chrome or Edge.');
    }

    try {
      this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      this._updateOutputs();

      // Listen for device changes
      this.midiAccess.onstatechange = () => {
        this._updateOutputs();
        if (this.onDeviceChange) this.onDeviceChange(this.outputs);
      };

      return this.outputs;
    } catch (err) {
      throw new Error(`MIDI access denied: ${err.message}`);
    }
  }

  _updateOutputs() {
    this.outputs = [];
    if (!this.midiAccess) return;
    for (const output of this.midiAccess.outputs.values()) {
      this.outputs.push({
        id: output.id,
        name: output.name,
        manufacturer: output.manufacturer,
        port: output,
      });
    }
  }

  // Select an output device by ID
  selectOutput(id) {
    const found = this.outputs.find(o => o.id === id);
    if (found) {
      this.output = found.port;
      return true;
    }
    return false;
  }

  // Get currently selected output info
  getSelectedOutput() {
    if (!this.output) return null;
    return this.outputs.find(o => o.port === this.output) || null;
  }

  // Send Note On (channel: 0-15, note: 0-127, velocity: 0-127)
  noteOn(channel, note, velocity, timestamp) {
    if (!this.output) return;
    const msg = [0x90 | (channel & 0x0F), note & 0x7F, velocity & 0x7F];
    if (timestamp !== undefined) {
      this.output.send(msg, timestamp);
    } else {
      this.output.send(msg);
    }
  }

  // Send Note Off
  noteOff(channel, note, timestamp) {
    if (!this.output) return;
    const msg = [0x80 | (channel & 0x0F), note & 0x7F, 0];
    if (timestamp !== undefined) {
      this.output.send(msg, timestamp);
    } else {
      this.output.send(msg);
    }
  }

  // Send CC (Control Change)
  cc(channel, controller, value) {
    if (!this.output) return;
    this.output.send([0xB0 | (channel & 0x0F), controller & 0x7F, value & 0x7F]);
  }

  // Panic: all notes off on all channels
  panic() {
    if (!this.output) return;
    for (let ch = 0; ch < 16; ch++) {
      // CC 123 = All Notes Off
      this.output.send([0xB0 | ch, 123, 0]);
      // CC 120 = All Sound Off
      this.output.send([0xB0 | ch, 120, 0]);
    }
  }

  // Callback for device changes
  onDeviceChange = null;
}

const SOUND_NAMES = ["piano", "rain", "lofi", "white"];

export class AmbientAudio {
  constructor(onChange = () => {}) {
    this.ctx = null;
    this.master = null;
    this.channels = {};
    this.nodes = {};
    this.schedulers = {};
    this.onChange = onChange;
    this.masterVolume = 0.7;
    this.volumes = { piano: 0, rain: 0, lofi: 0, white: 0 };
    this.loadPreferences();
  }

  loadPreferences() {
    try {
      const saved = JSON.parse(localStorage.getItem("studynest.audio") || "{}");
      if (saved.volumes) this.volumes = { ...this.volumes, ...saved.volumes };
      if (typeof saved.masterVolume === "number") this.masterVolume = saved.masterVolume;
    } catch {}
  }

  savePreferences() {
    localStorage.setItem("studynest.audio", JSON.stringify({ volumes: this.volumes, masterVolume: this.masterVolume }));
  }

  async ensureContext() {
    if (!this.ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) throw new Error("Web Audio is not supported in this browser.");
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.masterVolume;
      this.master.connect(this.ctx.destination);
      for (const name of SOUND_NAMES) {
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        gain.connect(this.master);
        this.channels[name] = gain;
      }
    }
    if (this.ctx.state === "suspended") await this.ctx.resume();
  }

  async setVolume(name, value) {
    if (!SOUND_NAMES.includes(name)) return;
    const volume = Math.max(0, Math.min(1, Number(value) / 100));
    this.volumes[name] = volume;
    if (volume > 0) await this.start(name);
    if (this.channels[name] && this.ctx) this.channels[name].gain.setTargetAtTime(volume, this.ctx.currentTime, 0.07);
    if (volume === 0) this.stop(name, true);
    this.savePreferences();
    this.onChange(this.getState());
  }

  async setMaster(value) {
    this.masterVolume = Math.max(0, Math.min(1, Number(value) / 100));
    if (this.master) this.master.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.07);
    this.savePreferences();
    this.onChange(this.getState());
  }

  async toggle(name) {
    if (this.nodes[name]) {
      this.volumes[name] = 0;
      this.stop(name, true);
    } else {
      await this.ensureContext();
      if (this.volumes[name] <= 0) this.volumes[name] = name === "piano" ? 0.22 : name === "rain" ? 0.32 : name === "lofi" ? 0.2 : 0.18;
      await this.start(name);
      this.channels[name].gain.setTargetAtTime(this.volumes[name], this.ctx.currentTime, 0.08);
    }
    this.savePreferences();
    this.onChange(this.getState());
  }

  async start(name) {
    await this.ensureContext();
    if (this.nodes[name]) return;
    if (name === "piano") this.startPiano();
    else if (name === "lofi") this.startLofi();
    else this.startNoise(name);
    this.channels[name].gain.setTargetAtTime(this.volumes[name], this.ctx.currentTime, 0.08);
  }

  makeNoiseBuffer() {
    const length = this.ctx.sampleRate * 4;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.018 * white) / 1.018;
      data[i] = (last * 3.5 + white * 0.12) * 0.72;
    }
    return buffer;
  }

  startNoise(name) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.makeNoiseBuffer();
    source.loop = true;
    const filter = this.ctx.createBiquadFilter();
    const trim = this.ctx.createGain();
    if (name === "rain") {
      filter.type = "bandpass";
      filter.frequency.value = 1250;
      filter.Q.value = 0.42;
      trim.gain.value = 1.25;
    } else {
      filter.type = "lowpass";
      filter.frequency.value = 7800;
      trim.gain.value = 0.75;
    }
    source.connect(filter).connect(trim).connect(this.channels[name]);
    source.start();
    this.nodes[name] = { source, filter, trim };
  }

  pluck(frequency, duration = 2.2, destination, type = "sine", volume = 0.08) {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, now);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(5500, frequency * 5), now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(filter).connect(gain).connect(destination);
    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  startPiano() {
    const notes = [293.66, 369.99, 440, 587.33, 493.88, 369.99, 329.63, 440, 587.33, 493.88, 392, 329.63];
    let step = 0;
    const play = () => {
      if (!this.ctx || !this.nodes.piano) return;
      this.pluck(notes[step % notes.length], 2.8, this.channels.piano, "sine", 0.055);
      if (step % 3 === 0) this.pluck(notes[(step + 3) % notes.length] / 2, 3.2, this.channels.piano, "triangle", 0.018);
      step++;
    };
    this.nodes.piano = { generated: true };
    play();
    this.schedulers.piano = setInterval(play, 1550);
  }

  startLofi() {
    const chords = [[220, 261.63, 329.63], [196, 246.94, 293.66], [174.61, 220, 261.63], [196, 246.94, 311.13]];
    let step = 0;
    const play = () => {
      if (!this.ctx || !this.nodes.lofi) return;
      const chord = chords[step % chords.length];
      chord.forEach((freq, index) => this.pluck(freq, 1.9, this.channels.lofi, index === 0 ? "triangle" : "sine", index === 0 ? 0.035 : 0.018));
      if (step % 2 === 0) this.pluck(chord[0] / 2, 0.65, this.channels.lofi, "sine", 0.03);
      step++;
    };
    this.nodes.lofi = { generated: true };
    play();
    this.schedulers.lofi = setInterval(play, 2100);
  }

  stop(name, immediate = false) {
    if (this.channels[name] && this.ctx) this.channels[name].gain.setTargetAtTime(0, this.ctx.currentTime, immediate ? 0.035 : 0.2);
    if (this.schedulers[name]) { clearInterval(this.schedulers[name]); delete this.schedulers[name]; }
    const node = this.nodes[name];
    if (node?.source) { try { node.source.stop(); } catch {} }
    delete this.nodes[name];
  }

  stopAll() {
    for (const name of SOUND_NAMES) {
      this.volumes[name] = 0;
      this.stop(name, true);
    }
    this.savePreferences();
    this.onChange(this.getState());
  }

  getState() {
    return { volumes: { ...this.volumes }, masterVolume: this.masterVolume, playing: Object.fromEntries(SOUND_NAMES.map(name => [name, Boolean(this.nodes[name])])) };
  }
}

/** Small synthesized sound set: no audio files to download. */
export class Audio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private wind: GainNode | null = null;
  volume = 0.7;

  /** Must be called from a user gesture. */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // A soft wind bed.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    this.wind = ctx.createGain();
    this.wind.gain.value = 0.05;
    src.connect(lp).connect(this.wind).connect(this.master);
    src.start();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  private burst(dur: number, f0: number, f1: number, gain: number, type: BiquadFilterType = 'bandpass', q = 1.2, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.noise || !this.master || gain < 0.001) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  private tone(freq: number, dur: number, gain: number, type: OscillatorType = 'sine', delay = 0, to?: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || gain < 0.001) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  play(name: string, vol = 1): void {
    switch (name) {
      case 'swing':
        this.burst(0.18, 600, 2600, 0.25 * vol, 'bandpass', 0.8);
        break;
      case 'hit':
        this.burst(0.12, 1800, 300, 0.5 * vol, 'bandpass', 1);
        this.tone(140, 0.12, 0.35 * vol, 'triangle', 0, 70);
        this.tone(1800 + Math.random() * 400, 0.08, 0.05 * vol, 'square');
        break;
      case 'shatter':
        this.burst(0.5, 5000, 800, 0.35 * vol, 'highpass', 0.7);
        for (let i = 0; i < 4; i++) this.tone(900 + Math.random() * 1200, 0.25, 0.06 * vol, 'sine', i * 0.04, 300);
        break;
      case 'hurt':
        this.tone(220, 0.25, 0.3 * vol, 'sawtooth', 0, 90);
        this.burst(0.2, 900, 200, 0.4 * vol, 'lowpass', 1);
        break;
      case 'dodge':
        this.burst(0.25, 300, 1200, 0.2 * vol, 'bandpass', 0.6);
        break;
      case 'step':
        this.burst(0.07, 500 + Math.random() * 200, 200, 0.06 * vol, 'lowpass', 0.8);
        break;
      case 'ember':
        this.tone(1320 + Math.random() * 200, 0.18, 0.08 * vol, 'sine');
        this.tone(1980, 0.12, 0.04 * vol, 'sine', 0.03);
        break;
      case 'alert':
        this.tone(160, 0.35, 0.12 * vol, 'sawtooth', 0, 320);
        break;
      case 'lunge':
        this.burst(0.2, 400, 1400, 0.15 * vol, 'bandpass', 1);
        break;
      case 'bolt':
        this.tone(700, 0.4, 0.1 * vol, 'triangle', 0, 220);
        break;
      case 'slam':
        this.tone(70, 0.6, 0.6 * vol, 'sine', 0, 35);
        this.burst(0.5, 600, 80, 0.6 * vol, 'lowpass', 0.8);
        break;
      case 'roar':
        this.tone(90, 0.7, 0.3 * vol, 'sawtooth', 0, 60);
        this.burst(0.7, 300, 120, 0.3 * vol, 'lowpass', 2);
        break;
      case 'ignite': {
        this.burst(1.6, 200, 2000, 0.5 * vol, 'lowpass', 0.7);
        const chord = [262, 330, 392, 523];
        chord.forEach((f, i) => this.tone(f, 2.2, 0.07 * vol, 'triangle', 0.2 + i * 0.12));
        break;
      }
      case 'level':
        [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.5, 0.09 * vol, 'triangle', i * 0.09));
        break;
      case 'buy':
        this.tone(880, 0.12, 0.08 * vol, 'square');
        this.tone(1320, 0.18, 0.06 * vol, 'square', 0.08);
        break;
      case 'drink':
        for (let i = 0; i < 3; i++) this.burst(0.12, 400, 900, 0.15 * vol, 'bandpass', 3, i * 0.14);
        this.tone(660, 0.5, 0.06 * vol, 'sine', 0.4, 990);
        break;
      case 'deny':
        this.tone(200, 0.15, 0.1 * vol, 'square', 0, 150);
        break;
      case 'talk':
        for (let i = 0; i < 3; i++) this.tone(300 + Math.random() * 200, 0.06, 0.04 * vol, 'triangle', i * 0.07);
        break;
    }
  }

  setGloom(g: number): void {
    if (this.wind) this.wind.gain.value = 0.03 + g * 0.05;
  }
}

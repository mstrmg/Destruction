import type { SoundKind } from '../voxel/materials';

/**
 * All sounds are synthesised with Web Audio: filtered noise bursts and simple tones.
 * No asset files. Each call is throttled so a big collapse doesn't stack hundreds of voices.
 */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private lastPlay = new Map<string, number>();
  private alarmUntil = 0;
  private alarmNode: OscillatorNode | null = null;
  private volume = 0.8;

  /** Master volume, 0–1 (the mix was balanced at 0.75 of full gain). */
  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(0.75 * v, this.ctx.currentTime, 0.05);
  }

  /** Must be called from a user gesture. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.75 * this.volume;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    const len = ctx.sampleRate * 1.5;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startWind();
  }

  private wind: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private gust = 0;
  private birdTimer = 4;

  /** Soft looping wind under everything; gusts come and go. */
  private startWind(): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.playbackRate.value = 0.5;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 380;
    f.Q.value = 0.4;
    const g = ctx.createGain();
    g.gain.value = 0.035;
    src.connect(f).connect(g).connect(this.master);
    src.start();
    this.wind = g;
    this.windFilter = f;
  }

  /** Called every frame: wind gusts and the odd bird. */
  ambience(dt: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.wind) return;
    this.gust += dt * 0.23;
    const g = 0.5 + 0.5 * Math.sin(this.gust) * Math.sin(this.gust * 0.37 + 1.3);
    this.wind.gain.setTargetAtTime(0.02 + 0.045 * g, ctx.currentTime, 0.5);
    this.windFilter!.frequency.setTargetAtTime(260 + 360 * g, ctx.currentTime, 0.5);
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = 3 + Math.random() * 9;
      this.bird();
    }
  }

  /** A short song: two to five quick chirps. */
  private bird(): void {
    const ctx = this.ctx!;
    const base = 2600 + Math.random() * 1600;
    const n = 2 + Math.floor(Math.random() * 4);
    const vol = 0.012 + Math.random() * 0.02;
    for (let k = 0; k < n; k++) {
      const t = ctx.currentTime + k * (0.09 + Math.random() * 0.06);
      const o = ctx.createOscillator();
      o.type = 'sine';
      const f0 = base * (0.9 + Math.random() * 0.25);
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f0 * (1.2 + Math.random() * 0.3), t + 0.06);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.1);
    }
  }

  private throttle(key: string, minGap: number): boolean {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    const last = this.lastPlay.get(key) ?? 0;
    if (now - last < minGap) return false;
    this.lastPlay.set(key, now);
    return true;
  }

  private burst(freq: number, q: number, dur: number, vol: number, type: BiquadFilterType = 'bandpass', delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.0, dur + 0.05);
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType = 'sine', slide = 1): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** The sledgehammer landing on a material. */
  hammer(kind: SoundKind, power: number, broke: boolean): void {
    if (!this.ctx) return;
    const v = 0.35 + power * 0.5;
    switch (kind) {
      case 'wood':
        this.tone(140 + Math.random() * 30, 0.12, v * 0.9, 'triangle', 0.6);
        this.burst(900, 1.2, 0.1, v * 0.8);
        if (broke) this.burst(2200, 0.8, 0.22, v * 0.5, 'bandpass', 0.02);
        break;
      case 'glass':
        this.burst(5200, 2, 0.35, v * 0.6, 'highpass');
        for (let i = 0; i < 4; i++) this.tone(2400 + Math.random() * 3000, 0.2 + Math.random() * 0.25, 0.08, 'sine');
        break;
      case 'stone':
        this.tone(90, 0.15, v, 'sine', 0.5);
        this.burst(600, 0.7, 0.18, v * 0.8, 'lowpass');
        break;
      case 'metal':
        this.tone(520 + Math.random() * 80, 0.5, v * 0.35, 'square', 0.98);
        this.tone(1250, 0.35, v * 0.2, 'sine');
        this.burst(3000, 3, 0.15, v * 0.4);
        break;
      default:
        this.burst(400, 0.7, 0.12, v * 0.8, 'lowpass');
    }
  }

  /** A demolition charge going off; distance in metres softens it. */
  explosion(distance: number): void {
    if (!this.ctx || !this.throttle('boom', 0.06)) return;
    const v = Math.min(1, 6 / Math.max(3, distance));
    this.tone(48, 1.4, 1.0 * v, 'sine', 0.45);
    this.burst(180, 0.5, 1.6, 1.0 * v, 'lowpass');
    this.burst(900, 0.6, 0.5, 0.7 * v, 'lowpass');
    this.burst(3000, 0.7, 0.25, 0.4 * v, 'bandpass', 0.01);
  }

  /** A big section hitting the ground: a deep thud that rolls on. */
  rumble(strength: number, distance: number): void {
    if (!this.ctx || !this.throttle('rumble', 0.25)) return;
    const v = Math.min(1, strength) * Math.min(1, 10 / Math.max(4, distance));
    this.tone(34 + Math.random() * 8, 1.6, 0.9 * v, 'sine', 0.3);
    this.burst(140, 0.6, 1.4, 0.9 * v, 'lowpass');
    this.burst(600, 0.8, 0.5, 0.35 * v, 'lowpass', 0.05);
  }

  /** Charge stuck to a surface. */
  place(): void {
    if (!this.throttle('place', 0.08)) return;
    this.burst(1500, 1.5, 0.06, 0.25);
    this.tone(880, 0.06, 0.08, 'square');
  }

  /** Detonator click and arming beep. */
  arm(): void {
    if (!this.throttle('arm', 0.2)) return;
    this.tone(1320, 0.12, 0.15, 'square');
  }

  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  /** Diesel engine hum while in a machine: level 0 stops it, 0..1 throttle/work load. */
  engine(level: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    if (level <= 0) {
      if (this.engineOsc) {
        this.engineGain!.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
        const o = this.engineOsc;
        setTimeout(() => o.stop(), 400);
        this.engineOsc = null;
      }
      return;
    }
    if (!this.engineOsc) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 260;
      const g = ctx.createGain();
      g.gain.value = 0;
      o.connect(f).connect(g).connect(this.master);
      o.start();
      this.engineOsc = o;
      this.engineGain = g;
    }
    this.engineOsc.frequency.setTargetAtTime(38 + level * 30, ctx.currentTime, 0.15);
    this.engineGain!.gain.setTargetAtTime(0.06 + level * 0.07, ctx.currentTime, 0.15);
  }

  /** Steel bucket or ball grinding into material. */
  private motorNodes: { osc: OscillatorNode; lfo: OscillatorNode; noise: AudioBufferSourceNode; gain: GainNode; kind: string } | null = null;

  /** A running hand power tool: 'jack' (pneumatic hammering), 'saw' (whine), 'torch' (hiss), or null to stop. */
  motor(kind: 'jack' | 'saw' | 'torch' | null, load = 0): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (this.motorNodes && this.motorNodes.kind !== kind) {
      const m = this.motorNodes;
      m.gain.gain.setTargetAtTime(0, now, 0.05);
      setTimeout(() => {
        m.osc.stop();
        m.lfo.stop();
        m.noise.stop();
      }, 300);
      this.motorNodes = null;
    }
    if (!kind) return;
    if (!this.motorNodes) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const osc = ctx.createOscillator();
      const oscG = ctx.createGain();
      const noise = ctx.createBufferSource();
      noise.buffer = this.noise;
      noise.loop = true;
      const nf = ctx.createBiquadFilter();
      const nG = ctx.createGain();
      // An LFO chops the sound for the jackhammer's blows (and adds a wobble otherwise).
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      const chop = ctx.createGain();
      if (kind === 'jack') {
        osc.type = 'square';
        osc.frequency.value = 70;
        oscG.gain.value = 0.25;
        nf.type = 'bandpass';
        nf.frequency.value = 900;
        nG.gain.value = 0.9;
        lfo.type = 'square';
        lfo.frequency.value = 16;
        lfoG.gain.value = 0.5;
        chop.gain.value = 0.5;
      } else if (kind === 'saw') {
        osc.type = 'sawtooth';
        osc.frequency.value = 210;
        oscG.gain.value = 0.35;
        nf.type = 'highpass';
        nf.frequency.value = 2500;
        nG.gain.value = 0.35;
        lfo.type = 'sine';
        lfo.frequency.value = 7;
        lfoG.gain.value = 0.08;
        chop.gain.value = 0.92;
      } else {
        osc.type = 'sine';
        osc.frequency.value = 55;
        oscG.gain.value = 0.15;
        nf.type = 'bandpass';
        nf.frequency.value = 1700;
        nf.Q.value = 0.6;
        nG.gain.value = 1.1;
        lfo.type = 'sine';
        lfo.frequency.value = 11;
        lfoG.gain.value = 0.12;
        chop.gain.value = 0.88;
      }
      lfo.connect(lfoG).connect(chop.gain);
      osc.connect(oscG).connect(chop);
      noise.connect(nf).connect(nG).connect(chop);
      chop.connect(gain).connect(this.master);
      osc.start();
      lfo.start();
      noise.start();
      this.motorNodes = { osc, lfo, noise, gain, kind };
    }
    const m = this.motorNodes;
    const base = kind === 'jack' ? 0.16 : kind === 'saw' ? 0.09 : 0.07;
    m.gain.gain.setTargetAtTime(base * (1 + load * 0.6), now, 0.04);
    if (kind === 'saw') m.osc.frequency.setTargetAtTime(210 - load * 60, now, 0.08);
  }

  grind(kind: SoundKind, v: number): void {
    if (!this.ctx || !this.throttle('grind', 0.09)) return;
    if (kind === 'metal') this.tone(300 + Math.random() * 200, 0.15, 0.12 * v, 'square', 0.8);
    this.burst(kind === 'wood' ? 900 : 450, 0.8, 0.14, 0.4 * v, 'lowpass');
  }

  swing(): void {
    if (!this.throttle('swing', 0.1)) return;
    this.burst(700, 0.6, 0.22, 0.12, 'bandpass');
  }

  miss(): void {
    if (!this.throttle('miss', 0.1)) return;
    this.burst(300, 0.5, 0.15, 0.06, 'lowpass');
  }

  /** Something heavy landing. Volume scales with impulse. */
  impact(kind: SoundKind, impulse: number): void {
    if (!this.ctx) return;
    const v = Math.min(1, impulse / 900);
    if (v < 0.04 || !this.throttle('impact-' + kind, 0.05)) return;
    if (kind === 'glass') {
      this.burst(5000, 1.5, 0.4, 0.3 * v + 0.1, 'highpass');
      return;
    }
    if (kind === 'metal') {
      this.tone(220 + Math.random() * 60, 0.6, 0.25 * v + 0.05, 'square', 0.9);
      this.burst(1800, 1.5, 0.25, 0.4 * v);
      return;
    }
    this.tone(60 + Math.random() * 25, 0.3, 0.6 * v, 'sine', 0.5);
    this.burst(350, 0.6, 0.35 + v * 0.3, 0.7 * v, 'lowpass');
    this.burst(1400, 0.8, 0.12, 0.25 * v);
  }

  /** Splintering crack when a member fails under load. */
  creak(): void {
    if (!this.throttle('creak', 0.12)) return;
    this.tone(70 + Math.random() * 40, 0.35, 0.2, 'sawtooth', 1.8);
    this.burst(2600, 0.6, 0.18, 0.35);
  }

  /** A car alarm that whoops for a few seconds after the car takes damage. */
  carAlarm(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const already = now < this.alarmUntil;
    this.alarmUntil = now + 6;
    if (already) return;
    const o = ctx.createOscillator();
    o.type = 'square';
    const g = ctx.createGain();
    g.gain.value = 0.0;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2400;
    o.connect(f).connect(g).connect(this.master);
    // Two-tone wail
    for (let t = 0; t < 6; t += 0.5) {
      o.frequency.setValueAtTime(t % 1 < 0.5 ? 880 : 660, now + t);
    }
    g.gain.setValueAtTime(0.07, now);
    g.gain.setValueAtTime(0.07, now + 5.6);
    g.gain.linearRampToValueAtTime(0, now + 6);
    o.start(now);
    o.stop(now + 6.05);
    this.alarmNode = o;
    o.onended = () => {
      if (this.alarmNode === o) this.alarmNode = null;
    };
  }

  cash(): void {
    if (!this.ctx) return;
    this.tone(880, 0.12, 0.15, 'triangle');
    setTimeout(() => this.tone(1320, 0.25, 0.15, 'triangle'), 90);
  }
}

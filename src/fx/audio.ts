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

  /** Must be called from a user gesture. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.6;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    const len = ctx.sampleRate * 1.5;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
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

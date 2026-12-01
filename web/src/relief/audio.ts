/*
 * Звук NAMYS RELIEF синтезируется Web Audio API на лету: никаких внешних файлов и запросов.
 * Каждый предмет имеет свой «голос»; режим Relax — мягкий генеративный фон в пентатонике.
 */
export type Sfx = 'boing' | 'pop' | 'squeak' | 'thud' | 'whoosh' | 'giggle' | 'chime' | 'sparkle' | 'bubble';

export class ReliefAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private music: { stop: () => void } | null = null;
  enabled = true;
  private last: Record<string, number> = {};

  private ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  setEnabled(v: boolean) {
    this.enabled = v;
    if (!v) this.stopMusic();
    if (this.master) this.master.gain.value = v ? 0.5 : 0;
  }

  play(kind: Sfx, intensity = 1) {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - (this.last[kind] ?? 0) < 45) return; // не «трещим» при множестве столкновений
    this.last[kind] = now;
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.connect(this.master);
    const v = Math.min(1, 0.25 + intensity * 0.5);
    const tone = (type: OscillatorType, f0: number, f1: number, dur: number, gain = v) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(gain, t + 0.01);
      og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + dur + 0.02);
    };
    const noise = (dur: number, freq: number, gain = v) => {
      const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
      const s = ctx.createBufferSource();
      s.buffer = buf;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = freq;
      const ng = ctx.createGain();
      ng.gain.value = gain;
      s.connect(f).connect(ng).connect(g);
      s.start(t);
    };
    switch (kind) {
      case 'boing': tone('sine', 180, 520, 0.28); tone('triangle', 90, 260, 0.3, v * 0.4); break;
      case 'pop': tone('sine', 900, 200, 0.08); noise(0.05, 2500, v * 0.4); break;
      case 'squeak': tone('square', 1200, 1700, 0.12, v * 0.25); tone('sine', 1500, 900, 0.15, v * 0.3); break;
      case 'thud': tone('sine', 140, 50, 0.18); noise(0.08, 300, v * 0.6); break;
      case 'whoosh': noise(0.35, 900, v * 0.5); break;
      case 'giggle': for (let i = 0; i < 4; i++) { const o = ctx.createOscillator(); const og = ctx.createGain(); o.type = 'triangle'; const st = t + i * 0.09; o.frequency.setValueAtTime(700 + i * 60, st); o.frequency.exponentialRampToValueAtTime(500, st + 0.07); og.gain.setValueAtTime(0.0001, st); og.gain.exponentialRampToValueAtTime(v * 0.25, st + 0.01); og.gain.exponentialRampToValueAtTime(0.0001, st + 0.08); o.connect(og).connect(g); o.start(st); o.stop(st + 0.1); } break;
      case 'chime': [880, 1320, 1760].forEach((f, i) => tone('sine', f, f, 0.9 - i * 0.2, v * 0.2)); break;
      case 'sparkle': for (let i = 0; i < 5; i++) tone('sine', 1500 + Math.random() * 1500, 2500, 0.15, v * 0.12); break;
      case 'bubble': tone('sine', 300, 900, 0.12, v * 0.4); break;
    }
  }

  /** Режим Relax: мягкие аккорды в пентатонике с медленной огибающей */
  startMusic() {
    if (!this.enabled || this.music) return;
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const bus = ctx.createGain();
    bus.gain.value = 0.18;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    bus.connect(lp).connect(this.master);
    const scale = [220, 247.5, 277.2, 330, 370, 440, 495, 554.4];
    let stopped = false;
    const playChord = () => {
      if (stopped) return;
      const t = ctx.currentTime;
      const root = Math.floor(Math.random() * 4);
      for (const k of [0, 2, 4]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = scale[(root + k) % scale.length] / 2;
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.0001, t);
        og.gain.exponentialRampToValueAtTime(0.25, t + 2.5);
        og.gain.exponentialRampToValueAtTime(0.0001, t + 7);
        o.connect(og).connect(bus);
        o.start(t);
        o.stop(t + 7.2);
      }
      const bell = ctx.createOscillator();
      const bg = ctx.createGain();
      bell.frequency.value = scale[Math.floor(Math.random() * scale.length)] * 2;
      bg.gain.setValueAtTime(0.0001, t + 1.5);
      bg.gain.exponentialRampToValueAtTime(0.08, t + 1.55);
      bg.gain.exponentialRampToValueAtTime(0.0001, t + 4);
      bell.connect(bg).connect(bus);
      bell.start(t + 1.5);
      bell.stop(t + 4.1);
    };
    playChord();
    const id = window.setInterval(playChord, 5000);
    this.music = { stop: () => { stopped = true; clearInterval(id); bus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.5); } };
  }

  stopMusic() {
    this.music?.stop();
    this.music = null;
  }

  dispose() {
    this.stopMusic();
    void this.ctx?.close();
    this.ctx = null;
  }
}

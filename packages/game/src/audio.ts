// 声音：全部现合成（WebAudio），没有素材也能跑；assets/audio/ 下有生成的音效时，同名的那一条改放生成的。
// 战场上同一种声音挨得太近会糊成一片，所以每种声音有个最短间隔。
export type Cue =
  | 'click' | 'error' | 'place' | 'upgrade' | 'merge' | 'rotate' | 'chain' | 'ascend' | 'redraw' | 'expand' | 'coins' | 'sell' | 'move' | 'loot' | 'demolish'
  | 'ritual' | 'muster' | 'horn' | 'hit' | 'heavy' | 'death' | 'beam' | 'bolt' | 'zap' | 'burst' | 'revive' | 'block' | 'turn' | 'ready'
  | 'win' | 'lose' | 'victory' | 'defeat';
export type MiracleKey = 'egypt' | 'aztec' | 'qin' | 'greece';

export interface Sound {
  unlock(): void;
  cue(name: Cue): void;
  /** 战前连锁的一拍：第几波就升到第几个音（五声音阶，音高是算出来的，准） */
  note(step: number): void;
  /** 出手声。look：0 箭 1 日炎箭 2 雷箭 3 锯刃箭 4 火球 5 吐息 6 弩矢；tower = 从本岛射来的 */
  shot(look: number, tower: boolean): void;
  miracle(empire: MiracleKey): void;
  /** 背景：0 = 建造（海风），1 = 开战（鼓） */
  ambience(mode: number): void;
  toggleMute(): boolean;
}

export class NullSound implements Sound {
  unlock(): void {}
  cue(): void {}
  note(): void {}
  shot(): void {}
  miracle(): void {}
  ambience(): void {}
  toggleMute(): boolean {
    return true;
  }
}

export type SampleManifest = Record<string, string[]>;

interface Clip {
  buf: AudioBuffer;
  /** 前面空着的那一截（秒）：放的时候跳过 */
  offset: number;
  /** 把峰值拉到差不多一样响 */
  gain: number;
}
/** 生成的音效前面常空着一小截、响度也不齐：量一下峰值和从哪开始出声 */
function prep(buf: AudioBuffer): Clip {
  const d = buf.getChannelData(0);
  let peak = 1e-6;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]!));
  let first = 0;
  while (first < d.length && Math.abs(d[first]!) < peak * 0.05) first++;
  return { buf, offset: Math.max(0, first / buf.sampleRate - 0.004), gain: Math.min(4, 0.6 / peak) };
}

/** 把一段环境声做成首尾接得上的：末尾 1.5 秒叠进开头（等功率交叉），循环时听不出接缝 */
function seamless(ac: AudioContext, buf: AudioBuffer): AudioBuffer {
  const fade = Math.min(Math.floor(buf.sampleRate * 1.5), Math.floor(buf.length / 4));
  const n = buf.length - fade;
  const out = ac.createBuffer(buf.numberOfChannels, n, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c), dst = out.getChannelData(c);
    for (let i = 0; i < n; i++) dst[i] = src[i]!;
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      dst[i] = src[i]! * Math.sin((t * Math.PI) / 2) + src[n + i]! * Math.cos((t * Math.PI) / 2);
    }
  }
  return out;
}

export class SynthSound implements Sound {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;
  private readonly last = new Map<string, number>();
  private readonly samples = new Map<string, Clip[]>();
  private pending: { manifest: SampleManifest; urlOf: (file: string) => string | null } | null = null;
  private amb: { mode: number; stop: () => void } | null = null;
  private wantMode = -1;
  /** 调试：一共放过几次生成的音效、读进来了哪些 */
  samplesPlayed = 0;
  get loaded(): string[] {
    return [...this.samples.keys()];
  }

  unlock(): void {
    if (this.ac === null) {
      try {
        this.ac = new AudioContext();
        this.master = this.ac.createGain();
        this.master.gain.value = this.muted ? 0 : 0.7;
        const comp = this.ac.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.ratio.value = 5;
        this.master.connect(comp);
        comp.connect(this.ac.destination);
        if (this.pending !== null) void this.load(this.pending.manifest, this.pending.urlOf);
        if (this.wantMode >= 0) this.ambience(this.wantMode);
      } catch {
        this.ac = null;
      }
    } else if (this.ac.state === 'suspended') void this.ac.resume();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master !== null) this.master.gain.value = this.muted ? 0 : 0.7;
    return this.muted;
  }

  useSamples(manifest: SampleManifest, urlOf: (file: string) => string | null): void {
    this.pending = { manifest, urlOf };
    if (this.ac !== null) void this.load(manifest, urlOf);
  }

  private async load(manifest: SampleManifest, urlOf: (file: string) => string | null): Promise<void> {
    const ac = this.ac;
    if (ac === null) return;
    this.pending = null;
    for (const [name, files] of Object.entries(manifest)) {
      const list: Clip[] = [];
      for (const f of files) {
        const url = urlOf(f);
        if (url === null) continue;
        try {
          const buf = await ac.decodeAudioData(await (await fetch(url)).arrayBuffer());
          list.push(prep(name.startsWith('amb_') ? seamless(ac, buf) : buf));
        } catch {
          // 读不了就当没有这一条：照旧现合成
        }
      }
      if (list.length > 0) this.samples.set(name, list);
    }
    if (this.amb !== null) {
      const m = this.amb.mode;
      this.amb.stop();
      this.amb = null;
      this.ambience(m);
    }
  }

  /** 放一条生成的音效；没有就返回 false（调用方现合成） */
  private sample(name: string, gain: number, rate = 1): boolean {
    const ac = this.ac, list = this.samples.get(name);
    if (ac === null || this.master === null || list === undefined) return false;
    const clip = list[Math.floor(Math.random() * list.length)]!;
    const src = ac.createBufferSource();
    src.buffer = clip.buf;
    src.playbackRate.value = rate;
    const g = ac.createGain();
    g.gain.value = gain * clip.gain;
    src.connect(g);
    g.connect(this.master);
    src.start(ac.currentTime, clip.offset);
    this.samplesPlayed++;
    return true;
  }

  private gate(key: string, gap: number): boolean {
    const ac = this.ac;
    if (ac === null) return false;
    const t = ac.currentTime;
    if (t - (this.last.get(key) ?? -9) < gap) return false;
    this.last.set(key, t);
    return true;
  }

  private tone(f0: number, f1: number, dur: number, type: OscillatorType, gain: number, delay = 0): void {
    const ac = this.ac;
    if (ac === null || this.master === null) return;
    const t = ac.currentTime + delay + 0.005;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private noise(dur: number, gain: number, hp: number, lp: number, delay = 0): void {
    const ac = this.ac;
    if (ac === null || this.master === null) return;
    const t = ac.currentTime + delay + 0.005;
    const len = Math.max(1, Math.floor(ac.sampleRate * dur));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.4));
    const src = ac.createBufferSource();
    src.buffer = buf;
    const a = ac.createBiquadFilter();
    a.type = 'highpass';
    a.frequency.value = hp;
    const b = ac.createBiquadFilter();
    b.type = 'lowpass';
    b.frequency.value = lp;
    const g = ac.createGain();
    g.gain.value = gain;
    src.connect(a);
    a.connect(b);
    b.connect(g);
    g.connect(this.master);
    src.start(t);
  }

  private chord(notes: number[], dur: number, type: OscillatorType, gain: number, step = 0.06): void {
    notes.forEach((f, i) => this.tone(f, f * 1.004, dur, type, gain, i * step));
  }

  cue(name: Cue): void {
    if (this.ac === null) return;
    const gap = name === 'hit' ? 0.07 : name === 'death' ? 0.09 : name === 'heavy' || name === 'zap' || name === 'burst' || name === 'block' ? 0.12 : name === 'bolt' || name === 'beam' ? 0.1 : 0.03;
    if (!this.gate(name, gap)) return;
    // 生成的音效：同名的直接放
    const sampled = name !== 'hit' && name !== 'death' && name !== 'click' && name !== 'error';
    if (sampled && this.sample(name, name === 'horn' || name === 'victory' || name === 'defeat' || name === 'ascend' ? 0.8 : 0.6)) return;
    switch (name) {
      case 'click': this.tone(620, 480, 0.05, 'sine', 0.07); break;
      case 'error': this.tone(170, 110, 0.14, 'sawtooth', 0.07); break;
      case 'place': this.tone(160, 70, 0.14, 'triangle', 0.26); this.noise(0.08, 0.14, 160, 1300); this.tone(330, 420, 0.12, 'sine', 0.09, 0.04); break;
      case 'upgrade': this.tone(160, 80, 0.12, 'triangle', 0.2); this.chord([440, 660, 880], 0.2, 'triangle', 0.12, 0.05); break;
      case 'merge': this.tone(140, 70, 0.16, 'triangle', 0.22); this.chord([392, 587.3, 784, 1174.7], 0.3, 'triangle', 0.12, 0.05); break;
      case 'rotate': this.noise(0.07, 0.1, 500, 3000); this.tone(300, 360, 0.07, 'triangle', 0.08, 0.02); break;
      case 'chain': this.chord([523.3, 659.3, 784, 1046.5], 0.4, 'triangle', 0.14, 0.055); break;
      case 'ascend': this.chord([261.6, 329.6, 392, 523.3, 659.3, 784, 1046.5], 0.9, 'sawtooth', 0.07, 0.08); this.noise(0.8, 0.08, 400, 5000, 0.1); break;
      case 'redraw': this.noise(0.16, 0.12, 900, 5000); this.noise(0.12, 0.1, 900, 5000, 0.09); break;
      case 'expand': this.noise(0.5, 0.16, 80, 700); this.chord([196, 247, 294], 0.45, 'triangle', 0.1, 0.08); break;
      case 'coins': case 'loot': for (let i = 0; i < 5; i++) this.tone(1300 + i * 130, 1650 + i * 120, 0.15, 'sine', 0.09, i * 0.055); break;
      case 'sell': this.tone(1300, 1700, 0.12, 'sine', 0.09); break;
      case 'demolish': this.tone(150, 45, 0.26, 'triangle', 0.24); this.noise(0.32, 0.16, 90, 1400); this.noise(0.18, 0.08, 600, 3000, 0.1); this.tone(1300, 1700, 0.12, 'sine', 0.07, 0.22); break;
      case 'move': this.noise(0.18, 0.12, 300, 2200); this.tone(240, 180, 0.12, 'triangle', 0.1, 0.06); break;
      case 'ritual': this.tone(98, 98, 0.9, 'sine', 0.2); this.noise(0.5, 0.06, 2000, 7000); break;
      case 'muster': for (let i = 0; i < 4; i++) { this.tone(92, 58, 0.16, 'triangle', 0.2, i * 0.2); this.noise(0.07, 0.1, 90, 700, i * 0.2); } break;
      case 'horn': this.tone(110, 146.8, 0.6, 'sawtooth', 0.14); this.tone(164.8, 220, 0.7, 'triangle', 0.16, 0.05); this.noise(0.3, 0.1, 90, 600); break;
      case 'hit': this.noise(0.05, 0.05, 500, 2600); break;
      case 'heavy': this.tone(120, 40, 0.2, 'triangle', 0.18); this.noise(0.16, 0.14, 80, 1000); break;
      case 'death': this.noise(0.09, 0.05, 200, 1200); break;
      case 'beam': this.tone(1400, 520, 0.32, 'sawtooth', 0.07); this.tone(700, 260, 0.36, 'sine', 0.1); break;
      case 'bolt': this.noise(0.22, 0.2, 300, 6000); this.tone(90, 38, 0.3, 'triangle', 0.2, 0.02); break;
      case 'zap': this.noise(0.07, 0.09, 2500, 9000); this.tone(1800, 900, 0.06, 'square', 0.03); break;
      case 'burst': this.noise(0.14, 0.12, 150, 1400); this.tone(180, 60, 0.14, 'sawtooth', 0.08); break;
      case 'revive': this.chord([392, 523.3, 659.3], 0.3, 'sine', 0.08, 0.05); break;
      case 'block': this.tone(900, 700, 0.06, 'square', 0.04); this.noise(0.05, 0.08, 1500, 6000); break;
      case 'turn': this.tone(196, 196, 0.5, 'triangle', 0.14); this.tone(392, 392, 0.4, 'sine', 0.08, 0.02); this.noise(0.2, 0.06, 300, 1500); break;
      case 'ready': this.chord([659.3, 880], 0.18, 'sine', 0.1, 0.07); break;
      case 'win': this.chord([392, 493.9, 587.3, 784], 0.45, 'triangle', 0.15, 0.09); break;
      case 'lose': this.tone(196, 98, 0.6, 'sawtooth', 0.15); this.tone(146.8, 73.4, 0.7, 'triangle', 0.14, 0.12); break;
      case 'victory': this.chord([261.6, 329.6, 392, 523.3, 659.3, 784, 1046.5], 0.9, 'triangle', 0.13, 0.11); break;
      case 'defeat': this.chord([220, 185, 146.8, 110], 1.0, 'sawtooth', 0.11, 0.2); break;
    }
  }

  note(step: number): void {
    if (this.ac === null) return;
    // 五声音阶一路往上：C D E G A，每五拍高一个八度
    const scale = [0, 2, 4, 7, 9];
    const semis = scale[step % 5]! + 12 * Math.floor(step / 5);
    const f = 261.63 * Math.pow(2, Math.min(36, semis) / 12);
    this.tone(f, f, 0.34, 'triangle', 0.16);
    this.tone(f * 2, f * 2, 0.2, 'sine', 0.06, 0.01);
    this.noise(0.05, 0.05, 2500, 8000);
  }

  shot(look: number, tower: boolean): void {
    if (this.ac === null) return;
    const fire = look === 4 || look === 5;
    const name = tower ? 'volley' : fire ? 'fire' : 'arrow';
    // 生成的出手声比合成的长：间隔拉开一点，别糊成一片
    if (!this.gate(name, tower ? 0.16 : this.samples.has(name) ? 0.13 : 0.085)) return;
    if (this.sample(name, tower ? 0.36 : 0.24, 0.9 + Math.random() * 0.2)) return;
    const g = tower ? 1.4 : 1;
    if (fire) { this.tone(160, 60, 0.2, 'sawtooth', 0.08); this.noise(0.18, 0.1, 100, 1400); }
    else { this.tone(look === 2 ? 900 : 540, 260, 0.07, 'triangle', 0.05 * g); this.noise(0.05, 0.03 * g, 1500, 6000); }
  }

  miracle(empire: MiracleKey): void {
    if (this.ac === null || !this.gate('miracle', 0.2)) return;
    if (this.sample(`miracle_${empire}`, 0.9)) return;
    if (empire === 'greece') {
      this.noise(0.5, 0.26, 200, 7000);
      this.tone(100, 34, 0.9, 'sawtooth', 0.22);
    } else if (empire === 'egypt') {
      this.tone(880, 160, 0.95, 'sine', 0.18);
      this.tone(92, 34, 1.2, 'sawtooth', 0.2);
      this.noise(0.9, 0.18, 120, 3200);
    } else if (empire === 'aztec') {
      for (let i = 0; i < 4; i++) this.tone(110, 55, 0.3, 'triangle', 0.22, i * 0.16);
      this.tone(220, 110, 1.0, 'sawtooth', 0.1);
    } else {
      this.tone(146.8, 196, 0.5, 'sawtooth', 0.16);
      for (let i = 0; i < 6; i++) this.noise(0.06, 0.1, 1500, 7000, 0.2 + i * 0.05);
    }
  }

  ambience(mode: number): void {
    this.wantMode = mode;
    const ac = this.ac;
    if (ac === null || this.master === null) return;
    if (this.amb !== null && this.amb.mode === mode) return;
    this.amb?.stop();
    this.amb = null;
    const out = ac.createGain();
    out.gain.value = 0;
    out.gain.linearRampToValueAtTime(1, ac.currentTime + 1.2);
    out.connect(this.master);
    const nodes: AudioScheduledSourceNode[] = [];
    const list = this.samples.get(mode === 0 ? 'amb_build' : 'amb_battle');
    if (list !== undefined) {
      const src = ac.createBufferSource();
      src.buffer = list[0]!.buf;
      src.loop = true;
      const g = ac.createGain();
      g.gain.value = (mode === 0 ? 0.22 : 0.26) * list[0]!.gain;
      src.connect(g);
      g.connect(out);
      src.start();
      nodes.push(src);
      this.samplesPlayed++;
    } else {
      // 海风：一段循环的带通噪声，响度慢慢起伏；开战时低一点、闷一点
      const len = ac.sampleRate * 4;
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const d = buf.getChannelData(0);
      let v = 0;
      for (let i = 0; i < len; i++) {
        v = v * 0.98 + (Math.random() * 2 - 1) * 0.02;
        d[i] = v * 8 * (0.6 + 0.4 * Math.sin((i / len) * Math.PI * 2));
      }
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const f = ac.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = mode === 0 ? 520 : 240;
      f.Q.value = 0.6;
      const g = ac.createGain();
      g.gain.value = mode === 0 ? 0.1 : 0.14;
      src.connect(f);
      f.connect(g);
      g.connect(out);
      src.start();
      nodes.push(src);
    }
    this.amb = {
      mode,
      stop: () => {
        out.gain.cancelScheduledValues(ac.currentTime);
        out.gain.setValueAtTime(out.gain.value, ac.currentTime);
        out.gain.linearRampToValueAtTime(0, ac.currentTime + 0.6);
        for (const n of nodes) n.stop(ac.currentTime + 0.7);
      },
    };
  }
}

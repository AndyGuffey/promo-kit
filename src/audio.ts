/**
 * The soundtrack, synthesised from scratch (no samples, so nothing to license):
 * a soft 96 BPM groove in A minor, and sound effects in the same key, placed
 * on cues the recorder logs (taps, a screenshot, a task finishing…). Effects
 * share the music's reverb, so they sit in the same room.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const SR = 48_000;
const BPM = 96;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;

export type CueName = "tap" | "shutter" | "whoosh" | "chime" | "clash" | "logo" | "rise";
export interface Cue {
  name: CueName;
  /** Seconds from the start of the video. */
  t: number;
}

// ------------------------------------------------------------------ basics

let seed = 12345;
const noise = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 31 - 1;
};
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);
const TAU = Math.PI * 2;

class Bus {
  readonly L: Float32Array;
  readonly R: Float32Array;
  constructor(readonly length: number) {
    this.L = new Float32Array(length);
    this.R = new Float32Array(length);
  }
  /** Adds a mono sound at `t` seconds, panned -1 (left) to 1 (right). */
  add(sound: Float32Array, t: number, gain = 1, pan = 0) {
    const start = Math.round(t * SR);
    const l = gain * Math.cos(((pan + 1) * Math.PI) / 4);
    const r = gain * Math.sin(((pan + 1) * Math.PI) / 4);
    for (let i = 0; i < sound.length; i++) {
      const j = start + i;
      if (j < 0 || j >= this.length) continue;
      this.L[j] += sound[i] * l;
      this.R[j] += sound[i] * r;
    }
  }
}

function render(seconds: number, fn: (t: number, i: number) => number) {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / SR, i);
  return out;
}

/** One-pole low-pass, in place; `cutoff` may change over time. */
function lowpass(x: Float32Array, cutoff: number | ((t: number) => number)) {
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    const fc = typeof cutoff === "number" ? cutoff : cutoff(i / SR);
    const a = 1 - Math.exp((-TAU * fc) / SR);
    y += a * (x[i] - y);
    x[i] = y;
  }
  return x;
}

function highpass(x: Float32Array, cutoff: number) {
  const low = lowpass(Float32Array.from(x), cutoff);
  for (let i = 0; i < x.length; i++) x[i] -= low[i];
  return x;
}

const env = (t: number, attack: number, decay: number) =>
  t < attack ? t / attack : Math.exp(-(t - attack) / decay);

// ------------------------------------------------------------------ instruments

const pluck = (freq: number, len = 0.9, decay = 0.22) =>
  render(len, (t) => env(t, 0.004, decay) * (Math.sin(TAU * freq * t) + 0.25 * Math.sin(TAU * 2 * freq * t) + 0.08 * Math.sin(TAU * 3 * freq * t)));

function pad(notes: number[], len: number) {
  const x = render(len, (t) => {
    const e = Math.min(1, t / 0.7) * Math.min(1, (len - t) / 0.6);
    let s = 0;
    for (const n of notes) {
      const f = midi(n);
      for (const detune of [-0.004, 0.004]) {
        const ff = f * (1 + detune);
        for (let h = 1; h <= 4; h++) s += Math.sin(TAU * ff * h * t + h) / h;
      }
    }
    return (e * s) / (notes.length * 4);
  });
  return lowpass(x, 1400);
}

const bass = (n: number, len: number) =>
  render(len, (t) => env(t, 0.01, 0.35) * Math.min(1, (len - t) / 0.03) * (Math.sin(TAU * midi(n) * t) + 0.15 * Math.sin(TAU * 2 * midi(n) * t)));

const kick = () =>
  render(0.4, (t) => {
    const phase = TAU * (45 * t + ((110 - 45) * 0.03) * (1 - Math.exp(-t / 0.03)));
    return env(t, 0.002, 0.12) * Math.sin(phase);
  });

const hat = () => highpass(render(0.08, (t) => env(t, 0.001, 0.018) * noise()), 6000);

const clap = () =>
  lowpass(
    highpass(
      render(0.25, (t) => {
        const bursts = [0, 0.011, 0.022].reduce((s, o) => s + (t >= o ? env(t - o, 0.001, 0.008) : 0), 0);
        return (bursts * 0.6 + env(t, 0.003, 0.07) * 0.5) * noise();
      }),
      900,
    ),
    5000,
  );

// ------------------------------------------------------------------ effects

const SFX: Record<CueName, () => Float32Array> = {
  // A soft, woody tick: a quick downward blip.
  tap: () =>
    render(0.06, (t) => env(t, 0.001, 0.012) * Math.sin(TAU * (1500 * t - 3000 * t * t))) ,
  // Two filtered clicks, like a phone's camera.
  shutter: () =>
    lowpass(
      render(0.16, (t) => (t < 0.03 ? env(t, 0.001, 0.008) : t > 0.07 ? env(t - 0.07, 0.001, 0.014) : 0) * noise()),
      4500,
    ),
  // Air moving past: noise through a sweeping filter.
  whoosh: () =>
    lowpass(
      render(0.8, (t) => Math.sin((Math.PI * t) / 0.8) ** 2 * noise()),
      (t) => 300 + 3200 * Math.sin((Math.PI * t) / 0.8),
    ),
  // Done: A5 then E6, the key's root and fifth.
  chime: () => {
    const a = pluck(midi(81), 1.2, 0.35);
    const b = pluck(midi(88), 1.2, 0.4);
    const out = new Float32Array(a.length + 5000);
    out.set(a);
    for (let i = 0; i < b.length; i++) out[i + 5000] += b[i] * 0.8;
    return out;
  },
  // Refused: a soft falling minor third.
  clash: () => {
    const a = pluck(midi(64), 0.9, 0.25);
    const b = pluck(midi(60), 1.1, 0.35);
    const out = new Float32Array(a.length + 8000);
    out.set(a);
    for (let i = 0; i < b.length; i++) out[i + 8000] += b[i];
    return lowpass(out, 2500);
  },
  // The title: an A minor chord, struck softly.
  logo: () => {
    const out = new Float32Array(SR * 2);
    [69, 72, 76, 81].forEach((n, k) => {
      const p = pluck(midi(n), 1.9, 0.7);
      for (let i = 0; i < p.length && i + k * 1200 < out.length; i++) out[i + k * 1200] += p[i] * 0.5;
    });
    return out;
  },
  // Into the end card: noise rising under a filter.
  rise: () => lowpass(render(1.6, (t) => (t / 1.6) ** 2 * noise() * 0.7), (t) => 200 + 5000 * (t / 1.6) ** 2),
};

const SFX_LEVEL: Record<CueName, number> = {
  tap: 0.22,
  shutter: 0.5,
  whoosh: 0.35,
  chime: 0.32,
  clash: 0.35,
  logo: 0.45,
  rise: 0.25,
};

// ------------------------------------------------------------------ reverb

/** A small Schroeder reverb: four combs into two all-passes. */
function reverb(x: Float32Array, size = 1) {
  const out = new Float32Array(x.length);
  for (const [ms, g] of [[29.7, 0.8], [37.1, 0.79], [41.1, 0.78], [43.7, 0.77]] as const) {
    const d = Math.round((ms * size * SR) / 1000);
    const buf = new Float32Array(d);
    let lp = 0;
    for (let i = 0, k = 0; i < x.length; i++, k = (k + 1) % d) {
      const y = buf[k];
      lp += 0.4 * (y - lp); // damping
      buf[k] = x[i] + lp * g;
      out[i] += y / 4;
    }
  }
  for (const ms of [5, 1.7]) {
    const d = Math.round((ms * SR) / 1000);
    const buf = new Float32Array(d);
    for (let i = 0, k = 0; i < out.length; i++, k = (k + 1) % d) {
      const y = buf[k];
      const v = out[i] + 0.5 * y;
      buf[k] = v;
      out[i] = y - 0.5 * v;
    }
  }
  return out;
}

// ------------------------------------------------------------------ the track

/** Am, F, C, G: one chord a bar. Notes are MIDI numbers. */
const CHORDS = [
  { root: 45, pad: [57, 60, 64, 67], arp: [69, 72, 76, 79, 76, 72, 69, 72] },
  { root: 41, pad: [57, 60, 65, 69], arp: [65, 69, 72, 76, 72, 69, 65, 69] },
  { root: 48, pad: [55, 60, 64, 67], arp: [67, 72, 76, 79, 76, 72, 67, 72] },
  { root: 43, pad: [55, 59, 62, 67], arp: [67, 71, 74, 79, 74, 71, 67, 74] },
];

export function soundtrack(duration: number, cues: Cue[]): Int16Array {
  const n = Math.round(duration * SR);
  const dry = new Bus(n);
  const send = new Bus(n); // what goes to the reverb
  const kickSound = kick();
  const hatSound = hat();
  const clapSound = clap();
  // Sections: the groove comes in after the title and drops out for the end.
  const groovy = (t: number) => t > BAR * 2 && t < duration - BAR * 2;
  const full = (t: number) => t > BAR * 4 && t < duration - BAR * 3;

  for (let bar = 0; bar * BAR < duration; bar++) {
    const t0 = bar * BAR;
    const chord = CHORDS[bar % CHORDS.length];
    const p = pad(chord.pad, BAR + 0.5);
    dry.add(p, t0, 0.16);
    send.add(p, t0, 0.1);
    chord.arp.forEach((note, i) => {
      const t = t0 + (i * BEAT) / 2;
      const s = pluck(midi(note), 0.6, 0.12);
      const pan = i % 2 ? 0.35 : -0.35;
      dry.add(s, t, 0.07, pan);
      send.add(s, t, 0.08, pan);
    });
    for (let beat = 0; beat < 4; beat++) {
      const t = t0 + beat * BEAT;
      if (groovy(t)) {
        if (beat === 0 || beat === 2) dry.add(kickSound, t, 0.5);
        dry.add(bass(chord.root, BEAT * 0.9), t, 0.24);
        dry.add(hatSound, t + BEAT / 2, 0.12, 0.25);
      }
      if (full(t)) {
        if (beat === 1 || beat === 3) {
          dry.add(clapSound, t, 0.16, -0.1);
          send.add(clapSound, t, 0.08);
        }
        dry.add(hatSound, t + BEAT / 4 * 3, 0.05, -0.25);
      }
    }
  }

  for (const cue of cues) {
    const sound = SFX[cue.name]();
    const level = SFX_LEVEL[cue.name];
    const pan = cue.name === "tap" ? 0.15 : 0;
    dry.add(sound, cue.t, level, pan);
    send.add(sound, cue.t, level * 0.6, pan);
  }

  const wetL = reverb(send.L, 1);
  const wetR = reverb(send.R, 1.07);
  const fadeOut = 3;
  const out = new Int16Array(n * 2);
  let peak = 0;
  const mix = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const fade = Math.min(1, t / 0.4, (duration - t) / fadeOut);
    mix[2 * i] = (dry.L[i] + wetL[i] * 0.9) * fade;
    mix[2 * i + 1] = (dry.R[i] + wetR[i] * 0.9) * fade;
    peak = Math.max(peak, Math.abs(mix[2 * i]), Math.abs(mix[2 * i + 1]));
  }
  // Soft-clip gently, then leave loudness to ffmpeg's loudnorm.
  const gain = 0.8 / Math.max(peak, 1e-6);
  for (let i = 0; i < mix.length; i++) out[i] = Math.round(Math.tanh(mix[i] * gain) * 32767 * 0.9);
  return out;
}

function wav(samples: Int16Array, path: string) {
  const data = Buffer.from(samples.buffer);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(SR, 24);
  header.writeUInt32LE(SR * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(path, Buffer.concat([header, data]));
}

/** Writes the soundtrack and muxes it onto the silent video. */
export function addSoundtrack(silentVideo: string, cuesFile: string, output: string): void {
  const duration = Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", silentVideo]).toString(),
  );
  const cues = JSON.parse(readFileSync(cuesFile, "utf8")) as Cue[];
  const wavPath = output.replace(/\.mp4$/, ".wav");
  wav(soundtrack(duration, cues), wavPath);
  execFileSync(
    "ffmpeg",
    [
      "-loglevel", "error", "-y",
      "-i", silentVideo, "-i", wavPath,
      "-map", "0:v", "-map", "1:a",
      "-c:v", "copy",
      "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
      "-shortest", "-movflags", "+faststart",
      output,
    ],
    { stdio: "inherit" },
  );
}

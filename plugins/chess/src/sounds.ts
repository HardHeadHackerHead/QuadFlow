/**
 * Sound effects. A cue plays assets/sounds/<cue>.{ogg,mp3,wav} when that file exists (inlined into
 * the bundle) and falls back to a synthesized sound otherwise:
 *
 * - wood: a noise impulse through a bank of resonant band-pass filters (the modes of a wooden
 *   piece) plus a low "thump" of the board, slightly varied every time so it never sounds canned;
 * - capture: a hard, bright piece-on-piece clack followed by the piece landing;
 * - check / promote / game end: soft FM bells.
 */
import type { SoundCue } from './model'

const files = import.meta.glob<string>('../assets/sounds/*.{ogg,mp3,wav}', { eager: true, query: '?url', import: 'default' })
const FILE_URLS: Partial<Record<SoundCue, string>> = {}
for (const [path, url] of Object.entries(files)) {
  const m = path.match(/sounds\/([a-z]+)\.(?:ogg|mp3|wav)$/)
  if (m) FILE_URLS[m[1] as SoundCue] = url
}

export function hasSoundFile(cue: SoundCue): boolean {
  return !!FILE_URLS[cue]
}

let ac: AudioContext | null = null
let master: GainNode | null = null
const decoded = new Map<string, Promise<AudioBuffer | null>>()

function audio(): { ctx: AudioContext; out: GainNode } | null {
  try {
    if (!ac) {
      ac = new AudioContext()
      const comp = ac.createDynamicsCompressor()
      comp.threshold.value = -14
      comp.ratio.value = 4
      comp.attack.value = 0.002
      comp.release.value = 0.12
      master = ac.createGain()
      master.connect(comp).connect(ac.destination)
    }
    if (ac.state === 'suspended') void ac.resume()
    return { ctx: ac, out: master! }
  } catch {
    return null
  }
}

function toArrayBuffer(url: string): Promise<ArrayBuffer> {
  const m = url.match(/^data:[^;,]*(;base64)?,(.*)$/)
  if (m) {
    const raw = m[1] ? atob(m[2]) : decodeURIComponent(m[2])
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return Promise.resolve(bytes.buffer)
  }
  return fetch(url).then((r) => r.arrayBuffer())
}

function buffer(ctx: AudioContext, cue: SoundCue): Promise<AudioBuffer | null> | null {
  const url = FILE_URLS[cue]
  if (!url) return null
  let p = decoded.get(cue)
  if (!p) {
    p = toArrayBuffer(url)
      .then((b) => ctx.decodeAudioData(b))
      .catch(() => null)
    decoded.set(cue, p)
  }
  return p
}

/** Decode the sound files ahead of the first move, so the first sound isn't late. */
export function preloadSounds() {
  const a = audio()
  if (!a) return
  for (const cue of Object.keys(FILE_URLS) as SoundCue[]) void buffer(a.ctx, cue)
}

const rnd = (spread: number) => 1 + (Math.random() * 2 - 1) * spread

function noiseBuffer(ctx: AudioContext, seconds: number, decayPow: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds))
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decayPow)
  return buf
}

/** A struck resonant body: one impulse, several modes ring out with their own decays. */
function strike(
  ctx: AudioContext,
  out: AudioNode,
  at: number,
  o: { modes: [number, number, number][]; gain: number; impulse: number; thump?: number; pitch?: number },
) {
  const pitch = (o.pitch ?? 1) * rnd(0.035)
  const bus = ctx.createGain()
  bus.gain.value = o.gain * rnd(0.08)
  bus.connect(out)

  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer(ctx, o.impulse, 6)
  // modes: [frequency, Q, level]
  for (const [f, q, level] of o.modes) {
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = f * pitch
    bp.Q.value = q
    const g = ctx.createGain()
    g.gain.value = level
    src.connect(bp).connect(g).connect(bus)
  }
  // A little of the raw click for attack.
  const hp = ctx.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = 3000
  const hg = ctx.createGain()
  hg.gain.value = 0.18
  src.connect(hp).connect(hg).connect(bus)
  src.start(at)

  if (o.thump) {
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(150 * pitch, at)
    osc.frequency.exponentialRampToValueAtTime(70 * pitch, at + 0.09)
    g.gain.setValueAtTime(0.0001, at)
    g.gain.exponentialRampToValueAtTime(o.thump, at + 0.003)
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.11)
    osc.connect(g).connect(bus)
    osc.start(at)
    osc.stop(at + 0.13)
  }
}

/** A wooden piece set down on a wooden board. */
function wood(ctx: AudioContext, out: AudioNode, at: number, gain = 1, pitch = 1) {
  strike(ctx, out, at, {
    gain: 0.9 * gain,
    impulse: 0.012,
    pitch,
    thump: 0.55,
    modes: [
      [520, 9, 2.2],
      [1180, 12, 1.4],
      [2050, 14, 0.8],
      [3400, 18, 0.35],
    ],
  })
}

/** Two pieces knocking together: harder, brighter, shorter. */
function clack(ctx: AudioContext, out: AudioNode, at: number, gain = 1) {
  strike(ctx, out, at, {
    gain: 0.85 * gain,
    impulse: 0.006,
    modes: [
      [1650, 22, 1.6],
      [2900, 26, 1.2],
      [4700, 30, 0.7],
      [6800, 30, 0.3],
    ],
  })
}

/** A soft FM bell. */
function bell(ctx: AudioContext, out: AudioNode, at: number, freq: number, dur: number, gain: number) {
  const car = ctx.createOscillator()
  const mod = ctx.createOscillator()
  const modGain = ctx.createGain()
  const g = ctx.createGain()
  car.frequency.value = freq
  mod.frequency.value = freq * 2.01
  modGain.gain.setValueAtTime(freq * 1.6, at)
  modGain.gain.exponentialRampToValueAtTime(freq * 0.05, at + dur * 0.6)
  mod.connect(modGain).connect(car.frequency)
  g.gain.setValueAtTime(0.0001, at)
  g.gain.exponentialRampToValueAtTime(gain, at + 0.006)
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
  car.connect(g).connect(out)
  car.start(at)
  mod.start(at)
  car.stop(at + dur + 0.05)
  mod.stop(at + dur + 0.05)
}

function synth(ctx: AudioContext, out: AudioNode, cue: SoundCue, t: number) {
  switch (cue) {
    case 'move':
      wood(ctx, out, t)
      break
    case 'capture':
      clack(ctx, out, t, 1)
      wood(ctx, out, t + 0.035, 0.9, 0.92)
      break
    case 'castle':
      wood(ctx, out, t, 0.9)
      wood(ctx, out, t + 0.12, 0.8, 1.08)
      break
    case 'check':
      bell(ctx, out, t + 0.05, 1046.5, 0.45, 0.08)
      bell(ctx, out, t + 0.05, 1318.5, 0.45, 0.05)
      break
    case 'promote':
      wood(ctx, out, t)
      ;[1318.5, 1568, 2093].forEach((f, i) => bell(ctx, out, t + 0.06 + i * 0.06, f, 0.5, 0.05))
      break
    case 'illegal':
      strike(ctx, out, t, { gain: 0.35, impulse: 0.02, thump: 0.3, modes: [[260, 4, 1.5]] })
      break
    case 'start':
      bell(ctx, out, t, 784, 0.6, 0.06)
      bell(ctx, out, t + 0.09, 1174.7, 0.7, 0.06)
      break
    case 'win':
      ;[523.3, 659.3, 784, 1046.5].forEach((f, i) => bell(ctx, out, t + i * 0.11, f, 1.1, 0.07))
      break
    case 'lose':
      ;[440, 349.2, 293.7].forEach((f, i) => bell(ctx, out, t + i * 0.16, f, 1.0, 0.07))
      break
    case 'message':
      bell(ctx, out, t, 880, 0.35, 0.045)
      bell(ctx, out, t + 0.07, 1318.5, 0.45, 0.04)
      break
    case 'draw':
      bell(ctx, out, t, 659.3, 0.9, 0.06)
      bell(ctx, out, t + 0.18, 659.3, 0.9, 0.05)
      break
  }
}

/** Play one cue; volume 0..1. */
export function playSound(cue: SoundCue, volume = 0.7) {
  if (volume <= 0) return
  const a = audio()
  if (!a) return
  const { ctx } = a
  const out = ctx.createGain()
  out.gain.value = Math.min(1, volume)
  out.connect(a.out)
  const t = ctx.currentTime + 0.005
  const file = buffer(ctx, cue)
  if (!file) return synth(ctx, out, cue, t)
  void file.then((b) => {
    if (!b) return synth(ctx, out, cue, ctx.currentTime + 0.005)
    const src = ctx.createBufferSource()
    src.buffer = b
    src.connect(out)
    src.start()
  })
}

/** Play what a move sounds like (see `moveCues`). */
export function playMove(cues: SoundCue[], volume = 0.7) {
  // With a recorded check sound, play just that (it carries the move); synthesized check is an
  // accent on top of the move's own sound.
  if (cues.includes('check') && hasSoundFile('check')) return playSound('check', volume)
  for (const c of cues) playSound(c, volume)
}

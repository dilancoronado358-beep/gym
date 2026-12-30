export type SoundProfile = 'bell' | 'buzzer' | 'beep'

let audioCtx: AudioContext | null = null
let masterBus: GainNode | null = null

/** Crea una curva de saturación suave para aumentar el volumen percibido sin distorsión brusca */
function createWarmSaturationCurve(amount = 24): Float32Array<ArrayBuffer> {
  const samples = 1024
  const buffer = new ArrayBuffer(samples * 4)
  const curve = new Float32Array(buffer)
  const deg = Math.PI / 180
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x))
  }
  return curve
}

function getAudioEngine(): { ctx: AudioContext; out: AudioNode } | null {
  if (typeof window === 'undefined') return null
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null

  if (!audioCtx) {
    audioCtx = new Ctx()

    // Cadena de masterización para máxima potencia en ambientes de gimnasio:
    // masterBus (boost) -> softClipper -> brickwall compressor -> destination
    const boost = audioCtx.createGain()
    boost.gain.value = 2.4

    const shaper = audioCtx.createWaveShaper()
    shaper.curve = createWarmSaturationCurve(18)
    shaper.oversample = '2x'

    const compressor = audioCtx.createDynamicsCompressor()
    compressor.threshold.setValueAtTime(-10, audioCtx.currentTime)
    compressor.knee.setValueAtTime(6, audioCtx.currentTime)
    compressor.ratio.setValueAtTime(16, audioCtx.currentTime)
    compressor.attack.setValueAtTime(0.002, audioCtx.currentTime)
    compressor.release.setValueAtTime(0.12, audioCtx.currentTime)

    const finalGain = audioCtx.createGain()
    finalGain.gain.value = 1.35

    boost.connect(shaper)
    shaper.connect(compressor)
    compressor.connect(finalGain)
    finalGain.connect(audioCtx.destination)

    masterBus = boost
  }

  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {})
  }

  return { ctx: audioCtx, out: masterBus ?? audioCtx.destination }
}

export function unlockTimerAudio() {
  const engine = getAudioEngine()
  if (!engine) return
  try {
    const osc = engine.ctx.createOscillator()
    const gain = engine.ctx.createGain()
    gain.gain.value = 0.0001
    osc.connect(gain)
    gain.connect(engine.ctx.destination)
    osc.start()
    osc.stop(engine.ctx.currentTime + 0.01)
  } catch {
    // ignore
  }
}

function playTone(
  engine: { ctx: AudioContext; out: AudioNode },
  freq: number,
  startOffset: number,
  duration: number,
  type: OscillatorType,
  volume: number,
  endFreq?: number,
) {
  const { ctx, out } = engine
  const now = ctx.currentTime + startOffset
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()

  osc.type = type
  osc.frequency.setValueAtTime(freq, now)
  if (endFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration)
  }

  const peak = Math.max(0.02, Math.min(1.8, volume))
  gain.gain.setValueAtTime(0.001, now)
  gain.gain.linearRampToValueAtTime(peak, now + 0.008)
  gain.gain.setValueAtTime(peak * 0.9, now + Math.max(0.015, duration * 0.55))
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)

  osc.connect(gain)
  gain.connect(out)
  osc.start(now)
  osc.stop(now + duration + 0.03)
}

/** Golpe metálico corto para dar ataque real a la campana de boxeo */
function playMetallicStrike(
  engine: { ctx: AudioContext; out: AudioNode },
  startOffset: number,
  volume: number,
) {
  const { ctx, out } = engine
  const sampleCount = Math.floor(ctx.sampleRate * 0.045)
  const noiseBuffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate)
  const data = noiseBuffer.getChannelData(0)
  for (let i = 0; i < sampleCount; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.25))
  }

  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer

  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = 3200
  filter.Q.value = 2.5

  const gain = ctx.createGain()
  const now = ctx.currentTime + startOffset
  gain.gain.setValueAtTime(volume * 1.1, now)
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045)

  src.connect(filter)
  filter.connect(gain)
  gain.connect(out)
  src.start(now)
}

/** Tick fuerte y penetrante para cuenta regresiva 3 - 2 - 1 */
export function playCountdownTick(volume = 0.9) {
  const engine = getAudioEngine()
  if (!engine || volume <= 0) return
  playTone(engine, 1175, 0, 0.14, 'square', volume * 0.95)
  playTone(engine, 2350, 0, 0.12, 'sawtooth', volume * 0.55)
}

/** Sonido POTENTE de INICIO DE RUTINA / RONDA */
export function playWorkStartSound(profile: SoundProfile = 'bell', volume = 0.95) {
  const engine = getAudioEngine()
  if (!engine || volume <= 0) return

  if (profile === 'bell') {
    // Campana de ring de boxeo de alta potencia (triple golpe metálico resonante)
    const strikes = [0, 0.2, 0.4]
    const partials = [
      { f: 880, type: 'triangle' as OscillatorType, w: 1.0 },
      { f: 1318, type: 'square' as OscillatorType, w: 0.7 },
      { f: 1760, type: 'sawtooth' as OscillatorType, w: 0.55 },
      { f: 2489, type: 'triangle' as OscillatorType, w: 0.5 },
      { f: 3136, type: 'sine' as OscillatorType, w: 0.4 },
    ]
    strikes.forEach((offset, idx) => {
      const dur = idx === strikes.length - 1 ? 1.15 : 0.45
      playMetallicStrike(engine, offset, volume)
      partials.forEach((p) => {
        playTone(engine, p.f, offset, dur, p.type, volume * 0.85 * p.w)
      })
    })
  } else if (profile === 'buzzer') {
    // Bocina deportiva / Buzzer de estadio ultra potente
    playTone(engine, 220, 0, 0.75, 'sawtooth', volume * 1.1)
    playTone(engine, 224, 0, 0.75, 'sawtooth', volume * 1.0)
    playTone(engine, 440, 0, 0.75, 'square', volume * 0.9)
    playTone(engine, 660, 0, 0.75, 'sawtooth', volume * 0.65)
    playTone(engine, 880, 0.8, 0.35, 'square', volume * 0.95)
  } else {
    // Beep HIIT Turbo penetrante (atraviesa la música del gimnasio)
    playTone(engine, 1046.5, 0, 0.14, 'square', volume * 1.0)
    playTone(engine, 1396.9, 0.16, 0.14, 'square', volume * 1.05)
    playTone(engine, 2093.0, 0.32, 0.45, 'sawtooth', volume * 1.15)
    playTone(engine, 1046.5, 0.32, 0.45, 'square', volume * 0.85)
  }
}

/** Sonido fuerte y distintivo de INICIO DE DESCANSO */
export function playRestStartSound(profile: SoundProfile = 'bell', volume = 0.9) {
  const engine = getAudioEngine()
  if (!engine || volume <= 0) return

  if (profile === 'bell') {
    // Doble campana grave descendente
    playMetallicStrike(engine, 0, volume * 0.85)
    playTone(engine, 784, 0, 0.5, 'triangle', volume * 1.0)
    playTone(engine, 1175, 0, 0.45, 'square', volume * 0.5)
    playMetallicStrike(engine, 0.28, volume * 0.85)
    playTone(engine, 523.25, 0.28, 0.75, 'triangle', volume * 1.05)
    playTone(engine, 784, 0.28, 0.65, 'square', volume * 0.45)
  } else if (profile === 'buzzer') {
    // Doble bocina corta descendente
    playTone(engine, 370, 0, 0.28, 'sawtooth', volume * 1.0, 210)
    playTone(engine, 740, 0, 0.26, 'square', volume * 0.65, 420)
    playTone(engine, 280, 0.32, 0.42, 'sawtooth', volume * 1.0, 160)
    playTone(engine, 560, 0.32, 0.4, 'square', volume * 0.65, 320)
  } else {
    // Doble beep descendente claro
    playTone(engine, 1318, 0, 0.16, 'square', volume * 0.95)
    playTone(engine, 880, 0.2, 0.38, 'sawtooth', volume * 1.0)
    playTone(engine, 659, 0.2, 0.38, 'square', volume * 0.75)
  }
}

/** Fanfarria potente de ENTRENAMIENTO COMPLETADO */
export function playFinishSound(volume = 1.0) {
  const engine = getAudioEngine()
  if (!engine || volume <= 0) return

  // Triple campana + acorde de cierre de alta energía
  const notes = [
    { f: 523.25, t: 0, d: 0.22 },
    { f: 659.25, t: 0.18, d: 0.22 },
    { f: 783.99, t: 0.36, d: 0.24 },
  ]
  notes.forEach((n) => {
    playTone(engine, n.f, n.t, n.d, 'square', volume * 0.85)
    playTone(engine, n.f * 2, n.t, n.d, 'sawtooth', volume * 0.5)
  })

  playMetallicStrike(engine, 0.58, volume)
  playTone(engine, 1046.5, 0.58, 1.2, 'sawtooth', volume * 1.0)
  playTone(engine, 1318.5, 0.58, 1.2, 'square', volume * 0.75)
  playTone(engine, 1567.98, 0.58, 1.2, 'triangle', volume * 0.85)
}

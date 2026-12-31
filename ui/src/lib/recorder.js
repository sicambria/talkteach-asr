// Microphone recording, shared by the Record and Try screens.
//
// Recordings are turned into 16 kHz mono WAV right here. Browsers record webm/opus or
// mp4, which the trainers can't open, and the server could only convert them if ffmpeg
// happened to be installed. WAV works everywhere.

export const SAMPLE_RATE = 16000;

/** Float samples in [-1, 1] → a PCM16 mono WAV Blob. */
export function encodeWav(samples, rate = SAMPLE_RATE) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => {
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true);
  });
  return new Blob([view], { type: 'audio/wav' });
}

/** Any browser-playable audio Blob → WAV. Returns the original if it can't be decoded. */
export async function toWav(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || !window.OfflineAudioContext) return blob;
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    const length = Math.max(1, Math.ceil(audio.duration * SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, length, SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = audio;
    source.connect(offline.destination);
    source.start();
    return encodeWav((await offline.startRendering()).getChannelData(0));
  } catch {
    return blob; // the server has its own decoder to fall back on
  } finally {
    ctx.close();
  }
}

/** Loudness of one analyser frame (bytes centred on 128), 0..1. */
export function rms(bytes) {
  let sum = 0;
  for (const b of bytes) sum += ((b - 128) / 128) ** 2;
  return Math.sqrt(sum / bytes.length);
}

/** Which i18n message explains why the microphone didn't start? */
export function micErrorKey(error) {
  if (error?.name === 'NotAllowedError') return 'mic.blocked';
  if (error?.name === 'NotFoundError') return 'mic.missing';
  return 'mic.failed';
}

/**
 * Start recording. `onLevel(loudness)` fires on every frame.
 * @returns {Promise<{stop: () => Promise<Blob>, cancel: () => void}>}
 */
export async function startRecording(onLevel = () => {}) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw new DOMException('No recording support', 'NotFoundError');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const chunks = [];
  const recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => e.data?.size && chunks.push(e.data);

  const stopMeter = startMeter(stream, onLevel);
  const release = () => {
    stopMeter();
    stream.getTracks().forEach((track) => track.stop());
  };
  recorder.start();

  return {
    stop: () =>
      new Promise((resolve) => {
        recorder.onstop = () => {
          release();
          resolve(toWav(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })));
        };
        recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
  };
}

function startMeter(stream, onLevel) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return () => {}; // the meter is a nicety; recording works without it
  const ctx = new Ctx();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const bytes = new Uint8Array(analyser.fftSize);
  let frame;
  const tick = () => {
    analyser.getByteTimeDomainData(bytes);
    onLevel(rms(bytes));
    frame = requestAnimationFrame(tick);
  };
  tick();
  return () => {
    cancelAnimationFrame(frame);
    ctx.close();
  };
}

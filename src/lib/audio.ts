let audioCtx: AudioContext | null = null;
let lastChimeTime = 0;

export function playAlertChime(severity: 'LOW' | 'MEDIUM' | 'HIGH'): void {
  const now = Date.now();
  // Prevent overlapping alert sounds within 3 seconds
  if (now - lastChimeTime < 3000) return;
  lastChimeTime = now;

  try {
    const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!audioCtx) {
      audioCtx = new AudioContextCtor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const start = audioCtx.currentTime;
    const playTone = (freq: number, offset: number, duration: number, gainVal: number) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = severity === 'HIGH' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, start + offset);
      gain.gain.setValueAtTime(0.001, start + offset);
      gain.gain.exponentialRampToValueAtTime(gainVal, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + offset + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start + offset);
      osc.stop(start + offset + duration + 0.02);
    };

    if (severity === 'HIGH') {
      playTone(880, 0, 0.14, 0.09);
      playTone(660, 0.18, 0.18, 0.08);
      playTone(880, 0.4, 0.22, 0.09);
    } else if (severity === 'MEDIUM') {
      playTone(620, 0, 0.16, 0.06);
      playTone(740, 0.2, 0.18, 0.06);
    } else {
      playTone(520, 0, 0.14, 0.04);
    }
  } catch {
    // Audio playback can be blocked until first user gesture
  }
}

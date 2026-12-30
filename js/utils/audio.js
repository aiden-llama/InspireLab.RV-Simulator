// Note table and Web Audio playback for the Sound instruction.

export const noteFreqs = [261.63, 293.66, 329.63, 349.23, 392.00, 440.00, 493.88, 523.25];  // pitch (Hz) for each Sound parameter 0-7
export const noteNames = ["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5"];  // labels matching noteFreqs

let audioCtx = null;

// Creates or resumes the shared AudioContext on first use.
const getAudioCtx = () => {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
};

// Plays a short beep at the given frequency (Hz).
export const playNote = freq => {
    try {
        const ctx = getAudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.frequency.value = freq;
        osc.type = 'square';  // waveform (timbre)
        gain.gain.setValueAtTime(0.2, ctx.currentTime);  // volume (0-1)

        osc.start();
        osc.stop(ctx.currentTime + 0.3);  // beep length (seconds)
    } catch (e) {
        console.warn('Audio play failed:', e);
    }
};

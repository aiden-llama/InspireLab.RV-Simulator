// Entry point: initializes both modes and handles switching between them.

import { state } from './utils/state.js';
import { initCanvas } from './modes/canvasMode.js';
import { initProgram } from './modes/programMode.js';

const modeButtons = document.querySelectorAll('.mode-btn');
const modeAContainer = document.getElementById('modeAContainer');
const modeBContainer = document.getElementById('modeBContainer');

// Track the mouse button globally for click-and-drag painting.
document.addEventListener('mousedown', () => state.isGlobalMouseDown = true);
document.addEventListener('mouseup', () => state.isGlobalMouseDown = false);

// Shows the chosen mode (A = Painting Space, B = Coding Space).
const setMode = mode => {
    modeButtons.forEach(btn => btn.classList.toggle('active', btn.dataset.mode === mode));
    modeAContainer.classList.toggle('hidden', mode !== 'A');
    modeBContainer.classList.toggle('hidden', mode !== 'B');
};

modeButtons.forEach(btn => btn.addEventListener('click', () => setMode(btn.dataset.mode)));

initCanvas();
initProgram();
setMode('A');

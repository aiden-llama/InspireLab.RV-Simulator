// Painting Space: the drawing canvas, color selection and paint tools.

import { state } from '../utils/state.js';
import { packColor, eightBitTo3Bit, getDisplayColorHexFromPacked } from '../utils/color.js';
import { buildGridDOM, gridPosToIndex, applyPixelColor } from '../utils/grid.js';
import { initCompiler } from '../compiler/compiler.js';

let selectedR3 = 0, selectedG3 = 0, selectedB3 = 0;  // starting brush color (0-7 each)
let toolMode = 'paint';  // starting tool: 'paint', 'fill' or 'erase'

// The currently selected color.
const selectedPacked = () => packColor(selectedR3, selectedG3, selectedB3);

// Builds the canvas and its painting input.
export const initCanvas = () => {
    const grid = document.getElementById('canvasGrid');
    const cells = Array.from({ length: 8 }, () => new Array(8));

    const updateCell = (r, c) => applyPixelColor(cells[r][c], state.canvasData[gridPosToIndex(r, c)]);

    const refreshAll = () => {
        for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) updateCell(r, c);
    };

    // Fills the connected same-color region, including diagonals.
    const floodFill = (sr, sc) => {
        const target = state.canvasData[gridPosToIndex(sr, sc)];
        const replacement = selectedPacked();
        if (target === replacement) return;

        const queue = [[sr, sc]];
        const visited = new Set();
        const key = (r, c) => r * 8 + c;
        visited.add(key(sr, sc));

        while (queue.length) {
            const [r, c] = queue.shift();
            if (state.canvasData[gridPosToIndex(r, c)] !== target) continue;

            state.canvasData[gridPosToIndex(r, c)] = replacement;
            updateCell(r, c);

            const neighbors = [
                [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1],
                [r - 1, c - 1], [r - 1, c + 1], [r + 1, c - 1], [r + 1, c + 1]
            ];
            for (const [nr, nc] of neighbors) {
                if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && !visited.has(key(nr, nc))) {
                    visited.add(key(nr, nc));
                    queue.push([nr, nc]);
                }
            }
        }
    };

    // Applies paint, erase or fill to a cell.
    const applyTool = (r, c) => {
        if (toolMode === 'erase') {
            state.canvasData[gridPosToIndex(r, c)] = 0;
            updateCell(r, c);
        } else if (toolMode === 'paint') {
            state.canvasData[gridPosToIndex(r, c)] = selectedPacked();
            updateCell(r, c);
        } else if (toolMode === 'fill') {
            floodFill(r, c);
        }
    };

    buildGridDOM(grid, cells, (cell, r, c) => {
        cell.style.cursor = 'pointer';
        cell.addEventListener('mousedown', e => {
            e.preventDefault();
            applyTool(r, c);
        });
        cell.addEventListener('mouseover', () => {
            if (state.isGlobalMouseDown && toolMode !== 'fill') applyTool(r, c);
        });
    });

    refreshAll();
    setupControls(refreshAll);
};

// Wires up sliders, color picker, tool buttons and the compiler.
const setupControls = (refreshAll) => {
    const modeBtn = document.getElementById('eraseToggle');

    const updatePreview = () => {
        document.getElementById('valR').textContent = selectedR3;
        document.getElementById('valG').textContent = selectedG3;
        document.getElementById('valB').textContent = selectedB3;
        document.getElementById('rngR').value = selectedR3;
        document.getElementById('rngG').value = selectedG3;
        document.getElementById('rngB').value = selectedB3;
        document.getElementById('nativePicker').value = getDisplayColorHexFromPacked(selectedPacked());
    };

    const setModeText = () => {
        const texts = { paint: 'Mode: Paint', fill: 'Mode: Fill', erase: 'Mode: Erase' };
        modeBtn.textContent = texts[toolMode] || 'Mode: Paint';
    };

    updatePreview();
    setModeText();

    document.getElementById('rngR').addEventListener('input', e => { selectedR3 = +e.target.value; updatePreview(); });
    document.getElementById('rngG').addEventListener('input', e => { selectedG3 = +e.target.value; updatePreview(); });
    document.getElementById('rngB').addEventListener('input', e => { selectedB3 = +e.target.value; updatePreview(); });

    document.getElementById('nativePicker').addEventListener('input', e => {
        const hex = e.target.value;
        selectedR3 = eightBitTo3Bit(parseInt(hex.slice(1, 3), 16));
        selectedG3 = eightBitTo3Bit(parseInt(hex.slice(3, 5), 16));
        selectedB3 = eightBitTo3Bit(parseInt(hex.slice(5, 7), 16));
        updatePreview();
    });

    modeBtn.addEventListener('click', () => {
        if (toolMode === 'paint') toolMode = 'fill';
        else if (toolMode === 'fill') toolMode = 'erase';
        else toolMode = 'paint';
        setModeText();
    });

    document.getElementById('clearA').addEventListener('click', () => {
        state.canvasData.fill(0);
        refreshAll();
    });

    document.getElementById('fillAllA').addEventListener('click', () => {
        state.canvasData.fill(selectedPacked());
        refreshAll();
    });

    initCompiler();
};

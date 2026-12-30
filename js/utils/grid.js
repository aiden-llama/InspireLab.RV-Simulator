// 8x8 pixel-grid DOM helpers shared by both modes.

import { getDisplayColorFromPacked, getGlowFromPacked } from './color.js';

// Fills `parent` with 64 cells and stores them in cellRefArray[r][c]. */
export const buildGridDOM = (parent, cellRefArray, buildCell = null) => {
    parent.innerHTML = '';
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const cell = document.createElement('div');
            cell.className = 'pixel-cell';
            if (buildCell) buildCell(cell, r, c);
            parent.appendChild(cell);
            cellRefArray[r][c] = cell;
        }
    }
};

// Converts top-down (row, col) to a data index where y=0 is the bottom.
export const gridPosToIndex = (r, c) => (7 - r) * 8 + c;

// Applies a packed color's fill and glow to a cell.
export const applyPixelColor = (cell, packed) => {
    cell.style.backgroundColor = getDisplayColorFromPacked(packed);
    cell.style.boxShadow = getGlowFromPacked(packed);
    cell.classList.toggle('colored', packed > 0);
};

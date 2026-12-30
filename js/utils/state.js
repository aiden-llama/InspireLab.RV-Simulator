// State shared between the Painting Space, Coding Space and compiler.

export const state = {
    canvasData: new Uint16Array(64),  // painted image, index = y*8+x (y=0 at bottom)
    programData: new Uint8Array(28),  // 28 instruction bytes (4 pages x 7 lines)
    isGlobalMouseDown: false
};

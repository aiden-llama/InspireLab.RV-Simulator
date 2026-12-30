// Hardware definition shared by the simulator and compiler.
// No DOM access, so it is safe to import in a Worker. Origin (0,0) is bottom-left.

export const DEFAULT_REG = 7;  // R/G/B power-on value
export const DEFAULT_VAR = 4;  // X/Y power-on value
export const HOME = { x: 3, y: 4 };  // pointer power-on position

// 5-bit instruction codes.
export const OPCODE = {
    fill: 0, color: 2, sound: 4, goto: 7,
    move: 8,  // 8-15: move + DIRECTIONS index
    end: 16,
    runPage: 17,  // 17-20: runPage + page index
    setBlue: 25, setGreen: 26, setY: 27, setRed: 28, setLoop: 29, setX: 30
};

// Move directions, in instruction order.
export const DIRECTIONS = [
    { name: 'N', dx: 0, dy: 1 }, { name: 'NE', dx: 1, dy: 1 },
    { name: 'E', dx: 1, dy: 0 }, { name: 'SE', dx: 1, dy: -1 },
    { name: 'S', dx: 0, dy: -1 }, { name: 'SW', dx: -1, dy: -1 },
    { name: 'W', dx: -1, dy: 0 }, { name: 'NW', dx: -1, dy: 1 }
];

// Fixed Go-to destinations, indexed by parameter.
export const FIXED_LOCATIONS = [
    { name: 'Home', ...HOME },
    { name: 'Top-Right', x: 7, y: 7 },
    { name: 'Bottom-Right', x: 7, y: 0 },
    { name: 'Bottom-Left', x: 0, y: 0 },
    { name: 'Top-Left', x: 0, y: 7 }
];

export const GOTO_XY = 7;  // Go-to parameter for jumping to (varX, varY)

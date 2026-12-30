// Default compiler settings.
// Kept separate to avoid a circular import between search.js and compilerSettings.js.

export const MAX_PROGRAM_STEPS = 28;  // hardware instruction memory size

export const DEFAULT_PRUNE_FILL_MIN_RATIO = 0.75;  // fill color must cover this fraction of (64 / color count) cells
export const DEFAULT_PRUNE_FILL_MIN_GRIDS = 10;  // fill color must cover at least this many cells
export const DEFAULT_PRUNE_FILL_KEEP_BEST = 3;  // max fill candidates tried

export const DEFAULT_STALE_EXIT = 10000;  // stop after this many trials without improvement

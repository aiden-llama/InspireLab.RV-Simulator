// Compiler search logic: fill selection, move generation, action simulation and pruning.
// Mirrors the Coding Space VM; only resolveFillCandidates touches the DOM.

import { state } from '../utils/state.js';
import { computeColorFrequencies, getSelectedFillCandidate, getPruneFillSettings, getMaxSearchSteps } from './compilerSettings.js';
import { MAX_PROGRAM_STEPS, DEFAULT_PRUNE_FILL_MIN_RATIO, DEFAULT_PRUNE_FILL_MIN_GRIDS, DEFAULT_PRUNE_FILL_KEEP_BEST } from './compilerDefaults.js';
import { DEFAULT_REG, DEFAULT_VAR, HOME, OPCODE, DIRECTIONS, FIXED_LOCATIONS, GOTO_XY } from '../vm.js';
export { MAX_PROGRAM_STEPS } from './compilerDefaults.js';

const GRID_CELLS = 64;
export const INITIAL_BEST_STEP_COUNT = MAX_PROGRAM_STEPS + 1;  // "no solution" sentinel

// "No solution yet" bound: one past the instruction cap.
export const computeInitialBestStepCount = maxSteps => Math.min(maxSteps + 1, INITIAL_BEST_STEP_COUNT);

const gridIndex = (x, y) => y * 8 + x;
const unpackColor = packed => ({ r: (packed >> 6) & 7, g: (packed >> 3) & 7, b: packed & 7 });
const directionIndexFor = (sx, sy) => DIRECTIONS.findIndex(d => d.dx === sx && d.dy === sy);

// Narrows Auto fill candidates to common colors, keeping at least one.
export const pruneFill = (candidates, {
    minRatio = DEFAULT_PRUNE_FILL_MIN_RATIO,
    minGrids = DEFAULT_PRUNE_FILL_MIN_GRIDS,
    keepBest = DEFAULT_PRUNE_FILL_KEEP_BEST
} = {}) => {
    const minCountForRatio = (GRID_CELLS * minRatio) / candidates.length;
    const kept = candidates
        .filter(([, count]) => count >= minCountForRatio && count >= minGrids)
        .slice(0, keepBest);

    return kept.length > 0 ? kept : candidates.slice(0, 1);
};

// Returns the fill colors to try, based on Settings.
export const resolveFillCandidates = (target = state.canvasData) => {
    const selection = getSelectedFillCandidate();
    if (selection !== 'auto') return [selection];
    return pruneFill(computeColorFrequencies(target), getPruneFillSettings()).map(([packed]) => packed);
};

// Number of Set instructions needed to load a color from power-on registers.
const defaultSetupCost = color => {
    const { r, g, b } = unpackColor(color);
    return [r, g, b].filter(v => v !== 0 && v !== DEFAULT_REG).length;
};

// Plans one R/G/B channel, emitting a Set only if the register must change.
const planChannel = (value, maskBit, currentValue, channel) => {
    if (value === 0) return { maskBit: 0, setStep: null, newValue: currentValue };
    if (value === currentValue) return { maskBit, setStep: null, newValue: currentValue };
    return { maskBit, setStep: { type: 'setReg', channel, value }, newValue: value };
};

// Plans the Sets plus Fill/Color instruction for a color.
const planColorInstruction = (color, regs, instructionType) => {
    const { r, g, b } = unpackColor(color);
    const rPlan = planChannel(r, 4, regs.r, 'r');
    const gPlan = planChannel(g, 2, regs.g, 'g');
    const bPlan = planChannel(b, 1, regs.b, 'b');

    const steps = [rPlan.setStep, gPlan.setStep, bPlan.setStep].filter(Boolean);
    const mask = rPlan.maskBit | gPlan.maskBit | bPlan.maskBit;
    steps.push({ type: instructionType, mask });

    return { steps, cost: steps.length, regs: { r: rPlan.newValue, g: gPlan.newValue, b: bPlan.newValue } };
};

// Grid after filling with one color.
export const simulateFilledGrid = fillColor => new Uint16Array(GRID_CELLS).fill(fillColor);

// Steps for a program that only fills.
export const buildFillOnly = fillColor => {
    if (fillColor === 0) return { steps: [], stepCount: 0 };
    const plan = planColorInstruction(fillColor, { r: DEFAULT_REG, g: DEFAULT_REG, b: DEFAULT_REG }, 'fill');
    return { steps: plan.steps, stepCount: plan.cost };
};

// Builds the opening state: travel to the start cell, then Fill and Color it.
export const buildFirstMove = (fillColor, target, startX, startY) => {
    const sim = {
        grid: new Uint16Array(GRID_CELLS),
        pointerX: HOME.x, pointerY: HOME.y, pointerColor: 0,
        redReg: DEFAULT_REG, greenReg: DEFAULT_REG, blueReg: DEFAULT_REG,
        varX: DEFAULT_VAR, varY: DEFAULT_VAR,
        steps: [], stepCount: 0, lastMove: null,
        colorCounts: new Map(), uniqueColorCount: 0,
        target
    };

    for (const step of pathfindTravel(sim.pointerX, sim.pointerY, startX, startY)) {
        applyTravelStep(sim, step);
    }

    const targetColor = target[gridIndex(startX, startY)];

    const doFill = () => {
        const plan = planColorInstruction(fillColor, { r: sim.redReg, g: sim.greenReg, b: sim.blueReg }, 'fill');
        sim.steps.push(...plan.steps);
        sim.stepCount += plan.cost;
        sim.redReg = plan.regs.r; sim.greenReg = plan.regs.g; sim.blueReg = plan.regs.b;
        sim.grid.fill(fillColor);
        sim.grid[gridIndex(sim.pointerX, sim.pointerY)] = sim.pointerColor;
        sim.lastMove = null;
    };
    const doColor = () => {
        if (targetColor === sim.pointerColor) return;
        const plan = planColorInstruction(targetColor, { r: sim.redReg, g: sim.greenReg, b: sim.blueReg }, 'color');
        sim.steps.push(...plan.steps);
        sim.stepCount += plan.cost;
        sim.redReg = plan.regs.r; sim.greenReg = plan.regs.g; sim.blueReg = plan.regs.b;
        sim.pointerColor = targetColor;
        sim.grid[gridIndex(sim.pointerX, sim.pointerY)] = sim.pointerColor;
        sim.lastMove = null;
    };

    if (fillColor === 0) {
        doColor();
    } else if (defaultSetupCost(fillColor) <= defaultSetupCost(targetColor)) {
        doFill(); doColor();
    } else {
        doColor(); doFill();
    }

    return sim;
};

// Lists cells that do not yet match the target.
export const computeRemainingCells = (grid, target) => {
    const remaining = [];
    for (let i = 0; i < GRID_CELLS; i++) {
        if (grid[i] !== target[i]) remaining.push({ index: i, x: i % 8, y: Math.floor(i / 8), color: target[i] });
    }
    return remaining;
};

// Creates the remaining-cell map and color counts that the search updates incrementally.
export const initRemaining = (grid, target) => {
    const remaining = new Map();
    const colorCounts = new Map();
    let uniqueColorCount = 0;

    for (let i = 0; i < GRID_CELLS; i++) {
        if (grid[i] === target[i]) continue;
        remaining.set(i, target[i]);

        const count = (colorCounts.get(target[i]) || 0) + 1;
        colorCounts.set(target[i], count);
        if (count === 1) uniqueColorCount++;
    }

    const validPoints = initValidPoints(remaining, target);

    return { remaining, colorCounts, uniqueColorCount, validPoints };
};

// A cell flanked by same-color cells is not worth targeting; a stroke will pass through it.
export const computePointValidity = (idx, remaining, target) => {
    const x = idx % 8, y = Math.floor(idx / 8);
    const color = target[idx];
    const sameColor = new Array(8);

    let hasSameColorNeighbor = false;
    for (let dir = 0; dir < 8; dir++) {
        const { dx, dy } = DIRECTIONS[dir];
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx > 7 || ny < 0 || ny > 7) { sameColor[dir] = false; continue; }
        const nIdx = gridIndex(nx, ny);
        sameColor[dir] = remaining.has(nIdx) && remaining.get(nIdx) === color;
        if (sameColor[dir]) hasSameColorNeighbor = true;
    }

    let valid = true;
    for (let dir = 0; dir < 4; dir++) {
        if (!sameColor[dir]) continue;
        if (sameColor[dir + 4]) { valid = false; break; }
    }

    return { valid, hasSameColorNeighbor };
};

// Computes validity for every remaining cell.
export const initValidPoints = (remaining, target) => {
    const validPoints = new Map();
    for (const idx of remaining.keys()) validPoints.set(idx, computePointValidity(idx, remaining, target));
    return validPoints;
};

// Keeps only worthwhile start cells (all, if none qualify).
export const filterValidStartPoints = (remainingCells, target) => {
    const remaining = new Map(remainingCells.map(cell => [cell.index, cell.color]));
    const valid = remainingCells.filter(cell => computePointValidity(cell.index, remaining, target).valid);
    return valid.length > 0 ? valid : remainingCells;
};

// Shortest opening route: one Go-to, one Move, or two Moves.
export const pathfindTravel = (fromX, fromY, toX, toY) => {
    if (fromX === toX && fromY === toY) return [];

    const fixedIndex = FIXED_LOCATIONS.findIndex(loc => loc.x === toX && loc.y === toY);
    if (fixedIndex >= 0) return [{ type: 'goto', location: fixedIndex }];

    const dx = toX - fromX, dy = toY - fromY;
    const sx = Math.sign(dx), sy = Math.sign(dy);
    const adx = Math.abs(dx), ady = Math.abs(dy);

    if (adx === 0 || ady === 0 || adx === ady) {
        return [{ type: 'move', direction: directionIndexFor(sx, sy), steps: Math.max(adx, ady) }];
    }

    const diagSteps = Math.min(adx, ady);
    const diagDir = directionIndexFor(sx, sy);
    const remX = adx - diagSteps, remY = ady - diagSteps;
    const straightDir = directionIndexFor(remX > 0 ? sx : 0, remY > 0 ? sy : 0);

    return [
        { type: 'move', direction: diagDir, steps: diagSteps },
        { type: 'move', direction: straightDir, steps: Math.max(remX, remY) }
    ];
};

// Simulates an opening travel step while the pointer is still blank.
export const applyTravelStep = (sim, step) => {
    if (step.type === 'move') {
        const { dx, dy } = DIRECTIONS[step.direction];
        for (let i = 0; i < step.steps; i++) {
            const nx = sim.pointerX + dx, ny = sim.pointerY + dy;
            if (nx < 0 || nx > 7 || ny < 0 || ny > 7) break;
            sim.pointerX = nx; sim.pointerY = ny;
            sim.grid[gridIndex(nx, ny)] = sim.pointerColor;
        }
        sim.steps.push({ type: 'move', direction: step.direction, steps: step.steps });
        sim.lastMove = { direction: step.direction, steps: step.steps };
    } else {
        const dest = FIXED_LOCATIONS[step.location];
        sim.pointerX = dest.x; sim.pointerY = dest.y;
        sim.grid[gridIndex(dest.x, dest.y)] = sim.pointerColor;
        sim.steps.push({ type: 'goto', location: step.location });
        sim.lastMove = null;
    }
    sim.stepCount += 1;
};

// Steps and register values needed to switch pointer color.
export const colorChangeCost = (sim, targetColor) => {
    if (targetColor === sim.pointerColor) {
        return { steps: [], cost: 0, redReg: sim.redReg, greenReg: sim.greenReg, blueReg: sim.blueReg };
    }

    const plan = planColorInstruction(targetColor, { r: sim.redReg, g: sim.greenReg, b: sim.blueReg }, 'color');
    return { steps: plan.steps, cost: plan.cost, redReg: plan.regs.r, greenReg: plan.regs.g, blueReg: plan.regs.b };
};

// Finds same-color cells in a straight line from a cell.
const strokeTargetsFrom = (x, y, color, remaining, validPoints) => {
    const targets = [];
    for (let dir = 0; dir < 8; dir++) {
        const { dx, dy } = DIRECTIONS[dir];
        let cx = x, cy = y, steps = 0;
        while (true) {
            cx += dx; cy += dy; steps++;
            if (cx < 0 || cx > 7 || cy < 0 || cy > 7) break;
            const idx = gridIndex(cx, cy);
            const info = validPoints.get(idx);
            if (remaining.get(idx) === color && info && info.valid) {
                targets.push({ idx, x: cx, y: cy, direction: dir, steps });
            }
        }
    }
    return targets;
};

// Builds candidate strokes (P1 to P2); lone cells become single-point strokes.
const generateStrokeNodes = (remaining, validPoints) => {
    const nodes = [];
    for (const [idx, color] of remaining) {
        const info = validPoints.get(idx);
        if (!info || !info.valid) continue;
        const x = idx % 8, y = Math.floor(idx / 8);

        if (!info.hasSameColorNeighbor) {
            nodes.push({ p1: idx, p2: idx, x1: x, y1: y, x2: x, y2: y, color, direction: null, steps: 0 });
        }

        for (const target of strokeTargetsFrom(x, y, color, remaining, validPoints)) {
            nodes.push({
                p1: idx, p2: target.idx, x1: x, y1: y, x2: target.x, y2: target.y,
                color, direction: target.direction, steps: target.steps
            });
        }
    }
    return nodes;
};

// Cells painted by one Move.
const moveTouchedCells = (x, y, direction, steps) => {
    const { dx, dy } = DIRECTIONS[direction];
    const touched = [];
    let cx = x, cy = y;
    for (let i = 0; i < steps; i++) {
        cx += dx; cy += dy;
        touched.push(gridIndex(cx, cy));
    }
    return touched;
};

// Already-correct cells that a path would ruin.
const overwrittenCells = (sim, remaining, touchedExcludingDestination) =>
    touchedExcludingDestination.filter(idx => !remaining.has(idx) && sim.target[idx] !== sim.pointerColor);

// True if a path ruins any cell.
const hasOverwrite = (sim, remaining, touchedExcludingDestination) =>
    overwrittenCells(sim, remaining, touchedExcludingDestination).length > 0;

// True if repairing the damage would need an extra color.
const overwriteIntroducesNewColor = (sim, remaining, touchedExcludingDestination) =>
    overwrittenCells(sim, remaining, touchedExcludingDestination).some(idx => !sim.colorCounts.has(sim.target[idx]));

// A single Move between two points, or null if not in line.
const colinearMove = (fromX, fromY, toX, toY) => {
    const dx = toX - fromX, dy = toY - fromY;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    if (!(adx === 0 || ady === 0 || adx === ady)) return null;
    const direction = directionIndexFor(Math.sign(dx), Math.sign(dy));
    const steps = Math.max(adx, ady);
    return { direction, steps, touchedExcludingDest: moveTouchedCells(fromX, fromY, direction, steps).slice(0, -1) };
};

// Also offers a cheap overwriting Move when the clean options are costlier.
const withOverwriteBranch = (results, moveCandidate, sim, remaining) => {
    if (!moveCandidate || !moveCandidate.overwrite) return results;
    if (overwriteIntroducesNewColor(sim, remaining, moveCandidate.touchedExcludingDest)) return results;
    return [...results, { movement: { type: 'move', direction: moveCandidate.direction, steps: moveCandidate.steps }, cost: 1, kind: 'overwriteMove' }];
};

// Returns the travel options worth branching on, from the cheapest clean cost tier.
export const evaluateTravelOptions = (sim, remaining, destX, destY) => {
    if (sim.pointerX === destX && sim.pointerY === destY) {
        return [{ movement: null, cost: 0, kind: 'here' }];
    }

    const dx = destX - sim.pointerX, dy = destY - sim.pointerY;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const colinear = adx === 0 || ady === 0 || adx === ady;

    const moveCandidate = colinear ? (() => {
        const built = colinearMove(sim.pointerX, sim.pointerY, destX, destY);
        return { ...built, overwrite: hasOverwrite(sim, remaining, built.touchedExcludingDest) };
    })() : null;

    const fixedIndex = FIXED_LOCATIONS.findIndex(loc => loc.x === destX && loc.y === destY);
    const setsNeeded = (sim.varX !== destX ? 1 : 0) + (sim.varY !== destY ? 1 : 0);

    const tier1 = [];
    if (moveCandidate && !moveCandidate.overwrite) {
        tier1.push({ movement: { type: 'move', direction: moveCandidate.direction, steps: moveCandidate.steps }, cost: 1, kind: 'move' });
    }
    if (fixedIndex >= 0) {
        tier1.push({ movement: { type: 'goto', location: fixedIndex }, cost: 1, kind: 'teleport' });
    } else if (setsNeeded === 0) {
        tier1.push({ movement: { type: 'goto', location: 'xy', x: destX, y: destY }, cost: 1, kind: 'teleport' });
    }
    if (tier1.length > 0) {
        return [tier1.find(o => o.kind === 'move') || tier1[0]];
    }

    const tier2NoSet = [];
    if (!colinear) {
        const minSteps = Math.min(adx, ady), largerAxisSteps = Math.max(adx, ady);
        const diagDir = directionIndexFor(Math.sign(dx), Math.sign(dy));
        const remainderDir = adx > ady ? directionIndexFor(Math.sign(dx), 0) : directionIndexFor(0, Math.sign(dy));
        const remainderSteps = largerAxisSteps - minSteps;
        const xDir = directionIndexFor(Math.sign(dx), 0);
        const yDir = directionIndexFor(0, Math.sign(dy));

        // Two-Move routes; the first that overwrites nothing is used.
        const decompositions = [
            [diagDir, minSteps, remainderDir, remainderSteps],
            [remainderDir, remainderSteps, diagDir, minSteps],
            [xDir, adx, yDir, ady],
            [yDir, ady, xDir, adx]
        ];
        for (const [firstDir, firstSteps, secondDir, secondSteps] of decompositions) {
            const midX = sim.pointerX + DIRECTIONS[firstDir].dx * firstSteps;
            const midY = sim.pointerY + DIRECTIONS[firstDir].dy * firstSteps;
            const touchedExcludingDest = [
                ...moveTouchedCells(sim.pointerX, sim.pointerY, firstDir, firstSteps),
                ...moveTouchedCells(midX, midY, secondDir, secondSteps)
            ].slice(0, -1);
            if (!hasOverwrite(sim, remaining, touchedExcludingDest)) {
                tier2NoSet.push({
                    movement: [
                        { type: 'move', direction: firstDir, steps: firstSteps },
                        { type: 'move', direction: secondDir, steps: secondSteps }
                    ],
                    cost: 2, kind: 'move2'
                });
                break;
            }
        }
    }
    for (let hopIndex = 0; hopIndex < FIXED_LOCATIONS.length; hopIndex++) {
        const hop = FIXED_LOCATIONS[hopIndex];
        if ((hop.x === sim.pointerX && hop.y === sim.pointerY) || (hop.x === destX && hop.y === destY)) continue;
        const built = colinearMove(hop.x, hop.y, destX, destY);
        if (!built) continue;
        const touchedExcludingDest = [gridIndex(hop.x, hop.y), ...built.touchedExcludingDest];
        if (hasOverwrite(sim, remaining, touchedExcludingDest)) continue;
        tier2NoSet.push({
            movement: [{ type: 'goto', location: hopIndex }, { type: 'move', direction: built.direction, steps: built.steps }],
            cost: 2, kind: 'hybrid'
        });
    }
    const tier2Set = setsNeeded === 1
        ? [{ movement: { type: 'goto', location: 'xy', x: destX, y: destY }, cost: 2, kind: 'teleport1set' }]
        : [];
    if (tier2NoSet.length > 0 || tier2Set.length > 0) {
        const kept = [];
        if (tier2NoSet.length > 0) kept.push(tier2NoSet.find(o => o.kind === 'move2') || tier2NoSet[0]);
        kept.push(...tier2Set);
        return withOverwriteBranch(kept, moveCandidate, sim, remaining);
    }

    const tier3 = [];
    for (const [hopX, hopY] of [[destX, sim.varY], [sim.varX, destY]]) {
        const built = colinearMove(hopX, hopY, destX, destY);
        if (!built) continue;
        const touchedExcludingDest = [gridIndex(hopX, hopY), ...built.touchedExcludingDest];
        if (hasOverwrite(sim, remaining, touchedExcludingDest)) continue;
        tier3.push({
            movement: [{ type: 'goto', location: 'xy', x: hopX, y: hopY }, { type: 'move', direction: built.direction, steps: built.steps }],
            cost: 3, kind: 'hybrid1set'
        });
    }
    tier3.push({ movement: { type: 'goto', location: 'xy', x: destX, y: destY }, cost: 3, kind: 'teleport2set' });
    return withOverwriteBranch(tier3, moveCandidate, sim, remaining);
};

// All stroke and travel pairs, cheapest travel then longest stroke first.
export const generateNodeActions = (sim, remaining) => {
    const nodeActions = [];
    for (const node of generateStrokeNodes(remaining, sim.validPoints)) {
        for (const travel of evaluateTravelOptions(sim, remaining, node.x1, node.y1)) {
            nodeActions.push({ node, travel, travelCost: travel.cost });
        }
    }
    return nodeActions.sort((a, b) => (a.travelCost - b.travelCost) || (b.node.steps - a.node.steps));
};

// Executes travel then stroke, returning a new state.
export const applyNodeAction = (sim, remaining, nodeAction) => {
    let cur = { sim, remaining };
    const { travel, node } = nodeAction;
    const membershipChanged = [];

    if (Array.isArray(travel.movement)) {
        for (const step of travel.movement) {
            cur = applyActionCore(cur.sim, cur.remaining, { color: cur.sim.pointerColor, movement: step });
            membershipChanged.push(...cur.membershipChanged);
        }
    } else if (travel.movement) {
        cur = applyActionCore(cur.sim, cur.remaining, { color: cur.sim.pointerColor, movement: travel.movement });
        membershipChanged.push(...cur.membershipChanged);
    }

    const strokeTouched = node.p1 === node.p2 ? [] : moveTouchedCells(node.x1, node.y1, node.direction, node.steps);
    const strokeAlreadyPainted = cur.sim.pointerColor === node.color
        && (node.p1 === node.p2 || strokeTouched.every(idx => !cur.remaining.has(idx)));

    if (!strokeAlreadyPainted) {
        const strokeMovement = node.p1 === node.p2 ? null : { type: 'move', direction: node.direction, steps: node.steps };
        cur = applyActionCore(cur.sim, cur.remaining, { color: node.color, movement: strokeMovement });
        membershipChanged.push(...cur.membershipChanged);
    }

    cur.sim.validPoints = refreshValidPoints(cur.sim, cur.remaining, membershipChanged);
    return { sim: cur.sim, remaining: cur.remaining };
};

/**
 * Applies one color change and movement to a copy of the state.
 * Consecutive same-direction Moves are merged so costs stay accurate.
 */
const applyActionCore = (sim, remaining, action) => {
    const next = {
        grid: sim.grid.slice(),
        pointerX: sim.pointerX, pointerY: sim.pointerY, pointerColor: sim.pointerColor,
        redReg: sim.redReg, greenReg: sim.greenReg, blueReg: sim.blueReg,
        varX: sim.varX, varY: sim.varY,
        steps: sim.steps.slice(), stepCount: sim.stepCount,
        lastMove: sim.lastMove,
        colorCounts: new Map(sim.colorCounts),
        uniqueColorCount: sim.uniqueColorCount,
        validPoints: sim.validPoints,
        target: sim.target
    };
    const nextRemaining = new Map(remaining);
    const touched = [];

    if (action.color !== next.pointerColor) {
        const change = colorChangeCost(next, action.color);
        next.steps.push(...change.steps);
        next.stepCount += change.cost;
        next.redReg = change.redReg; next.greenReg = change.greenReg; next.blueReg = change.blueReg;
        next.pointerColor = action.color;
        next.lastMove = null;
        touched.push(gridIndex(next.pointerX, next.pointerY));
    }

    if (action.movement === null) {
    } else if (action.movement.type === 'move') {
        const { dx, dy } = DIRECTIONS[action.movement.direction];
        for (let i = 0; i < action.movement.steps; i++) {
            const nx = next.pointerX + dx, ny = next.pointerY + dy;
            if (nx < 0 || nx > 7 || ny < 0 || ny > 7) break;
            next.pointerX = nx; next.pointerY = ny;
            touched.push(gridIndex(nx, ny));
        }

        const merged = next.lastMove && next.lastMove.direction === action.movement.direction
            && next.lastMove.steps + action.movement.steps <= 7;

        if (merged) {
            next.steps.pop();
            const combinedSteps = next.lastMove.steps + action.movement.steps;
            next.steps.push({ type: 'move', direction: action.movement.direction, steps: combinedSteps });
            next.lastMove = { direction: action.movement.direction, steps: combinedSteps };
        } else {
            next.steps.push({ type: 'move', direction: action.movement.direction, steps: action.movement.steps });
            next.lastMove = { direction: action.movement.direction, steps: action.movement.steps };
            next.stepCount += 1;
        }
    } else if (action.movement.location === 'xy') {
        if (next.varX !== action.movement.x) { next.steps.push({ type: 'setVar', axis: 'x', value: action.movement.x }); next.varX = action.movement.x; next.stepCount++; }
        if (next.varY !== action.movement.y) { next.steps.push({ type: 'setVar', axis: 'y', value: action.movement.y }); next.varY = action.movement.y; next.stepCount++; }
        next.pointerX = action.movement.x; next.pointerY = action.movement.y;
        next.steps.push({ type: 'goto', location: GOTO_XY });
        next.lastMove = null;
        touched.push(gridIndex(next.pointerX, next.pointerY));
        next.stepCount += 1;
    } else {
        const dest = FIXED_LOCATIONS[action.movement.location];
        next.pointerX = dest.x; next.pointerY = dest.y;
        next.steps.push({ type: 'goto', location: action.movement.location });
        next.lastMove = null;
        touched.push(gridIndex(next.pointerX, next.pointerY));
        next.stepCount += 1;
    }

    const membershipChanged = [];

    for (const idx of touched) {
        const wasRemaining = remaining.has(idx);
        const previousColor = wasRemaining ? remaining.get(idx) : null;

        next.grid[idx] = next.pointerColor;
        const isNowCorrect = next.grid[idx] === next.target[idx];

        if (wasRemaining && isNowCorrect) {
            nextRemaining.delete(idx);
            const count = next.colorCounts.get(previousColor) - 1;
            if (count <= 0) { next.colorCounts.delete(previousColor); next.uniqueColorCount--; }
            else next.colorCounts.set(previousColor, count);
            membershipChanged.push(idx);
        } else if (!wasRemaining && !isNowCorrect) {
            const color = next.target[idx];
            nextRemaining.set(idx, color);
            const count = (next.colorCounts.get(color) || 0) + 1;
            next.colorCounts.set(color, count);
            if (count === 1) next.uniqueColorCount++;
            membershipChanged.push(idx);
        }
    }

    return { sim: next, remaining: nextRemaining, membershipChanged };
};

// Recomputes validity only around cells that changed.
const refreshValidPoints = (sim, remaining, membershipChanged) => {
    if (membershipChanged.length === 0) return sim.validPoints;

    const validPoints = new Map(sim.validPoints);
    const toRefresh = new Set();
    for (const idx of membershipChanged) {
        toRefresh.add(idx);
        const x = idx % 8, y = Math.floor(idx / 8);
        for (const { dx, dy } of DIRECTIONS) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || nx > 7 || ny < 0 || ny > 7) continue;
            toRefresh.add(gridIndex(nx, ny));
        }
    }
    for (const idx of toRefresh) {
        if (remaining.has(idx)) validPoints.set(idx, computePointValidity(idx, remaining, sim.target));
        else validPoints.delete(idx);
    }
    return validPoints;
};

// Converts steps to instruction bytes (opcode << 3 | parameter).
export const encodeSteps = steps => steps.map(step => {
    let instr, param;
    switch (step.type) {
        case 'setReg':
            instr = step.channel === 'r' ? OPCODE.setRed : step.channel === 'g' ? OPCODE.setGreen : OPCODE.setBlue;
            param = step.value;
            break;
        case 'setVar':
            instr = step.axis === 'x' ? OPCODE.setX : OPCODE.setY;
            param = step.value;
            break;
        case 'fill': instr = OPCODE.fill; param = step.mask; break;
        case 'color': instr = OPCODE.color; param = step.mask; break;
        case 'move': instr = OPCODE.move + step.direction; param = step.steps; break;
        case 'goto': instr = OPCODE.goto; param = step.location; break;
        default: instr = OPCODE.end; param = 0;
    }
    return (instr << 3) | param;
});

/**
 * Estimates instructions still needed; a branch is cut when
 * stepCount >= bestStepCount - estimate.
 */
export const computePruneIndex = (sim, nodeColor) => {
    const { r, g, b } = unpackColor(nodeColor);
    const newByChannel = {
        r: r !== 0 ? r : sim.redReg,
        g: g !== 0 ? g : sim.greenReg,
        b: b !== 0 ? b : sim.blueReg
    };
    const channelsNeedingChange = ['r', 'g', 'b'].filter(channel => {
        return [...sim.colorCounts.keys()].some(packed => {
            const value = channel === 'r' ? (packed >> 6) & 7 : channel === 'g' ? (packed >> 3) & 7 : packed & 7;
            return value !== 0 && value !== newByChannel[channel];
        });
    }).length;

    const ownColorCount = sim.colorCounts.get(nodeColor) || 0;
    const stillNeededElsewhere = ownColorCount > 1;
    const resolvedBySelfAlone = ownColorCount === 1;

    const remainingColors = sim.uniqueColorCount - (resolvedBySelfAlone ? 1 : 0);
    const freeColorLoadDiscount = stillNeededElsewhere ? 1 : 0;

    return 2 * remainingColors + channelsNeedingChange - freeColorLoadDiscount;
};

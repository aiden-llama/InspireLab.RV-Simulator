// Search worker: follows one branch of the search and returns the other
// branches for the pool to distribute.

import {
    buildFirstMove, initRemaining,
    generateNodeActions, applyNodeAction, computePruneIndex,
    MAX_PROGRAM_STEPS
} from '../compiler/search.js';

const YIELD_INTERVAL_MS = 50;  // max compute time before yielding; keep well below PONG_TIMEOUT_MS

let bestView = null;

let maxSearchSteps = MAX_PROGRAM_STEPS;

// Handles INIT, PING and RUN messages from the pool.
self.onmessage = e => {
    const { taskId, type, payload } = e.data;

    if (type === 'INIT') {
        bestView = new Int32Array(e.data.sharedBestBuffer);
        maxSearchSteps = e.data.maxSearchSteps || MAX_PROGRAM_STEPS;
        return;
    }
    if (type === 'PING') { self.postMessage({ taskId, type: 'PONG' }); return; }
    if (type !== 'RUN') return;

    runTask(taskId, payload).catch(err => {
        self.postMessage({ taskId, type: 'ERROR', error: err?.message || 'Search worker failed.' });
    });
};

// Periodically yields so PINGs can be answered.
const maybeYield = async ref => {
    if (performance.now() - ref.at < YIELD_INTERVAL_MS) return;
    await new Promise(resolve => setTimeout(resolve, 0));
    ref.at = performance.now();
};

// Adopts a better bound found by another worker.
const syncBest = best => {
    const shared = Atomics.load(bestView, 0);
    if (shared < best.stepCount) best.stepCount = shared;
};

// Packs the remaining-cell map into typed arrays.
const encodeRemaining = remaining => {
    const remainingIdx = new Uint8Array(remaining.size);
    const remainingCol = new Uint16Array(remaining.size);
    let i = 0;
    for (const [cellIndex, color] of remaining) {
        remainingIdx[i] = cellIndex;
        remainingCol[i] = color;
        i++;
    }
    return { remainingIdx, remainingCol };
};

// Builds a new starting state or restores a relayed one.
const resolveStartState = payload => {
    if (payload.kind === 'relay') {
        const { remainingIdx, remainingCol } = payload;
        const remaining = new Map();
        for (let i = 0; i < remainingIdx.length; i++) remaining.set(remainingIdx[i], remainingCol[i]);
        return { sim: payload.sim, remaining };
    }

    const target = payload.target;
    const sim = buildFirstMove(payload.fillColor, target, payload.startX, payload.startY);
    const { remaining, colorCounts, uniqueColorCount, validPoints } = initRemaining(sim.grid, target);
    sim.colorCounts = colorCounts;
    sim.uniqueColorCount = uniqueColorCount;
    sim.validPoints = validPoints;
    return { sim, remaining };
};

// Records a finished branch, or saves a promising one for another worker.
const relayOrResolve = (branch, best, collected) => {
    if (branch.remaining.size === 0) {
        if (branch.sim.stepCount < best.stepCount) {
            best.stepCount = branch.sim.stepCount;
            best.steps = branch.sim.steps;
        }
        return;
    }
    const pruneIndex = computePruneIndex(branch.sim, branch.sim.pointerColor);
    if (branch.sim.stepCount < best.stepCount - pruneIndex) {
        const { remainingIdx, remainingCol } = encodeRemaining(branch.remaining);
        collected.push({ sim: branch.sim, remainingIdx, remainingCol });
    }
};

// Walks a branch, cheapest action first, until solved or pruned.
const runTask = async (taskId, payload) => {
    let { sim, remaining } = resolveStartState(payload);
    const best = { stepCount: Atomics.load(bestView, 0), steps: null };
    const collected = [];
    const lastYieldAt = { at: performance.now() };

    while (true) {
        if (remaining.size === 0) {
            if (sim.stepCount < best.stepCount) {
                best.stepCount = sim.stepCount;
                best.steps = sim.steps;
            }
            break;
        }

        syncBest(best);

        if (sim.stepCount >= maxSearchSteps) break;

        const viableActions = generateNodeActions(sim, remaining).filter(
            ({ node }) => sim.stepCount < best.stepCount - computePruneIndex(sim, node.color)
        );
        if (viableActions.length === 0) break;

        const [continueNodeAction, ...siblingNodeActions] = viableActions;

        siblingNodeActions.forEach(nodeAction => {
            relayOrResolve(applyNodeAction(sim, remaining, nodeAction), best, collected);
        });

        ({ sim, remaining } = applyNodeAction(sim, remaining, continueNodeAction));
        await maybeYield(lastYieldAt);
    }

    self.postMessage({
        taskId, type: 'RESULT',
        data: {
            found: best.steps ? { stepCount: best.stepCount, steps: best.steps } : null,
            relays: collected
        }
    });
};

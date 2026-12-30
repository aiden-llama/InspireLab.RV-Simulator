// Coordinates the search: dispatches work to the pool and tracks the best solution.

import { HOME, OPCODE } from '../vm.js';
import { createWorkerPool } from './searchPool.js';
import {
    resolveFillCandidates, buildFillOnly, simulateFilledGrid, computeRemainingCells, encodeSteps,
    filterValidStartPoints, MAX_PROGRAM_STEPS, computeInitialBestStepCount
} from '../compiler/search.js';
import { getMaxSearchSteps, getStaleExitThreshold } from '../compiler/compilerSettings.js';

// Encodes the best solution into 28 bytes with End and zero padding.
const buildPaddedProgram = steps => {
    if (!steps) return null;

    const raw = encodeSteps(steps).slice(0, MAX_PROGRAM_STEPS);
    const bytes = raw.slice();
    if (bytes.length < MAX_PROGRAM_STEPS) bytes.push(OPCODE.end << 3);
    while (bytes.length < MAX_PROGRAM_STEPS) bytes.push(0b00000000);

    return { bytes, rawCost: raw.length };
};

// Searches one start point, dispatching returned branches until none remain.
const runStartingNode = (pool, startPayload, sharedBest, publishBest, reportTrial) => new Promise(resolve => {
    let pending = 0;

    const dispatch = payload => {
        pending++;
        pool.enqueueTask(payload, { immediate: true }).then(({ found, relays }) => {
            const improved = !!found && found.stepCount < sharedBest.bestStepCount;
            if (improved) {
                sharedBest.bestStepCount = found.stepCount;
                sharedBest.bestSteps = found.steps;
                publishBest(found.stepCount);
            }
            for (const relay of relays) dispatch({ kind: 'relay', ...relay });
            reportTrial(improved);
        }).catch(() => {
        }).finally(() => {
            pending--;
            if (pending === 0) resolve();
        });
    };

    dispatch(startPayload);
});

/**
 * Tries every fill color and start point in parallel.
 * Returns { promise, stop }.
 */
export const runCompiler = (canvasData, { onTrial, onWorkerTimeout } = {}) => {
    const target = Uint16Array.from(canvasData);
    const candidates = resolveFillCandidates(target);

    const maxSearchSteps = getMaxSearchSteps();
    const initialBestStepCount = computeInitialBestStepCount(maxSearchSteps);
    const staleExitThreshold = getStaleExitThreshold();

    // Best step count shared with workers (needs cross-origin isolation).
    const sharedBestBuffer = new SharedArrayBuffer(4);
    const sharedBestView = new Int32Array(sharedBestBuffer);
    Atomics.store(sharedBestView, 0, initialBestStepCount);
    const publishBest = value => Atomics.store(sharedBestView, 0, value);

    const pool = createWorkerPool(new URL('./searchWorker.js', import.meta.url), {
        sharedBestBuffer,
        maxSearchSteps,
        onPoolEvent: event => {
            if (event.type === 'worker-unresponsive') onWorkerTimeout?.();
        }
    });

    let stopped = false;
    let staleExited = false;
    const halted = () => stopped || staleExited;

    let trial = 0;
    let staleCount = 0;
    const sharedBest = { bestStepCount: initialBestStepCount, bestSteps: null };
    const reportTrial = improved => {
        trial++;
        staleCount = improved ? 0 : staleCount + 1;
        onTrial?.(trial, sharedBest.bestStepCount);

        if (!staleExited && staleCount >= staleExitThreshold) {
            staleExited = true;
            pool.terminate();
        }
    };

    const run = async () => {
        // Searches one fill color's start points in sequence.
        const runCandidateColor = async fillColor => {
            if (halted()) return;

            const fillOnly = buildFillOnly(fillColor);
            if (fillOnly.stepCount >= sharedBest.bestStepCount) return;

            const remainingCells = computeRemainingCells(simulateFilledGrid(fillColor), target);
            const startPoints = remainingCells.length > 0
                ? filterValidStartPoints(remainingCells, target)
                : [{ x: HOME.x, y: HOME.y }];

            for (const start of startPoints) {
                if (halted()) return;

                await runStartingNode(pool, {
                    kind: 'start', fillColor, startX: start.x, startY: start.y, target
                }, sharedBest, publishBest, reportTrial);
            }
        };

        await Promise.all(candidates.map(runCandidateColor));

        pool.terminate();

        const program = buildPaddedProgram(sharedBest.bestSteps);
        return {
            bestCost: sharedBest.bestStepCount,
            bestProg: program ? program.bytes : null,
            bestRawCost: program ? program.rawCost : 0,
            wasStopped: stopped,
            staleExited,
            maxSteps: maxSearchSteps
        };
    };

    return {
        promise: run(),
        stop: () => { stopped = true; pool.terminate(); }
    };
};

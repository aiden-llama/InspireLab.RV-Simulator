// Compiler Settings tab: canvas color analysis and user-adjustable search options.

import { state } from '../utils/state.js';
import {
    MAX_PROGRAM_STEPS,
    DEFAULT_PRUNE_FILL_MIN_RATIO, DEFAULT_PRUNE_FILL_MIN_GRIDS, DEFAULT_PRUNE_FILL_KEEP_BEST,
    DEFAULT_STALE_EXIT
} from './compilerDefaults.js';

// Returns [color, count] pairs for the canvas, most frequent first.
export const computeColorFrequencies = (canvasData = state.canvasData) => {
    const counts = new Map();
    for (let i = 0; i < canvasData.length; i++) {
        const packed = canvasData[i];
        counts.set(packed, (counts.get(packed) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
};

// Formats a dropdown entry as "r,g,b (count)".
const formatColorOption = (packed, count) => {
    const r = (packed >> 6) & 7;
    const g = (packed >> 3) & 7;
    const b = packed & 7;
    return `${r},${g},${b} (${count})`;
};

const FILL_INFO = 'Selects a desired fill color to test with.\n"Auto" automatically takes colors that fit the criteria as fill candidates to test.';  // tooltip text

const PRUNE_FILL_MIN_RATIO_INFO = 'Auto test fill setting.\nA color must cover at least (N/colors) of the grid to be treated as a fill candidate.';  // tooltip text
const PRUNE_FILL_MIN_GRIDS_INFO = 'Auto test fill setting.\nA color must cover at least N cells to be treated as a fill candidate.';  // tooltip text
const PRUNE_FILL_KEEP_BEST_INFO = 'Auto test fill setting.\nOnly the top N fill candidates by frequency are kept.';  // tooltip text

const MAX_SEARCH_STEPS_CEILING = MAX_PROGRAM_STEPS;  // upper limit of the Max Search Steps input
const MAX_SEARCH_STEPS_INFO = 'The compiler will only accept solutions below N instructions (up to hardware limit of 28).\nLower if you expect a shorter solution.';  // tooltip text

const STALE_EXIT_INFO = 'The compiler will end early if no shorter solution was found in N trials.\nRaise for a more exhaustive search; Lower to accept a plateaued result sooner.';  // tooltip text

// Kept here so values survive the panel being rebuilt.
const pruneFillSettings = {
    minRatio: DEFAULT_PRUNE_FILL_MIN_RATIO,
    minGrids: DEFAULT_PRUNE_FILL_MIN_GRIDS,
    keepBest: DEFAULT_PRUNE_FILL_KEEP_BEST
};
let maxSearchSteps = MAX_SEARCH_STEPS_CEILING;
let staleExitThreshold = DEFAULT_STALE_EXIT;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Builds a setting label with its info tooltip.
const buildSettingLabel = (text, infoText) => {
    const label = document.createElement('span');
    label.className = 'setting-label';
    label.append(text);

    const infoIcon = document.createElement('span');
    infoIcon.className = 'info-icon';
    infoIcon.textContent = 'i';
    infoIcon.title = infoText;
    label.appendChild(infoIcon);

    return label;
};

// Builds the Fill Candidate dropdown row.
const buildFillCandidateRow = frequencies => {
    const row = document.createElement('div');
    row.className = 'setting-row';
    row.appendChild(buildSettingLabel('Fill Candidate', FILL_INFO));

    const select = document.createElement('select');
    select.id = 'fillCandidateSelect';

    const autoOption = document.createElement('option');
    autoOption.value = 'auto';
    autoOption.textContent = 'Auto';
    select.appendChild(autoOption);

    for (const [packed, count] of frequencies) {
        const option = document.createElement('option');
        option.value = String(packed);
        option.textContent = formatColorOption(packed, count);
        select.appendChild(option);
    }

    row.appendChild(select);
    return { row, select };
};

// Builds a numeric setting row; onChange receives a clamped value.
const buildNumberSettingRow = ({ id, labelText, infoText, value, min, max, step, onChange }) => {
    const row = document.createElement('div');
    row.className = 'setting-row';
    row.appendChild(buildSettingLabel(labelText, infoText));

    const input = document.createElement('input');
    input.type = 'number';
    input.id = id;
    input.className = 'setting-input';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => {
        if (input.value.trim() === '') return;
        const parsed = Number(input.value);
        if (Number.isFinite(parsed)) onChange(clamp(parsed, min, max));
    });

    row.appendChild(input);
    return { row, input };
};

// Enables or greys out setting rows.
const setRowsEnabled = (inputs, enabled) => {
    for (const input of inputs) {
        input.disabled = !enabled;
        input.closest('.setting-row').classList.toggle('is-disabled', !enabled);
    }
};

// Rebuilds the Settings tab, keeping previous choices.
export const renderFillCandidateSetting = (container = document.getElementById('settingsFields')) => {
    if (!container) return;

    const previousSelect = document.getElementById('fillCandidateSelect');
    const previousValue = previousSelect ? previousSelect.value : null;

    const frequencies = computeColorFrequencies();
    const { row: fillRow, select } = buildFillCandidateRow(frequencies);

    const stillValid = previousValue !== null && [...select.options].some(o => o.value === previousValue);
    select.value = stillValid ? previousValue : 'auto';

    const { row: gridsRow, input: gridsInput } = buildNumberSettingRow({
        id: 'pruneFillMinGrids', labelText: '・Auto: Min Fill Cells', infoText: PRUNE_FILL_MIN_GRIDS_INFO,
        value: pruneFillSettings.minGrids, min: 0, max: 64, step: 1,
        onChange: value => { pruneFillSettings.minGrids = Math.round(value); }
    });
    const { row: ratioRow, input: ratioInput } = buildNumberSettingRow({
        id: 'pruneFillMinRatio', labelText: '・Auto: Min Fill Ratio', infoText: PRUNE_FILL_MIN_RATIO_INFO,
        value: pruneFillSettings.minRatio, min: 0, max: 1, step: 0.05,
        onChange: value => { pruneFillSettings.minRatio = value; }
    });
    const { row: keepRow, input: keepInput } = buildNumberSettingRow({
        id: 'pruneFillKeepBest', labelText: '・Auto: Max Candidates', infoText: PRUNE_FILL_KEEP_BEST_INFO,
        value: pruneFillSettings.keepBest, min: 1, max: 10, step: 1,
        onChange: value => { pruneFillSettings.keepBest = Math.round(value); }
    });
    const pruneFillInputs = [ratioInput, gridsInput, keepInput];

    const { row: maxStepsRow } = buildNumberSettingRow({
        id: 'maxSearchSteps', labelText: 'Max Search Steps', infoText: MAX_SEARCH_STEPS_INFO,
        value: maxSearchSteps, min: 1, max: MAX_SEARCH_STEPS_CEILING, step: 1,
        onChange: value => { maxSearchSteps = Math.round(value); }
    });
    const { row: staleExitRow } = buildNumberSettingRow({
        id: 'staleExitThreshold', labelText: 'Stale Exit', infoText: STALE_EXIT_INFO,
        value: staleExitThreshold, min: 1, max: 1000000, step: 1,
        onChange: value => { staleExitThreshold = Math.round(value); }
    });

    container.innerHTML = '';
    container.appendChild(maxStepsRow);
    container.appendChild(fillRow);
    container.appendChild(gridsRow);
    container.appendChild(ratioRow);
    container.appendChild(keepRow);
    container.appendChild(staleExitRow);

    setRowsEnabled(pruneFillInputs, select.value === 'auto');
    select.addEventListener('change', () => setRowsEnabled(pruneFillInputs, select.value === 'auto'));
};

// Returns 'auto' or the chosen packed color.
export const getSelectedFillCandidate = () => {
    const select = document.getElementById('fillCandidateSelect');
    if (!select || select.value === 'auto') return 'auto';
    return Number(select.value);
};

// Returns a copy of the Auto fill thresholds.
export const getPruneFillSettings = () => ({ ...pruneFillSettings });

// Returns the instruction cap.
export const getMaxSearchSteps = () => maxSearchSteps;

// Returns the stale-exit trial count.
export const getStaleExitThreshold = () => staleExitThreshold;

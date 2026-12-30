// Compiler window UI: tabs, buttons, console output and running a compilation.

import { state } from '../utils/state.js';
import { renderFillCandidateSetting, getMaxSearchSteps } from './compilerSettings.js';
import { runCompiler } from './searchManager.js';

let currentCompilation = null;
let isCompiling = false;

// Wires up the Compile button and compiler window controls.
export const initCompiler = () => {
    const compileBtn = document.getElementById('compileBtn');
    const modal = document.getElementById('exportModal');
    const compileTabBtn = document.getElementById('compileTabBtn');
    const settingsTabBtn = document.getElementById('settingsTabBtn');
    const compilePane = document.getElementById('compilePane');
    const settingsPane = document.getElementById('settingsPane');
    const consoleLogEl = document.getElementById('compileLog');
    const statusEl = document.getElementById('compileStatus');
    const outEl = document.getElementById('compileOutput');
    const startBtn = document.getElementById('compileStartBtn');
    const stopBtn = document.getElementById('compileStopBtn');
    const runBtn = document.getElementById('compileRunBtn');
    const copyBtn = document.getElementById('compileCopyBtn');
    const resetBtn = document.getElementById('compileResetBtn');
    const closeBtn = document.getElementById('compileCloseBtn');

    const updateResetState = () => { resetBtn.disabled = consoleLogEl.childElementCount === 0; };

    // Switches between the Compile and Settings tabs.
    const setActiveTab = tab => {
        const onCompile = tab === 'compile';
        compilePane.classList.toggle('hidden', !onCompile);
        settingsPane.classList.toggle('hidden', onCompile);
        compileTabBtn.classList.toggle('active-tool', onCompile);
        settingsTabBtn.classList.toggle('active-tool', !onCompile);
    };

    // Restores the not-compiling button layout.
    const showIdleControls = () => {
        isCompiling = false;
        startBtn.classList.remove('hidden');
        stopBtn.classList.add('hidden');
        stopBtn.disabled = false;
        stopBtn.textContent = '🛑 Stop';
    };

    // Stops any running compilation immediately.
    const killCompilation = () => {
        if (currentCompilation) { currentCompilation.stop(); currentCompilation = null; }
        showIdleControls();
    };

    compileTabBtn.addEventListener('click', () => setActiveTab('compile'));
    settingsTabBtn.addEventListener('click', () => setActiveTab('settings'));

    compileBtn.addEventListener('click', () => {
        modal.classList.remove('hidden');
        setActiveTab('compile');
        updateResetState();

        // Re-read canvas colors each time the window opens.
        renderFillCandidateSetting();
    });

    closeBtn.addEventListener('click', () => {
        killCompilation();
        modal.classList.add('hidden');
    });

    startBtn.addEventListener('click', () => {
        if (isCompiling) return;
        consoleLogEl.innerHTML = '';
        isCompiling = true;

        startBtn.classList.add('hidden');
        stopBtn.classList.remove('hidden');
        stopBtn.disabled = false;
        stopBtn.textContent = '🛑 Stop';

        runBtn.disabled = true;
        copyBtn.disabled = true;
        outEl.classList.add('hidden');
        outEl.value = '';

        statusEl.textContent = 'Initializing Search...';
        statusEl.style.color = '#aaa';

        startCompilation();
    });

    stopBtn.addEventListener('click', () => {
        if (stopBtn.disabled || !currentCompilation) return;
        currentCompilation.stop();
        stopBtn.disabled = true;
        stopBtn.textContent = 'Stopping...';
    });

    resetBtn.addEventListener('click', () => {
        if (resetBtn.disabled) return;
        consoleLogEl.innerHTML = '';
        statusEl.textContent = 'Ready to compile.';
        statusEl.style.color = '#aaa';
        outEl.classList.add('hidden');
        outEl.value = '';
        runBtn.disabled = true;
        copyBtn.disabled = true;
        updateResetState();
    });

    copyBtn.addEventListener('click', () => {
        if (!copyBtn.disabled) navigator.clipboard.writeText(outEl.value);
    });

    runBtn.addEventListener('click', () => {
        if (runBtn.disabled) return;
        document.getElementById('btnReset').click();
        const binText = outEl.value;
        modal.classList.add('hidden');
        document.querySelector('[data-mode="B"]').click();

        const ta = document.getElementById('binaryTextarea');
        ta.value = binText;
        document.getElementById('applyTextBtn').click();
    });
};

// Appends a line to the compiler console and scrolls to it.
const logConsoleLine = (text, className = '', color = '') => {
    const consoleLogEl = document.getElementById('compileLog');
    const consoleContainer = document.getElementById('compileConsole');
    const div = document.createElement('div');
    if (className) div.className = className;
    if (color) div.style.color = color;
    div.textContent = text;
    consoleLogEl.appendChild(div);
    if (consoleLogEl.childElementCount > 35) consoleLogEl.removeChild(consoleLogEl.firstChild);  // max console lines kept
    consoleContainer.scrollTop = consoleContainer.scrollHeight;
    document.getElementById('compileResetBtn').disabled = false;
};

// Runs the compiler on the canvas and reports progress and results.
const startCompilation = () => {
    const statusEl = document.getElementById('compileStatus');
    const outEl = document.getElementById('compileOutput');
    const runBtn = document.getElementById('compileRunBtn');
    const copyBtn = document.getElementById('compileCopyBtn');
    const startBtn = document.getElementById('compileStartBtn');
    const stopBtn = document.getElementById('compileStopBtn');

    // Returns the window to idle.
    const finish = () => {
        isCompiling = false;
        currentCompilation = null;
        startBtn.classList.remove('hidden');
        stopBtn.classList.add('hidden');
        stopBtn.disabled = false;
        stopBtn.textContent = '🛑 Stop';
    };

    // Reports a compiler error and ends the run.
    const fail = message => {
        logConsoleLine(`> ERROR: ${message}`, 'log-error');
        statusEl.textContent = 'Compiler error - see console.';
        statusEl.style.color = '#ff6b6b';
        runBtn.disabled = true;
        copyBtn.disabled = true;
        finish();
    };

    const noSolutionSentinel = getMaxSearchSteps() + 1;
    const stepsLabel = cost => (cost < noSolutionSentinel ? cost : 'N/A');

    logConsoleLine('Initializing Compiler...', '', '#5fdf5f');

    try {
        currentCompilation = runCompiler(state.canvasData, {
            onTrial: (n, bestCost) => {
                logConsoleLine(`Trial #${n}, Steps: ${stepsLabel(bestCost)}`);
                statusEl.textContent = `Trial #${n} | Current Best: ${stepsLabel(bestCost)}`;
            },
            onWorkerTimeout: () => {
                logConsoleLine('Error: Worker timed out, retrying...', 'log-error');
            }
        });
    } catch (err) {
        fail(err?.message || 'Failed to start the compiler.');
        return;
    }

    currentCompilation.promise.then(result => {
        const verb = result.wasStopped ? 'terminated' : 'complete';
        logConsoleLine(`Compilation ${verb}. Steps: ${stepsLabel(result.bestCost)}`, result.wasStopped ? 'log-error' : '');

        if (!result.bestProg || result.bestCost >= result.maxSteps + 1) {
            statusEl.textContent = `Error: Sequence could not complete within the ${result.maxSteps} step limit.`;
            statusEl.style.color = '#ff6b6b';
            runBtn.disabled = true;
            copyBtn.disabled = true;
            finish();
            return;
        }

        statusEl.textContent = `Compilation ${verb === 'complete' ? 'Success' : 'Stopped'}! Instructions: ${result.bestRawCost}/28`;
        statusEl.style.color = '#5fdf5f';
        outEl.classList.remove('hidden');
        runBtn.disabled = false;
        copyBtn.disabled = false;

        // Format the 28 bytes as 4 pages of "5-bit 3-bit" text.
        let lines = [];
        for (let p = 0; p < 4; p++) {
            for (let r = 0; r < 7; r++) {
                const byte = result.bestProg[p * 7 + r] ?? 0;
                const bin = byte.toString(2).padStart(8, '0');
                lines.push(bin.substring(0, 5) + ' ' + bin.substring(5, 8));
            }
            if (p < 3) lines.push('');
        }
        outEl.value = lines.join('\n');

        finish();
    }).catch(err => {
        fail(err?.message || 'The compiler failed.');
    });
};

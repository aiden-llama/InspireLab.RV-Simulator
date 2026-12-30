// Coding Space: program editor and step-by-step simulator of the hardware.

import { state } from '../utils/state.js';
import { packColor } from '../utils/color.js';
import { buildGridDOM, gridPosToIndex, applyPixelColor } from '../utils/grid.js';
import { playNote, noteFreqs, noteNames } from '../utils/audio.js';
import { DEFAULT_REG, DEFAULT_VAR, HOME, OPCODE, DIRECTIONS, FIXED_LOCATIONS, GOTO_XY } from '../vm.js';

const instructionList = [
    { name: "Fill", instr: OPCODE.fill, paramType: "rgb" },
    { name: "Color", instr: OPCODE.color, paramType: "rgb" },
    { name: "Sound", instr: OPCODE.sound, paramType: "note" },
    { name: "Go to", instr: OPCODE.goto, paramType: "location" },
    { name: "Move N", instr: OPCODE.move, paramType: "steps" },
    { name: "Move NE", instr: OPCODE.move + 1, paramType: "steps" },
    { name: "Move E", instr: OPCODE.move + 2, paramType: "steps" },
    { name: "Move SE", instr: OPCODE.move + 3, paramType: "steps" },
    { name: "Move S", instr: OPCODE.move + 4, paramType: "steps" },
    { name: "Move SW", instr: OPCODE.move + 5, paramType: "steps" },
    { name: "Move W", instr: OPCODE.move + 6, paramType: "steps" },
    { name: "Move NW", instr: OPCODE.move + 7, paramType: "steps" },
    { name: "End", instr: OPCODE.end, paramType: "none" },
    { name: "Run at Page 1", instr: OPCODE.runPage, paramType: "value" },
    { name: "Run at Page 2", instr: OPCODE.runPage + 1, paramType: "value" },
    { name: "Run at Page 3", instr: OPCODE.runPage + 2, paramType: "value" },
    { name: "Run at Page 4", instr: OPCODE.runPage + 3, paramType: "value" },
    { name: "Set Blue", instr: OPCODE.setBlue, paramType: "value" },
    { name: "Set Green", instr: OPCODE.setGreen, paramType: "value" },
    { name: "Set Y", instr: OPCODE.setY, paramType: "value" },
    { name: "Set Red", instr: OPCODE.setRed, paramType: "value" },
    { name: "Set Loop", instr: OPCODE.setLoop, paramType: "value" },
    { name: "Set X", instr: OPCODE.setX, paramType: "value" },
];

const groupCodes = {
    '00': [OPCODE.fill, OPCODE.color, OPCODE.sound, OPCODE.goto],
    '01': [OPCODE.move, OPCODE.move + 1, OPCODE.move + 2, OPCODE.move + 3, OPCODE.move + 4, OPCODE.move + 5, OPCODE.move + 6, OPCODE.move + 7],
    '10': [OPCODE.end, OPCODE.runPage, OPCODE.runPage + 1, OPCODE.runPage + 2, OPCODE.runPage + 3],
    '11': [OPCODE.setRed, OPCODE.setGreen, OPCODE.setBlue, OPCODE.setX, OPCODE.setY, OPCODE.setLoop]
};

const locationNames = [...FIXED_LOCATIONS.map(l => l.name), null, null, "X,Y"];
const validTeleportParams = [0, 1, 2, 3, 4, 5, 6, 7];  // accepted Go-to parameters

let modeBActivePage = 0;

const toFlatIndex = (page, row) => page * 7 + row;

const intVal = id => parseInt(document.getElementById(id).value);

const getRadioValue = name => {
    const sel = document.querySelector(`input[name="${name}"]:checked`);
    return sel ? sel.value : 'before';
};

// Human-readable description of an instruction byte.
const getInstructionDesc = byte => {
    const instr = (byte >> 3) & 0x1F, param = byte & 7;
    const g = (instr >> 3) & 3, s = instr & 7;

    if (g === 0) {
        if (s === 0 || s === 2) {
            const parts = [(param >> 2) & 1 ? "Red" : "", (param >> 1) & 1 ? "Green" : "", param & 1 ? "Blue" : ""].filter(Boolean);
            return (s === 0 ? "Fill (" : "Color (") + (parts.length ? parts.join(", ") : "Blank") + ")";
        }
        if (s === 4) return `Sound (${noteNames[param]})`;
        if (s === 7) return `Go to (${locationNames[param]})`;
    } else if (g === 1) {
        return `Move ${DIRECTIONS[s].name} (${param})`;
    } else if (g === 2) {
        if (s === 0) return "End";
        if (s >= 1 && s <= 4) return `Run at Page ${s} (${param})`;
    } else if (g === 3) {
        const map = { 1: "Blue", 2: "Green", 3: "Y", 4: "Red", 5: "Loop", 6: "X" };
        if (map[s]) return `Set ${map[s]} = ${param}`;
    }
    return "?";
};

// True if the instruction is supported.
const isInstructionValid = (instr, param) => {
    const g = (instr >> 3) & 3, s = instr & 7;
    if (g === 0) return s === 0 || s === 2 || s === 4 || (s === 7 && validTeleportParams.includes(param));
    if (g === 1) return true;
    if (g === 2) return [0, 1, 2, 3, 4].includes(s);
    if (g === 3) return [1, 2, 3, 4, 5, 6].includes(s);
    return false;
};

// Returns the first invalid line, or null.
const validateProgram = prog => {
    for (let i = 0; i < 28; i++) {
        const byte = prog[i];
        const instr = (byte >> 3) & 0x1F, param = byte & 7;
        if (!isInstructionValid(instr, param)) return { error: `Line ${i + 1}: unsupported`, line: i };
    }
    return null;
};

// Writes one instruction from the Quick tool fields.
const handleQuickTool = () => {
    const page = intVal('q-page');
    const row = intVal('q-row');
    const fn = instructionList[intVal('q-func')];
    let param = 0;

    if (fn.paramType === 'rgb') {
        param = ((document.getElementById('tR')?.checked ? 1 : 0) << 2) | ((document.getElementById('tG')?.checked ? 1 : 0) << 1) | (document.getElementById('tB')?.checked ? 1 : 0);
    } else if (fn.paramType === 'location') {
        param = intVal('tLoc');
    } else if (fn.paramType === 'steps' || fn.paramType === 'value') {
        param = Math.max(0, Math.min(7, intVal('tVal') || 0));
    } else if (fn.paramType === 'note') {
        param = intVal('tNote');
    }
    state.programData[toFlatIndex(page, row)] = (fn.instr << 3) | param;
};

// Inserts a blank line, shifting later lines down.
const handleAddTool = () => {
    let idx = toFlatIndex(intVal('add-page'), intVal('add-row'));
    if (getRadioValue('add-ba') === 'after') idx++;
    if (idx > 27) idx = 27;
    const arr = Array.from(state.programData);
    arr.splice(idx, 0, 0); arr.pop();
    state.programData.set(arr);
};

// Deletes a line, shifting later lines up.
const handleRemoveTool = () => {
    const idx = toFlatIndex(intVal('rem-page'), intVal('rem-row'));
    const arr = Array.from(state.programData);
    arr.splice(idx, 1); arr.push(0);
    state.programData.set(arr);
};

// Moves a range of lines before or after another line.
const handleMoveTool = () => {
    let startIdx = toFlatIndex(intVal('mv-fpage'), intVal('mv-frow'));
    let endIdx = toFlatIndex(intVal('mv-tpage'), intVal('mv-trow'));
    const destIdx = toFlatIndex(intVal('mv-dpage'), intVal('mv-drow'));

    if (startIdx > endIdx) [startIdx, endIdx] = [endIdx, startIdx];

    const arr = Array.from(state.programData);
    const range = arr.splice(startIdx, endIdx - startIdx + 1);
    while (arr.length < 28) arr.push(0);

    let insertAt = getRadioValue('mv-ba') === 'before' ? destIdx : destIdx + 1;
    if (destIdx >= startIdx) insertAt -= range.length;
    insertAt = Math.max(0, Math.min(28 - range.length, insertAt));

    arr.splice(insertAt, 0, ...range);
    while (arr.length > 28) arr.pop();
    while (arr.length < 28) arr.push(0);
    state.programData.set(arr);
};

// Swaps two lines.
const handleSwapTool = () => {
    const i1 = toFlatIndex(intVal('sw-p1'), intVal('sw-r1'));
    const i2 = toFlatIndex(intVal('sw-p2'), intVal('sw-r2'));
    const tmp = state.programData[i1];
    state.programData[i1] = state.programData[i2];
    state.programData[i2] = tmp;
};

// Shows the panel for the selected tool.
const updateToolParams = () => {
    const tool = document.getElementById('toolSelector').value;
    ['toolQuick', 'toolAdd', 'toolRemove', 'toolMove', 'toolSwap'].forEach(t =>
        document.getElementById(t).classList.add('hidden')
    );
    document.getElementById('tool' + tool.charAt(0).toUpperCase() + tool.slice(1)).classList.remove('hidden');

    if (tool === 'quick') populateQuickFuncs(document.getElementById('q-group').value);
};

// Lists the functions in the selected instruction group.
const populateQuickFuncs = group => {
    const codes = groupCodes[group] || [];
    const funcSelect = document.getElementById('q-func');
    funcSelect.innerHTML = codes.map(code => {
        const fn = instructionList.find(f => f.instr === code);
        return fn ? `<option value="${instructionList.indexOf(fn)}">${fn.name}</option>` : '';
    }).join('');
    updateQuickParam();
};

// Shows the parameter input for the selected function.
const updateQuickParam = () => {
    const fn = instructionList[parseInt(document.getElementById('q-func')?.value || 0)];
    if (!fn) return;
    ['paramRgb', 'paramLoc', 'paramVal', 'paramNote'].forEach(id => document.getElementById(id).classList.add('hidden'));

    if (fn.paramType === 'rgb') document.getElementById('paramRgb').classList.remove('hidden');
    else if (fn.paramType === 'location') document.getElementById('paramLoc').classList.remove('hidden');
    else if (fn.paramType === 'steps' || fn.paramType === 'value') document.getElementById('paramVal').classList.remove('hidden');
    else if (fn.paramType === 'note') document.getElementById('paramNote').classList.remove('hidden');
};

// Colors an input bit cell (green: opcode, blue: parameter).
const styleInputCell = (cell, bit, col) => {
    if (bit) {
        const color = col <= 4 ? '#00ff00' : '#0000ff';
        cell.style.backgroundColor = color;
        cell.style.boxShadow = `0 0 8px ${color}`;
        cell.classList.add('colored');
    } else {
        cell.style.backgroundColor = 'var(--empty-grey)';
        cell.style.boxShadow = 'none';
        cell.classList.remove('colored');
    }
};

// Formats the program as "5-bit 3-bit" text by page.
const generateFormattedText = () => {
    let lines = [];
    for (let p = 0; p < 4; p++) {
        for (let r = 0; r < 7; r++) {
            const bin = state.programData[toFlatIndex(p, r)].toString(2).padStart(8, '0');
            lines.push(bin.substring(0, 5) + ' ' + bin.substring(5, 8));
        }
        if (p < 3) lines.push('');
    }
    return lines.join('\n');
};

// Parses program text; returns null if any line is malformed.
const parseTextarea = text => {
    const lines = text.split('\n');
    let newProg = new Uint8Array(28);
    let lineIdx = 0;
    for (let p = 0; p < 4; p++) {
        for (let r = 0; r < 7; r++) {
            while (lineIdx < lines.length && lines[lineIdx].trim() === '') lineIdx++;
            if (lineIdx >= lines.length) break;
            const line = lines[lineIdx].replace(/\s/g, '');
            if (/^[01]{8}$/.test(line)) newProg[toFlatIndex(p, r)] = parseInt(line, 2);
            else return null;
            lineIdx++;
        }
        if (p < 3 && lineIdx < lines.length && lines[lineIdx].trim() === '') lineIdx++;
    }
    return newProg;
};

// Builds the Coding Space and holds its execution state.
export const initProgram = () => {
    const inputGridEl = document.getElementById('inputGrid');
    const outputGridEl = document.getElementById('outputGrid');
    const binaryDisplay = document.getElementById('binaryDisplay');
    const errorMsg = document.getElementById('errorMsg');

    const inputCells = Array.from({ length: 8 }, () => new Array(8));
    const outputCells = Array.from({ length: 8 }, () => new Array(8));
    const displayRowDOMs = [];

    let outputGrid = new Uint16Array(64);
    let pointerX = HOME.x, pointerY = HOME.y, pointerColorPacked = 0;
    let redBright = DEFAULT_REG, greenBright = DEFAULT_REG, blueBright = DEFAULT_REG;
    let varX = DEFAULT_VAR, varY = DEFAULT_VAR, loopVar = 0;
    let stepIndex = 0, programEnded = false, isPlaying = false, playInterval = null;
    let history = [], textEditorVisible = false, toolsVisible = false;

    // Creates the instruction listing rows.
    const initBinaryDisplayDOM = () => {
        binaryDisplay.innerHTML = '';
        for (let p = 0; p < 4; p++) {
            const sep = document.createElement('div');
            sep.className = 'page-separator';
            sep.textContent = `Page ${p + 1}`;
            binaryDisplay.appendChild(sep);

            for (let r = 0; r < 7; r++) {
                const row = document.createElement('div');
                row.className = 'binary-row';

                const s1 = document.createElement('span');
                s1.className = 'binary-group-green';

                const s2 = document.createElement('span');
                s2.className = 'binary-group-blue';

                const s3 = document.createElement('span');
                s3.className = 'instruction-desc';

                row.appendChild(s1);
                row.appendChild(s2);
                row.appendChild(s3);

                binaryDisplay.appendChild(row);
                displayRowDOMs.push({ row, s1, s2, s3 });
            }
        }
    };

    // Disables execution buttons that cannot be used.
    const updateButtonStates = () => {
        const val = validateProgram(state.programData);
        const invalidAhead = val && val.line !== -1 && stepIndex > val.line;
        const atEnd = programEnded || stepIndex >= 28;

        const btnStepBack = document.getElementById('btnStepBack');
        const btnStepForward = document.getElementById('btnStepForward');
        const btnFastForward = document.getElementById('btnFastForward');
        const btnPlay = document.getElementById('btnPlay');

        btnStepBack.disabled = history.length === 0;
        btnStepForward.disabled = atEnd || invalidAhead;
        btnFastForward.disabled = atEnd || invalidAhead;
        btnPlay.disabled = atEnd || invalidAhead;

        [btnPlay, btnStepForward, btnStepBack, btnFastForward].forEach(b =>
            b.classList.toggle('disabled', b.disabled));
    };

    // Builds the bit editor: 7 instruction rows and a page selector row.
    const buildInputGrid = () => {
        buildGridDOM(inputGridEl, inputCells, (cell, r, c) => {
            if (r === 7) {
                cell.classList.add('page-indicator');
                cell.style.cursor = 'pointer';
                if (c <= 3) {
                    cell.addEventListener('click', () => {
                        modeBActivePage = c;
                        refreshInputPage();
                        updateBinaryDisplay();
                        document.getElementById('pageLabel').textContent = modeBActivePage + 1;
                        syncTextareaFromProgram();
                    });
                }
            } else {
                cell.style.cursor = 'pointer';
                cell.addEventListener('mousedown', e => {
                    if (textEditorVisible) return;
                    e.preventDefault();
                    toggleInputBit(r, c);
                });
                cell.addEventListener('mouseover', () => {
                    if (state.isGlobalMouseDown && !textEditorVisible) toggleInputBit(r, c);
                });
            }
        });
    };

    // Flips one instruction bit on the active page.
    const toggleInputBit = (row, col) => {
        const idx = toFlatIndex(modeBActivePage, row);
        state.programData[idx] ^= (1 << (7 - col));
        updateInputCell(row, col);
        syncAfterEdit();
    };

    const updateInputCell = (row, col) => {
        const cell = inputCells[row][col];
        const bit = (state.programData[toFlatIndex(modeBActivePage, row)] >> (7 - col)) & 1;
        styleInputCell(cell, bit, col);
    };

    // Redraws the input grid for the active page.
    const refreshInputPage = () => {
        for (let r = 0; r < 7; r++) {
            for (let c = 0; c < 8; c++) updateInputCell(r, c);
        }
        for (let c = 0; c < 4; c++) {
            const cell = inputCells[7][c];
            cell.classList.toggle('page-indicator-active', c === modeBActivePage);
            cell.style.backgroundColor = c === modeBActivePage ? '#ff2020' : '#8b2020';
            cell.style.boxShadow = c === modeBActivePage ? '0 0 8px #ff2020' : 'none';
        }
    };

    const buildOutputGrid = () => {
        buildGridDOM(outputGridEl, outputCells, cell => cell.classList.add('output-grid-cell'));
    };

    // Redraws the output grid and pointer marker.
    const refreshOutputGrid = () => {
        for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 8; c++) {
                const cell = outputCells[r][c];
                applyPixelColor(cell, outputGrid[gridPosToIndex(r, c)]);
                cell.classList.remove('pointer-indicator');
            }
        }
        const pointerRow = 7 - pointerY, pointerCol = pointerX;
        if (pointerCol >= 0 && pointerCol < 8 && pointerRow >= 0 && pointerRow < 8) {
            outputCells[pointerRow][pointerCol].classList.add('pointer-indicator');
        }
    };

    // Redraws the listing and highlights the current or invalid line.
    const updateBinaryDisplay = () => {
        const val = validateProgram(state.programData);
        let endFound = false;

        for (let i = 0; i < 28; i++) {
            const byte = state.programData[i];
            const instr = (byte >> 3) & 0x1F;
            const bin = byte.toString(2).padStart(8, '0');

            let desc = '';
            if (endFound) {
                desc = 'N/A';
            } else {
                desc = getInstructionDesc(byte);
                if (instr === 0x10) endFound = true;
            }

            const cls = (val && val.line === i) ? 'highlight-red' : (i === stepIndex && !programEnded) ? 'highlight-green' : '';

            const node = displayRowDOMs[i];
            node.row.className = `binary-row ${cls}`;
            node.s1.textContent = bin.substring(0, 5);
            node.s2.textContent = bin.substring(5, 8);
            node.s3.textContent = ` - ${desc}`;
        }

        errorMsg.textContent = val ? val.error : (programEnded ? 'Program ended.' : '');
    };

    const syncTextareaFromProgram = () => {
        if (!textEditorVisible) return;
        document.getElementById('binaryTextarea').value = generateFormattedText();
    };

    const syncAfterEdit = () => {
        updateBinaryDisplay();
        syncTextareaFromProgram();
        updateButtonStates();
    };

    const refreshProgramUI = () => {
        refreshInputPage();
        syncAfterEdit();
    };

    const syncExecutionUI = () => {
        refreshOutputGrid();
        updateBinaryDisplay();
        updateButtonStates();
    };

    // Ends execution early with a message.
    const abortExecution = message => {
        programEnded = true;
        resetVariables();
        pauseExecution();
        updateBinaryDisplay();
        updateButtonStates();
        errorMsg.textContent = message;
    };

    const packFromMask = mask => packColor(
        (mask >> 2) & 1 ? redBright : 0,
        (mask >> 1) & 1 ? greenBright : 0,
        mask & 1 ? blueBright : 0
    );

    const paintPointerCell = () => { outputGrid[pointerY * 8 + pointerX] = pointerColorPacked; };

    // Executes one instruction; returns false if it cannot run.
    const executeStep = () => {
        if (programEnded) { updateButtonStates(); return false; }

        if (stepIndex >= 28) {
            abortExecution('Program ended (implicit).');
            return false;
        }

        history.push({
            outputGrid: outputGrid.slice(),
            pointerX, pointerY, pointerColorPacked, redBright, greenBright, blueBright, varX, varY, loopVar,
            stepIndex, programEnded
        });

        const byte = state.programData[stepIndex];
        const instr = (byte >> 3) & 0x1F, param = byte & 7;

        if (!isInstructionValid(instr, param)) {
            abortExecution(`Line ${stepIndex + 1}: unsupported instruction.`);
            return false;
        }

        let endNow = false, jumpTo = -1;

        if (instr === OPCODE.fill) {
            outputGrid.fill(packFromMask(param));
            paintPointerCell();
        } else if (instr === OPCODE.color) {
            pointerColorPacked = packFromMask(param);
            paintPointerCell();
        } else if (instr === OPCODE.sound) {
            playNote(noteFreqs[param]);
        } else if (instr === OPCODE.goto) {
            const dest = param === GOTO_XY ? { x: varX, y: varY } : FIXED_LOCATIONS[param];
            if (dest) {
                pointerX = dest.x; pointerY = dest.y;
                paintPointerCell();
            }
        } else if (instr >= OPCODE.move && instr < OPCODE.move + DIRECTIONS.length) {
            const { dx, dy } = DIRECTIONS[instr - OPCODE.move];
            for (let i = 0; i < param; i++) {
                const nx = pointerX + dx, ny = pointerY + dy;
                if (nx < 0 || nx > 7 || ny < 0 || ny > 7) break;
                pointerX = nx; pointerY = ny;
                paintPointerCell();
            }
        } else if (instr === OPCODE.end) {
            endNow = true; programEnded = true;
        } else if (instr >= OPCODE.runPage && instr < OPCODE.runPage + 4) {
            jumpTo = (instr - OPCODE.runPage) * 7 + Math.max(0, param - 1);
        } else if (instr === OPCODE.setBlue) blueBright = param;
        else if (instr === OPCODE.setGreen) greenBright = param;
        else if (instr === OPCODE.setY) varY = param;
        else if (instr === OPCODE.setRed) redBright = param;
        else if (instr === OPCODE.setLoop) loopVar = param;
        else if (instr === OPCODE.setX) varX = param;

        stepIndex = (jumpTo >= 0 && jumpTo < 28) ? jumpTo : (!endNow ? stepIndex + 1 : stepIndex);

        syncExecutionUI();
        if (endNow) { resetVariables(); pauseExecution(); }
        return true;
    };

    // Restores pointer and registers to power-on values.
    const resetVariables = () => {
        redBright = greenBright = blueBright = DEFAULT_REG;
        varX = varY = DEFAULT_VAR; pointerX = HOME.x; pointerY = HOME.y;
        pointerColorPacked = 0; loopVar = 0;
    };

    // Starts auto-play.
    const startPlay = () => {
        if (isPlaying) return;
        isPlaying = true;
        document.getElementById('btnPlay').textContent = '⏸ Pause';
        playInterval = setInterval(() => { if (!executeStep()) pauseExecution(); }, 500);  // 500 = ms per step during Play
        updateButtonStates();
    };

    // Stops auto-play.
    const pauseExecution = () => {
        clearInterval(playInterval); isPlaying = false;
        document.getElementById('btnPlay').textContent = '▶ Play'; playInterval = null;
        updateButtonStates();
    };

    // Resets execution to the start.
    const fullReset = () => {
        pauseExecution();
        outputGrid = new Uint16Array(64);
        resetVariables(); stepIndex = 0; history = []; programEnded = false;
        syncExecutionUI();
    };

    // Steps back one instruction using the saved history.
    const popHistory = () => {
        if (!history.length) return false;
        const s = history.pop();
        outputGrid = s.outputGrid.slice();
        pointerX = s.pointerX; pointerY = s.pointerY; pointerColorPacked = s.pointerColorPacked;
        redBright = s.redBright; greenBright = s.greenBright; blueBright = s.blueBright;
        varX = s.varX; varY = s.varY; loopVar = s.loopVar ?? 0;
        stepIndex = s.stepIndex; programEnded = s.programEnded;
        syncExecutionUI();
        return true;
    };

    // Runs the selected editing tool.
    const executeTool = () => {
        const tool = document.getElementById('toolSelector').value;
        if (tool === 'quick') handleQuickTool();
        else if (tool === 'add') handleAddTool();
        else if (tool === 'remove') handleRemoveTool();
        else if (tool === 'move') handleMoveTool();
        else if (tool === 'swap') handleSwapTool();

        refreshProgramUI();
    };

    initBinaryDisplayDOM(); buildInputGrid(); buildOutputGrid();
    refreshInputPage(); refreshOutputGrid(); updateBinaryDisplay();
    updateButtonStates(); updateToolParams();
    document.getElementById('binaryTextarea').value = generateFormattedText();

    document.getElementById('btnPlay').addEventListener('click', () => isPlaying ? pauseExecution() : startPlay());
    document.getElementById('btnReset').addEventListener('click', fullReset);
    document.getElementById('btnStepBack').addEventListener('click', () => { pauseExecution(); popHistory(); });
    document.getElementById('btnStepForward').addEventListener('click', () => { pauseExecution(); executeStep(); });

    document.getElementById('btnFastForward').addEventListener('click', () => {
        pauseExecution();
        while (!programEnded && stepIndex < 28) {
            if (!executeStep()) break;
        }
        updateButtonStates();
    });

    document.getElementById('toggleTextEditor').addEventListener('click', e => {
        textEditorVisible = !textEditorVisible;
        document.getElementById('textEditorContainer').classList.toggle('hidden', !textEditorVisible);
        e.target.classList.toggle('active-tool', textEditorVisible);
        if (textEditorVisible) syncTextareaFromProgram();
    });

    document.getElementById('applyTextBtn').addEventListener('click', () => {
        const newData = parseTextarea(document.getElementById('binaryTextarea').value);
        if (!newData) {
            errorMsg.textContent = 'Text contains invalid line format.';
            syncTextareaFromProgram();
            return;
        }
        state.programData.set(newData);
        refreshProgramUI();
    });

    document.getElementById('cancelTextBtn').addEventListener('click', syncTextareaFromProgram);
    document.getElementById('copyTextBtn').addEventListener('click', () => {
        navigator.clipboard.writeText(document.getElementById('binaryTextarea').value)
            .catch(() => errorMsg.textContent = 'Failed to copy to clipboard.');
    });

    document.getElementById('toggleTools').addEventListener('click', e => {
        toolsVisible = !toolsVisible;
        document.getElementById('toolsPanel').classList.toggle('hidden', !toolsVisible);
        e.target.classList.toggle('active-tool', toolsVisible);
        if (toolsVisible) updateToolParams();
    });

    document.getElementById('toolSelector').addEventListener('change', updateToolParams);
    document.getElementById('q-group').addEventListener('change', () => populateQuickFuncs(document.getElementById('q-group').value));
    document.getElementById('q-func').addEventListener('change', updateQuickParam);
    document.getElementById('tVal').addEventListener('input', e => {
        let parsed = parseInt(e.target.value, 10);
        e.target.value = isNaN(parsed) || parsed < 0 ? 0 : parsed > 7 ? 7 : parsed;
    });

    document.getElementById('toolConfirm').addEventListener('click', executeTool);

    document.getElementById('emptyGridBtn').addEventListener('click', () => {
        const base = modeBActivePage * 7;
        for (let i = 0; i < 7; i++) state.programData[base + i] = 0;
        refreshProgramUI();
    });

    document.getElementById('clearAllPagesBtn').addEventListener('click', () => {
        state.programData.fill(0);
        refreshProgramUI();
    });
};

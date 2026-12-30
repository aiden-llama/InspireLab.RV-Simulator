# InspireRV Simulator
Web-based simulator for InspireRV hardware with utility tools.

## Hardware Features

### Modes
**Painting Space** - For painting only, with compile to code utility <br>
**Coding Space** - Simplified binary coding for educational purpose, with extra UI information

### InspireRV Commands
| 00 Commands | Description |
|    :-:    | :-: |
|   00000   | A=0? Fill All [RGB] : Fill Plane [RGB] |
|   00001   | *Hide/Show Cursor* |
|   00010   | Pen Down [RGB] |
|   00011   | (N/A) |
|   00100   | Play [Note] |
|  *00101*  | *Sound Duration* |
|  *00110*  | *Program Speed* |
|   00111   | Move To Home [0], Plane Corner [1-4],  <br> 2D Home [5], 2D XYZ [6], XYZ [7] |

| 01 Commands | Description |
|    :-:    | :-: |
| 01000 | A = 0? X-=n Y-=n Z-=n : N on Plane |
| 01001 | A = 0? X-=n Y-=n Z+=n : NE on Plane |
| 01010 | A = 0? X-=n Y+=n Z-=n : E on Plane |
| 01011 | A = 0? X-=n Y+=n Z+=n : SE on Plane |
| 01100 | A = 0? X+=n Y-=n Z-=n : S on Plane |
| 01101 | A = 0? X+=n Y-=n Z+=n : SW on Plane |
| 01110 | A = 0? X+=n Y+=n Z-=n : W on Plane |
| 01111 | A = 0? X+=n Y+=n Z+=n : NW on Plane |

| 10 Commands | Description |
|    :-:    | :-: |
|   10000   | End |
|   10001   | Run at P1 [Line] |
|   10010   | Run at P2 [Line] |
|   10011   | Run at P3 [Line] |
|   10100   | Run at P4 [Line] |
|   10101   | (N/A) |
|   10110   | (N/A) |
|   10111   | (N/A) |

| 11 Commands | Description |
|    :-:    | :-: |
|  *11000*  | *SkipIfCarry (-)* |
|   11001   | Set B |
|   11010   | Set G |
|   11011   | Set Y |
|   11100   | Set R |
|   11101   | Set Loop |
|   11110   | Set X |
|  *11111*  | *SkipIfCarry (+)* |

\* *Italic* commands are not yet implemented in this simulator.

## Compiler
The compiler turns the painting on the canvas into a program of at most 28 instructions, keeping the shortest one it finds. It treats this as a search: each **node** is one painting action, and each **branch** is a different choice of which action to take next.

### Terms
| Term | Meaning |
| :-: | :- |
| State | Simulated grid, pointer, registers, instructions so far, and their count |
| Remaining | Cells that do not yet match the canvas |
| Stroke node | `(P1, P2, color)`: two remaining cells of the same color in a straight or diagonal line. `P1 = P2` for a lone cell |
| Travel option | A way to bring the pointer to `P1` |
| Branch | One stroke node paired with one travel option |

### Pipeline
```mermaid
flowchart TD
    A[Canvas] --> B[Pick fill colors]
    B --> C[Build starting state for each fill color and start point]
    C --> D[Worker walks one path, cheapest branch first]
    D -- other viable branches --> E[Worker pool stack]
    E --> D
    D -- shorter solution --> F[Shared best step count]
    F -. prunes .-> D
    F --> G[Encode best solution into 28 bytes]
```

### 1. Starting states
* **Fill colors:** either the color chosen in Settings, or in *Auto* mode the most common canvas colors that pass the thresholds (at least one is always kept).
* **Start points:** remaining cells left after the fill, skipping any cell with same-colored remaining cells on two opposite sides, since a stroke will pass through it.
* **Opening:** the pointer travels to the start point, then uses Fill and Color in whichever order is estimated to need fewer register changes. Fill is only used here.

### 2. Nodes and branches
From any state, the compiler lists every stroke node over the remaining cells. A stroke may pass over other cells; any it damages are added back to Remaining.

Travel options are grouped by instruction cost, for example:

| Cost | Examples |
| :-: | :- |
| 0 | Already at `P1` |
| 1 | One Move, or one Go-to |
| 2 | Two Moves, Go-to then Move, or Set X/Y then Go-to |
| 3 | Set X/Y, Go-to, then Move, or Set X, Set Y, Go-to |

Only the cheapest tier with a route that damages nothing is normally used. A one-instruction Move that does cause damage may be added as an extra branch.
Branches are ordered by travel cost, then by stroke length (longest first). Taking a branch sets the pointer color if needed and draws the stroke. Consecutive Moves in the same direction are merged into one instruction (up to 7 cells).

### 3. Walking the tree
Each worker follows **one path** from a node toward a leaf:

1. List the viable branches.
2. Continue with the first (cheapest) one.
3. Save the other resulting states as **relays**.
4. Repeat until the canvas is matched, the instruction budget runs out, or no branch is viable.

Relays are returned to the pool together when the path ends, and each becomes a new task. The pool takes the newest task first (LIFO), so deeper states are explored before shallower ones. No tree is stored in memory: each task carries the state it starts from.

### 4. Pruning
A branch is cut when `stepCount >= bestStepCount - pruneIndex`, where `pruneIndex` estimates the instructions still needed:

```
2 x (colors still needed)
+ R/G/B channels that will have to change again
- 1 if the current color is also needed elsewhere
```

`bestStepCount` is held in a `SharedArrayBuffer`, so a solution found by one worker immediately tightens pruning in all the others.

### 5. Parallelism and stopping
* The pool runs one Web Worker per logical CPU core to save iteration time.
* Fill colors are searched in parallel; the start points of one color are searched one after another.
* A worker that stops replying to pings is replaced and its task retried.
* The search ends when the tree is exhausted, after *Stale Exit* finished tasks in a row without improvement, or when Stop is pressed. The best solution so far is kept.

### Limitations
* The search is NP-Hard thus a full exhaustive search is not practical. The result is the shortest program **found**, not necessarily always the optimum.
* The search is deterministic based on algorithmic logic, which may not cover edge cases of rare step orders for shorter steps.
* `pruneIndex` is a heuristic designed with extra slack to avoid accidentally pruning shorter solutions, so pruning is not tight.
* The search algorithm currently does not account for loop and skipIfCarry.

### Source files
| File (in `js/compiler/`) | Role |
| :-: | :- |
| `compiler.js` | Compiler window and output |
| `compilerSettings.js`, `compilerDefaults.js` | Settings and their defaults |
| `search.js` | Nodes, travel options, simulation and pruning |
| `searchWorker.js` | Walks one path and returns relays |
| `searchPool.js` | Task stack and worker management |
| `searchManager.js` | Starts the search and tracks the best solution |

## Note
This project uses ES Modules. <br>
Please do not open index.html directly, as browsers blocks local file imports due to CORS security protocols. <br>
To run the project locally, a live server is required to open the website. <br>

Compiler feature uses `SharedArrayBuffer` for parallellism, which requires cross-origin isolation to run. <br>
You may use the [Live Preview](https://marketplace.visualstudio.com/items?itemName=ms-vscode.live-server) extension, and configure server headers to enable cross-origin isolation in `settings.json`:
```
"livePreview.httpHeaders": {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp"
}
```
Alternatively, you can replace `SharedArrayBuffer` either by making `bestStepCount` in workers not update dynamically, or making `workerPool` broadcast `bestStepCount` updates to workers as solutions without needing cross-origin isolation, but both alternate solutions are slower.

## Repository
**GitHub Repository:** https://github.com/aiden-llama/InspireLab.RV-Simulator

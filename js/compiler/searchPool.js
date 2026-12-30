// Web Worker pool with a LIFO task stack and stuck-worker replacement.
//
// To worker:   INIT {sharedBestBuffer, maxSearchSteps}, RUN {taskId, payload}, PING {taskId}
// From worker: PONG {taskId}, RESULT {taskId, data}, ERROR {taskId, error}

const FALLBACK_CORE_COUNT = 4;  // pool size if core count is unknown
const PING_INTERVAL_MS = 5000;  // how often busy workers are pinged
const PONG_TIMEOUT_MS = 4000;  // no reply within this time means stuck

// Returns the logical core count, used as the pool size.
export const detectCoreCount = () => {
    const reported = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0;
    return Number.isFinite(reported) && reported > 0 ? reported : FALLBACK_CORE_COUNT;
};

// Creates the pool and returns { enqueueTask, terminate }.
export const createWorkerPool = (workerScriptUrl, options = {}) => {
    const maxWorkers = Math.max(1, options.maxWorkers ?? detectCoreCount());
    const workerType = options.workerType ?? 'module';
    const onPoolEvent = options.onPoolEvent ?? (() => {});
    const sharedBestBuffer = options.sharedBestBuffer;
    const maxSearchSteps = options.maxSearchSteps;

    let handles = [];
    let stack = [];
    let nextTaskId = 1;
    let nextWorkerId = 1;
    let terminated = false;

    let activeCount = 0;

    const inFlightTasks = new Map();

    const emit = (type, detail) => onPoolEvent({ type, detail });

    // Starts and initializes a worker.
    const spawnWorker = () => {
        const worker = new Worker(workerScriptUrl, { type: workerType });
        const handle = {
            id: nextWorkerId++, worker, busy: false, currentTask: null,
            awaitingPong: false, pingedAt: null
        };

        worker.onmessage = e => handleWorkerMessage(handle, e.data);
        worker.onerror = e => handleWorkerError(handle, e);

        worker.postMessage({ type: 'INIT', sharedBestBuffer, maxSearchSteps });

        handles.push(handle);
        emit('worker-spawned', { workerId: handle.id, poolSize: handles.length });
        return handle;
    };

    // Sends a task to an idle worker.
    const assignTask = (handle, task) => {
        handle.busy = true;
        handle.currentTask = task;
        handle.awaitingPong = false;
        handle.pingedAt = null;
        activeCount++;
        inFlightTasks.set(task.id, task);
        handle.worker.postMessage({ taskId: task.id, type: 'RUN', payload: task.payload });
    };

    // Runs a task right away if a worker slot is free.
    const dispatchImmediate = task => {
        if (terminated || activeCount >= maxWorkers) return false;
        let handle = handles.find(h => !h.busy);
        if (!handle) {
            if (handles.length >= maxWorkers) return false;
            handle = spawnWorker();
        }
        assignTask(handle, task);
        return true;
    };

    // Assigns stacked tasks, newest first (depth-first search).
    const dispatch = () => {
        if (terminated) return;

        while (stack.length && activeCount < maxWorkers) {
            let handle = handles.find(h => !h.busy);
            if (!handle) {
                if (handles.length >= maxWorkers) break;
                handle = spawnWorker();
            }
            assignTask(handle, stack.pop());
        }
    };

    // Retries the task of a replaced worker.
    const requeueTask = task => {
        if (terminated) return;
        if (!dispatchImmediate(task)) {
            stack.push(task);
            dispatch();
        }
    };

    // Queues a task; resolves with the worker's result.
    const enqueueTask = (payload, { immediate = false } = {}) => new Promise((resolve, reject) => {
        if (terminated) { reject(new Error('Worker pool has been terminated.')); return; }
        const task = { id: nextTaskId++, payload, resolve, reject };
        if (immediate && dispatchImmediate(task)) return;
        stack.push(task);
        dispatch();
    });

    // Replaces a stuck worker and retries its task.
    const handleUnresponsiveWorker = handle => {
        emit('worker-unresponsive', { workerId: handle.id, taskId: handle.currentTask?.id });

        const task = handle.currentTask ? inFlightTasks.get(handle.currentTask.id) : null;
        const wasBusy = handle.busy;
        handles = handles.filter(h => h !== handle);
        try { handle.worker.terminate(); } catch { /* already gone */ }
        if (wasBusy) activeCount--;
        emit('worker-removed', { workerId: handle.id, poolSize: handles.length });

        if (terminated) return;

        spawnWorker();
        if (task) requeueTask(task); else dispatch();
    };

    // Ping busy workers to detect stuck ones.
    const pingTimer = setInterval(() => {
        if (terminated) return;
        const now = performance.now();

        handles.filter(h => h.busy).forEach(h => {
            if (h.awaitingPong) {
                if (now - h.pingedAt >= PONG_TIMEOUT_MS) handleUnresponsiveWorker(h);
                return;
            }
            h.awaitingPong = true;
            h.pingedAt = now;
            h.worker.postMessage({ taskId: h.currentTask?.id, type: 'PING' });
        });
    }, PING_INTERVAL_MS);

    // Completes a task and frees its worker.
    const settleTask = (handle, settle) => {
        const task = handle.currentTask;

        handle.busy = false;
        handle.currentTask = null;
        activeCount--;

        inFlightTasks.delete(task.id);
        settle(task);
        dispatch();
    };

    // Handles PONG, RESULT and ERROR replies.
    const handleWorkerMessage = (handle, msg) => {
        if (msg.type === 'PONG') { handle.awaitingPong = false; return; }

        const task = handle.currentTask;
        if (!task || msg.taskId !== task.id) return;

        if (msg.type === 'RESULT') settleTask(handle, t => t.resolve(msg.data));
        else if (msg.type === 'ERROR') settleTask(handle, t => t.reject(new Error(msg.error || 'Worker task failed.')));
    };

    // Fails a crashed worker's task (no retry) and replaces the worker.
    const handleWorkerError = (handle, errorEvent) => {
        emit('worker-error', { workerId: handle.id, message: errorEvent?.message });

        const task = handle.currentTask;
        const wasBusy = handle.busy;
        handles = handles.filter(h => h !== handle);
        try { handle.worker.terminate(); } catch { /* already gone */ }
        if (wasBusy) activeCount--;
        emit('worker-removed', { workerId: handle.id, poolSize: handles.length });

        if (task) inFlightTasks.delete(task.id);
        task?.reject(new Error(errorEvent?.message || 'Worker crashed.'));

        if (terminated) return;
        if (handles.length < maxWorkers) spawnWorker();
        dispatch();
    };

    // Kills all workers and rejects outstanding tasks.
    const terminate = () => {
        terminated = true;
        clearInterval(pingTimer);
        stack.forEach(task => task.reject(new Error('Worker pool terminated.')));
        stack = [];
        handles.forEach(h => {
            if (h.currentTask) h.currentTask.reject(new Error('Worker pool terminated.'));
            try { h.worker.terminate(); } catch { /* already gone */ }
        });
        handles = [];
        activeCount = 0;
        inFlightTasks.clear();
    };

    return { enqueueTask, terminate };
};

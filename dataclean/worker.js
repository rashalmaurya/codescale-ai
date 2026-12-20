'use strict';
/* Runs the Clean Data engine off the main thread so VS Code never freezes. */
const { parentPort, workerData } = require('worker_threads');
const { cleanAndAnalyze } = require('./analyze');
try {
  const res = cleanAndAnalyze(workerData.table, workerData.opts, what => parentPort.postMessage({ t: 'step', what }));
  parentPort.postMessage({ t: 'done', res });
} catch (e) {
  parentPort.postMessage({ t: 'err', text: String((e && e.message) || e) });
}

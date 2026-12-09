/* Pure queue model, no DOM access. Works in the browser and in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.QueueAnalyzer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS = 1e-9;

  /**
   * Deterministic fluid queue model.
   * Q(t) = max(0, Q0 + (lambda - mu) * t)
   *
   * @param {number} lambda arrivals per unit time
   * @param {number} mu     processing rate per unit time
   * @param {number} q0     initial queue length
   * @param {number} T      time window
   * @returns {{lambda:number, mu:number, q0:number, T:number, r:number,
   *            rho:(number|null), status:string, qT:number,
   *            tEmpty:(number|null), emptyWithinT:(boolean|null)}}
   */
  function analyzeQueue(lambda, mu, q0, T) {
    const r = lambda - mu; // net rate: arrivals minus processing
    // Utilization. mu = 0 gives infinity, except for the 0/0 case.
    const rho = mu === 0 ? (lambda === 0 ? null : Infinity) : lambda / mu;

    let status;
    let tEmpty = null;
    let emptyWithinT = null;

    if (r > EPS) {
      status = 'GROWING';
    } else if (r < -EPS && q0 > EPS) {
      status = 'DECREASING';
      tEmpty = q0 / (mu - lambda);          // solve Q0 + r*t = 0 for t
      emptyWithinT = T >= tEmpty - EPS;
    } else {
      // Covers r ~ 0, and an already-empty queue with r < 0.
      status = 'STABLE';
    }

    let qT = Math.max(0, q0 + r * T);        // never allow a negative queue
    if (status === 'DECREASING' && emptyWithinT) qT = 0;
    if (qT === 0) qT = 0;                    // normalise negative zero

    return { lambda, mu, q0, T, r, rho, status, qT, tEmpty, emptyWithinT };
  }

  /** Queue length at an arbitrary time t. */
  function queueAt(lambda, mu, q0, t) {
    return Math.max(0, q0 + (lambda - mu) * t);
  }

  return { EPS, analyzeQueue, queueAt };
});

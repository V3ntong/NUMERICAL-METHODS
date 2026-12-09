(function () {
  'use strict';

  const { EPS, analyzeQueue } = window.QueueAnalyzer;

  const FIELD_DEFS = [
    { id: 'lambda', key: 'lambda', label: 'Arrival rate' },
    { id: 'mu', key: 'mu', label: 'Processing rate' },
    { id: 'q0', key: 'q0', label: 'Initial queue' },
    { id: 'time', key: 'T', label: 'Time' }
  ];

  const STATUS_META = {
    GROWING: {
      className: 'growing',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 19V5"/><path d="M6.5 10.5 12 5l5.5 5.5"/></svg>'
    },
    DECREASING: {
      className: 'decreasing',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 5v14"/><path d="M6.5 13.5 12 19l5.5-5.5"/></svg>'
    },
    STABLE: {
      className: 'stable',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 12h16"/></svg>'
    }
  };

  const form = document.getElementById('queue-form');
  const results = document.getElementById('results');
  const statusBadge = document.getElementById('status-badge');
  const explanation = document.getElementById('explanation');
  const metricsList = document.getElementById('metrics');
  const chartHost = document.getElementById('chart');
  const mathBody = document.getElementById('math-body');

  let analyzedOnce = false;
  let lastAnalysis = null;
  let resizeTimer = null;

  // ---------- formatting ----------

  function formatNumber(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '—';
    if (value === Infinity) return '∞';
    if (value === -Infinity) return '−∞';
    if (value === 0) return '0';

    const abs = Math.abs(value);
    if (abs >= 1e9 || abs < 1e-4) {
      const parts = value.toExponential(2).split('e');
      const mantissa = parts[0].replace(/\.?0+$/, '');
      return mantissa + 'e' + Number(parts[1]);
    }
    return value.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }

  function formatMinus(value) {
    return formatNumber(value).replace(/^-/, '−');
  }

  function formatTick(value) {
    if (value === 0) return '0';
    const abs = Math.abs(value);
    if (abs >= 1e5 || abs < 1e-3) {
      const parts = value.toExponential(1).split('e');
      const mantissa = parts[0].replace(/\.0$/, '');
      return mantissa + 'e' + Number(parts[1]);
    }
    return value.toLocaleString('en-US', { maximumFractionDigits: 3 });
  }

  function itemsText(n) {
    return formatNumber(n) + ' ' + (n === 1 ? 'item' : 'items');
  }

  // ---------- validation ----------

  function readField(input) {
    const raw = input.value.trim();
    if (raw === '') return { error: 'Enter a value.' };

    const value = Number(raw);
    if (Number.isNaN(value)) return { error: 'Enter a valid number.' };
    if (!Number.isFinite(value)) return { error: 'Enter a finite number.' };
    if (value < 0) return { error: 'Must be zero or greater.' };
    return { value };
  }

  function setFieldError(input, message) {
    const errorEl = document.getElementById(input.id + '-error');
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      input.classList.add('is-invalid');
      errorEl.textContent = message;
    } else {
      input.removeAttribute('aria-invalid');
      input.classList.remove('is-invalid');
      errorEl.textContent = '';
    }
  }

  function validateField(input) {
    const result = readField(input);
    setFieldError(input, result.error || '');
    return !result.error;
  }

  function collectInputs() {
    const values = {};
    let firstInvalid = null;

    for (const def of FIELD_DEFS) {
      const input = document.getElementById(def.id);
      const result = readField(input);
      setFieldError(input, result.error || '');
      if (result.error) {
        if (!firstInvalid) firstInvalid = input;
      } else {
        values[def.key] = result.value;
      }
    }

    return { values, firstInvalid };
  }

  // ---------- rendering ----------

  function explain(a) {
    if (a.status === 'GROWING') {
      return 'The queue grows by ' + itemsText(a.r) + ' per unit time, so it is projected to reach '
        + itemsText(a.qT) + ' at t = ' + formatNumber(a.T) + '.';
    }

    if (a.status === 'DECREASING') {
      if (a.emptyWithinT) {
        return 'The queue drains at ' + itemsText(-a.r) + ' per unit time and empties at t = '
          + formatNumber(a.tEmpty) + ', within the ' + formatNumber(a.T) + '-unit window.';
      }
      return 'The queue drains at ' + itemsText(-a.r) + ' per unit time but still holds '
        + itemsText(a.qT) + ' at t = ' + formatNumber(a.T) + '.';
    }

    if (a.q0 <= EPS) {
      return 'The queue is empty (Q₀ = 0) and arrivals do not exceed service, so it stays empty for the whole window.';
    }
    return 'Arrivals and processing are balanced (r = 0), so the queue stays at '
      + itemsText(a.q0) + ' for the whole window.';
  }

  function addMetric(label, valueHtml, note) {
    const wrap = document.createElement('div');
    wrap.className = 'metric';

    const dt = document.createElement('dt');
    dt.textContent = label;

    const dd = document.createElement('dd');
    const valueEl = document.createElement('span');
    valueEl.className = 'metric-value';
    valueEl.innerHTML = valueHtml;
    dd.appendChild(valueEl);

    if (note) {
      const noteEl = document.createElement('span');
      noteEl.className = 'metric-note';
      noteEl.textContent = note;
      dd.appendChild(noteEl);
    }

    wrap.append(dt, dd);
    metricsList.appendChild(wrap);
  }

  function renderMetrics(a) {
    metricsList.innerHTML = '';

    addMetric(
      'Net rate (r)',
      formatMinus(a.r) + ' <span class="unit">items / time</span>',
      a.status === 'GROWING' ? 'Positive: arrivals outpace processing'
        : a.status === 'DECREASING' ? 'Negative: processing outpaces arrivals'
        : 'Approximately zero'
    );

    let rhoValue;
    let rhoNote;
    if (a.rho === null) {
      rhoValue = '—';
      rhoNote = '0 ÷ 0, undefined';
    } else if (a.rho === Infinity) {
      rhoValue = '∞';
      rhoNote = a.mu === 0 ? 'No service capacity (μ = 0)' : 'λ ÷ μ overflows';
    } else {
      rhoValue = formatNumber(a.rho) + '<span class="unit">×</span>';
      rhoNote = 'λ ÷ μ = ' + formatNumber(a.lambda) + ' ÷ ' + formatNumber(a.mu);
    }
    addMetric('Utilization (ρ)', rhoValue, rhoNote);

    let qNote;
    if (a.status === 'GROWING') {
      qNote = 'From ' + itemsText(a.q0) + ' at t = 0';
    } else if (a.status === 'DECREASING') {
      qNote = a.emptyWithinT
        ? 'Empties at t = ' + formatNumber(a.tEmpty)
        : 'Not empty at T (t_empty = ' + formatNumber(a.tEmpty) + ')';
    } else {
      qNote = 'Unchanged from t = 0';
    }
    addMetric(
      'Queue at time T',
      formatNumber(a.qT) + ' <span class="unit">' + (a.qT === 1 ? 'item' : 'items') + '</span>',
      qNote
    );

    if (a.status === 'DECREASING' && a.tEmpty !== null) {
      addMetric(
        'Time to empty',
        formatNumber(a.tEmpty) + ' <span class="unit">time units</span>',
        a.emptyWithinT ? 'Empties within the window' : 'Still draining at T'
      );
    }
  }

  function addFormula(label, formula) {
    const row = document.createElement('div');
    row.className = 'formula';

    const labelEl = document.createElement('span');
    labelEl.className = 'formula-label';
    labelEl.textContent = label;

    const codeEl = document.createElement('code');
    codeEl.textContent = formula;

    row.append(labelEl, codeEl);
    mathBody.appendChild(row);
  }

  function renderMath(a) {
    mathBody.innerHTML = '';

    addFormula(
      'Net rate',
      'r = λ − μ = ' + formatMinus(a.lambda) + ' − ' + formatMinus(a.mu) + ' = ' + formatMinus(a.r)
    );

    addFormula(
      'Queue at time T',
      'Q(T) = max(0, Q₀ + r·T) = max(0, ' + formatNumber(a.q0) + ' + (' + formatMinus(a.r)
        + ') × ' + formatNumber(a.T) + ') = ' + formatNumber(a.qT)
    );

    let rhoFormula;
    if (a.rho === null) {
      rhoFormula = 'ρ = λ ÷ μ = 0 ÷ 0 = undefined';
    } else {
      rhoFormula = 'ρ = λ ÷ μ = ' + formatNumber(a.lambda) + ' ÷ ' + formatNumber(a.mu) + ' = ' + formatNumber(a.rho);
    }
    addFormula('Utilization', rhoFormula);

    if (a.status === 'DECREASING') {
      addFormula(
        'Time to empty',
        't_empty = Q₀ ÷ (μ − λ) = ' + formatNumber(a.q0) + ' ÷ (' + formatNumber(a.mu)
          + ' − ' + formatNumber(a.lambda) + ') = ' + formatNumber(a.tEmpty)
      );
      addFormula(
        'Empty within T?',
        formatNumber(a.tEmpty) + (a.emptyWithinT ? ' ≤ ' : ' > ') + formatNumber(a.T)
          + ' → ' + (a.emptyWithinT ? 'yes, the queue reaches 0' : 'no, items remain at T')
      );
    } else if (a.status === 'GROWING') {
      addFormula('Growth', 'Q(t) increases by r = ' + formatMinus(a.r) + ' per unit time');
    } else {
      const reason = Math.abs(a.r) <= EPS ? 'r ≈ 0' : 'Q₀ = 0 and r < 0';
      addFormula('Classification', reason + ' → the queue stays ' + (a.q0 <= EPS ? 'empty' : 'at ' + formatNumber(a.q0)));
    }

    const foot = document.createElement('p');
    foot.className = 'math-foot';
    foot.textContent = 'Comparisons use a tolerance of ±' + formatNumber(EPS)
      + '. Queue lengths are clamped at zero.';
    mathBody.appendChild(foot);
  }

  function niceCeil(value) {
    if (!Number.isFinite(value) || value <= 0) return 1;
    const exponent = Math.floor(Math.log10(value));
    const base = Math.pow(10, exponent);
    const fraction = value / base;
    const steps = [1, 2, 2.5, 5, 10];
    const step = steps.find(function (s) { return fraction <= s + 1e-12; }) || 10;
    return step * base;
  }

  function renderChart(a) {
    const available = Math.floor(chartHost.clientWidth || 0);
    if (available < 60) return;

    const W = Math.max(260, available);
    const compact = W < 440;
    const H = compact ? 250 : 300;
    const pad = {
      l: compact ? 52 : 64,
      r: compact ? 14 : 22,
      t: compact ? 20 : 24,
      b: compact ? 46 : 52
    };

    const tEmptyIsFinite = a.tEmpty === null || Number.isFinite(a.tEmpty);
    if (!Number.isFinite(a.q0) || !Number.isFinite(a.qT) || !tEmptyIsFinite) {
      chartHost.innerHTML = '<p class="chart-empty">The values are too large to plot, but the numeric result above is still valid.</p>';
      return;
    }

    const plotW = W - pad.l - pad.r;
    const plotH = H - pad.t - pad.b;
    const T = a.T;
    const maxQ = Math.max(a.q0, a.qT);
    const rawYMax = maxQ > 0 ? niceCeil(maxQ) : 1;
    const yMax = Number.isFinite(rawYMax) && rawYMax > 0 ? rawYMax : (maxQ > 0 ? maxQ : 1);

    const x = function (t) {
      return pad.l + (T > 0 ? (t / T) * plotW : 0);
    };
    const y = function (q) {
      return pad.t + plotH - (Math.max(0, q) / yMax) * plotH;
    };
    const baseline = y(0);

    const tEmptyInside = a.status === 'DECREASING'
      && a.tEmpty !== null && a.tEmpty > 0 && a.tEmpty < T;

    const points = [[0, a.q0]];
    if (tEmptyInside) points.push([a.tEmpty, 0]);
    if (T > 0) points.push([T, a.qT]);

    const ptsStr = points.map(function (p) {
      return x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1);
    }).join(' ');

    const firstX = x(points[0][0]).toFixed(1);
    const lastX = x(points[points.length - 1][0]).toFixed(1);
    const areaSegments = points.map(function (p) {
      return 'L ' + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1);
    }).join(' ');
    const areaPath = 'M ' + firstX + ' ' + baseline.toFixed(1) + ' ' + areaSegments
      + ' L ' + lastX + ' ' + baseline.toFixed(1) + ' Z';

    let grid = '';
    for (let i = 0; i <= 4; i += 1) {
      const q = (yMax * i) / 4;
      const yy = y(q).toFixed(1);
      grid += '<line class="chart-grid" x1="' + pad.l + '" y1="' + yy + '" x2="' + (W - pad.r) + '" y2="' + yy + '"/>';
      grid += '<text class="chart-tick" x="' + (pad.l - 8) + '" y="' + (Number(yy) + 4) + '" text-anchor="end">'
        + formatTick(q) + '</text>';
    }

    const axes = '<line class="chart-axis" x1="' + pad.l + '" y1="' + baseline.toFixed(1)
      + '" x2="' + (W - pad.r) + '" y2="' + baseline.toFixed(1) + '"/>'
      + '<line class="chart-axis" x1="' + pad.l + '" y1="' + pad.t
      + '" x2="' + pad.l + '" y2="' + baseline.toFixed(1) + '"/>';

    let guide = '';
    if (tEmptyInside) {
      const xe = x(a.tEmpty);
      guide += '<line class="chart-guide" x1="' + xe.toFixed(1) + '" y1="' + pad.t
        + '" x2="' + xe.toFixed(1) + '" y2="' + baseline.toFixed(1) + '"/>';
      guide += '<circle class="chart-dot" cx="' + xe.toFixed(1) + '" cy="' + baseline.toFixed(1) + '" r="3.5"/>';
      const nearRight = xe > W - pad.r - 110;
      guide += '<text class="chart-note" x="' + (xe + (nearRight ? -6 : 6)).toFixed(1)
        + '" y="' + (pad.t + 12) + '" text-anchor="' + (nearRight ? 'end' : 'start') + '">empties at t = '
        + formatNumber(a.tEmpty) + '</text>';
    }

    const xValues = T > 0 ? [0, T / 2, T] : [0];
    let xTicks = '';
    xValues.forEach(function (t, index) {
      const anchor = xValues.length === 1 ? 'middle' : (index === 0 ? 'start' : index === xValues.length - 1 ? 'end' : 'middle');
      xTicks += '<text class="chart-tick" x="' + x(t).toFixed(1) + '" y="' + (baseline + 18)
        + '" text-anchor="' + anchor + '">' + formatTick(t) + '</text>';
    });

    let dots = '<circle class="chart-dot" cx="' + x(0).toFixed(1) + '" cy="' + y(a.q0).toFixed(1) + '" r="3.5"/>';
    if (T > 0) {
      dots += '<circle class="chart-dot" cx="' + x(T).toFixed(1) + '" cy="' + y(a.qT).toFixed(1) + '" r="4"/>';
    }

    const ariaLabel = 'Line chart of queue length over time. Starts at ' + itemsText(a.q0)
      + ' at t = 0 and ends at ' + itemsText(a.qT) + ' at t = ' + formatNumber(a.T) + '.';

    chartHost.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H
      + '" role="img" aria-label="' + ariaLabel + '" xmlns="http://www.w3.org/2000/svg">'
      + '<path class="chart-area" d="' + areaPath + '"/>'
      + grid
      + axes
      + guide
      + '<polyline class="chart-line" points="' + ptsStr + '"/>'
      + dots
      + xTicks
      + '<text class="chart-axis-title" x="' + pad.l + '" y="' + (pad.t - 6) + '" text-anchor="start">Queue length Q(t)</text>'
      + '<text class="chart-axis-title" x="' + (pad.l + plotW / 2).toFixed(1) + '" y="' + (H - 8)
      + '" text-anchor="middle">Time (t)</text>'
      + '</svg>';
  }

  function hideResults() {
    results.hidden = true;
    lastAnalysis = null;
    chartHost.innerHTML = '';
  }

  function showResult(a) {
    lastAnalysis = a;
    results.hidden = false;

    const meta = STATUS_META[a.status];
    statusBadge.className = 'badge badge--' + meta.className;
    statusBadge.innerHTML = meta.icon + '<span>' + a.status + '</span>';

    explanation.textContent = explain(a);
    renderMetrics(a);
    renderMath(a);
    renderChart(a);
  }

  function run(options) {
    const collected = collectInputs();
    if (collected.firstInvalid) {
      hideResults();
      if (options && options.focusInvalid) collected.firstInvalid.focus();
      return;
    }

    const v = collected.values;
    showResult(analyzeQueue(v.lambda, v.mu, v.q0, v.T));
  }

  // ---------- events ----------

  FIELD_DEFS.forEach(function (def) {
    const input = document.getElementById(def.id);

    input.addEventListener('blur', function () {
      validateField(input);
    });

    input.addEventListener('input', function () {
      if (input.getAttribute('aria-invalid') === 'true') validateField(input);
      if (analyzedOnce) run();
    });
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    analyzedOnce = true;
    run({ focusInvalid: true });
  });

  // Keep the chart crisp when the card is resized.
  if (typeof ResizeObserver === 'function') {
    let lastWidth = 0;
    const observer = new ResizeObserver(function () {
      if (!lastAnalysis) return;
      const width = Math.floor(chartHost.clientWidth);
      if (width === lastWidth) return;
      lastWidth = width;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (lastAnalysis) renderChart(lastAnalysis);
      }, 100);
    });
    observer.observe(chartHost);
  } else {
    window.addEventListener('resize', function () {
      if (!lastAnalysis) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (lastAnalysis) renderChart(lastAnalysis);
      }, 100);
    });
  }

})();

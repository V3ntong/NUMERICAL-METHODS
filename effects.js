/* Pointer spotlight, border glow, tilt, and click wave for the analyzer card. */
(function () {
  'use strict';

  const card = document.getElementById('analyzer-card');
  if (!card) return;

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fineQuery = window.matchMedia('(hover: hover) and (pointer: fine)');
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  let reduced = motionQuery.matches;
  let fine = fineQuery.matches;
  if (reduced) return;

  const canvas = card.querySelector('.fx-stars');
  const ctx = canvas ? canvas.getContext('2d') : null;

  const TILT = 2.4;
  const MAGNET = 3.5;
  const STAR_COUNT = 26;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  let raf = 0;
  let last = 0;
  let rect = null;
  let rectDirty = true;
  let inside = false;
  let pressed = false;
  let visible = true;
  let rgb = [37, 99, 235];

  const pointer = { x: -1e4, y: -1e4 };
  const light = { x: -1e4, y: -1e4, ready: false, near: 0, hot: 0 };
  const tilt = {
    rx: 0, ry: 0, vrx: 0, vry: 0,
    tx: 0, ty: 0, vtx: 0, vty: 0,
    press: 1, vpress: 0
  };
  const wave = { x: 0, y: 0, t: -1, duration: 0.9, reach: 900 };
  const stars = { alpha: 0, particles: null, drawn: false };

  const readAccent = () => {
    const raw = getComputedStyle(card).getPropertyValue('--accent-rgb').trim();
    const parts = raw.split(',').map(channel => Number(channel.trim()));
    if (parts.length === 3 && parts.every(Number.isFinite)) rgb = parts;
  };

  const measure = () => {
    rect = card.getBoundingClientRect();
    rectDirty = false;

    if (ctx) {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(rect.width * ratio));
      const height = Math.max(1, Math.round(rect.height * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        stars.particles = null;
      }
    }

    const borderSize = Math.round(Math.min(360, Math.max(180, rect.width * 0.46)));
    card.style.setProperty('--fx-border-size', borderSize + 'px');
  };

  const seedStars = () => {
    if (!rect) return;
    stars.particles = Array.from({ length: STAR_COUNT }, function () {
      return {
        x: Math.random() * rect.width,
        y: Math.random() * rect.height,
        vx: (Math.random() - 0.5) * 3.2,
        vy: -2 - Math.random() * 5,
        size: 0.6 + Math.random() * 1.2,
        phase: Math.random() * Math.PI * 2,
        rate: 0.8 + Math.random() * 1.8
      };
    });
  };

  const drawStars = (localX, localY, dt, now) => {
    if (!ctx || !rect) return;
    const ratio = canvas.width / Math.max(1, rect.width);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (stars.alpha < 0.004 || !stars.particles) return;

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const reach = 190;
    const reachSq = reach * reach;

    for (const particle of stars.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;

      if (particle.y < -6) {
        particle.y = rect.height + 6;
        particle.x = Math.random() * rect.width;
      }
      if (particle.x < -6) particle.x = rect.width + 6;
      if (particle.x > rect.width + 6) particle.x = -6;

      const dx = particle.x - localX;
      const dy = particle.y - localY;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq >= reachSq) continue;

      const falloff = 1 - distanceSq / reachSq;
      const twinkle = 0.55 + 0.45 * Math.sin(now * 0.001 * particle.rate + particle.phase);
      const alpha = stars.alpha * falloff * twinkle;
      if (alpha < 0.01) continue;

      ctx.fillStyle = 'rgba(' + rgb.join(', ') + ', ' + alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const settle = (key, velocityKey, target, stiffness, damping, step) => {
    tilt[velocityKey] += (stiffness * (target - tilt[key]) - damping * tilt[velocityKey]) * step;
    tilt[key] += tilt[velocityKey] * step;
    if (Math.abs(target - tilt[key]) < 0.002 && Math.abs(tilt[velocityKey]) < 0.01) {
      tilt[key] = target;
      tilt[velocityKey] = 0;
      return true;
    }
    return false;
  };

  const frame = now => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    if (rectDirty) measure();
    if (!rect) return;

    const targetNear = fine && inside ? 1 : 0;
    const targetHot = fine && inside ? 1 : 0;

    if (inside && fine && !light.ready) {
      light.x = pointer.x;
      light.y = pointer.y;
      light.ready = true;
    }

    const nearFollow = 1 - Math.exp(-dt / (targetNear > light.near ? 0.1 : 0.35));
    light.near += (targetNear - light.near) * nearFollow;
    const hotFollow = 1 - Math.exp(-dt / (targetHot > light.hot ? 0.12 : 0.35));
    light.hot += (targetHot - light.hot) * hotFollow;
    if (Math.abs(targetNear - light.near) < 0.002) light.near = targetNear;
    if (Math.abs(targetHot - light.hot) < 0.002) light.hot = targetHot;

    const lightFollow = 1 - Math.exp(-dt / 0.055);
    light.x += (pointer.x - light.x) * lightFollow;
    light.y += (pointer.y - light.y) * lightFollow;

    const u = clamp((pointer.x - rect.left) / Math.max(1, rect.width), 0, 1) - 0.5;
    const v = clamp((pointer.y - rect.top) / Math.max(1, rect.height), 0, 1) - 0.5;
    const active = fine && inside;
    const rxTarget = active ? -v * 2 * TILT : 0;
    const ryTarget = active ? u * 2 * TILT : 0;
    const txTarget = active ? u * 2 * MAGNET : 0;
    const tyTarget = active ? v * 2 * MAGNET : 0;
    const pressTarget = pressed ? 0.994 : 1;

    const steps = Math.max(1, Math.ceil(dt * 240));
    const step = dt / steps;
    let settled = true;
    for (let i = 0; i < steps; i++) {
      if (!settle('rx', 'vrx', rxTarget, 170, 20, step)) settled = false;
      if (!settle('ry', 'vry', ryTarget, 170, 20, step)) settled = false;
      if (!settle('tx', 'vtx', txTarget, 170, 20, step)) settled = false;
      if (!settle('ty', 'vty', tyTarget, 170, 20, step)) settled = false;
      if (!settle('press', 'vpress', pressTarget, 420, 28, step)) settled = false;
    }

    let busy = !settled;
    if (Math.abs(targetNear - light.near) > 0.002 || Math.abs(targetHot - light.hot) > 0.002) busy = true;
    if (Math.abs(pointer.x - light.x) + Math.abs(pointer.y - light.y) > 0.3) busy = true;
    if (active) busy = true;

    const localX = light.x - rect.left;
    const localY = light.y - rect.top;

    card.style.setProperty('--fx-x', localX.toFixed(1) + 'px');
    card.style.setProperty('--fx-y', localY.toFixed(1) + 'px');
    card.style.setProperty('--fx-near', light.near.toFixed(3));
    card.style.setProperty('--fx-hot', light.hot.toFixed(3));
    card.style.setProperty('--fx-rx', tilt.rx.toFixed(3) + 'deg');
    card.style.setProperty('--fx-ry', tilt.ry.toFixed(3) + 'deg');
    card.style.setProperty('--fx-tx', tilt.tx.toFixed(2) + 'px');
    card.style.setProperty('--fx-ty', tilt.ty.toFixed(2) + 'px');
    card.style.setProperty('--fx-press', tilt.press.toFixed(4));

    let waveRadius = 0;
    let waveAlpha = 0;
    if (wave.t >= 0) {
      wave.t += dt;
      const progress = Math.min(1, wave.t / wave.duration);
      waveRadius = wave.reach * (1 - Math.pow(1 - progress, 2.2));
      waveAlpha = Math.pow(1 - progress, 1.3);
      if (progress >= 1) {
        wave.t = -1;
        waveRadius = 0;
        waveAlpha = 0;
      } else {
        busy = true;
      }
    }
    card.style.setProperty('--fx-wx', wave.x.toFixed(1) + 'px');
    card.style.setProperty('--fx-wy', wave.y.toFixed(1) + 'px');
    card.style.setProperty('--fx-wr', waveRadius.toFixed(1) + 'px');
    card.style.setProperty('--fx-wa', waveAlpha.toFixed(3));

    if (fine && ctx) {
      const starTarget = inside ? 1 : 0;
      const starFollow = 1 - Math.exp(-dt / (starTarget > stars.alpha ? 0.28 : 0.45));
      stars.alpha += (starTarget - stars.alpha) * starFollow;
      if (Math.abs(starTarget - stars.alpha) < 0.004) stars.alpha = starTarget;

      if (stars.alpha > 0 || starTarget) {
        if (!stars.particles) seedStars();
        drawStars(localX, localY, dt, now);
        stars.drawn = true;
        busy = true;
      } else if (stars.drawn) {
        drawStars(localX, localY, dt, now);
        stars.drawn = false;
      }
    }

    if (!busy) card.classList.remove('is-fx-active');
    if (busy && visible && !document.hidden) raf = requestAnimationFrame(frame);
  };

  const wake = () => {
    if (raf || !visible || document.hidden) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };

  const startWave = (clientX, clientY) => {
    if (reduced) return;
    if (rectDirty) measure();
    if (!rect) return;

    wave.x = clientX - rect.left;
    wave.y = clientY - rect.top;
    wave.t = 0;
    wave.duration = 0.9;
    wave.reach = Math.hypot(
      Math.max(wave.x, rect.width - wave.x),
      Math.max(wave.y, rect.height - wave.y)
    ) + 90;

    card.classList.add('is-fx-active');
    wake();
  };

  const onEnter = event => {
    if (!fine) return;
    rectDirty = true;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    inside = true;
    card.classList.add('is-fx-active');
    wake();
  };

  const onMove = event => {
    if (!fine) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (!inside) {
      inside = true;
      card.classList.add('is-fx-active');
    }
    wake();
  };

  const onLeave = () => {
    if (!fine) return;
    inside = false;
    pressed = false;
    wake();
  };

  const onDown = event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pressed = true;
    card.classList.add('is-fx-active');

    const target = event.target instanceof Element ? event.target : null;
    if (target && target.closest('button, a, summary')) {
      startWave(event.clientX, event.clientY);
    }
    wake();
  };

  const release = () => {
    if (!pressed) return;
    pressed = false;
    wake();
  };

  const onKeyClick = event => {
    if (event.detail !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const control = target && target.closest('button, a, summary');
    if (!control) return;
    const bounds = control.getBoundingClientRect();
    startWave(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
  };

  const onLayout = () => {
    rectDirty = true;
    if (inside || wave.t >= 0) wake();
  };

  const onVisibility = () => {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    } else {
      onLayout();
    }
  };

  const resetTransform = () => {
    const values = {
      '--fx-rx': '0deg',
      '--fx-ry': '0deg',
      '--fx-tx': '0px',
      '--fx-ty': '0px',
      '--fx-press': '1',
      '--fx-near': '0',
      '--fx-hot': '0',
      '--fx-wa': '0',
      '--fx-wr': '0px'
    };
    Object.keys(values).forEach(name => card.style.setProperty(name, values[name]));
    outsideReset();
  };

  const outsideReset = () => {
    inside = false;
    pressed = false;
    stars.alpha = 0;
    stars.drawn = false;
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    light.near = 0;
    light.hot = 0;
    card.classList.remove('is-fx-active');
  };

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => {
      rectDirty = true;
      if (inside || wave.t >= 0) wake();
    });
    observer.observe(card);
  }

  if (typeof IntersectionObserver === 'function') {
    const intersection = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      if (visible) {
        rectDirty = true;
        wake();
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    intersection.observe(card);
  }

  card.addEventListener('pointerenter', onEnter, { passive: true });
  card.addEventListener('pointermove', onMove, { passive: true });
  card.addEventListener('pointerleave', onLeave, { passive: true });
  card.addEventListener('pointerdown', onDown, { passive: true });
  card.addEventListener('click', onKeyClick);
  window.addEventListener('pointerup', release, { passive: true });
  window.addEventListener('pointercancel', release, { passive: true });
  window.addEventListener('scroll', onLayout, { passive: true, capture: true });
  window.addEventListener('resize', onLayout, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);

  motionQuery.addEventListener('change', event => {
    reduced = event.matches;
    if (reduced) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      resetTransform();
    }
  });

  fineQuery.addEventListener('change', event => {
    fine = event.matches;
    if (!fine) {
      outsideReset();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }
  });

  darkQuery.addEventListener('change', readAccent);

  readAccent();
  measure();
})();

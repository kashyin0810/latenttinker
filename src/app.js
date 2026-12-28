/*
 * LatentTinker UI.
 * No build step, no dependencies: core.js exposes the model, this file paints it.
 */
(function () {
  'use strict';

  const LT = window.LT;
  const I18N = window.LT_I18N;
  if (!LT || !I18N) return;
  const $ = (id) => document.getElementById(id);

  const BASE_STEPS = 2000;
  const MORE_STEPS = 1500;
  const MODEL_OPTS = {
    seed: 123,
    latentDim: 2,
    hidden: 64,
    batchSize: 32,
    lr: 5e-4,
    emaTau: 0.99,
    varWeight: 0.5,
    covWeight: 0.01,
    probeWeight: 2,
  };
  const PLAN_OPTS = {
    horizon: 2,
    population: 96,
    iterations: 4,
    elite: 8,
    replanEvery: 1,
    actionPenalty: 0,
    cost: 'readout',
    maxSteps: 60,
    successRadius: 0.06,
  };

  const S = {
    lang: 'en',
    data: null,
    world: null,
    model: null,
    modelOpts: MODEL_OPTS,
    evalInfo: null,
    targetSteps: BASE_STEPS,
    runStart: 0,
    ready: false,
    paused: false,
    training: false,
    trainRunId: 0,
    planning: false,
    planId: 0,
    planResult: null,
    preview: null,
    latentPlan: null,
    planSeed: 91,
    robot: [0.26, 0.68],
    goal: [0.74, 0.30],
    trail: [[0.26, 0.68]],
    canvasMarks: { arena: null, latent: null, chart: null },
    heroPos: 0,
    lastChartDraw: 0,
    scratchObs: new Float64Array(LT.OBS_DIM),
  };

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stateColor = {
    untrained: '#777666',
    training: '#ff5a2b',
    paused: '#b58900',
    ready: '#1b7f5b',
    planning: '#2447ff',
    success: '#1b7f5b',
    failed: '#c0392b',
  };

  // ---------------------------------------------------------------------------
  // Copy helpers
  // ---------------------------------------------------------------------------
  function storedLang() {
    try {
      const qs = new URLSearchParams(window.location.search).get('lang');
      if (qs === 'zh' || qs === 'en') return qs;
      const saved = localStorage.getItem('latenttinker.lang');
      if (saved === 'zh' || saved === 'en') return saved;
    } catch (err) { /* storage can be blocked; fall through */ }
    return (navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }

  function t(key, params) {
    let value = (I18N[S.lang] && I18N[S.lang][key]) || I18N.en[key] || key;
    if (params) {
      for (const k of Object.keys(params)) value = value.replaceAll(`{${k}}`, params[k]);
    }
    return value;
  }

  function applyLanguage() {
    document.documentElement.lang = S.lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t('meta.title');
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute('content', t('meta.description'));
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
    const langBtn = $('lang-toggle');
    if (langBtn) {
      langBtn.textContent = S.lang === 'en' ? '中文' : 'EN';
      langBtn.setAttribute('aria-label', t('a11y.lang'));
    }
    updateUI();
  }

  // ---------------------------------------------------------------------------
  // UI state
  // ---------------------------------------------------------------------------
  function fmtInt(n) {
    return Math.round(n).toLocaleString(S.lang === 'zh' ? 'zh-CN' : 'en-US');
  }

  function currentStatus() {
    if (S.training) return 'training';
    if (S.planning) return 'planning';
    if (S.planResult) return S.planResult.ok ? 'success' : 'failed';
    if (S.ready) return 'ready';
    if (S.model.stepCount > 0 && S.model.stepCount < S.targetSteps) return 'paused';
    return 'untrained';
  }

  function updateUI() {
    if (!S.model) return;
    const m = S.model;
    const status = currentStatus();
    const pill = $('status-pill');
    pill.dataset.state = status;
    pill.textContent = t(`status.${status}`);

    const trainBtn = $('train-btn');
    if (S.training) trainBtn.textContent = t('btn.pause');
    else if (S.ready) trainBtn.textContent = t('btn.more', { n: fmtInt(MORE_STEPS) });
    else if (m.stepCount > 0) trainBtn.textContent = t('btn.resume');
    else trainBtn.textContent = t('btn.train', { n: fmtInt(BASE_STEPS) });
    const planBtn = $('plan-btn');
    planBtn.textContent = S.planning ? t('btn.planning') : t('btn.plan');
    planBtn.disabled = !S.ready || S.training || S.planning;

    const runTotal = Math.max(1, S.targetSteps - S.runStart);
    const runDone = Math.max(0, Math.min(runTotal, m.stepCount - S.runStart));
    const percent = Math.max(0, Math.min(100, (runDone / runTotal) * 100));
    $('progress-bar').style.width = `${percent}%`;
    $('progress-label').textContent = t('progress.label', { done: fmtInt(runDone), total: fmtInt(runTotal) });

    $('m-steps').textContent = fmtInt(m.stepCount);
    $('m-loss').textContent = m.lastTrain ? m.lastTrain.loss.toFixed(4) : '—';
    const info = S.evalInfo;
    $('m-r2').textContent = info && info.probeR2 != null ? info.probeR2.toFixed(3) : '—';
    $('m-rank').textContent = info ? `${info.effectiveRank.toFixed(2)} / ${MODEL_OPTS.latentDim}` : '—';

    const planMetric = $('m-plan');
    if (S.planning) planMetric.textContent = t('metric.planRunning');
    else if (S.planResult) {
      planMetric.textContent = S.planResult.ok
        ? t('metric.planSuccess', { n: S.planResult.steps })
        : t('metric.planFail', { n: S.planResult.steps });
      planMetric.style.color = S.planResult.ok ? stateColor.success : stateColor.failed;
    } else {
      planMetric.textContent = S.ready ? t('metric.planReady') : t('metric.planIdle');
      planMetric.style.color = '';
    }

    $('loss-step').textContent = `step ${fmtInt(m.stepCount)}`;
    const lossEmpty = $('loss-empty');
    if (lossEmpty) lossEmpty.hidden = m.history.length > 0;
  }

  // ---------------------------------------------------------------------------
  // Training
  // ---------------------------------------------------------------------------
  async function trainLoop() {
    if (S.training) return;
    const run = ++S.trainRunId;
    S.training = true;
    S.paused = false;
    S.ready = false;
    S.planResult = null;
    S.preview = null;
    S.latentPlan = null;
    updateUI();

    while (S.trainRunId === run && S.training && S.model.stepCount < S.targetSteps) {
      const sliceStart = performance.now();
      while (
        S.trainRunId === run &&
        S.training &&
        S.model.stepCount < S.targetSteps &&
        performance.now() - sliceStart < 11
      ) {
        S.model.trainStep();
        if (S.model.stepCount % 40 === 0) S.evalInfo = S.model.evaluate();
      }
      updateUI();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    if (S.trainRunId !== run) return;
    if (S.training && S.model.stepCount >= S.targetSteps) {
      S.training = false;
      S.paused = false;
      S.ready = true;
      S.evalInfo = S.model.evaluate();
      updateUI();
    }
  }

  function pauseTraining() {
    if (!S.training) return;
    S.training = false;
    S.paused = true;
    S.trainRunId++;
    S.evalInfo = S.model.evaluate();
    updateUI();
  }

  function beginTrainClick() {
    if (S.training) {
      pauseTraining();
      return;
    }
    if (S.planning) cancelPlan();
    if (S.ready) {
      S.planResult = null;
      S.runStart = S.model.stepCount;
      S.targetSteps = S.model.stepCount + MORE_STEPS;
      S.ready = false;
    } else if (S.model.stepCount === 0) {
      S.runStart = 0;
      S.targetSteps = BASE_STEPS;
    } else if (S.model.stepCount >= S.targetSteps) {
      S.runStart = S.model.stepCount;
      S.targetSteps = S.model.stepCount + BASE_STEPS;
    }
    if (!S.ready && S.model.stepCount >= S.targetSteps) S.ready = false;
    trainLoop().catch((err) => {
      console.error(err);
      S.training = false;
      S.ready = false;
      updateUI();
    });
  }

  function resetModel() {
    S.trainRunId++;
    S.planId++;
    S.training = false;
    S.paused = false;
    S.planning = false;
    S.ready = false;
    S.planResult = null;
    S.preview = null;
    S.latentPlan = null;
    S.model.reset();
    S.evalInfo = S.model.evaluate();
    S.targetSteps = BASE_STEPS;
    S.runStart = 0;
    S.trail = [[S.robot[0], S.robot[1]]];
    updateUI();
  }

  // ---------------------------------------------------------------------------
  // Planning
  // ---------------------------------------------------------------------------
  function cancelPlan() {
    if (!S.planning) return;
    S.planId++;
    S.planning = false;
    S.preview = null;
    S.latentPlan = null;
    updateUI();
  }

  function clearPlanResult() {
    S.planResult = null;
    S.preview = null;
    S.latentPlan = null;
  }

  function truePathFrom(pos, sequence) {
    const out = [];
    let p = [pos[0], pos[1]];
    for (let i = 0; i < sequence.length; i += 2) {
      p = Array.from(S.world.step(p, [sequence[i], sequence[i + 1]]));
      out.push(p);
    }
    return out;
  }

  function randomGoal() {
    for (let tries = 0; tries < 40; tries++) {
      const x = 0.08 + Math.random() * 0.84;
      const y = 0.08 + Math.random() * 0.84;
      if (Math.hypot(x - S.robot[0], y - S.robot[1]) > 0.24) return [x, y];
    }
    return [0.74, 0.30];
  }

  function setNewGoal(goal) {
    if (S.planning) cancelPlan();
    clearPlanResult();
    S.goal = goal;
    S.planSeed = Math.floor(Math.random() * 1e6);
    updateUI();
  }

  function resetRobot() {
    if (S.planning) cancelPlan();
    clearPlanResult();
    S.robot = [0.26, 0.68];
    S.trail = [[0.26, 0.68]];
    S.planSeed = Math.floor(Math.random() * 1e6);
    updateUI();
  }

  async function startPlan() {
    if (!S.ready || S.training || S.planning) return;
    const run = ++S.planId;
    S.planning = true;
    clearPlanResult();
    S.trail = [[S.robot[0], S.robot[1]]];
    S.planSeed = Math.floor(Math.random() * 1e6);
    updateUI();

    await new Promise((resolve) => requestAnimationFrame(resolve));

    let steps = 0;
    let dist = Infinity;
    let lastResult = null;
    while (steps < PLAN_OPTS.maxSteps) {
      if (S.planId !== run) return;
      dist = Math.hypot(S.robot[0] - S.goal[0], S.robot[1] - S.goal[1]);
      if (dist <= PLAN_OPTS.successRadius) {
        lastResult = { ok: true, steps, dist };
        break;
      }
      const plan = LT.cemPlan(S.model, S.robot, S.goal, Object.assign({}, PLAN_OPTS, {
        seed: S.planSeed + steps * 17 + 1,
      }));
      if (S.planId !== run) return;

      S.preview = truePathFrom(S.robot, plan.sequence);
      S.latentPlan = plan.path;
      updateUI();
      // Let the viewer see what the model expects before taking a real step.
      await new Promise((resolve) => setTimeout(resolve, 55));
      if (S.planId !== run) return;

      const action = [plan.sequence[0], plan.sequence[1]];
      S.robot = Array.from(S.world.step(S.robot, action));
      S.trail.push([S.robot[0], S.robot[1]]);
      S.preview = null;
      S.latentPlan = null;
      steps++;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }

    if (S.planId !== run) return;
    dist = Math.hypot(S.robot[0] - S.goal[0], S.robot[1] - S.goal[1]);
    S.planning = false;
    S.preview = null;
    S.latentPlan = null;
    S.planResult = lastResult && lastResult.ok
      ? lastResult
      : { ok: false, steps, dist };
    updateUI();
  }

  // ---------------------------------------------------------------------------
  // Canvas helpers
  // ---------------------------------------------------------------------------
  function prepare(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    return { ctx, w: rect.width, h: rect.height };
  }

  function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function arenaFrame(canvas) {
    const rect = canvas.getBoundingClientRect();
    const W = rect.width;
    const H = rect.height;
    const pad = Math.max(16, Math.min(30, Math.min(W, H) * 0.07));
    const side = Math.max(40, Math.min(W - 2 * pad, H - 2 * pad));
    return { W, H, side, ox: (W - side) / 2, oy: (H - side) / 2 };
  }

  function ax(arena, x) { return arena.ox + x * arena.side; }
  function ay(arena, y) { return arena.oy + (1 - y) * arena.side; }

  function probeColor(x, y, alpha) {
    const hue = 200 + x * 132;
    const light = 44 + y * 26;
    return `hsla(${hue.toFixed(1)}, 86%, ${light.toFixed(1)}%, ${alpha == null ? 1 : alpha})`;
  }

  function drawStar(ctx, x, y, outer, inner, points) {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = -Math.PI / 2 + (i * Math.PI) / points;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  // ---------------------------------------------------------------------------
  // Arena canvas
  // ---------------------------------------------------------------------------
  function drawArena(time) {
    const canvas = $('arena');
    if (!canvas) return;
    const { ctx, w, h } = prepare(canvas);
    const arena = arenaFrame(canvas);
    const side = arena.side;

    // Soft blueprint grid behind the arena square.
    ctx.save();
    ctx.fillStyle = 'rgba(17, 19, 15, 0.045)';
    for (let gx = 14; gx < w; gx += 22) {
      for (let gy = 14; gy < h; gy += 22) ctx.fillRect(gx, gy, 1, 1);
    }
    ctx.restore();

    // Arena floor.
    ctx.save();
    roundRect(ctx, arena.ox, arena.oy, side, side, 8);
    ctx.fillStyle = '#fbf8f0';
    ctx.fill();
    ctx.clip();

    // Internal grid (10 x 10 cells).
    for (let i = 0; i <= 10; i++) {
      const p = i / 10;
      ctx.beginPath();
      ctx.moveTo(ax(arena, p), arena.oy);
      ctx.lineTo(ax(arena, p), arena.oy + side);
      ctx.strokeStyle = i === 5 ? 'rgba(17,19,15,0.15)' : 'rgba(17,19,15,0.075)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(arena.ox, ay(arena, p));
      ctx.lineTo(arena.ox + side, ay(arena, p));
      ctx.strokeStyle = i === 5 ? 'rgba(17,19,15,0.15)' : 'rgba(17,19,15,0.075)';
      ctx.stroke();
    }

    // Trail.
    if (S.trail.length > 1) {
      ctx.beginPath();
      for (let i = 0; i < S.trail.length; i++) {
        const p = S.trail[i];
        const x = ax(arena, p[0]);
        const y = ay(arena, p[1]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(36, 71, 255, 0.48)';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Planned true-frame path (dashed).
    if (S.preview && S.preview.length) {
      let prev = S.robot;
      ctx.beginPath();
      ctx.moveTo(ax(arena, prev[0]), ay(arena, prev[1]));
      for (const p of S.preview) {
        ctx.lineTo(ax(arena, p[0]), ay(arena, p[1]));
        prev = p;
      }
      ctx.strokeStyle = '#ff5a2b';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      const end = S.preview[S.preview.length - 1];
      ctx.beginPath();
      ctx.arc(ax(arena, end[0]), ay(arena, end[1]), 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ff5a2b';
      ctx.fill();
    }

    // Goal.
    const gx = ax(arena, S.goal[0]);
    const gy = ay(arena, S.goal[1]);
    const pulse = reducedMotion ? 0 : Math.sin(time / 360) * 1.6;
    ctx.beginPath();
    ctx.arc(gx, gy, 15 + pulse, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(36, 71, 255, 0.07)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(gx, gy, 9.5, 0, Math.PI * 2);
    ctx.strokeStyle = '#2447ff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(gx, gy, 3.1, 0, Math.PI * 2);
    ctx.fillStyle = '#2447ff';
    ctx.fill();
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillStyle = '#2447ff';
    ctx.textAlign = 'center';
    ctx.fillText('GOAL', gx, Math.max(12, gy - 18));

    // Robot.
    const rx = ax(arena, S.robot[0]);
    const ry = ay(arena, S.robot[1]);
    ctx.beginPath();
    ctx.arc(rx, ry, 11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 90, 43, 0.14)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(rx, ry, 7.4, 0, Math.PI * 2);
    ctx.fillStyle = '#ff5a2b';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fbf8f0';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rx - 2.2, ry - 2.2, 1.7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fill();

    ctx.restore();

    // Border.
    ctx.save();
    roundRect(ctx, arena.ox, arena.oy, side, side, 8);
    ctx.strokeStyle = '#11130f';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // Axis captions.
    ctx.save();
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(17,19,15,0.48)';
    ctx.textAlign = 'left';
    ctx.fillText('0', arena.ox - 3, arena.oy + side + 17);
    ctx.textAlign = 'right';
    ctx.fillText('1 m', arena.ox + side + 2, arena.oy + side + 17);
    ctx.fillText('y', arena.ox - 8, arena.oy + 8);
    ctx.fillText('x', arena.ox + side, arena.oy - 7);
    ctx.restore();

    // Live 8x8 camera strip, if there is enough margin for it.
    if (w >= 455) {
      const tw = 80;
      const tx = w - tw - 14;
      const ty = 14;
      ctx.save();
      roundRect(ctx, tx, ty, tw, tw + 18, 8);
      ctx.fillStyle = '#11130f';
      ctx.fill();
      ctx.font = '9px "IBM Plex Mono", ui-monospace, monospace';
      ctx.fillStyle = 'rgba(247,244,236,0.72)';
      ctx.textAlign = 'center';
      ctx.fillText('8×8 VIEW', tx + tw / 2, ty + 12);
      const cell = (tw - 12) / 8;
      S.world.render(S.robot, S.scratchObs);
      for (let yy = 0; yy < 8; yy++) {
        for (let xx = 0; xx < 8; xx++) {
          const v = S.scratchObs[yy * 8 + xx];
          ctx.fillStyle = `rgba(255, 90, 43, ${(0.06 + v * 0.94).toFixed(3)})`;
          ctx.fillRect(tx + 6 + xx * cell, ty + 16 + yy * cell, cell - 0.5, cell - 0.5);
        }
      }
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------------------
  // Latent canvas
  // ---------------------------------------------------------------------------
  function drawLatent(time) {
    const canvas = $('latent');
    if (!canvas) return;
    const { ctx, w, h } = prepare(canvas);
    const dark = {
      bg0: '#0b1016',
      bg1: '#0e151d',
      grid: 'rgba(240, 236, 224, 0.10)',
      gridStrong: 'rgba(240, 236, 224, 0.19)',
      text: 'rgba(240, 236, 224, 0.52)',
    };
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, dark.bg0);
    grad.addColorStop(1, dark.bg1);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const pad = 26;

    // Axis grid. The framing is auto-scaled; grid lines are screen-relative.
    ctx.save();
    ctx.lineWidth = 1;
    const gridHalfW = (w - 2 * pad) / 2;
    const gridHalfH = (h - 2 * pad) / 2;
    for (const f of [-1, -0.5, 0, 0.5, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + f * gridHalfW, 0);
      ctx.lineTo(cx + f * gridHalfW, h);
      ctx.strokeStyle = f === 0 ? dark.gridStrong : dark.grid;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, cy + f * gridHalfH);
      ctx.lineTo(w, cy + f * gridHalfH);
      ctx.strokeStyle = f === 0 ? dark.gridStrong : dark.grid;
      ctx.stroke();
    }
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillStyle = dark.text;
    ctx.textAlign = 'left';
    ctx.fillText('z₂', 13, 19);
    ctx.textAlign = 'right';
    ctx.fillText('z₁', w - 13, h - 13);
    ctx.restore();

    const info = S.evalInfo;
    if (!info || !info.zs) return;
    const mean = info.means;
    const zNowFrame = S.model.encodePos(S.robot);
    const zGoalFrame = S.model.encodePos(S.goal);
    let maxAbs = 0;
    for (const z of info.zs) {
      maxAbs = Math.max(maxAbs, Math.abs(z[0] - mean[0]), Math.abs(z[1] - mean[1]));
    }
    maxAbs = Math.max(
      maxAbs,
      Math.abs(zNowFrame[0] - mean[0]), Math.abs(zNowFrame[1] - mean[1]),
      Math.abs(zGoalFrame[0] - mean[0]), Math.abs(zGoalFrame[1] - mean[1])
    );
    const halfRange = LT.clamp(maxAbs * 1.16, 1.5, 4.0);
    const scale = Math.min((w - 2 * pad) / (2 * halfRange), (h - 2 * pad) / (2 * halfRange));
    const toPx = (z) => [
      cx + (z[0] - mean[0]) * scale,
      cy - (z[1] - mean[1]) * scale,
    ];

    // Neighbouring probe states, joined to expose the shape of the map.
    ctx.save();
    ctx.lineWidth = 0.75;
    ctx.strokeStyle = 'rgba(240, 236, 224, 0.085)';
    const side = 15;
    for (let i = 0; i < info.zs.length; i++) {
      const x = i % side;
      const y = Math.floor(i / side);
      const p = toPx(info.zs[i]);
      if (x + 1 < side) {
        const q = toPx(info.zs[i + 1]);
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(q[0], q[1]);
        ctx.stroke();
      }
      if (y + 1 < side) {
        const q = toPx(info.zs[i + side]);
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(q[0], q[1]);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Probe scatter: colour encodes the state's true arena position.
    ctx.save();
    for (let i = 0; i < info.zs.length; i++) {
      const px = (i % side + 0.5) / side;
      const py = (Math.floor(i / side) + 0.5) / side;
      const p = toPx(info.zs[i]);
      if (p[0] < -8 || p[0] > w + 8 || p[1] < -8 || p[1] > h + 8) continue;
      ctx.beginPath();
      ctx.arc(p[0], p[1], 2.25, 0, Math.PI * 2);
      ctx.fillStyle = probeColor(px, py, 0.92);
      ctx.fill();
    }
    ctx.restore();

    // Planned latent rollout.
    if (S.latentPlan && S.latentPlan.length > 1) {
      ctx.save();
      ctx.beginPath();
      const start = toPx(S.latentPlan[0]);
      ctx.moveTo(start[0], start[1]);
      for (let i = 1; i < S.latentPlan.length; i++) {
        const p = toPx(S.latentPlan[i]);
        ctx.lineTo(p[0], p[1]);
      }
      ctx.strokeStyle = 'rgba(247, 244, 236, 0.92)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (let i = 1; i < S.latentPlan.length; i++) {
        const p = toPx(S.latentPlan[i]);
        ctx.beginPath();
        ctx.arc(p[0], p[1], 3, 0, Math.PI * 2);
        ctx.fillStyle = '#f7f4ec';
        ctx.fill();
      }
      ctx.restore();
    }

    // Current state marker.
    const zNow = S.model.encodePos(S.robot);
    const now = toPx(zNow);
    ctx.save();
    ctx.beginPath();
    ctx.arc(now[0], now[1], 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(11, 16, 22, 0.72)';
    ctx.fill();
    ctx.strokeStyle = '#f7f4ec';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(now[0], now[1], 2.1, 0, Math.PI * 2);
    ctx.fillStyle = '#f7f4ec';
    ctx.fill();
    ctx.restore();

    // Goal state marker.
    const zGoal = S.model.encodePos(S.goal);
    const goal = toPx(zGoal);
    const gPulse = reducedMotion ? 0 : Math.sin(time / 360) * 1.2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(goal[0], goal[1], 10 + gPulse, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(goal[0], goal[1], 6.4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(11, 16, 22, 0.72)';
    ctx.fill();
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 2;
    ctx.stroke();
    drawStar(ctx, goal[0], goal[1], 3.8, 1.7, 4);
    ctx.fillStyle = '#ffd166';
    ctx.fill();
    ctx.restore();

    // Small framing note.
    ctx.save();
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(240, 236, 224, 0.38)';
    ctx.textAlign = 'right';
    ctx.fillText(t('lab.latentCanvasNote'), w - 14, 20);
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Loss chart
  // ---------------------------------------------------------------------------
  function drawLossChart() {
    const canvas = $('loss-chart');
    if (!canvas) return;
    const { ctx, w, h } = prepare(canvas);
    const history = S.model.history;
    if (!history.length) return;

    const left = 40;
    const right = 16;
    const top = 15;
    const bottom = 26;
    const plotW = w - left - right;
    const plotH = h - top - bottom;
    const maxStep = Math.max(1, S.model.stepCount);
    let minLoss = Infinity;
    let maxLoss = 0;
    for (const p of history) {
      if (p.loss > 0) minLoss = Math.min(minLoss, p.loss);
      maxLoss = Math.max(maxLoss, p.loss);
    }
    if (!Number.isFinite(minLoss) || maxLoss <= 0) return;
    if (minLoss <= 0) minLoss = Math.max(1e-6, maxLoss * 1e-4);
    let lo = Math.log10(minLoss) - 0.15;
    let hi = Math.log10(maxLoss) + 0.15;
    if (hi - lo < 0.4) hi = lo + 0.4;

    const X = (step) => left + (step / maxStep) * plotW;
    const Y = (loss) => top + (1 - (Math.log10(Math.max(loss, 1e-8)) - lo) / (hi - lo)) * plotH;

    // Grid + y tick labels.
    ctx.save();
    ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(17,19,15,0.52)';
    ctx.strokeStyle = 'rgba(17,19,15,0.10)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const frac = i / 3;
      const y = top + frac * plotH;
      const value = Math.pow(10, hi - frac * (hi - lo));
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(w - right, y);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(value.toExponential(0).replace('e-', 'e−'), left - 7, y + 3);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(17,19,15,0.75)';
    ctx.fillText('latent loss', left, top - 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(17,19,15,0.52)';
    ctx.fillText(`step ${fmtInt(maxStep)}`, w - right, h - 8);
    ctx.textAlign = 'left';
    ctx.fillText('0', left, h - 8);
    ctx.restore();

    // Loss line.
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < history.length; i++) {
      const p = history[i];
      const x = X(p.step);
      const y = Y(p.loss);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#ff5a2b';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    const last = history[history.length - 1];
    ctx.beginPath();
    ctx.arc(X(last.step), Y(last.loss), 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ff5a2b';
    ctx.fill();
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Hero decorative 8x8 camera
  // ---------------------------------------------------------------------------
  function buildHeroPixels() {
    const host = $('hero-pixels');
    if (!host) return;
    host.innerHTML = '';
    for (let i = 0; i < 64; i++) {
      const cell = document.createElement('span');
      cell.style.opacity = '0.08';
      host.appendChild(cell);
    }
  }

  function drawHeroPixels(time) {
    const host = $('hero-pixels');
    if (!host || !host.children.length) return;
    let x;
    let y;
    if (reducedMotion) {
      x = 0.36;
      y = 0.63;
    } else {
      const phase = time / 4200;
      x = 0.5 + Math.sin(phase) * 0.33;
      y = 0.5 + Math.sin(phase * 0.63 + 1.2) * 0.3;
      S.heroPos = x;
    }
    S.world.render([x, y], S.scratchObs);
    for (let i = 0; i < 64; i++) {
      const v = S.scratchObs[i];
      host.children[i].style.opacity = (0.08 + v * 0.92).toFixed(3);
    }
  }

  // ---------------------------------------------------------------------------
  // Main render loop + events
  // ---------------------------------------------------------------------------
  let lastFrame = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    if (now - lastFrame < 1000 / 30) return;
    lastFrame = now;
    drawArena(now);
    drawLatent(now);
    if (now - S.lastChartDraw > 180) {
      drawLossChart();
      S.lastChartDraw = now;
    }
    if (now - S.lastHeroDraw > 120) {
      drawHeroPixels(now);
      S.lastHeroDraw = now;
    }
  }
  S.lastHeroDraw = 0;

  function bindEvents() {
    $('lang-toggle').addEventListener('click', () => {
      S.lang = S.lang === 'en' ? 'zh' : 'en';
      try { localStorage.setItem('latenttinker.lang', S.lang); } catch (err) { /* fine */ }
      applyLanguage();
    });
    $('train-btn').addEventListener('click', beginTrainClick);
    $('reset-btn').addEventListener('click', resetModel);
    $('plan-btn').addEventListener('click', () => { startPlan(); });
    $('goal-btn').addEventListener('click', () => setNewGoal(randomGoal()));
    $('bot-btn').addEventListener('click', resetRobot);

    $('arena').addEventListener('click', (event) => {
      if (S.planning) return;
      const canvas = event.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const a = arenaFrame(canvas);
      const x = (event.clientX - rect.left - a.ox) / a.side;
      const y = 1 - (event.clientY - rect.top - a.oy) / a.side;
      if (x < -0.02 || x > 1.02 || y < -0.02 || y > 1.02) return;
      setNewGoal([LT.clamp(x, 0.02, 0.98), LT.clamp(y, 0.02, 0.98)]);
    });
  }

  function init() {
    S.lang = storedLang();
    buildHeroPixels();
    S.data = LT.collectDataset({ seed: 7, transitions: 8000, actionMode: 'uniform' });
    S.world = S.data.world;
    S.model = new LT.JepaModel(S.data, MODEL_OPTS);
    S.targetSteps = BASE_STEPS;
    S.runStart = 0;
    S.evalInfo = S.model.evaluate();
    bindEvents();
    applyLanguage();
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

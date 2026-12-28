# Reference results

These are single-run numbers for the default, deterministic configuration. They are meant to make regressions visible and to give a reader a concrete calibration point — not to claim state-of-the-art performance.

## Environment

- Node.js v24.22.3, Linux aarch64 (proot), 2026-12-28.
- Headless Chromium 161 via Playwright 1.66.1 for the browser timing.
- No GPU, no external dataset, no pretrained weights.

## Reproduce

From the repository root:

```bash
node - <<'NODE'
const LT = require('./src/core.js');
const data = LT.collectDataset({ seed: 7, transitions: 8000, actionMode: 'uniform' });
const model = new LT.JepaModel(data);
const t0 = Date.now();
model.trainSteps(2000);
const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
const e = model.evaluate();
const p = LT.planningSuccessRate(model, { trials: 8, seed: 91 });
console.log({
  parameters: model.parameterCount(),
  trainSeconds: elapsed,
  loss: model.lastTrain.loss,
  readoutR2: e.probeR2,
  effectiveRank: e.effectiveRank,
  latentSpread: e.spread,
  planningRate: p.rate,
  meanPlanSteps: p.avgSteps,
});
NODE
```

The full test command is:

```bash
npm test
```

It retrains the same default configuration and asserts conservative thresholds:

- readout R² > 0.85
- effective rank > 1.5 / 2
- latent MSE < 0.1
- at least 3 of 4 held-out planning goals reached

## Reference values

| Quantity | Value |
| --- | --- |
| Transitions | 8,000 (32 random-walk trajectories of 250 steps) |
| Observation | 8 × 8 grayscale Gaussian spot, 64 values |
| Online encoder | 64 → 64 → 64 → 2, ReLU, 8,450 parameters |
| Predictor | (2 + 2) → 64 → 64 → 2, ReLU, 4,610 parameters |
| Linear readout | 2 → 2, 6 parameters |
| Total optimised parameters | 13,066 |
| Target encoder | EMA copy of the encoder, no gradients, τ = 0.99 |
| Optimisation | Adam, lr 5e-4, batch 32, 2,000 steps |
| Loss | latent MSE + 0.5 · VICReg variance + 0.01 · VICReg covariance + 2.0 · readout MSE |
| Training wall time, Node | 7.8 s |
| Training wall time, Chromium 161 headless | 9.0 s |
| Final batch loss | 0.0160 |
| Readout R² on held-out 45/225 grid positions | 0.992 |
| Effective rank | 2.00 / 2 |
| Latent spread (sqrt trace of covariance) | 1.91 |
| Planning success, 8 goals, seed 91 | 8 / 8 |
| Mean real steps per plan | 8.9 |
| Browser plan to the initial built-in goal | reached in 7 steps |

## Planner configuration

| Setting | Value |
| --- | --- |
| Cost | squared error of the linear readout's position prediction vs. the goal position |
| Horizon | 2 |
| Population | 96 |
| CEM iterations | 4 |
| Elites | 8 |
| Action range | [−1, 1] per axis, Gaussian sampling, clipped |
| Replanning | after every real step |
| Max real steps | 60 |
| Success radius | 0.06 m |

Planning is deterministic given the model, goal, step and seed; the UI uses a random seed for each new goal.

## What this does not show

- That the encoder has learned a general visual representation. It has learned to locate a Gaussian blob in a 64-pixel image.
- That a 2-D latent is enough for a real robot. It is enough to draw a map and inspect collapse.
- That the readout is unnecessary. On the contrary: it is doing real work and should be replaced by a goal-image cost or learned value in a more ambitious version.
- A statistically robust benchmark. The repo includes one seeded configuration and an integration test; the roadmap asks for multiple seeds and held-out goals.

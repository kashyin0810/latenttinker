const test = require('node:test');
const assert = require('node:assert/strict');
const LT = require('../src/core.js');

test('seeded RNG and world dynamics are deterministic', () => {
  const a = LT.makeRng(42);
  const b = LT.makeRng(42);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());

  const world = new LT.World();
  const next = world.step([0.05, 0.95], [-1, 1]);
  assert.deepEqual(Array.from(next), [0, 1]);
  assert.equal(world.render([0.5, 0.5]).length, LT.OBS_DIM);
});

test('dataset rendering is reproducible and observations carry position', () => {
  const a = LT.collectDataset({ transitions: 200, seed: 3, actionMode: 'uniform' });
  const b = LT.collectDataset({ transitions: 200, seed: 3, actionMode: 'uniform' });
  assert.equal(a.n, 200);
  assert.deepEqual(Array.from(a.obs), Array.from(b.obs));
  const world = new LT.World();
  const left = world.render([0.2, 0.5]);
  const right = world.render([0.8, 0.5]);
  const leftEnergy = left.reduce((s, v) => s + v, 0);
  const rightEnergy = right.reduce((s, v) => s + v, 0);
  assert.ok(leftEnergy > 0 && rightEnergy > 0);
  assert.ok(Math.abs(leftEnergy - rightEnergy) < 1e-9);
});

test('MLP backward pass agrees with finite differences', () => {
  const rng = LT.makeRng(7);
  const net = new LT.MLP([3, 5, 4, 2], { rng: LT.makeRng(11) });
  const x = new Float64Array([0.2, -0.35, 0.8]);
  const weights = new Float64Array([0.4, -0.7]);

  const evalLoss = () => {
    const z = net.forward(x, false);
    let loss = 0;
    for (let i = 0; i < z.length; i++) loss += z[i] * weights[i];
    return loss;
  };

  const withCache = net.forward(x, true);
  // For a linear combination of outputs, dL/dz is just `weights`.
  const gx = net.backward(weights, withCache.caches);
  const eps = 1e-5;
  for (let i = 0; i < x.length; i++) {
    const old = x[i];
    x[i] = old + eps;
    const up = evalLoss();
    x[i] = old - eps;
    const down = evalLoss();
    x[i] = old;
    const numeric = (up - down) / (2 * eps);
    assert.ok(Math.abs(numeric - gx[i]) < 1e-4, `dL/dx[${i}] numeric=${numeric} analytic=${gx[i]}`);
  }

  // Check one weight in the first layer too.
  net.zeroGrad();
  net.backward(weights, withCache.caches);
  const layer = net.layers[0];
  const index = 5;
  const analytic = layer.gW[index];
  const oldW = layer.W[index];
  layer.W[index] = oldW + eps;
  const up = evalLoss();
  layer.W[index] = oldW - eps;
  const down = evalLoss();
  layer.W[index] = oldW;
  const numericW = (up - down) / (2 * eps);
  assert.ok(Math.abs(numericW - analytic) < 1e-4, `dW numeric=${numericW} analytic=${analytic}`);
});

test('Adam reduces a tiny regression problem', () => {
  const net = new LT.MLP([2, 8, 1], { rng: LT.makeRng(21) });
  const opt = new LT.Adam([net], { lr: 0.03 });
  const X = [[0, 0], [0, 1], [1, 0], [1, 1]];
  const Y = [0, 1, 1, 2];
  let first = Infinity;
  let last = Infinity;
  for (let step = 0; step < 120; step++) {
    let loss = 0;
    net.zeroGrad();
    for (let i = 0; i < X.length; i++) {
      const fwd = net.forward(Float64Array.from(X[i]), true);
      const err = fwd.z[0] - Y[i];
      loss += (err * err) / X.length;
      net.backward(new Float64Array([2 * err / X.length]), fwd.caches);
    }
    if (!Number.isFinite(first)) first = loss;
    last = loss;
    opt.step();
  }
  assert.ok(last < first * 0.2, `expected loss to fall, first=${first} last=${last}`);
});

test('Jacobian helper finds known eigenvalues', () => {
  const eig = LT.jacobiEigen([[2, 0.5, 0], [0.5, 2, 0], [0, 0, 1]]);
  assert.ok(Math.abs(eig.values[0] - 2.5) < 1e-9);
  assert.ok(Math.abs(eig.values[1] - 1.5) < 1e-9);
  assert.ok(Math.abs(eig.values[2] - 1) < 1e-9);
});

test('default JEPA trains, does not collapse, and can plan', { timeout: 180000 }, () => {
  const data = LT.collectDataset(); // defaults: 8,000 transitions, seed 7, uniform actions
  const model = new LT.JepaModel(data);
  model.trainSteps(2000);
  const evaluation = model.evaluate();

  assert.ok(evaluation.probeR2 > 0.85, `readout R² was ${evaluation.probeR2}`);
  assert.ok(evaluation.effectiveRank > 1.5, `effective rank was ${evaluation.effectiveRank}`);
  assert.ok(model.lastTrain.inv < 0.1, `latent MSE was ${model.lastTrain.inv}`);

  const result = LT.planningSuccessRate(model, { trials: 4, seed: 91 });
  assert.ok(result.rate >= 0.75, `planning success was ${result.rate}`);
});

test('a deliberately collapsed encoder gets a lower effective rank', () => {
  const data = LT.collectDataset({ transitions: 2000, seed: 7, actionMode: 'uniform' });
  const model = new LT.JepaModel(data);
  const evaluation = model.evaluate();
  // Replace every output row with the same function; this is a synthetic
  // collapse, useful to check that the metric actually notices.
  const last = model.encoder.layers[model.encoder.layers.length - 1];
  for (let o = 1; o < last.outDim; o++) {
    for (let i = 0; i < last.inDim; i++) last.W[o * last.inDim + i] = last.W[i];
    last.b[o] = last.b[0];
  }
  const collapsed = model.evaluate();
  assert.ok(collapsed.effectiveRank < 1.05, `expected collapse, got ${collapsed.effectiveRank}`);
  assert.ok(collapsed.effectiveRank < evaluation.effectiveRank);
});

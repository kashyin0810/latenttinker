/*
 * LatentTinker core
 * Zero-dependency toy JEPA + latent planner. Runs in Node and the browser.
 *
 * This is a deliberately small world model:
 *   8x8 observation -> online encoder -> z_t (2-D)
 *   z_t + action -> predictor -> z_hat_{t+1}
 *   EMA target encoder(next observation) -> stop-gradient target
 *   latent MSE + VICReg variance/covariance terms prevent representation collapse.
 *
 * No decoder is trained, and no pixels are reconstructed.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LT = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const OBS_SIDE = 8;
  const OBS_DIM = OBS_SIDE * OBS_SIDE;
  const DEFAULT_STEP = 0.065;

  // ---------------------------------------------------------------------------
  // Seeded randomness
  // ---------------------------------------------------------------------------
  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return function random() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randn(rng) {
    // Box-Muller, one sample per call. Plenty fast for our tiny models.
    let u = 0;
    let v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function zeros(n) {
    return new Float64Array(n);
  }

  function clamp(x, lo, hi) {
    return x < lo ? lo : x > hi ? hi : x;
  }

  function argmax(arr) {
    let best = 0;
    for (let i = 1; i < arr.length; i++) if (arr[i] < arr[best]) best = i;
    return best;
  }

  // ---------------------------------------------------------------------------
  // Tiny holonomic robot in a unit-square arena
  // ---------------------------------------------------------------------------
  class World {
    constructor(options) {
      const opts = options || {};
      this.stepSize = opts.stepSize || DEFAULT_STEP;
      this.obsSide = OBS_SIDE;
      this.sigma = opts.sigma || 0.105;
    }

    clipPos(pos, out) {
      const o = out || new Float64Array(2);
      o[0] = clamp(pos[0], 0, 1);
      o[1] = clamp(pos[1], 0, 1);
      return o;
    }

    step(pos, action, out) {
      const o = out || new Float64Array(2);
      o[0] = clamp(pos[0] + action[0] * this.stepSize, 0, 1);
      o[1] = clamp(pos[1] + action[1] * this.stepSize, 0, 1);
      return o;
    }

    /** Render the robot's position as an 8x8 grayscale "camera" image. */
    render(pos, out) {
      const img = out || new Float64Array(OBS_DIM);
      const twoSigma2 = 2 * this.sigma * this.sigma;
      for (let y = 0; y < OBS_SIDE; y++) {
        const py = (y + 0.5) / OBS_SIDE - pos[1];
        for (let x = 0; x < OBS_SIDE; x++) {
          const px = (x + 0.5) / OBS_SIDE - pos[0];
          img[y * OBS_SIDE + x] = Math.exp(-(px * px + py * py) / twoSigma2);
        }
      }
      return img;
    }
  }

  /**
   * Collect short random-walk trajectories.
   * Every transition records (8x8 observation, action, next 8x8 observation).
   */
  function collectDataset(options) {
    const opts = options || {};
    const world = opts.world || new World();
    const rng = makeRng(opts.seed || 7);
    const transitions = opts.transitions || 8000;
    const trajectories = opts.trajectories || 32;
    const perTrajectory = Math.ceil(transitions / trajectories);
    const actionMode = opts.actionMode || 'uniform';

    const obs = new Float64Array(transitions * OBS_DIM);
    const nextObs = new Float64Array(transitions * OBS_DIM);
    const actions = new Float64Array(transitions * 2);
    const positions = new Float64Array(transitions * 2);
    const nextPositions = new Float64Array(transitions * 2);
    const obsScratch = new Float64Array(OBS_DIM);
    const nextScratch = new Float64Array(OBS_DIM);
    let n = 0;

    for (let tr = 0; tr < trajectories && n < transitions; tr++) {
      const pos = new Float64Array([rng(), rng()]);
      const next = new Float64Array(2);
      for (let t = 0; t < perTrajectory && n < transitions; t++) {
        let action;
        if (actionMode === 'uniform' || (actionMode === 'mixed' && rng() < 0.5)) {
          action = [rng() * 2 - 1, rng() * 2 - 1];
        } else {
          // Gentle actions make small displacements well represented, while
          // the uniform half above makes large actions (used by the planner)
          // familiar to the predictor.
          const scale = rng() < 0.2 ? 0.25 : 1;
          action = [clamp(randn(rng) * 0.65, -1, 1) * scale,
                    clamp(randn(rng) * 0.65, -1, 1) * scale];
        }
        world.step(pos, action, next);
        world.render(pos, obsScratch);
        world.render(next, nextScratch);
        obs.set(obsScratch, n * OBS_DIM);
        nextObs.set(nextScratch, n * OBS_DIM);
        actions[n * 2] = action[0];
        actions[n * 2 + 1] = action[1];
        positions[n * 2] = pos[0];
        positions[n * 2 + 1] = pos[1];
        nextPositions[n * 2] = next[0];
        nextPositions[n * 2 + 1] = next[1];
        pos.set(next);
        n++;
      }
    }

    return {
      n,
      obs: obs.subarray(0, n * OBS_DIM),
      nextObs: nextObs.subarray(0, n * OBS_DIM),
      actions: actions.subarray(0, n * 2),
      positions: positions.subarray(0, n * 2),
      nextPositions: nextPositions.subarray(0, n * 2),
      world,
      seed: opts.seed || 7,
    };
  }

  // ---------------------------------------------------------------------------
  // MLP with manual forward/backward passes
  // ---------------------------------------------------------------------------
  class MLP {
    constructor(sizes, options) {
      const opts = options || {};
      this.sizes = sizes.slice();
      this.rng = opts.rng || makeRng(opts.seed || 1);
      this.layers = [];
      const lastLayer = sizes.length - 2;
      for (let l = 0; l < sizes.length - 1; l++) {
        const inDim = sizes[l];
        const outDim = sizes[l + 1];
        const W = new Float64Array(inDim * outDim);
        const b = new Float64Array(outDim);
        // He init for ReLU hidden layers, small Xavier-ish init for the output.
        const limit = l === lastLayer
          ? Math.sqrt(2 / (inDim + outDim)) * 0.6
          : Math.sqrt(2 / inDim);
        for (let i = 0; i < W.length; i++) W[i] = (this.rng() * 2 - 1) * limit;
        this.layers.push({
          inDim, outDim, W, b,
          gW: new Float64Array(W.length),
          gb: new Float64Array(outDim),
        });
      }
      this.parameterCount = this.layers.reduce((sum, l) => sum + l.W.length + l.b.length, 0);
    }

    forward(x, withCache) {
      let a = x;
      const caches = withCache ? [] : null;
      const last = this.layers.length - 1;
      for (let l = 0; l <= last; l++) {
        const layer = this.layers[l];
        const pre = new Float64Array(layer.outDim);
        for (let o = 0; o < layer.outDim; o++) {
          let sum = layer.b[o];
          const base = o * layer.inDim;
          for (let i = 0; i < layer.inDim; i++) sum += layer.W[base + i] * a[i];
          pre[o] = sum;
        }
        if (l === last) {
          if (withCache) caches.push({ input: a, pre, act: pre, last: true });
          a = pre;
        } else {
          const act = new Float64Array(layer.outDim);
          for (let o = 0; o < act.length; o++) act[o] = pre[o] > 0 ? pre[o] : 0;
          if (withCache) caches.push({ input: a, pre, act, last: false });
          a = act;
        }
      }
      return withCache ? { z: a, caches } : a;
    }

    /** Accumulate parameter gradients; returns dL/dx. */
    backward(gradOut, caches) {
      let g = gradOut;
      for (let l = this.layers.length - 1; l >= 0; l--) {
        const layer = this.layers[l];
        const cache = caches[l];
        let gPre;
        if (cache.last) {
          gPre = g;
        } else {
          gPre = new Float64Array(layer.outDim);
          for (let o = 0; o < gPre.length; o++) gPre[o] = cache.pre[o] > 0 ? g[o] : 0;
        }
        const input = cache.input;
        for (let o = 0; o < layer.outDim; o++) {
          const go = gPre[o];
          if (go === 0) continue;
          layer.gb[o] += go;
          const base = o * layer.inDim;
          for (let i = 0; i < layer.inDim; i++) layer.gW[base + i] += go * input[i];
        }
        const gIn = new Float64Array(layer.inDim);
        for (let o = 0; o < layer.outDim; o++) {
          const go = gPre[o];
          if (go === 0) continue;
          const base = o * layer.inDim;
          for (let i = 0; i < layer.inDim; i++) gIn[i] += layer.W[base + i] * go;
        }
        g = gIn;
      }
      return g;
    }

    zeroGrad() {
      for (const layer of this.layers) {
        layer.gW.fill(0);
        layer.gb.fill(0);
      }
    }

    copyFrom(other) {
      for (let l = 0; l < this.layers.length; l++) {
        this.layers[l].W.set(other.layers[l].W);
        this.layers[l].b.set(other.layers[l].b);
      }
    }

    /** target <- tau * target + (1 - tau) * source */
    emaFrom(source, tau) {
      const oneMinus = 1 - tau;
      for (let l = 0; l < this.layers.length; l++) {
        const t = this.layers[l].W;
        const s = source.layers[l].W;
        for (let i = 0; i < t.length; i++) t[i] = tau * t[i] + oneMinus * s[i];
        const tb = this.layers[l].b;
        const sb = source.layers[l].b;
        for (let i = 0; i < tb.length; i++) tb[i] = tau * tb[i] + oneMinus * sb[i];
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Adam
  // ---------------------------------------------------------------------------
  class Adam {
    constructor(nets, options) {
      const opts = options || {};
      this.nets = nets;
      this.lr = opts.lr || 1e-3;
      this.beta1 = opts.beta1 || 0.9;
      this.beta2 = opts.beta2 || 0.999;
      this.eps = opts.eps || 1e-8;
      this.maxNorm = opts.maxNorm || 5;
      this.t = 0;
      this.state = nets.map((net) => net.layers.map((layer) => ({
        mW: new Float64Array(layer.W.length),
        vW: new Float64Array(layer.W.length),
        mb: new Float64Array(layer.b.length),
        vb: new Float64Array(layer.b.length),
      })));
    }

    /** Gradients are true batch gradients, already accumulated. */
    step() {
      this.t++;
      const bc1 = 1 - Math.pow(this.beta1, this.t);
      const bc2 = 1 - Math.pow(this.beta2, this.t);
      let norm2 = 0;
      for (const net of this.nets) {
        for (const layer of net.layers) {
          for (let i = 0; i < layer.gW.length; i++) norm2 += layer.gW[i] * layer.gW[i];
          for (let i = 0; i < layer.gb.length; i++) norm2 += layer.gb[i] * layer.gb[i];
        }
      }
      const norm = Math.sqrt(norm2);
      const clip = norm > this.maxNorm ? this.maxNorm / (norm + 1e-12) : 1;
      const { lr, beta1, beta2, eps } = this;

      for (let n = 0; n < this.nets.length; n++) {
        const net = this.nets[n];
        for (let l = 0; l < net.layers.length; l++) {
          const layer = net.layers[l];
          const st = this.state[n][l];
          for (let i = 0; i < layer.W.length; i++) {
            const g = layer.gW[i] * clip;
            st.mW[i] = beta1 * st.mW[i] + (1 - beta1) * g;
            st.vW[i] = beta2 * st.vW[i] + (1 - beta2) * g * g;
            const mHat = st.mW[i] / bc1;
            const vHat = st.vW[i] / bc2;
            layer.W[i] -= lr * mHat / (Math.sqrt(vHat) + eps);
            layer.gW[i] = 0;
          }
          for (let i = 0; i < layer.b.length; i++) {
            const g = layer.gb[i] * clip;
            st.mb[i] = beta1 * st.mb[i] + (1 - beta1) * g;
            st.vb[i] = beta2 * st.vb[i] + (1 - beta2) * g * g;
            const mHat = st.mb[i] / bc1;
            const vHat = st.vb[i] / bc2;
            layer.b[i] -= lr * mHat / (Math.sqrt(vHat) + eps);
            layer.gb[i] = 0;
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Small numerical helpers for metrics
  // ---------------------------------------------------------------------------
  function meanAndStd(col) {
    let mean = 0;
    for (let i = 0; i < col.length; i++) mean += col[i];
    mean /= col.length;
    let v = 0;
    for (let i = 0; i < col.length; i++) {
      const d = col[i] - mean;
      v += d * d;
    }
    return { mean, std: Math.sqrt(v / col.length + 1e-12) };
  }

  /** Symmetric Jacobi eigenvalues (tiny matrices only). */
  function jacobiEigen(matrix) {
    const n = matrix.length;
    const a = matrix.map((row) => row.slice());
    const v = [];
    for (let i = 0; i < n; i++) {
      v.push(new Array(n).fill(0));
      v[i][i] = 1;
    }
    for (let sweep = 0; sweep < 40; sweep++) {
      let off = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
      if (off < 1e-20) break;
      for (let p = 0; p < n; p++) {
        for (let q = p + 1; q < n; q++) {
          if (Math.abs(a[p][q]) < 1e-15) continue;
          const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
          const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
          const c = 1 / Math.sqrt(t * t + 1);
          const s = t * c;
          for (let k = 0; k < n; k++) {
            const akp = a[k][p];
            const akq = a[k][q];
            a[k][p] = c * akp - s * akq;
            a[k][q] = s * akp + c * akq;
          }
          for (let k = 0; k < n; k++) {
            const apk = a[p][k];
            const aqk = a[q][k];
            a[p][k] = c * apk - s * aqk;
            a[q][k] = s * apk + c * aqk;
          }
          for (let k = 0; k < n; k++) {
            const vkp = v[k][p];
            const vkq = v[k][q];
            v[k][p] = c * vkp - s * vkq;
            v[k][q] = s * vkp + c * vkq;
          }
        }
      }
    }
    const values = a.map((row, i) => row[i]);
    const order = values.map((_, i) => i).sort((i, j) => values[j] - values[i]);
    return {
      values: order.map((i) => values[i]),
      vectors: order.map((i) => v.map((row) => row[i])),
    };
  }

  /** Solve A x = b for small dense systems (Gaussian elimination). */
  function solveLinear(A, b) {
    const n = A.length;
    const M = A.map((row, i) => row.slice().concat([b[i]]));
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
      if (Math.abs(M[pivot][col]) < 1e-12) return null;
      [M[col], M[pivot]] = [M[pivot], M[col]];
      const d = M[col][col];
      for (let j = col; j <= n; j++) M[col][j] /= d;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = M[r][col];
        if (f === 0) continue;
        for (let j = col; j <= n; j++) M[r][j] -= f * M[col][j];
      }
    }
    return M.map((row) => row[n]);
  }

  // ---------------------------------------------------------------------------
  // JEPA model
  // ---------------------------------------------------------------------------
  const DEFAULTS = {
    latentDim: 2,
    hidden: 64,
    batchSize: 32,
    lr: 5e-4,
    emaTau: 0.99,
    varWeight: 0.5,
    covWeight: 0.01,
    // A linear grounding head reads (x, y) from a latent. It also stabilises
    // training and gives the planner a calibrated cost target. Set to 0 for
    // the ungrounded, pure latent-distance variant.
    probeWeight: 2,
    seed: 123,
    statsEvery: 40,
  };

  class JepaModel {
    constructor(dataset, options) {
      this.cfg = Object.assign({}, DEFAULTS, options || {});
      this.dataset = dataset;
      this.world = dataset.world || new World();
      this.rng = makeRng(this.cfg.seed);
      const D = this.cfg.latentDim;
      const H = this.cfg.hidden;
      this.encoder = new MLP([OBS_DIM, H, H, D], { rng: makeRng(this.cfg.seed + 11) });
      this.target = new MLP([OBS_DIM, H, H, D], { rng: makeRng(this.cfg.seed + 11) });
      this.target.copyFrom(this.encoder);
      this.predictor = new MLP([D + 2, H, H, D], { rng: makeRng(this.cfg.seed + 29) });
      this.readout = new MLP([D, 2], { rng: makeRng(this.cfg.seed + 53) });
      this.optimizer = new Adam([this.encoder, this.predictor, this.readout], {
        lr: this.cfg.lr,
        maxNorm: 5,
      });
      this.stepCount = 0;
      this.history = [];
      this.lastTrain = null;
      this.lastEval = null;
      this.probe = makeProbeSet(15);
      this._buildProbeImages();
    }

    parameterCount() {
      return this.encoder.parameterCount + this.predictor.parameterCount + this.readout.parameterCount;
    }

    _buildProbeImages() {
      const n = this.probe.length;
      const imgs = new Float64Array(n * OBS_DIM);
      for (let i = 0; i < n; i++) {
        const obs = this.world.render(this.probe[i]);
        imgs.set(obs, i * OBS_DIM);
      }
      this.probeImages = imgs;
    }

    reset() {
      this.encoder = new MLP([OBS_DIM, this.cfg.hidden, this.cfg.hidden, this.cfg.latentDim], {
        rng: makeRng(this.cfg.seed + 11),
      });
      this.target = new MLP([OBS_DIM, this.cfg.hidden, this.cfg.hidden, this.cfg.latentDim], {
        rng: makeRng(this.cfg.seed + 11),
      });
      this.target.copyFrom(this.encoder);
      this.predictor = new MLP([this.cfg.latentDim + 2, this.cfg.hidden, this.cfg.hidden, this.cfg.latentDim], {
        rng: makeRng(this.cfg.seed + 29),
      });
      this.readout = new MLP([this.cfg.latentDim, 2], { rng: makeRng(this.cfg.seed + 53) });
      this.optimizer = new Adam([this.encoder, this.predictor, this.readout], { lr: this.cfg.lr, maxNorm: 5 });
      this.stepCount = 0;
      this.history = [];
      this.lastTrain = null;
      this.lastEval = null;
    }

    encodeObs(obs) {
      return this.encoder.forward(obs, false);
    }

    encodePos(pos) {
      return this.encoder.forward(this.world.render(pos), false);
    }

    goalLatent(pos) {
      return this.encodePos(pos);
    }

    predict(z, action) {
      const D = this.encoder.sizes[this.encoder.sizes.length - 1];
      const input = new Float64Array(D + 2);
      input.set(z, 0);
      input[D] = action[0];
      input[D + 1] = action[1];
      return this.predictor.forward(input, false);
    }

    /**
     * One optimization step. Returns unnormalised batch losses.
     */
    trainStep() {
      const cfg = this.cfg;
      const B = cfg.batchSize;
      const D = cfg.latentDim;
      const data = this.dataset;
      const zs = [];
      const encCaches = [];
      const predCaches = [];
      const obsIn = [];
      const gradZ = new Float64Array(B * D);
      const targetZs = [];
      let invLoss = 0;
      let probeLoss = 0;

      for (let b = 0; b < B; b++) {
        const idx = Math.floor(this.rng() * data.n);
        const obs = data.obs.subarray(idx * OBS_DIM, (idx + 1) * OBS_DIM);
        const nObs = data.nextObs.subarray(idx * OBS_DIM, (idx + 1) * OBS_DIM);
        const action = [data.actions[idx * 2], data.actions[idx * 2 + 1]];

        const enc = this.encoder.forward(obs, true);
        const z = enc.z;
        const tz = this.target.forward(nObs, false);
        const predIn = new Float64Array(D + 2);
        predIn.set(z, 0);
        predIn[D] = action[0];
        predIn[D + 1] = action[1];
        const pred = this.predictor.forward(predIn, true);

        const diff = new Float64Array(D);
        for (let d = 0; d < D; d++) {
          diff[d] = pred.z[d] - tz[d];
          invLoss += diff[d] * diff[d] / D;
        }
        // dL_inv/dp for L_inv = (1/(B*D)) sum diff^2
        const gp = new Float64Array(D);
        for (let d = 0; d < D; d++) gp[d] = (2 * diff[d]) / (B * D);
        const gInput = this.predictor.backward(gp, pred.caches);
        for (let d = 0; d < D; d++) gradZ[b * D + d] = gInput[d];

        if (cfg.probeWeight > 0) {
          const read = this.readout.forward(z, true);
          const px = data.positions[idx * 2];
          const py = data.positions[idx * 2 + 1];
          const ex = read.z[0] - px;
          const ey = read.z[1] - py;
          probeLoss += (ex * ex + ey * ey) / 2 / B;
          const gr = new Float64Array([cfg.probeWeight * ex / B, cfg.probeWeight * ey / B]);
          const gLatent = this.readout.backward(gr, read.caches);
          for (let d = 0; d < D; d++) gradZ[b * D + d] += gLatent[d];
        }

        zs.push(z);
        targetZs.push(tz);
        encCaches.push(enc.caches);
        predCaches.push(pred.caches);
        obsIn.push(obs);
      }
      invLoss /= B;

      // VICReg terms on the batch of online embeddings.
      const means = new Float64Array(D);
      for (let b = 0; b < B; b++) for (let d = 0; d < D; d++) means[d] += zs[b][d] / B;
      const variances = new Float64Array(D);
      const centered = new Float64Array(B * D);
      for (let d = 0; d < D; d++) {
        let v = 0;
        for (let b = 0; b < B; b++) {
          const c = zs[b][d] - means[d];
          centered[b * D + d] = c;
          v += c * c / B;
        }
        variances[d] = v;
      }
      const stds = new Float64Array(D);
      for (let d = 0; d < D; d++) stds[d] = Math.sqrt(variances[d] + 1e-8);
      let varRaw = 0;
      for (let d = 0; d < D; d++) varRaw += Math.max(0, 1 - stds[d]) / D;

      const cov = [];
      for (let i = 0; i < D; i++) {
        cov.push(new Float64Array(D));
        for (let j = 0; j < D; j++) {
          let c = 0;
          for (let b = 0; b < B; b++) c += (centered[b * D + i] * centered[b * D + j]) / B;
          cov[i][j] = c;
        }
      }
      let covRaw = 0;
      for (let i = 0; i < D; i++) for (let j = 0; j < D; j++) if (i !== j) covRaw += (cov[i][j] * cov[i][j]) / D;

      if (cfg.varWeight > 0) {
        for (let d = 0; d < D; d++) {
          if (variances[d] >= 1) continue;
          const coef = cfg.varWeight * (1 / D);
          for (let b = 0; b < B; b++) {
            gradZ[b * D + d] += coef * (-(zs[b][d] - means[d]) / (B * stds[d]));
          }
        }
      }
      if (cfg.covWeight > 0 && B > 1) {
        const coef = cfg.covWeight / D;
        for (let b = 0; b < B; b++) {
          for (let k = 0; k < D; k++) {
            let g = 0;
            for (let j = 0; j < D; j++) {
              if (j === k) continue;
              g += cov[k][j] * centered[b * D + j];
            }
            gradZ[b * D + k] += coef * (4 / B) * g;
          }
        }
      }

      // Backprop into the encoder, then optimizer step.
      for (let b = 0; b < B; b++) {
        const gz = gradZ.subarray(b * D, (b + 1) * D);
        this.encoder.backward(gz, encCaches[b]);
      }
      this.optimizer.step();
      this.target.emaFrom(this.encoder, cfg.emaTau);

      this.stepCount++;
      const info = {
        step: this.stepCount,
        loss: invLoss + cfg.varWeight * varRaw + cfg.covWeight * covRaw + cfg.probeWeight * probeLoss,
        inv: invLoss,
        var: varRaw,
        cov: covRaw,
        probe: probeLoss,
      };
      this.lastTrain = info;
      if (this.stepCount === 1 || this.stepCount % 10 === 0) {
        this.history.push({ step: info.step, loss: info.loss, inv: info.inv });
        if (this.history.length > 600) this.history.shift();
      }
      return info;
    }

    trainSteps(n) {
      for (let i = 0; i < n; i++) this.trainStep();
      return this.evaluate();
    }

    /**
     * Evaluate the current representation over a fixed 15x15 probe grid.
     * Returns embeddings for drawing the latent map plus interpretable metrics.
     */
    evaluate() {
      const n = this.probe.length;
      const zs = [];
      for (let i = 0; i < n; i++) {
        zs.push(this.encoder.forward(this.probeImages.subarray(i * OBS_DIM, (i + 1) * OBS_DIM), false));
      }
      const D = this.cfg.latentDim;
      const means = new Float64Array(D);
      for (let d = 0; d < D; d++) {
        let m = 0;
        for (let i = 0; i < n; i++) m += zs[i][d] / n;
        means[d] = m;
      }
      const cov = [];
      for (let i = 0; i < D; i++) {
        cov.push(new Float64Array(D));
        for (let j = 0; j < D; j++) {
          let c = 0;
          for (let k = 0; k < n; k++) c += ((zs[k][i] - means[i]) * (zs[k][j] - means[j])) / n;
          cov[i][j] = c;
        }
      }
      const covArr = cov.map((row) => Array.from(row));
      const eig = jacobiEigen(covArr);
      const posEig = eig.values.map((v) => Math.max(v, 0));
      const total = posEig.reduce((a, b) => a + b, 0) + 1e-15;
      let entropy = 0;
      for (const ev of posEig) {
        const p = ev / total;
        if (p > 1e-12) entropy -= p * Math.log(p);
      }
      const effectiveRank = Math.exp(entropy);
      const spread = Math.sqrt(posEig.reduce((a, b) => a + b, 0));

      // Linear readout R², evaluated on held-out grid points. When the
      // grounding head is disabled we fit a post-hoc least-squares probe.
      const test = [];
      for (let i = 0; i < n; i++) if (i % 5 === 0) test.push(i);
      let probeR2 = null;
      if (this.cfg.probeWeight > 0) {
        let meanX = 0;
        let meanY = 0;
        let ssTotX = 0;
        let ssTotY = 0;
        let ssRes = 0;
        for (const i of test) {
          meanX += this.probe[i][0] / test.length;
          meanY += this.probe[i][1] / test.length;
        }
        for (const i of test) {
          const r = this.readout.forward(zs[i], false);
          ssRes += (r[0] - this.probe[i][0]) ** 2 + (r[1] - this.probe[i][1]) ** 2;
          ssTotX += (this.probe[i][0] - meanX) ** 2;
          ssTotY += (this.probe[i][1] - meanY) ** 2;
        }
        probeR2 = 1 - ssRes / (ssTotX + ssTotY + 1e-12);
      } else if (D <= 4) {
        const cols = D + 1;
        const A = Array.from({ length: cols }, () => new Array(cols).fill(0));
        const Xt = [new Array(cols).fill(0), new Array(cols).fill(0)];
        const trainIdx = [];
        for (let i = 0; i < n; i++) if (i % 5 !== 0) trainIdx.push(i);
        for (const i of trainIdx) {
          const row = [1];
          for (let d = 0; d < D; d++) row.push(zs[i][d]);
          for (let a = 0; a < cols; a++) {
            for (let b = 0; b < cols; b++) A[a][b] += row[a] * row[b];
            Xt[0][a] += row[a] * this.probe[i][0];
            Xt[1][a] += row[a] * this.probe[i][1];
          }
        }
        for (let a = 1; a < cols; a++) A[a][a] += 1e-6;
        const wX = solveLinear(A, Xt[0]);
        const wY = solveLinear(A, Xt[1]);
        if (wX && wY) {
          let ssRes = 0;
          let ssTotX = 0;
          let ssTotY = 0;
          let meanX = 0;
          let meanY = 0;
          for (const i of test) {
            meanX += this.probe[i][0] / test.length;
            meanY += this.probe[i][1] / test.length;
          }
          for (const i of test) {
            const row = [1];
            for (let d = 0; d < D; d++) row.push(zs[i][d]);
            let px = 0;
            let py = 0;
            for (let a = 0; a < cols; a++) { px += row[a] * wX[a]; py += row[a] * wY[a]; }
            const ex = px - this.probe[i][0];
            const ey = py - this.probe[i][1];
            ssRes += ex * ex + ey * ey;
            ssTotX += (this.probe[i][0] - meanX) ** 2;
            ssTotY += (this.probe[i][1] - meanY) ** 2;
          }
          const ssTot = ssTotX + ssTotY;
          probeR2 = 1 - ssRes / (ssTot + 1e-12);
        }
      }

      const out = {
        step: this.stepCount,
        zs,
        means: Array.from(means),
        eigenvalues: eig.values,
        effectiveRank,
        spread,
        std: Array.from({ length: D }, (_, d) => Math.sqrt(cov[d][d] + 1e-12)),
        probeR2,
      };
      this.lastEval = out;
      return out;
    }

    /** Predicted (x, y) from a latent vector using the grounding head. */
    decodeLatent(z) {
      const out = this.readout.forward(z, false);
      return [out[0], out[1]];
    }

    probeEmbeddings() {
      const n = this.probe.length;
      const out = [];
      for (let i = 0; i < n; i++) {
        out.push(this.encoder.forward(this.probeImages.subarray(i * OBS_DIM, (i + 1) * OBS_DIM), false));
      }
      return out;
    }
  }

  function makeProbeSet(side) {
    const pts = [];
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        pts.push([(x + 0.5) / side, (y + 0.5) / side]);
      }
    }
    return pts;
  }

  // ---------------------------------------------------------------------------
  // Planning: cross-entropy method in latent space
  // ---------------------------------------------------------------------------
  function cemPlan(model, startPos, goalPos, options) {
    const opts = Object.assign({
      horizon: 2,
      population: 96,
      iterations: 4,
      elite: 8,
      initStd: 0.6,
      minStd: 0.05,
      seed: 1,
      cost: 'readout',
      actionPenalty: 0,
    }, options || {});
    const D = model.cfg.latentDim;
    const world = model.world;
    const rng = makeRng(opts.seed);
    const startZ = model.encodePos(startPos);
    const goalZ = model.encodePos(goalPos);
    const mean = new Float64Array(opts.horizon * 2);
    const std = new Float64Array(opts.horizon * 2).fill(opts.initStd);
    let best = null;
    const useReadout = opts.cost !== 'latent' && model.cfg.probeWeight > 0;

    function scoreSequence(seq) {
      let z = startZ;
      const path = [z];
      for (let t = 0; t < opts.horizon; t++) {
        z = model.predict(z, [seq[t * 2], seq[t * 2 + 1]]);
        path.push(z);
      }
      let cost = 0;
      if (useReadout) {
        const p = model.decodeLatent(z);
        cost = (p[0] - goalPos[0]) ** 2 + (p[1] - goalPos[1]) ** 2;
      } else {
        for (let d = 0; d < D; d++) {
          const e = z[d] - goalZ[d];
          cost += e * e;
        }
      }
      if (opts.actionPenalty > 0) {
        let a2 = 0;
        for (let i = 0; i < seq.length; i++) a2 += seq[i] * seq[i];
        cost += opts.actionPenalty * a2 / opts.horizon;
      }
      return { cost, path };
    }

    for (let it = 0; it < opts.iterations; it++) {
      const candidates = [];
      for (let p = 0; p < opts.population; p++) {
        const seq = new Float64Array(opts.horizon * 2);
        for (let i = 0; i < seq.length; i++) {
          seq[i] = clamp(mean[i] + std[i] * randn(rng), -1, 1);
        }
        const { cost, path } = scoreSequence(seq);
        candidates.push({ seq, cost, path });
      }
      candidates.sort((a, b) => a.cost - b.cost);
      if (!best || candidates[0].cost < best.cost) best = candidates[0];

      const elites = candidates.slice(0, Math.max(2, Math.min(opts.elite, candidates.length)));
      for (let i = 0; i < mean.length; i++) {
        let m = 0;
        for (const e of elites) m += e.seq[i] / elites.length;
        let v = 0;
        for (const e of elites) v += (e.seq[i] - m) ** 2 / elites.length;
        mean[i] = m;
        std[i] = clamp(Math.sqrt(v) + opts.minStd, opts.minStd, 1.2);
      }
    }

    // Re-evaluate the incumbent with the final candidate pool for a stable path.
    const finalCheck = scoreSequence(best.seq);
    return {
      sequence: Array.from(best.seq),
      cost: finalCheck.cost,
      startZ,
      goalZ,
      path: finalCheck.path,
      horizon: opts.horizon,
    };
  }

  /**
   * Roll the real (tiny) world forward using a planning function.
   * Useful for tests and for computing a planning success rate.
   */
  function runPlannedEpisode(model, startPos, goalPos, options) {
    const opts = Object.assign({
      horizon: 2,
      population: 96,
      iterations: 4,
      elite: 8,
      maxSteps: 80,
      replanEvery: 1,
      successRadius: 0.06,
      seed: 3,
    }, options || {});
    const world = model.world;
    let pos = Float64Array.from(startPos);
    const goal = Float64Array.from(goalPos);
    const trail = [[pos[0], pos[1]]];
    let plan = null;
    let steps = 0;
    let lastPlan = null;

    while (steps < opts.maxSteps) {
      const dist = Math.hypot(pos[0] - goal[0], pos[1] - goal[1]);
      if (dist <= opts.successRadius) return { success: true, steps, pos, trail, lastPlan };
      if (steps % opts.replanEvery === 0) {
        plan = cemPlan(model, pos, goal, {
          horizon: opts.horizon,
          population: opts.population,
          iterations: opts.iterations,
          elite: opts.elite,
          cost: opts.cost,
          actionPenalty: opts.actionPenalty,
          seed: opts.seed + steps * 13 + 1,
        });
        lastPlan = { pos: [pos[0], pos[1]], plan };
      }
      const action = [plan.sequence[0], plan.sequence[1]];
      const next = world.step(pos, action);
      pos = next;
      trail.push([pos[0], pos[1]]);
      steps++;
      // Remove first action from the previous plan; replan at the interval.
      plan.sequence = plan.sequence.slice(2);
      plan.path = plan.path.slice(1);
      if (plan.sequence.length === 0) plan = null;
      if (!plan) steps = Math.ceil(steps / opts.replanEvery) * opts.replanEvery;
    }
    return {
      success: Math.hypot(pos[0] - goal[0], pos[1] - goal[1]) <= opts.successRadius,
      steps, pos, trail, lastPlan,
    };
  }

  function planningSuccessRate(model, options) {
    const opts = Object.assign({ trials: 5, seed: 91 }, options || {});
    const rng = makeRng(opts.seed);
    let ok = 0;
    let totalSteps = 0;
    const results = [];
    for (let t = 0; t < opts.trials; t++) {
      const start = [0.15 + rng() * 0.7, 0.15 + rng() * 0.7];
      let goal = [rng(), rng()];
      let guard = 0;
      while (Math.hypot(goal[0] - start[0], goal[1] - start[1]) < 0.25 && guard++ < 20) {
        goal = [rng(), rng()];
      }
      const result = runPlannedEpisode(model, start, goal, Object.assign({}, opts, {
        seed: (opts.seed || 91) + t * 101,
      }));
      if (result.success) ok++;
      totalSteps += result.steps;
      results.push({ start, goal, success: result.success, steps: result.steps });
    }
    return { rate: ok / opts.trials, ok, trials: opts.trials, avgSteps: totalSteps / opts.trials, results };
  }

  return {
    OBS_DIM, OBS_SIDE, DEFAULT_STEP, DEFAULTS,
    makeRng, randn, clamp, argmax, zeros,
    World, collectDataset,
    MLP, Adam,
    JepaModel, cemPlan, runPlannedEpisode, planningSuccessRate,
    makeProbeSet, jacobiEigen, solveLinear,
  };
});

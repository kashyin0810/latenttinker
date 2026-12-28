<div align="center">

# LatentTinker

### Train a tiny JEPA world model from pixels — then plan inside it.

**No install · No pretrained weights · No server · One browser tab**

[![MIT License](https://img.shields.io/badge/license-MIT-11130f)](LICENSE)
![runtime dependencies](https://img.shields.io/badge/runtime%20deps-0-ff5a2b)
![runs in a browser](https://img.shields.io/badge/runs-in%20a%20tab-2447ff)
[![Live demo](https://img.shields.io/badge/live%20demo-open%20the%20lab-ff5a2b)](https://kashyin0810.github.io/latenttinker/)

<img src="docs/screenshots/hero.png" alt="LatentTinker landing page: a robot learns a world it can plan inside" width="920">

</div>

LatentTinker is a 13k-parameter JEPA-style world model that trains in your browser. An 8×8 robot camera goes in; a two-dimensional latent map comes out; the learned predictor then plans to a goal by imagining action sequences in latent space.

I come from an automation background and am moving toward embodied AI. I built this to make JEPA something I could *poke* — not a paper or a checkpoint download. It is small on purpose: the model, the hand-written backprop, the optimizer and the planner are all readable in this repo.

> **Is this real JEPA?** It uses the core recipe: an online encoder, an EMA target encoder with stop-gradient, an action-conditioned predictor, and a latent prediction loss. It adds VICReg variance/covariance terms to prevent collapse and a small **linear readout** to give planning a calibrated cost. No decoder is trained and no pixels are reconstructed. It is a teaching model, not a reproduction of V-JEPA 2 — caveats are below.

## Try it

1. Open [`index.html`](index.html) in a modern browser, or run `npm start` for a local server.
2. Press **Train 2,000 steps** (about 8–10 s on the machine this was built on).
3. Watch the latent map form, click the arena to pick a goal, then press **Plan to goal →**.

No account, no upload, no network calls after the page loads. The entire experiment lives in `index.html` + `src/`.

<img src="docs/screenshots/lab.png" alt="The live lab after training: a robot arena, a 2-D latent map, training metrics and a completed plan" width="920">

*The reference run: 2,000 optimizer steps, readout R² 0.992, effective rank 2.00 / 2, plan reached in 7 steps.*

<details>
<summary><strong>What am I looking at?</strong></summary>

| Panel | What it shows |
| --- | --- |
| **01 / The world** | A holonomic robot in a 1 × 1 m arena. The model sees only an 8×8 Gaussian camera frame, never `(x, y)`. Click the arena to move the goal. |
| **02 / The latent** | Every dot is a position from a 15×15 grid through the encoder. Colour is its true position; lines join neighbouring positions. A healthy map is a spread-out, locally smooth sheet. |
| **Readout R²** | Held-out accuracy of a linear map from `z` to `(x, y)`. It starts negative and should climb above 0.9. |
| **Effective rank** | How many latent directions carry variance. 2.00 / 2 means both are alive; 1.0 means collapse onto a line. |
| **Plan to goal** | Cross-entropy-method search through short latent rollouts. It executes one action, observes the real state, and replans. |

</details>

## How it works

```
                 ┌─────────────┐
  8×8 camera ───▶│  E_θ (online)│──▶ z_t ──┐
                 └─────────────┘          │
                                          ▼
  8×8 camera ───▶ EMA(E_θ) (stop-grad) ─▶ z̄_{t+1} ◀─ compare ─ P_φ(z_t, a_t) = ẑ_{t+1}
                                          ▲
                                        action a_t

  loss = ‖ẑ_{t+1} − z̄_{t+1}‖² + λ_var · variance(z) + λ_cov · covariance(z) + λ_R · ‖R(z_t) − p_t‖²
```

1. **Encode.** A two-hidden-layer MLP maps 64 pixels to a 2-D latent. A slowly updated EMA copy of the same encoder embeds the next frame; gradients do not flow into it.
2. **Predict.** A second MLP maps `[z_t, a_t]` to `ẑ_{t+1}`. The main objective is latent MSE. There is no pixel decoder.
3. **Ground and stabilise.** VICReg's variance and covariance terms push the batch of embeddings to stay spread out and decorrelated. A tiny linear head `R: z → (x, y)` is trained jointly so the planner has a metric cost.
4. **Plan.** CEM samples short action sequences, rolls them through the learned predictor, scores predicted positions against the goal, executes the first action, and replans.

The implementation is one dependency-free [`src/core.js`](src/core.js): seeded RNG, world, dataset collection, MLP forward/backward, Adam, EMA, JEPA objective, latent metrics and planner. The UI is vanilla JavaScript and Canvas in [`src/app.js`](src/app.js); copy lives in [`src/i18n.js`](src/i18n.js).

### Why a readout?

A JEPA latent is not guaranteed to be a metric space. The distance between two latents does not necessarily mean distance in the world. The tiny head `R: z → (x, y)` gives the planner a calibrated cost; it is trained jointly and is *not* used to predict the future. The dynamics remain latent-conditioned, and search still happens by rolling the predictor out.

This is a deliberate teaching compromise. Real robot JEPAs such as V-JEPA 2-AC often use goal images, learned costs or reward models rather than simulator coordinates. It keeps the demo legible without pretending the latent is something it is not. For a fuller write-up — equations, design trade-offs and interview-style questions — see [`docs/DESIGN.md`](docs/DESIGN.md).

## Reference run

| | |
| --- | --- |
| Parameters (encoder + predictor + readout) | **13,066** |
| Experience | 8,000 random transitions · seed 7 |
| Optimisation | 2,000 Adam steps · batch 32 · lr 5e-4 |
| Training time | **7.8 s** in Node 24, **9.0 s** in headless Chromium 161 (aarch64 Linux) |
| Readout R² | **0.992** on held-out grid positions |
| Effective rank | **2.00 / 2** |
| Planning | **8 / 8** goals reached in the default evaluation (seed 91), mean 8.9 steps |
| Model size | 13k parameters, no GPU, no download |

Numbers depend on seeds and hardware. `npm test` retrains the default configuration from scratch and asserts that the readout is accurate, the representation has not collapsed and planning works. See [`docs/RESULTS.md`](docs/RESULTS.md) for the measurement script and methodology.

## Limits, stated plainly

- **Toy world.** A holonomic disc, 8×8 pixels and a 2-D latent. No real camera, contact, arm or deformable object.
- **Short horizon.** The predictor trains on one-step prediction. The planner is a 2-step CEM; it is short-horizon model-predictive control, not a learned policy.
- **Supervised readout.** The readout head is trained with simulator positions. The encoder and predictor never receive coordinates as input, but this is not a claim of pure self-supervision.
- **Not V-JEPA 2.** No transformer, no video, no foundation-model pretraining, no paper reproduction. It is a legible JEPA-shaped sandbox.
- **Plans can miss.** Latent dynamics compound error. Use **Train more** and a new goal; if a plan misses, the UI says so instead of hiding it.

## Run locally

Requirements: Node.js 18+ for the optional local server. The page itself needs no build step.

```bash
git clone https://github.com/kashyin0810/latenttinker.git
cd latenttinker
npm start
# → http://127.0.0.1:4173
```

`npm start` runs a small dependency-free static server. Opening `index.html` directly also works. `npx latenttinker` will work once the package is published to npm.

### Tests

```bash
npm install
npm test                 # 13 Node tests incl. a 2k-step training + planning test
npx playwright install chromium
npm run test:e2e         # 4 browser tests: load, train + plan, i18n, mobile
```

The Node suite includes a finite-difference gradient check for the MLP, a tiny Adam regression test, and an integration assertion that the default model reaches R² > 0.85, effective rank > 1.5 and plans at least 3 of 4 test goals. CI runs both suites on every push and pull request.

### Deploy

The repo ships a GitHub Pages workflow (`.github/workflows/pages.yml`). Enable **Settings → Pages → Build and deployment → Source: GitHub Actions**, push to `main`, and the lab gets a static URL. No server, database or secrets are needed.

## Project map

```text
index.html            single-page lab (lab, explanations, paper list)
styles.css            paper-notebook theme, responsive layout
src/core.js           world, dataset, MLP, Adam, JEPA model, metrics, planner
src/app.js            Canvas rendering, training loop, controls, localStorage
src/i18n.js           English / Simplified Chinese copy
bin/latenttinker.mjs  zero-dependency local server + browser opener
tests/                Node tests and Playwright end-to-end tests
docs/                 screenshots, design notes, launch/publishing checklists
```

## Roadmap

The next experiments I would like to try, roughly in order:

- **Held-out goals and random seeds** — report a distribution instead of a single reference run.
- **Two-link arm / reacher** — keep the same latent planner, make the action space torque-like.
- **Obstacles and rooms** — make the goal-conditioned planner actually route around something.
- **Multi-step predictor loss** — reduce compounding error and compare against the current 1-step model.
- **EMA vs. LeJEPA/SIGReg** — compare collapse-resistance recipes in the same dashboard.
- **Goal-image costs** — remove the position readout and score against an encoded goal view (the full V-JEPA 2-AC direction).
- **Import/export weights** — turn the browser lab into a small reproducible benchmark.

Issues and PRs are welcome, especially if they make a metric more honest, a failure more visible, or the explanation clearer.

## References

The lab is a didactic toy, not a literature review. These are the real doors to walk through:

- Yann LeCun, [*A Path Towards Autonomous Machine Intelligence*](https://openreview.net/forum?id=BZ5a1r-kVsf) (2022).
- Mahmoud Assran et al., [*Self-Supervised Learning from Images with a Joint-Embedding Predictive Architecture*](https://arxiv.org/abs/2301.08243) (I-JEPA, CVPR 2023).
- Adrien Bardes, Jean Ponce, Yann LeCun, [*VICReg: Variance-Invariance-Covariance Regularization for Self-Supervised Learning*](https://arxiv.org/abs/2105.04906) (ICLR 2022).
- Meta FAIR, [*V-JEPA 2: Self-Supervised Video Models Enable Understanding, Prediction and Planning*](https://arxiv.org/abs/2506.09985) (2025).
- Gaoyue Zhou, Hengkai Pan, Yann LeCun, Lerrel Pinto, [*DINO-WM: World Models on Pre-trained Visual Features enable Zero-shot Planning*](https://arxiv.org/abs/2411.04983) (2024).

## License

MIT — see [`LICENSE`](LICENSE). Not affiliated with the cited labs or authors.

If this made JEPA click, a star helps someone else find it. If it has a flaw, opening an issue is even more useful.

# Contributing

Thank you for poking at the lab. Contributions that make JEPA clearer, metrics more honest or failures more visible are welcome.

## Ground rules

- **Keep the runtime dependency-free.** The page must run from `index.html` with no build step. The only dev dependencies are for tests and screenshots.
- **Stay local.** Do not add analytics, remote fonts, CDN scripts or server calls to the demo.
- **Separate toy claims from research claims.** This is a teaching model. If you add a result, add the command that reproduces it.
- **Prefer a small, inspectable change.** A new metric or env is more valuable than a large framework.

## Run it

```bash
npm start
npm test
npm install
npx playwright install chromium
npm run test:e2e
```

`npm test` trains the default 2k-step model. It takes a few seconds and should stay in the suite: it is the guard rail against a silent collapse or a broken planner.

## Where to add things

| Want to change... | File |
| --- | --- |
| Robot, camera, transitions | `src/core.js` — `World`, `collectDataset` |
| Network or optimiser | `src/core.js` — `MLP`, `Adam`, `JepaModel` |
| Planner or metric | `src/core.js` — `cemPlan`, `evaluate`, `planningSuccessRate` |
| Canvas, controls, icons | `src/app.js` |
| Text in English or Chinese | `src/i18n.js` |
| Theme and layout | `styles.css` |

If you add a UI string, add both languages. `tests/project.test.cjs` checks that `data-i18n` keys and UI ids resolve.

## Good first experiments

- Add a second plant/robot and keep the same encoder/planner interface.
- Re-run the default config over 10 seeds and report the distribution in `docs/RESULTS.md`.
- Compare VICReg with another anti-collapse method.
- Try a multi-step predictor loss and compare planning success per unit of training time.
- Make the latent map show a failure mode more clearly.

If you are not sure whether an idea fits, open an issue with the smallest useful version first.

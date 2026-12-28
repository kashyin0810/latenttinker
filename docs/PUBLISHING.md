# Publishing this repository

The project is ready to upload as-is. `node_modules/`, test artifacts and local site folders are ignored by `.gitignore`; the screenshots in `docs/screenshots/` are part of the repository because the READMEs use them.

## 1. Create the repository

Recommended name: **`latenttinker`**.

**Description**

> A tiny JEPA world model you can train and plan with in the browser. Zero install, no pretrained weights.

**Topics**

`jepa`, `world-models`, `embodied-ai`, `robotics`, `self-supervised-learning`, `latent-planning`, `machine-learning`, `javascript`, `browser`, `education`, `zero-dependencies`

### Option A — git (desktop)

```bash
cd latenttinker
git init -b main
git add .
git commit -m "feat: initial release of LatentTinker"
git remote add origin https://github.com/<YOUR_USERNAME>/latenttinker.git
git push -u origin main
```

Create an empty public repository on GitHub first. Check `git status` before committing: `node_modules/`, `test-results/` and `site/` should not appear.

### Option B — browser upload (phone is fine)

1. Create an empty public repository named `latenttinker` on GitHub.
2. On the empty repository page choose **uploading an existing file**.
3. Upload the contents of this folder, not the outer folder itself, and do not upload `node_modules/`.
4. Commit with a message such as `feat: initial release of LatentTinker`.

## 2. Turn on the live demo

1. Open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Push to `main` (or run the **Deploy to GitHub Pages** workflow from the Actions tab).
4. Wait for the deployment to finish. The URL will look like `https://<YOUR_USERNAME>.github.io/latenttinker/`.

Now update the top of both READMEs with the live link. Suggested line under the badges:

```markdown
[![Live demo](https://img.shields.io/badge/live%20demo-open%20the%20lab-ff5a2b)](https://YOUR_USERNAME.github.io/latenttinker/)
```

Also replace `<your-fork-url>` in the clone commands with your repository URL.

## 3. Finish the repository page

- **About → Website:** paste the Pages URL.
- **About → Topics:** paste the topic list above.
- **Social preview:** upload `docs/social-card.png` (1200 × 630).
- **Issues:** enable issues. The bundled templates ask for browser, expected behaviour and console errors.
- **Discussions:** optional; useful once people want a place to share their own experiments.
- **Pin the repository** on your GitHub profile, and add a line about it to your profile README.

## 4. Make a small release

1. Go to **Releases → Draft a new release**.
2. Tag `v0.1.0`; title `v0.1.0 — first public lab`.
3. In the notes, state what it is, what is deliberately missing, and attach `lab.png` or the social card.
4. Check that the Pages workflow is green before you share the link.

## 5. Optional: publish to npm

The package name was available on npm when this repository was prepared. Check again before publishing:

```bash
npm view latenttinker version
# If available:
npm login
npm publish --access public
```

After publishing, `npx latenttinker` works, and the README line about it is already in place.

## 6. First week checklist

- [ ] Pages URL added to README, About and your profile README.
- [ ] Social preview image uploaded.
- [ ] `npm test` and `npm run test:e2e` pass on GitHub Actions.
- [ ] Release `v0.1.0` published.
- [ ] A 30–45 second screen recording of train → latent map → plan exists (phone or desktop).
- [ ] Post using `docs/LAUNCH.md`, then answer every technical comment with a concrete link or a correction.
- [ ] Add one honest follow-up: additional seeds, a failure case, or an experiment log.

You do not need a custom domain, a backend or an npm release for the project to be useful. The live static lab plus the README are the main surface.

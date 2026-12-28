# Launch playbook

This is a draft kit, not a script to spam. Pick the one or two channels where your work is relevant, use your own voice, and answer feedback with specifics. The project is strongest when framed as a small, honest learning lab — not as “another foundation model”.

## Pre-flight

Before posting anywhere:

1. The Pages URL works in a private browser window.
2. The **Train** → **Plan** path works in under 15 seconds on a laptop and under 30 seconds on a phone.
3. You have a 30–45 second screen recording: show the untrained state, press train, watch the latent map form, then plan to a goal.
4. You can answer the main question in one sentence: it is a toy JEPA-style world model with a supervised readout; it is not V-JEPA 2.

## One-liner

> I built a tiny JEPA world model that trains in a browser tab. It sees 8×8 pixels, learns a latent map, and plans to a goal in that latent space — no install, no pretrained weights.

## Show HN

**Title**

> Show HN: LatentTinker – train a JEPA world model in your browser

**Text**

> Hi HN,
>
> I study automation and am trying to move toward embodied AI. JEPA made sense to me only after I tried to build the smallest possible version, so I made LatentTinker: a JEPA-shaped world model that runs entirely in a browser tab.
>
> A robot in a 1×1 m arena is observed as an 8×8 Gaussian image. An online encoder compresses it to a 2-D latent; an EMA target encoder embeds the next frame; an action-conditioned predictor maps `[z_t, a_t]` to the next latent. The loss is latent MSE plus VICReg variance/covariance terms and a small linear readout. Nothing reconstructs the pixels.
>
> Press train: 2,000 Adam steps, about 8–10 seconds on my machine. Then click the arena to set a goal and press Plan. The planner is 2-step CEM over the learned predictor, replanning after every real step.
>
> It’s deliberately tiny (13k parameters, 8×8 observations, 2-D latent), the readout is supervised with simulator positions, and it is not V-JEPA 2. I’d like feedback on the explanation, the metrics, and what experiment you would run next.
>
> Code and a zero-build local copy: [link]

## Reddit

Useful communities: **r/MachineLearning** (follow its `[P]`/self-promotion rules), **r/robotics**, **r/learnmachinelearning**, **r/automation**. Choose one or two; adapt the text rather than cross-posting the same paragraph.

**Title**

> [P] LatentTinker: a tiny JEPA-style world model you can train and plan with in the browser

**Body**

> I wanted to understand how a learned latent world model can be used for control without a pixel decoder. LatentTinker is the result: a 2-D latent, 8×8 robot camera, EMA target encoder, action-conditioned predictor and CEM planner, all in plain JavaScript.
>
> I wrote up the limitations in the README: the linear readout is supervised, the world is a toy holonomic robot, and the planner is short-horizon MPC. The reference run is 8/8 goals in the default evaluation. Feedback on what to measure next (goal-image costs, a two-link arm, multi-step training) would be very helpful.

## X / Threads / Bluesky

Post the short screen recording, then a thread:

1. “A robot that can plan needs a world model. I trained one in my browser tab — 13k parameters, 8×8 pixels, 2-D latent.”
2. “No pixel decoder. The predictor only matches the latent of the future frame. VICReg keeps the latent map from collapsing.”
3. “Then I use the learned predictor as a planning simulator: CEM imagines action sequences in latent space, executes one action, observes, replans.”
4. “Reference run: R² 0.992, effective rank 2.00/2, 8/8 goals. It is a toy, and that is the point: every line is readable.”
5. Link and “feedback welcome”.

## 中文平台

### 知乎 / 公众号（技术分享角度）

标题：

> 自动化本科想转具身智能，我在浏览器里训练了一个 JEPA 世界模型

开头：

> 我本科是自动化，正在往具身智能方向转。JEPA 的论文我读了几遍，直到自己写了一个最小版本，才真正理解“预测表征、而不是重建像素”是什么意思。这个项目叫 LatentTinker，只有 13,066 个参数，不需要安装、不需要 GPU，打开网页就能训练。

正文重点：

- 问题：机器人需要世界模型，但不一定需要生成像素。
- 做法：8×8 相机画面 → 2 维隐空间；在线编码器 + EMA 目标编码器；动作条件预测器；VICReg 防坍塌；读出 R² 与有效秩。
- 规划：CEM 在学到的预测器里展开，再回到真实环境执行一步并重规划。
- 诚实边界：玩具场地、短视规划、读出用了仿真坐标、不是 V-JEPA 2。
- 结尾：仓库 + 在线演示链接，欢迎建议下一条实验路线。

不要写成“吊打 V-JEPA 2”或“SOTA”；技术读者会立刻反感。

### 小红书 / 即刻（短图文）

> 用 10 秒在浏览器里训练了一个小型 JEPA 世界模型。
>
> 输入是 8×8 像素画面，隐空间只有 2 维，所以能直接看见表征从一团乱麻铺成一张地图。
>
> 然后点击场地里的目标点，学到的预测器会在隐空间里“想象”动作序列，几步就能规划到目标。
>
> 本科自动化，想往具身智能走。这个项目是我的学习笔记，13k 参数，纯前端、无预训练权重，代码和原理都开放。不是 V-JEPA 2，是一个可以动手改的教学模型。
>
> 标签：#具身智能 #JEPA #世界模型 #机器人 #开源项目 #自动化

配图：`docs/screenshots/hero.png`、`lab-zh.png`、`mobile.png`（或自己录 20 秒屏幕）。

### B 站 / 视频号

30 秒录屏即可，不需要露脸：

1. 首页标题 + 一句话定位（3 秒）。
2. 点击训练，用加速片段展示 loss 下降和隐空间地图成型（10 秒）。
3. 点击新目标 + 规划，展示轨迹与到达状态（8 秒）。
4. 口播或字幕：它是什么、不是什么、仓库链接（9 秒）。

### CSDN / 掘金

把 README 的“原理”与 `docs/DESIGN.md` 的第一到第四节改写成一篇带公式的工程文章，末尾链接到仓库和在线演示。标题可以偏工程化：

> 从 0 实现一个浏览器可训练的 JEPA 风格世界模型：13k 参数、2 维隐空间与 CEM 规划

## After launch

Follow-up posts that are useful even if the first launch is quiet:

- “What representation collapse looks like in a 2-D latent” (use the rank metric and a bad run).
- “Why I added a linear readout to a JEPA planner.”
- “2-step CEM vs. 8-step CEM: when more imagination makes planning worse.”
- “From 1×1 m arena to a two-link arm: what changes in the observation and action space?”

Keep a public experiment log. Invite corrections. A clear limitation answered well is a better thread than a polished claim.

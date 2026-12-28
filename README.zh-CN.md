<div align="center">

# LatentTinker

### 在浏览器里，从像素训练一个 JEPA 风格世界模型，再用它来规划。

**零安装 · 无预训练权重 · 无服务器 · 一个浏览器标签页**

[![MIT License](https://img.shields.io/badge/license-MIT-11130f)](LICENSE)
![runtime dependencies](https://img.shields.io/badge/runtime%20deps-0-ff5a2b)
[![Live demo](https://img.shields.io/badge/live%20demo-open%20the%20lab-ff5a2b)](https://kashyin0810.github.io/latenttinker/)

<img src="docs/screenshots/hero.png" alt="LatentTinker 首页：看机器人学会一个能用来规划的世界" width="920">

[English README](README.md)

</div>

LatentTinker 是一个只有 **13,066 个参数** 的 JEPA 风格世界模型，直接在浏览器里训练。它接收 8×8 的机器人相机画面，输出一个二维隐空间地图；然后用学到的预测器，在隐空间里“想象”动作序列，规划到目标点。

我本科是自动化，正在往具身智能方向走。做这个东西，是因为我一直想把 JEPA 从论文里拽出来，变成能亲手拨弄的模型。它故意做得很小：编码器、手写反向传播、Adam、EMA 目标网络、VICReg、规划器，全部都在这个仓库里。

> **这算“真的” JEPA 吗？** 它包含核心配方：在线编码器、带 stop-gradient 的 EMA 目标编码器、动作条件预测器，以及在隐空间上的预测损失。VICReg 的方差/协方差项防止表示坍塌；一个很小的**线性读出**给规划器提供校准过的代价。整个过程没有像素解码器，也不重建任何像素。它是一个教学模型，不是 V-JEPA 2 的复现，边界见下文。

## 30 秒上手

1. 直接用浏览器打开 [`index.html`](index.html)，或执行 `npm start`。
2. 点 **训练 2,000 步**（在我的测试环境里约 8–10 秒）。
3. 看隐空间地图慢慢铺开；在场地里点击目标点，然后点 **规划到目标 →**。

不需要账号、不上传数据，页面加载后没有任何网络请求。

<img src="docs/screenshots/lab-zh.png" alt="训练完成后的中文实验室：机器人场地、二维隐空间地图与规划结果" width="920">

> 参考运行：2,000 步优化，读出 R² 0.992，有效秩 2.00 / 2，规划 7 步到达目标。

## 画面里在发生什么

| 区域 | 含义 |
| --- | --- |
| **01 / 世界** | 1×1 米场地里的全向机器人。模型只看到 8×8 的“相机”画面，永远看不到真实坐标。点击场地可移动目标。 |
| **02 / 隐空间** | 每个点都是 15×15 网格中的一个位置经过编码器后的落点。颜色表示真实位置，连线连接相邻状态。健康的隐空间是一张铺得开、局部平滑的“地图”。 |
| **读出 R²** | 用线性映射从 z 解码 (x, y) 在留出网格点上的准确度。它应该从负数升到 0.9 以上。 |
| **有效秩** | 隐空间里还有多少维在承载方差。2.00 / 2 说明两维都活着；接近 1 说明表征已经挤成一条线。 |
| **规划到目标** | 用交叉熵方法（CEM）在学到的预测器里展开短动作序列，执行第一步，观察真实状态，再重新规划。 |

## 是怎么工作的

```text
                  ┌──────────────────┐
  8×8 相机画面 ──▶│  E_θ（在线编码器）│──▶ z_t ──┐
                  └──────────────────┘          │
                                               ▼
  8×8 相机画面 ──▶ EMA(E_θ)（stop-grad）──────▶ z̄_{t+1} ◀─ 对比 ─ P_φ(z_t, a_t) = ẑ_{t+1}
                                               ▲
                                            动作 a_t
```

1. **编码**：一个两层隐藏层的 MLP 把 64 个像素压成二维隐向量。一个更新很慢的 EMA 副本编码下一帧，梯度不会流向它。
2. **预测**：另一个 MLP 接收 `[z_t, a_t]`，输出 `ẑ_{t+1}`。主要损失是隐空间 MSE，没有像素解码器。
3. **防坍塌与落地**：VICReg 的方差项和协方差项让一批隐向量铺得开、少相关；一个很小的线性头 `R: z → (x, y)` 和模型一起训练，给规划器提供有意义的距离。
4. **规划**：CEM 采样短动作序列，用预测器逐步展开，按末端位置与目标的距离打分；执行第一步，然后再规划。

核心代码集中在无依赖的 [`src/core.js`](src/core.js)：随机数、环境、数据收集、MLP 前向/反向、Adam、EMA、JEPA 目标、隐空间指标和规划器。界面用原生 JavaScript 与 Canvas 写在 [`src/app.js`](src/app.js)，文案在 [`src/i18n.js`](src/i18n.js)。

### 为什么需要读出？

JEPA 的隐空间不保证是度量空间：两个隐向量距离近，不一定代表世界里的位置近。这里加了一个极小的线性头 `R: z → (x, y)` 给规划器提供经过校准的代价；它不负责预测未来，未来的动力学仍然发生在隐空间里。

这是一个有意的教学取舍。真实机器人上的 JEPA（例如 V-JEPA 2-AC）通常用目标图像、学到的代价或奖励模型来规划，而不是直接拿仿真器坐标做监督。把这一点说清楚，比假装隐空间天然就是坐标系更有价值。

## 可复现的参考结果

| | |
| --- | --- |
| 参数量（编码器 + 预测器 + 读出） | **13,066** |
| 经验数据 | 8,000 条随机转移 · 种子 7 |
| 优化 | 2,000 步 Adam · batch 32 · lr 5e-4 |
| 训练时间 | Node 24 约 **7.8 秒**；无头 Chromium 161 约 **9.0 秒**（aarch64 Linux） |
| 读出 R² | **0.992**（留出网格点） |
| 有效秩 | **2.00 / 2** |
| 规划 | 默认评估（种子 91）中 **8 / 8** 个目标到达，平均 8.9 步 |

具体数值会随种子和硬件变化。`npm test` 会从头训练默认配置，并检查读出准确度、隐空间是否健康、规划是否有效。测量方法和复现命令见 [`docs/RESULTS.md`](docs/RESULTS.md)。

## 说清楚的边界

- **玩具世界**：全向圆盘机器人、8×8 像素、二维隐空间；没有真实相机、接触、机械臂或形变物体。
- **短视规划**：预测器只训练一步预测；规划器是 2 步视野的 CEM，本质上是短视模型预测控制，不是一个学出来的策略。
- **读出使用了监督**：读出头的标签是仿真器里的真实位置。编码器和预测器本身没有把坐标作为输入，但这不代表整个方法是纯自监督。
- **不是 V-JEPA 2**：没有 Transformer、没有视频、没有基础模型预训练，也不复现任何论文。
- **规划有时会失手**：隐空间里的误差会累积。可以点“再训练”或换目标；失败时界面会直接显示未到达，而不是藏起来。

## 本地运行与测试

```bash
git clone https://github.com/kashyin0810/latenttinker.git
cd latenttinker
npm start
# → http://127.0.0.1:4173
```

页面本身不需要构建步骤，`npm start` 只是启动一个无依赖的静态服务器。直接打开 `index.html` 也可以。

```bash
npm install
npm test                 # 13 个 Node 测试，包含 2k 步训练 + 规划集成测试
npx playwright install chromium
npm run test:e2e         # 4 个浏览器测试：加载、训练 + 规划、双语、手机布局
```

仓库自带 GitHub Pages 工作流（`.github/workflows/pages.yml`）。在 GitHub 仓库的 **Settings → Pages → Build and deployment → Source** 里选择 **GitHub Actions**，推送到 `main` 后即可得到一个静态演示地址，不需要服务器或密钥。

## 路线图

- 多种随机种子与留出目标的统计，而不是只报告一次参考运行。
- 两连杆机械臂 / Reacher 环境，保持同一套隐空间规划器。
- 加入障碍物，让“规划”真的需要绕路。
- 多步预测损失，降低误差累积。
- 在同一个面板里比较 EMA 与 LeJEPA/SIGReg 等防坍塌方案。
- 去掉位置读出，改用目标图像的隐向量做代价（更接近 V-JEPA 2-AC 的方向）。
- 权重导入/导出，把它变成一个小型可复现基准。

## 参考资料

- Yann LeCun, [*A Path Towards Autonomous Machine Intelligence*](https://openreview.net/forum?id=BZ5a1r-kVsf) (2022).
- Mahmoud Assran et al., [*Self-Supervised Learning from Images with a Joint-Embedding Predictive Architecture*](https://arxiv.org/abs/2301.08243) (I-JEPA, CVPR 2023).
- Adrien Bardes, Jean Ponce, Yann LeCun, [*VICReg: Variance-Invariance-Covariance Regularization for Self-Supervised Learning*](https://arxiv.org/abs/2105.04906) (ICLR 2022).
- Meta FAIR, [*V-JEPA 2: Self-Supervised Video Models Enable Understanding, Prediction and Planning*](https://arxiv.org/abs/2506.09985) (2025).
- Gaoyue Zhou, Hengkai Pan, Yann LeCun, Lerrel Pinto, [*DINO-WM: World Models on Pre-trained Visual Features enable Zero-shot Planning*](https://arxiv.org/abs/2411.04983) (2024).

## 许可证

MIT，见 [`LICENSE`](LICENSE)。与上述论文作者和实验室无关。

如果这个项目让你把 JEPA 想明白了一点，欢迎点个 star；发现边界或错误，更欢迎开 issue。

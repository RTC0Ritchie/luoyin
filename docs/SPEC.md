# 落音（Luoyin）规格说明 v1

本文件是唯一的权威规格。实现与本文件不一致时，以本文件为准。任何人（包括自动化代理）不得自行修改本文件；发现矛盾或无法实现之处，按最保守的方式实现，并在交付报告的"偏离与疑问"一节写明。

落音是一款原创的触屏节奏游戏：屏幕上出现带序号的目标圈，一个光球飞向目标圈，球与圈重合的瞬间按下。三种音符：点按（tap）、长按（hold）、滑动（slide）。运行环境是 iPad Safari 的主屏幕网页 App（PWA），可离线。

## 0. 总则

- 语言：界面文案一律简体中文。代码注释用中文或英文均可。
- 技术：浏览器端只用原生 JavaScript（ES2020 模块）、Canvas 2D、Web Audio、Pointer Events、IndexedDB、Service Worker。**不使用任何第三方库、框架、打包器、CDN、网络字体**。`app/` 目录就是可直接部署的静态站点，不存在构建步骤。
- 谱面生成工具用 Python 3（只允许 numpy、scipy、soundfile、librosa 和标准库），解码调用系统的 `ffmpeg`。
- 目标设备：iPad Air 5，iPadOS 27，屏幕刷新率 60 Hz，横屏。必须同时能在桌面 Firefox / Chrome 里用鼠标运行（便于测试）。
- 时间单位：秒（浮点数），除非字段名以 `Ms` 结尾（毫秒）。
- 原创性：不得出现任何第三方游戏的名称、素材、文案。所有图形由代码绘制，不使用外部图片（图标除外，图标也由脚本生成）。
- 歌曲、歌曲包、调试音频永远不进入仓库（见 `.gitignore`）。

## 1. 目录与文件归属

```
luoyin/
  AGENTS.md              代理通用守则
  docs/SPEC.md           本文件（只读）
  app/                   静态站点根目录
    index.html
    manifest.webmanifest
    sw.js
    icons/
    css/app.css
    js/main.js
    js/core/             节点 N1：纯逻辑，不触碰 DOM、不使用任何浏览器专有 API
      constants.js  chart.js  judge.js  score.js  pack.js
    js/game/             节点 N3：音频时钟、输入、渲染、对局、校准
      index.js  audio.js  clock.js  input.js  render.js  session.js  calibrate.js
    js/ui/               节点 N4：各个界面
    js/store/            节点 N4：IndexedDB 与设置
    js/version.js        节点 N4：版本号
    dev/                 开发用自测页面（可部署，但主程序不引用）
  chartgen/              节点 N2：谱面生成工具（Python 包）
  tools/                 节点 N4：生成图标等的一次性脚本（Node，无依赖）
  tests/
    core/                N1 的 node 测试
    game/                N3 的纯逻辑 node 测试
    ui/                  N4 的纯逻辑 node 测试
    fixtures/            测试用的小谱面、小歌曲包（只允许合成音频，文件须小于 300 KB）
```

每个节点只能创建和修改属于自己的路径。需要别的节点的东西时，只能按第 8 节的接口调用。

## 2. 坐标系与屏幕适配

- 逻辑演奏场：宽 `FIELD_W = 1200`，高 `FIELD_H = 840`，单位记作 u。原点在左上角，x 向右，y 向下。
- 适配：记 `topInset` 为屏幕顶部要让开的高度（CSS 像素，见下）。`scale = min(viewW / 1200, (viewH − topInset) / 840)`，演奏场等比缩放后水平居中，垂直方向在 `topInset` 以下的区域内居中，即 `left = (viewW − 1200 × scale) / 2`，`top = topInset + (viewH − topInset − 840 × scale) / 2`。背景铺满整个屏幕（包括 `topInset` 以上的部分）。触点坐标用同一变换的逆变换换算回逻辑坐标。
- `topInset` = 系统状态栏的高度（CSS 的 `env(safe-area-inset-top)`，由界面层测量）+ 设置里的"顶部留白" `topMarginPx`。iPad 上从主屏幕打开时，状态栏叠在页面上方并带一层模糊，不让开的话分数、连击会被挡住。
- 页面铺满屏幕：`html` 和 `body` 都必须有纯色的 `background-color: #0B1026`（渐变之外再加一层底色），这样页面布局没有覆盖到的地方也是深色而不是白色。`#app` 和竖屏提示层平时用 `position: fixed; left: 0; top: 0; width: 100%; height: 100%`；在 `@media (display-mode: standalone), (display-mode: fullscreen)` 下把高度改为 `100vh`（iPad 主屏幕应用里，状态栏透明时 `100%` 会比屏幕矮一个状态栏的高度，在底部露出一条边，`100vh` 才是整个屏幕）。
- Canvas 位图尺寸 = CSS 尺寸 × `min(devicePixelRatio, 2)`。
- 角度：度，屏幕坐标系下 0° 指向右，90° 指向下，范围 [0, 360)。

区域（逻辑坐标）：

| 名称 | 范围 | 用途 |
|---|---|---|
| 状态栏区 | y ∈ [0, 110] | 进度条、暂停键、能量条、分数、连击 |
| 圈心区 | x ∈ [130, 1070]，y ∈ [210, 740] | 所有音符的 (x, y) 必须在此范围内 |
| 路径区 | x ∈ [70, 1130]，y ∈ [160, 790] | 长按轨迹、滑动轨道的所有顶点必须在此范围内 |

尺寸常量（`app/js/core/constants.js` 必须逐一导出，名字和数值如下）：

| 常量 | 值 | 含义 |
|---|---|---|
| `FIELD_W`, `FIELD_H` | 1200, 840 | 演奏场尺寸 |
| `RING_R` | 70 | 目标圈外半径 |
| `BALL_R_START`, `BALL_R_END` | 14, 58 | 光球起飞和到达时的半径 |
| `APPROACH_DIST` | 380 | 光球起点到圈心的距离 |
| `APPROACH_BOW` | 22 | 光球轨迹的最大横向弯曲 |
| `HIT_R` | 115 | 按下时触点到圈心的最大距离 |
| `HOLD_KEEP_R` | 160 | 长按期间触点到圈心的最大距离 |
| `SLIDE_KEEP_R` | 160 | 滑动期间触点到轨道（期望位置前后一段）的最大距离 |
| `SLIDE_PROGRESS_TOL` | 0.5 | 滑动时允许手指领先或落后期望位置的幅度，以整条轨道弧长的比例计 |
| `SLIDE_END_R` | 40 | 滑动轨道终点小圆的半径 |
| `WINDOW_GOLD_MS` | 40 | 绝佳判定半窗 |
| `WINDOW_PERFECT_MS` | 80 | 完美判定半窗 |
| `WINDOW_GREAT_MS` | 140 | 不错判定半窗（也是能命中的最大误差） |
| `SETTLE_MS` | 50 | 结算缓冲：超过"应判时刻 + 50 ms"才最终判定错过或结算节拍点；也是节拍点检查窗口向后的长度 |
| `TICK_EARLY_MS` | 120 | 节拍点检查窗口向前的长度（提前这么多松手仍算按住） |
| `LEAD_IN_SEC` | 2.0 | 开局后音频开始前的预备时间 |
| `FEVER_THRESHOLD` | 250 | 共鸣能量阈值 |
| `FEVER_DURATION_SEC` | 20.0 | 共鸣持续时间 |

## 3. 谱面格式（chart JSON）

一个难度一个 JSON 对象：

```json
{
  "formatVersion": 1,
  "difficulty": "normal",
  "level": 5,
  "approachMs": 900,
  "notes": [
    {"id": 1, "type": "tap",   "t": 12.345, "x": 350, "y": 400, "dir": 180, "group": 1, "label": 1},
    {"id": 2, "type": "hold",  "t": 12.945, "x": 650, "y": 485, "dir": 0,   "group": 1, "label": 2,
     "end": 14.145, "ticks": [13.245, 13.545, 13.845],
     "path": [[650, 485], [750, 312], [850, 485], [950, 312]]},
    {"id": 3, "type": "slide", "t": 15.345, "x": 250, "y": 315, "dir": 90,  "group": 1, "label": 3,
     "end": 15.945, "ticks": [15.645],
     "path": [[250, 315], [650, 315]]}
  ]
}
```

字段规则（校验器必须逐条检查，违反任何一条即判为不合法）：

1. `formatVersion` 必须等于 1。`difficulty` ∈ {`easy`, `normal`, `hard`}。`level` 为 1 到 10 的整数。
2. `approachMs`：光球飞行时间，整数，范围 [500, 1500]。生成器固定使用：easy 900，normal 800，hard 700。
3. `notes` 非空，按 `t` 升序排列；`id` 从 1 开始连续递增，与数组顺序一致。
4. `t`：音符头的应击时刻，相对歌曲包内 `audio.wav` 第 0 个采样的秒数，保留 3 位小数，`t ≥ 1.0`。
5. 任意两个音符头的间隔 ≥ 0.120 秒（不存在同时出现的音符头）。
6. `x`, `y`：整数，必须在圈心区内。
7. `dir`：整数，[0, 360)，表示从圈心指向光球起点的方向。光球起点 `S = (x + 380·cos(dir), y + 380·sin(dir))` 必须满足 x ∈ [0, 1200]，y ∈ [110, 840]。
8. `group`：从 1 开始的整数，随 `notes` 顺序不减，且每次最多加 1。`label`：同一 `group` 内从 1 开始连续递增。`label` 就是画在圈里的序号。
9. `type` 为 `tap` 时不得出现 `end`、`ticks`、`path`。
10. `type` 为 `hold` 或 `slide` 时必须有：
    - `end`：结束时刻，`end ≥ t + 0.300`。
    - `ticks`：节拍点数组，严格递增，每个都满足 `t < tick < end`，相邻间隔 ≥ 0.150 秒，至少 1 个。
    - `path`：折线顶点数组，至少 2 个点，`path[0]` 必须等于 `[x, y]`，所有顶点在路径区内（`path[0]` 在圈心区内即可），相邻顶点距离 ≥ 20。
11. 长音符（hold / slide）存续期间不得有其他音符头：下一个音符的 `t` ≥ 本音符的 `end + 0.150`。
12. `slide` 的折线总长度 ∈ [250, 800]；`hold` 的折线总长度 ∈ [100, 1600]。
13. `hold` 的 `path` 只是装饰（显示剩余时长的轨迹）；`slide` 的 `path` 是手指要跟随的轨道。

## 4. 歌曲包格式（`.luoyin` 文件）

一个歌曲包是单个二进制文件，布局如下（整数均为小端）：

| 偏移 | 长度 | 内容 |
|---|---|---|
| 0 | 8 | ASCII 魔数 `LUOYINPK` |
| 8 | 4 | uint32，容器版本，固定为 1 |
| 12 | 4 | uint32，头部 JSON 的字节长度 H |
| 16 | H | 头部 JSON（UTF-8，无 BOM） |
| 16 + H | … | 各条目的数据，按头部列出的顺序首尾相接 |

头部 JSON：

```json
{"entries": [
  {"name": "manifest.json",     "offset": 0,   "length": 512},
  {"name": "audio.wav",         "offset": 512, "length": 46500044},
  {"name": "chart_easy.json",   "offset": 0,   "length": 0},
  {"name": "chart_normal.json", "offset": 0,   "length": 0},
  {"name": "chart_hard.json",   "offset": 0,   "length": 0}
]}
```

- `offset` 相对数据区起点（即文件偏移 16 + H）。五个条目必须全部存在，顺序固定如上。第 2 个条目是音频，名字是 `audio.wav`（清单 `formatVersion` 为 1）或 `audio.mp3`（清单 `formatVersion` 为 2）；其余四个名字固定如上。
- `audio.wav`（版本 1）：RIFF/WAVE，PCM 16 位，44100 Hz，双声道。谱面里的所有时刻都以这个文件的第 0 个采样为零点。
- `audio.mp3`（版本 2，0.4.0 起的默认格式）：MP3，44100 Hz，双声道。体积约为 WAV 的八分之一。各解码器对 MP3 开头的延迟处理不同（有的去掉编码器延迟，有的不去），所以版本 2 的清单里带一段"对齐参考"（见下面的 `audio.sync`），游戏在解码后用它量出这台设备上的实际延迟并自动抵消。谱面里的所有时刻以"生成器用 ffmpeg 解码这个 MP3 得到的 PCM 的第 0 个采样"为零点。
- `manifest.json`：

```json
{
  "format": "luoyin-pack",
  "formatVersion": 1,
  "songId": "3f2a9c0d1b7e4a55",
  "title": "歌名",
  "artist": "作者",
  "durationSec": 263.758,
  "bpm": 100.0,
  "firstBeatSec": 0.482,
  "sampleRate": 44100,
  "channels": 2,
  "generator": {"name": "luoyin-chartgen", "version": "1.0.0", "seed": "20261220"},
  "charts": {
    "easy":   {"entry": "chart_easy.json",   "level": 3, "noteCount": 210},
    "normal": {"entry": "chart_normal.json", "level": 5, "noteCount": 330},
    "hard":   {"entry": "chart_hard.json",   "level": 8, "noteCount": 520}
  }
}
```

版本 2 的清单把 `formatVersion` 写成 2，并多一个字段：

```json
"audio": {
  "entry": "audio.mp3",
  "codec": "mp3",
  "sync": {"rate": 5512.5, "startSec": 12.5, "count": 4096, "data": "<base64>"}
}
```

- `audio.sync` 是对齐参考：生成器解码得到的单声道信号（左右声道的平均）从 `startSec` 开始、每 8 个采样取一次平均得到的 `count` 个值，即 `ref[i] = mean(mono[p0 + 8i : p0 + 8i + 8])`，`p0 = round(startSec × 44100)`。`rate` 固定为 5512.5（= 44100 ÷ 8），`count` 固定为 4096（约 0.743 秒）。`data` 是把 `ref` 乘以 `32767 ÷ max|ref|`（全为 0 时不缩放）后四舍五入成 int16、按小端排列再做 base64 的结果。
- `startSec` 的选法：候选值为 5.0、5.5、6.0……，要求 `startSec + 4096 × 8 ÷ 44100 ≤ min(时长 − 1, 90)`；取使 `Σ (ref[i+1] − ref[i])²`（缩放前）最大的一个，相同时取最早的。没有任何候选（歌太短）时取 0。

- `songId`：音频条目（`audio.wav` 或 `audio.mp3`）全部字节的 SHA-1 十六进制串的前 16 个字符。同一 `songId` 再次导入时覆盖旧数据（本曲偏移和首次导入时间保留）；如果三张谱面的内容与已保存的不完全相同（比较 `JSON.stringify(charts)`），同时删除这首歌的全部成绩记录，导入完成的提示改为"已更新《歌名》，谱面有变化，旧成绩已清除"。
- 歌曲包不含生成时间，保证同样的输入和种子生成的文件逐字节相同。

## 5. 时间轴与偏移

所有判定和绘制都以音频时钟为唯一时间源。

**时钟换算。** 记 `ctx` 为 AudioContext。每个动画帧采样一次 `d = ctx.currentTime − performance.now() / 1000`，保留最近 2 秒内的采样，取其中的最大值 `D`（`currentTime` 是按音频块向下取整的，最大值最接近真实对应关系）。暂停后恢复、或音频中断后恢复时清空采样。于是：

```
ctxTimeAt(perfMs)      = perfMs / 1000 + D
engineSongTime(perfMs) = ctxTimeAt(perfMs) − songStartCtx
```

`songStartCtx` 是 `audio.wav` 第 0 个采样被安排播放的 `ctx` 时刻。开局时取 `songStartCtx = ctx.currentTime + 0.1 + LEAD_IN_SEC`，并调用 `source.start(songStartCtx)`。所以开局时歌曲时间约为 −2.1 秒并递增。

**三个偏移量（毫秒，可正可负）：**

| 名称 | 来源 | 含义 |
|---|---|---|
| `audioOffsetMs` | 校准得到，按输出方式（外放 / 蓝牙）各存一份 | 正值表示玩家听到并敲下的时刻比引擎时刻晚这么多 |
| `songOffsetMs` | 每首歌单独微调，默认 0 | 正值表示这首歌的谱面整体推后 |
| `visualOffsetMs` | 设置里手动调，默认 0 | 正值表示画面提前（球更早到圈） |

```
judgeTime(event) = engineSongTime(event.timeStamp) − (audioOffsetMs + songOffsetMs) / 1000
visualTime(now)  = engineSongTime(performance.now()) − (audioOffsetMs + songOffsetMs) / 1000 + visualOffsetMs / 1000
```

- 判定只使用输入事件自带的 `event.timeStamp`，**不得**使用处理事件时的 `performance.now()`，也不得等到下一帧再取时间。若 `event.timeStamp ≤ 0` 或与 `performance.now()` 相差超过 250 ms，则退回使用 `performance.now()`。
- 绘制每一帧都由 `visualTime` 直接算出所有物体的位置，不做逐帧累加。
- `audioOffsetMs` 的默认值：外放 30，蓝牙 180。

**解码延迟（仅版本 2 的歌曲包）。** 每次解码出 AudioBuffer 之后，用 `measureLead`（8.1 的 `sync.js`）量出 `leadSec`：这台设备解码出的音频内容比生成器的基准晚了多少秒（可正可负）。界面层把 `leadSec × 1000` 加到传给 `mountGame` 的 `songOffsetMs` 上，对局模块不需要知道这件事。版本 1 的歌曲包（WAV）没有延迟，`leadSec` 为 0。

`measureLead` 的算法：
1. 记 `R` 为 AudioBuffer 的采样率（可能是 44100，也可能是 48000 等），`h = 1 / sync.rate`，`N = sync.count`，`t0 = sync.startSec`。`mono` 为各声道的平均，缓冲区范围之外的采样视为 0。`C(x)` 为 `mono` 的前缀和（`C(k)` = 前 `k` 个采样之和）在实数下标 `x` 处的线性插值。
2. 对候选延迟 `ℓ = −0.150, −0.14975, …, +0.150`（步长 0.00025 秒，共 1201 个）：`cand[i] = C((t0 + ℓ + (i+1)·h)·R) − C((t0 + ℓ + i·h)·R)`，`i = 0 … N−1`。得分 = `cand` 与 `ref` 的皮尔逊相关系数（任一方方差为 0 时得分为 0）。
3. 取得分最高的 `ℓ`（相同时取绝对值较小的）。最高得分 ≥ 0.6 时 `leadSec = ℓ`、`ok = true`；否则 `leadSec = 0`、`ok = false`。
4. 实现时只需要对 `[t0 − 0.2, t0 + N·h + 0.2]` 这一段计算前缀和，不要对整首歌求和。

## 6. 判定规则

判定逻辑是纯函数式的状态机（见 8.1 的 `createJudge`），输入是带歌曲时间戳的指针事件和时间推进，输出是判定事件。它不知道屏幕、音频、帧率的存在。

**6.1 音符头的命中。** 指针在歌曲时刻 `T`、逻辑坐标 `(px, py)` 按下时：

1. 候选音符 = 尚未判定、`|T − t| × 1000 ≤ WINDOW_GREAT_MS`、且 `(px, py)` 到 `(x, y)` 的距离 ≤ `HIT_R` 的音符。
2. 没有候选：什么都不发生（没有惩罚）。
3. 有多个候选：取 `t` 最小的；`t` 相同取距离最近的。
4. 命中后误差 `errMs = (T − t) × 1000`（负数为早，正数为晚）。`|errMs| ≤ WINDOW_GOLD_MS` 为 `gold`，`≤ WINDOW_PERFECT_MS` 为 `perfect`，`≤ WINDOW_GREAT_MS` 为 `great`（当前数值为 40 / 80 / 140）。
5. 一次按下最多命中一个音符。命中的若是长音符，该指针成为这个音符的"持有者"，直到音符结束。

**6.2 错过。** 时间推进到 `now > t + (WINDOW_GREAT_MS + SETTLE_MS) / 1000` 时，尚未判定的音符判为 `miss`。长音符的头错过时，整个音符只算 1 次错过，它的节拍点全部作废、不再产生事件。

**6.3 持有者。** 每个长音符有一个持有者列表。命中音符头的指针是第一个持有者。音符"进行中"（头已命中、尚未结束）期间，如果某次按下没有命中任何音符头（即 6.1 第 2 步的情况），并且按下位置满足该音符在按下时刻的位置条件（6.4），这个指针就加入该音符的持有者列表（称为"接手"）；同时满足多个进行中音符时只加入 `id` 最小的那个。接手不产生任何事件。持有者抬起或被取消后仍留在列表里，只是它的按下区间到此为止。

**6.4 位置条件。** 每个指针有一个按下区间 `[downTime, upTime]`（尚未抬起时 `upTime = +∞`），只在这个区间内有位置。指针在时刻 `u` 的位置：用 `u` 之前（含 `u`）最后一个样本和 `u` 之后第一个样本做线性插值；没有之后的样本就用之前的样本。

- 长按（hold）：该位置到 `(x, y)` 的距离 ≤ `HOLD_KEEP_R`。
- 滑动（slide）：记 `f = clamp((u − t) / (end − t), 0, 1)`。把 `path` 按弧长参数化，取弧长比例从 `max(0, f − SLIDE_PROGRESS_TOL)` 到 `min(1, f + SLIDE_PROGRESS_TOL)` 的那一段子折线。该位置到这段子折线的最短距离 ≤ `SLIDE_KEEP_R`。也就是说，手指只要在轨道上、且不比引导球领先或落后超过半条轨道，就算跟上。

**6.5 节拍点与长音符的结束。** 头命中后，对每个节拍点 `τ`，在时间推进到 `now ≥ τ + SETTLE_MS / 1000` 时结算：

- 检查窗口 `W = [τ − TICK_EARLY_MS / 1000, τ + SETTLE_MS / 1000]`。
- 检查时刻集合 `U` = `τ` 本身，加上所有持有者落在 `W` 内的样本时刻、按下时刻、抬起时刻。
- 只要存在一个持有者和一个 `u ∈ U`，使得 `u` 在该持有者的按下区间内，且该持有者在 `u` 时刻满足位置条件（6.4），这个节拍点就成功；否则失败。
- 效果：在节拍点之前不超过 120 ms 松手仍算成功；手指短暂离开后，只要在窗口结束前由任意手指重新按回有效范围内，也算成功。

结束规则：

- 某个节拍点失败：算 1 次错过，连击清零，该音符立即结束，剩余节拍点作废。
- 全部节拍点成功：在时间推进到 `now ≥ end` 时结束，标记为完成。最后一个节拍点之后抬手不受惩罚，也没有松手判定。
- 持有者在两个节拍点之间抬手：不立即判定，由下一个节拍点按上面的规则结算。

**6.6 事件。** `createJudge` 的各个方法都返回本次调用新产生的事件数组，事件按发生的歌曲时刻升序排列：

```
{kind: 'head', noteId, result: 'gold' | 'perfect' | 'great' | 'miss', errMs: number | null, time}
{kind: 'tick', noteId, index, ok: boolean, time}      // index 从 0 开始，time 为节拍点时刻
{kind: 'end',  noteId, completed: boolean, time}      // 仅长音符
```

`head` 命中事件的 `time` 是 `T`；`miss` 事件的 `time` 是 `t + WINDOW_GREAT_MS / 1000`，`errMs` 为 `null`。

## 7. 计分、连击、共鸣、评级

**7.1 基础分。** `gold` 300，`perfect` 200，`great` 100，节拍点成功 100，错过 0。

**7.2 连击。** 每次头命中（三档都算）和每次节拍点成功，连击加 1；头错过或节拍点失败，连击清零。记录最大连击。

**7.3 连击倍率。** 以加 1 之后的连击数为准：小于 25 为 1.0；25 到 49 为 1.2；50 到 99 为 1.5；100 及以上为 1.8。

**7.4 共鸣（得分翻倍状态）。**

- 能量：`gold` +5，`perfect` +3，`great` +1，节拍点成功 +2。未处于共鸣时，头错过或节拍点失败使能量 −10（不低于 0）。
- 未处于共鸣且能量 ≥ 250 时，从触发它的那个事件的时刻起进入共鸣，持续 20.0 秒（歌曲时间），触发事件本身已享受翻倍。进入共鸣时能量归零；共鸣期间能量不累积。
- 共鸣期间出现头错过或节拍点失败，共鸣立即结束。
- 时间自然走完也结束。结束后重新从 0 累积。

**7.5 单次得分。** `floor(基础分 × 连击倍率) × (共鸣中 ? 2 : 1)`。

**7.6 统计量。** 音符数 `N`（谱面里的音符个数）；`gold`、`perfect`、`great` 的头命中次数；错过次数 `misses` = 头错过次数 + 节拍点失败次数；节拍点成功次数 `tickOk`；最大连击；共鸣触发次数；头命中误差的平均值 `meanErrMs`（带符号）和标准差 `stdErrMs`；早（`errMs < 0`）和晚（`errMs > 0`）的次数。

**7.6a 失误抵免。** `createScore(noteCount, shield)` 的 `shield` 是本局可抵免的次数（0 到 999 的整数，默认 0）。每出现一次错过（头错过，或节拍点失败），如果剩余次数大于 0：剩余次数减 1，这次错过改按"不错"处理——`great` 计数加 1（不计入 `misses`），基础分 100，连击加 1，能量加 1，共鸣不被打断。它不计入误差统计：`meanErrMs`、`stdErrMs`、早晚次数只统计真正按到的音符头。长音符的节拍点失败被抵免时，这个音符仍然按 6.5 结束（判定器不知道抵免这回事），只是这次失败不算错过。剩余次数用完后按原规则处理。`Result` 里 `shieldTotal` 是开局时的次数，`shieldUsed` 是用掉的次数；`fullCombo` 为真的条件是 `misses = 0` 且 `shieldUsed = 0`。评级公式不变（抵免换来的"不错"计入 `great`）。

**7.7 评级。** 记 `missRate = misses / N`，`greatRate = great / N`，`goldRate = gold / N`，自上而下取第一个满足的：

| 评级 | 条件 |
|---|---|
| SSS | `misses = 0` 且 `great = 0` 且 `goldRate ≥ 0.60` |
| SS | `misses = 0` 且 `greatRate ≤ 0.05` 且 `goldRate ≥ 0.40` |
| S | `missRate ≤ 0.02` 且 `greatRate ≤ 0.10` 且 `goldRate ≥ 0.20` |
| A | `missRate ≤ 0.05` 且 `greatRate ≤ 0.20` |
| B | `missRate ≤ 0.10` |
| C | `missRate ≤ 0.20` |
| D | 其余 |

`fullCombo = (misses === 0 且 shieldUsed === 0)`。本版本没有血条，不会中途失败。

**7.8 判定文案与颜色。**

| 结果 | 文案 | 颜色 |
|---|---|---|
| gold | 绝佳 | `#FFD76A` |
| perfect | 完美 | `#FFFFFF` |
| great | 不错 | `#7EE0FF` |
| miss | 错过 | `#8892A6` |

## 8. 模块接口

### 8.1 `app/js/core/`（节点 N1）

全部是 ES 模块，纯逻辑，可在 Node.js 22 里直接 `import`。

`constants.js`：导出第 2 节表格里的全部常量。

`chart.js`：

```js
validateChart(obj)            // → {ok: boolean, errors: string[]}，errors 为中文说明，逐条对应第 3 节规则
prepareChart(obj)             // → PreparedChart；obj 不合法时抛出 Error
pathLength(path)              // → 折线总长度
pointOnPath(path, frac)       // → [x, y]，frac ∈ [0,1] 为弧长比例，越界时夹到端点
ballState(note, approachMs, visualTime)
                              // → {x, y, r, u}；u = clamp((visualTime − (t − approachMs/1000)) / (approachMs/1000), 0, 1)
```

`PreparedChart` = `{difficulty, level, approachMs, notes, lastTime}`，其中每个 note 在原字段之外增加 `startX`, `startY`（光球起点）、`pathLen`（长音符的折线总长，tap 为 0）、`endTime`（tap 为 `t`，长音符为 `end`）；`lastTime` 是所有 `endTime` 的最大值。

光球轨迹：记起点 `S`、圈心 `C`、进度 `u`，从 `S` 指向 `C` 的单位向量为 `e`，`n = (−e.y, e.x)`。位置 `P(u) = S + (C − S)·u + n · 22 · sin(π·u)`，半径 `r(u) = 14 + (58 − 14)·u`。

`judge.js`：

```js
createJudge(preparedChart)
// 返回对象的方法（songTime 均为第 5 节的 judgeTime，单位秒；坐标为逻辑坐标）：
//   pointerDown(pointerId, songTime, x, y)  → Event[]
//   pointerMove(pointerId, songTime, x, y)  → Event[]   // 恒为空数组，但会记录样本
//   pointerUp(pointerId, songTime)          → Event[]   // 抬起和取消都调用它
//   advance(songTime)                       → Event[]   // 推进时间，结算错过、节拍点、结束
//   noteState(noteId) → 'pending' | 'holding' | 'done'
//   holderOf(noteId)  → pointerId | null（最近加入且尚未抬起的持有者；没有则为 null）
//   isFinished()      → boolean   // 所有音符都已结束
```

约定：调用方保证 `advance` 的时间不减；指针事件的时间戳允许比最近一次 `advance` 的时间早，最多早 50 ms（这正是 `SETTLE_MS` 的用途）。每个指针需保存最近的样本（至少覆盖最近 1 秒）。

`score.js`：

```js
createScore(noteCount, shield = 0)
//   apply(event) → {scoreDelta, combo, multiplier, feverActive, feverStarted, feverEnded, feverGauge,
//                   shielded, shieldLeft}   // shielded：这次事件是否是一次被抵免的错过
//   tick(songTime) → {feverActive, feverEnded, feverRemainingSec}   // 用于让共鸣按时间自然结束
//   snapshot() → {score, combo, maxCombo, feverActive, feverGauge, feverRemainingSec, shieldLeft}
//   result()   → Result（见下）
```

`Result`：

```js
{score, rating, fullCombo, maxCombo, noteCount,
 counts: {gold, perfect, great, miss},     // miss = 头错过 + 节拍点失败
 tickOk, feverCount, meanErrMs, stdErrMs, earlyCount, lateCount,
 shieldTotal, shieldUsed}
```

`pack.js`：

```js
parsePack(arrayBuffer)
// → {manifest, audio: ArrayBuffer, charts: {easy, normal, hard}}
// audio 是音频条目（audio.wav 或 audio.mp3）的原始字节；charts 的三个值是已 JSON.parse 的对象（未校验）
// 清单 formatVersion 为 1 时音频条目必须叫 audio.wav；为 2 时必须叫 audio.mp3，且 manifest.audio 必须符合第 4 节
// （entry 为 "audio.mp3"，codec 为 "mp3"，sync.rate 为 5512.5，sync.count 为 4096，sync.startSec 为非负有限数，
//   sync.data 是 base64 字符串且解码后恰好 8192 字节）
// 格式错误时抛出 Error，message 为中文
```

`sync.js`：

```js
decodeSync(sync)            // → Int16Array（长度 sync.count），把 manifest.audio.sync.data 解成参考序列
measureLead(channels, sampleRate, sync)
// channels：Float32Array 的数组（各声道的采样）；sync：manifest.audio.sync
// → {leadSec, score, ok}，算法见第 5 节"解码延迟"
```

### 8.2 `app/js/game/index.js`（节点 N3）

```js
unlockAudio()                 // 必须在用户手势的事件处理函数里调用；可重复调用
decodeAudio(arrayBuffer)      // → Promise<AudioBuffer>

mountGame(container, {
  audioBuffer,                // AudioBuffer；debugFakeClock 为 true 时可为 null
  chart,                      // 原始谱面对象（内部调用 prepareChart）
  meta: {title, artist, durationSec},
  settings: {audioOffsetMs, songOffsetMs, visualOffsetMs, hitSound, showEarlyLate, missShield, topInsetPx},
                              // missShield：本局失误抵免次数，省略时为 0，原样传给 createScore
                              // topInsetPx：第 2 节的 topInset（CSS 像素），省略时为 0
  debug: {fakeClock, autoplay},   // 可省略；fakeClock: boolean；autoplay: null | 'gold' | 'mixed'
  onExit(reason, result)      // reason ∈ {'finished', 'quit', 'retry'}；仅 'finished' 时 result 非空
}) → {destroy()}

mountCalibration(container, {
  currentOffsetMs,
  onDone(offsetMs)            // 用户取消时为 null；否则为四舍五入到整数的毫秒值
}) → {destroy()}
```

`mountGame` 和 `mountCalibration` 把自己的全部 DOM 放进 `container`，`destroy()` 时清理干净（DOM、事件监听、动画帧、音频节点）。

调用 `mountGame` 时 AudioContext 可能处于 `suspended` 状态（例如上一局是在暂停菜单里点"重来"或"退出"结束的）。此时 `mountGame` 必须自己调用 `ctx.resume()`，等它进入 `running` 后清空时钟采样并正常开局（照常有 2 秒预备时间），不得停在暂停覆盖层上。只有 `ctx.resume()` 失败、状态为 `interrupted`、或页面在后台时，才以暂停状态开局。

### 8.3 界面层（节点 N4）

`app/js/main.js` 负责界面切换，只通过 8.1 和 8.2 的接口使用其他模块。

## 9. 画面规范

配色（所有绘制只用这些颜色及其透明度变化）：

| 用途 | 颜色 |
|---|---|
| 背景渐变 | 自上而下 `#0B1026` → `#1B1440` |
| 背景光斑 | `#3B4CCA`、`#7A3BCA`，透明度 ≤ 0.18，静止不动 |
| 点按 tap | `#FFC53D`（金黄） |
| 长按 hold | `#2ED3B7`（青绿） |
| 滑动 slide | `#8E7CFF`（紫） |
| 主文字 | `#FFFFFF`；次要文字 `#A9B4D0` |
| 强调色 | `#FFC53D` |

绘制顺序：背景 → 共鸣时的暗化层 → 长音符的轨迹和轨道 → 目标圈（`t` 较晚的先画，使较早的在上层）→ 光球 → 特效 → 浮动文字 → 状态栏 → 覆盖层。

**目标圈。** 在 `t − approachMs` 时刻出现，150 ms 内透明度从 0 到 1。外圈为该类型颜色的圆环，外半径 70，线宽 8；内部填充 `rgba(10, 14, 30, 0.55)`；中央画 `label`，粗体，白色，透明度 0.9；`label` 小于 10 时字高 56，大于等于 10 时字高 46。

**光球。** 与目标圈同时出现，按 8.1 的轨迹公式运动，径向渐变填充（中心偏白，边缘为类型颜色）。到达后停在圈心，直到被命中或判为错过。

**命中特效。** 圈和球立即消失；一个圆环从半径 70 扩大到 130，300 ms 内淡出；在 `(x, y − 105)` 显示判定文案，600 ms 内上移 20 并淡出。若设置 `showEarlyLate` 打开，在文案下方 34 处用小字显示"早 12"或"晚 8"（取整毫秒；`|errMs| < 5` 时不显示）。

**错过。** 圈和球变为 `#8892A6`，250 ms 内淡出，同位置显示"错过"。

**长按。** 轨迹为折线，线宽 6，类型颜色，透明度 0.6，沿线每 80 放一个半径 7 的小圆点。出现时机与目标圈相同。头命中后：圈内保留一个半径 58 的实心球并以 400 ms 周期轻微缩放；一个半径 14 的亮点从轨迹远端匀速移回圈心，在 `end` 时刻到达，亮点走过的部分不再绘制。每个节拍点成功时球闪一下。节拍点失败时按"错过"处理。

**滑动。** 轨道为折线，线宽 76，圆头圆角，类型颜色，透明度 0.35；沿线每 60 画一个指向行进方向的 V 形箭头（白色，透明度 0.7）；终点画半径 40 的圆环。头命中后：半径 58 的引导球在 `[t, end]` 内沿轨道匀速（按弧长）移动，走过的轨道不再绘制。

**状态栏。**

- 进度条：y ∈ [0, 4]，全宽，已播放部分为强调色。
- 暂停键：左上角，占 (16, 16) 到 (88, 88)，触摸有效区域扩大到 (0, 0) 到 (110, 110)。
- 能量条：x ∈ [400, 800]，y ∈ [30, 46]，圆角。未共鸣时显示 `能量 / 250`；共鸣中显示剩余时间比例并改为金色，上方 (600, 22) 处不显示文字，条下方 (600, 78) 显示"共鸣时刻 ×2"，同时在背景之上、所有音符之下叠加一层全屏的 `rgba(0, 0, 0, 0.25)` 暗化（只压暗背景，音符、特效和文字的亮度不变）。
- 分数：右对齐于 x = 1180，基线 y = 60，字高 40。
- 连击区：始终显示（连击为 0 时也显示）。连击数字水平、垂直都居中于 (250, 50)，字高 56，白色；连击为 0 时透明度 0.35，否则为 1；每次增加时放大到 1.15 倍并在 120 ms 内回到 1。数字下方、居中于 (250, 92) 处显示"连击"二字，字高 20，次要文字颜色。屏幕其他位置不再显示连击。
- 抵免次数：仅当本局 `shieldTotal > 0` 时显示。文字"抵免 N"（N 为剩余次数）水平、垂直都居中于 (900, 44)，字高 24，次要文字颜色；N 为 0 时透明度 0.35。每用掉一次，在随后的 300 ms 内改用强调色，并从 1.2 倍缩回 1 倍。
- 被抵免的错过：原本显示"错过"的地方改为显示"不错"（文案和颜色同 7.8 的 great），不播放打击音，不显示早晚提示。

**预备与结束。** 开局前 2 秒在屏幕中央显示歌名和作者，1.5 秒后淡出。最后一个音符结束后 2 秒，或音频播完（取较早者），对局结束并调用 `onExit('finished', result)`。

**暂停。** 点暂停键、页面切到后台、音频被系统中断时都进入暂停：`ctx.suspend()`，显示覆盖层，三个按钮"继续""重来""退出"。点"继续"后显示 3、2、1 倒数（每个数字 1 秒），然后 `ctx.resume()` 并清空时钟采样。"重来"调用 `onExit('retry', null)`，"退出"调用 `onExit('quit', null)`。

**性能。** 在 iPad Air 5 上保持 60 帧。目标圈、光球等重复图形要预先画到离屏画布；每帧不创建渐变对象，不做会触发垃圾回收的大量临时分配。

## 10. 界面与存储（节点 N4）

界面清单（全部横屏；竖屏时显示全屏提示"请把 iPad 横过来"）：

1. **歌曲列表**（首页）。标题"落音"。列表区域可上下滚动（该区域单独设 `touch-action: pan-y`）。列出已导入的歌曲：歌名、作者、时长、BPM、三个难度各自的最高评级。按钮从左到右："导入歌曲包""管理"、齿轮图标"设置"。没有歌曲时显示引导文字："还没有歌曲。点「导入歌曲包」，从"文件"里选择 .luoyin 文件。"，并且不显示"管理"按钮。
   - **管理（多选删除）。** 点"管理"进入选择状态，页面不重新挂载，列表的滚动位置保持不变：
     - 标题"落音"换成"已选 N 首"（N 是当前选中的数量，初始为 0）；右侧三个按钮换成"全选""删除""完成"。全部歌曲都已选中时，"全选"按钮的文字变为"取消全选"，点它清空选择。N 为 0 时"删除"按钮禁用。
     - 每一行最左边多出一个圆形勾选标记；点一行是切换这一行的选中状态，不进入歌曲详情。选中的行用强调色边框，勾选标记填充强调色并显示对勾。行是按钮，用 `aria-pressed` 表示是否选中。
     - 点"完成"退出选择状态，清空选择，恢复原来的标题和按钮。
     - 点"删除"先弹出确认："确定删除选中的 N 首歌和它们的全部成绩吗？"，按钮"取消"和"删除 N 首"（危险样式）。确认后显示没有按钮的提示"正在删除…"，调用 `deleteSongs(选中的 songId 数组)`（一个事务，要么全部删除，要么都不删除）。成功后关闭提示、退出选择状态、在原页面重新读取并显示列表（没有歌曲了就显示引导文字），不再弹出别的提示。失败时关闭提示，弹出"删除失败：<错误信息>"和按钮"好"，保持选择状态和原来的选择。
2. **导入**。用 `<input type="file" multiple>`（不设置 `accept`，避免 iPadOS 把未知扩展名置灰），一次可以选一个或多个文件。每个文件：读取 → `parsePack` → 三张谱面都通过 `validateChart` → 写入 IndexedDB。多个文件按所选顺序一个接一个处理，任何时候内存里只保留正在处理的那一个文件的内容。
   - **只选了 1 个文件：** 进度依次显示"正在读取…""正在校验…""正在保存…"；成功显示"已导入《歌名》"或"已更新《歌名》"（谱面有变化时见第 4 节），失败显示中文错误原因；按钮"好"。
   - **选了 N ≥ 2 个文件：** 进度显示"正在导入 i / N：<文件名>"（i 从 1 开始；开始处理每个文件之前先让浏览器绘制一次）。一个文件失败不影响后面的文件；唯一的例外是存储空间不足（`QuotaExceededError`）：这个文件记为失败，后面的文件都不再处理，记为"未处理"。全部结束后弹出汇总：
     - 第一行："导入完成：" 后面依次接"新增 A 首""更新 B 首""失败 C 个""未处理 D 个"，只写数量大于 0 的部分，用"，"连接。例："导入完成：新增 5 首，更新 1 首，失败 1 个"。
     - 明细（可以没有；每条一行，放在第一行下面一个可上下滚动的区域里，左对齐）：更新的歌里有 K ≥ 1 首谱面有变化时，一条"有 K 首谱面有变化，旧成绩已清除"；然后每个失败的文件一条"<文件名>：<错误原因>"，按处理顺序；有未处理的文件时，最后一条"还有 D 个文件没有处理"。
     - 按钮"好"。
   - 导入结束点"好"之后，只要有至少一个文件导入成功，就重新显示歌曲列表。
3. **歌曲详情**。歌名、作者、时长、BPM；三个难度按钮（显示"简单 / 适中 / 困难"、`level`、音符数、最高分和最高评级）；"本曲偏移"调节（−100 到 +100 ms，步长 5，默认 0）；"删除这首歌"（需二次确认）。设置里的失误抵免次数大于 0 时，在难度按钮下方显示一行"失误抵免：每局 N 次（可在设置里修改）"。点难度按钮后：`unlockAudio()` → 读取音频 → `decodeAudio` → `mountGame`。
4. **对局**。由 `mountGame` 提供。
5. **结算**。分数、评级、是否全连、最大连击、绝佳 / 完美 / 不错 / 错过的次数、平均偏差（"平均偏早 12 ms"或"平均偏晚 8 ms"，绝对值小于 3 显示"几乎没有偏差"）、偏差标准差。按钮"再来一次""返回"。若刷新了最高分，显示"新纪录"。`shieldTotal > 0` 时多显示一行"失误抵免：用了 X / N 次"。"全连"只在 `fullCombo` 为真时显示。使用了抵免的成绩照常保存、照常参与最高分比较。
6. **设置**。
   - 输出方式：外放 / 蓝牙（单选）。两种方式各有自己的 `audioOffsetMs`。
   - 当前输出方式的"声音偏移"：显示数值，可用 − / + 按钮每次调 5 ms，范围 −100 到 +500；按钮"开始校准"进入 `mountCalibration`。
   - 画面偏移 `visualOffsetMs`：−100 到 +100，步长 5，默认 0。
   - 顶部留白 `topMarginPx`：0 到 80，步长 8，默认 16，用 − / + 按钮调节，显示为"16 px"。说明文字："对局画面离屏幕顶部多留出的距离。分数或连击被状态栏挡住时调大。"
   - 打击音开关：外放默认开，蓝牙默认关（切换输出方式时，若用户没有手动改过，则跟随默认）。
   - 显示早晚提示开关：默认开。
   - 失误抵免 `missShield`：0 到 999 的整数，默认 0。用一个输入框直接输入数字（`type="text"`、`inputmode="numeric"`、`maxlength="3"`）。输入过程中立即去掉非数字字符；失去焦点或按回车时，空白按 0 处理，结果夹到 [0, 999]，写回输入框并保存。输入框下方的说明文字："每局可以抵免的失误次数（0–999）。没按上的音符会自动扣掉 1 次，并记为'不错'。对所有歌曲和难度都有效。"
   - 存储：显示是否已获得持久存储（`navigator.storage.persisted()`），未获得时提供"申请持久存储"按钮。
   - 版本号。
7. **首次使用**。若当前输出方式从未校准过，在第一次开始对局前弹出提示"建议先校准声音偏移"，按钮"去校准""先不用"。

**存储。** IndexedDB 数据库名 `luoyin`，版本 1，对象仓库：

| 仓库 | 主键 | 内容 |
|---|---|---|
| `songs` | `songId` | `{songId, manifest, charts: {easy, normal, hard}, songOffsetMs, importedAt}` |
| `audio` | `songId` | `{songId, wav: ArrayBuffer}`（字段名沿用 `wav`，内容是音频条目的原始字节，可能是 WAV 也可能是 MP3）（存 ArrayBuffer 而不是 Blob，避开部分 WebKit 版本在 IndexedDB 里存 Blob 的缺陷） |
| `scores` | 自增 | `{songId, difficulty, result, playedAt}`，并建索引 `bySong`（`[songId, difficulty]`） |

设置存在 `localStorage` 的键 `luoyin.settings` 里（一个 JSON 对象）。启动时调用一次 `navigator.storage.persist()`（若存在）。

**PWA。**

- `manifest.webmanifest`：`name` 和 `short_name` 都是"落音"，`display: "fullscreen"`，`orientation: "landscape"`，`background_color` 和 `theme_color` 都是 `#0B1026`，`start_url: "./"`，`scope: "./"`，图标 192、512（另提供 180 的 apple-touch-icon）。
- 所有资源一律用相对路径，站点可部署在任意子路径下。
- `sw.js`：安装时预缓存整个站点的文件清单；请求策略为缓存优先；缓存名带版本号；发现新版本时页面显示"有新版本，点这里更新"，点击后激活新 Service Worker 并刷新。
- `index.html` 的 `<head>`：`viewport` 设为 `width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover`；`apple-mobile-web-app-capable` 为 `yes`；状态栏样式 `black-translucent`。
- 全局禁用：双指缩放、双击缩放、页面回弹滚动、长按选中文字与系统菜单（`touch-action: none`、`user-select: none`、`-webkit-touch-callout: none`、`overscroll-behavior: none`）。
- 若存在 `navigator.audioSession`，设置 `navigator.audioSession.type = 'playback'`，使静音开关不影响出声。

**界面风格。** 背景与第 9 节相同的深色渐变；按钮为圆角矩形，最小触摸尺寸 56 × 56 CSS 像素；字体用系统字体栈 `-apple-system, "PingFang SC", "Noto Sans SC", sans-serif`。

## 11. 校准流程（节点 N3）

`mountCalibration` 的流程：

1. 说明文字："戴好你平时用的耳机或外放，跟着节拍声，用手指敲屏幕上的圆。前 4 下不计入。"按钮"开始""取消"。
2. 点"开始"后：以 100 BPM 播放节拍声（每下为 1000 Hz、30 ms 的正弦短音，带 5 ms 淡入淡出，用 `ctx` 时钟精确排程），共 20 下。屏幕中央一个半径 130 的圆，不随节拍闪动（避免用户看着画面敲）。圆只是视觉提示：测量期间敲屏幕上的任何位置都算数（按钮除外）。测量期间屏幕下方保留"取消"按钮。
3. 每次按下，记录 `engineTime(event.timeStamp)` 与最近一下节拍声的排程时刻之差（毫秒）。前 4 下节拍对应的敲击丢弃；差值绝对值超过 300 的丢弃。
4. 20 下结束后：有效样本少于 10 个 → 显示"有效敲击太少，请重试"。否则结果 = 有效样本的中位数，四舍五入到整数；同时显示离散程度（样本到中位数的绝对偏差的中位数）。离散程度大于 40 时提示"敲得不太稳，建议重试"。
5. 按钮"采用这个结果"（调用 `onDone(值)`）、"重试"、"取消"（`onDone(null)`）。

## 12. 谱面生成工具（节点 N2）

命令行：

```
python -m chartgen INPUT_AUDIO --title 歌名 --artist 作者 --out 输出.luoyin [--seed 20261220] [--debug-dir 目录]
                   [--section-bars 小节数] [--section-start 秒]
                   [--audio mp3|wav] [--audio-quality 0-9]
```

处理流程（参数如下，不得自行更换算法路线；确有必要调整数值时在报告里说明）：

**A. 音频。** 由 `--audio` 决定：

- `--audio mp3`（默认）：用 `ffmpeg` 把输入编码成 MP3（`-map 0:a:0 -map_metadata -1 -fflags +bitexact -flags:a +bitexact -ar 44100 -ac 2 -c:a libmp3lame -q:a Q -id3v2_version 0 -write_xing 0`，`Q` 由 `--audio-quality` 给出，0 到 9 的整数，默认 4，约 165 kbps）。这个 MP3 原样放进歌曲包（条目 `audio.mp3`，清单版本 2）。然后再用 `ffmpeg` 把这个 MP3 解码成 44100 Hz、双声道、16 位 PCM——之后的所有分析、谱面时刻、`durationSec` 和对齐参考（第 4 节 `audio.sync`）都以这次解码的结果为准，不得使用原始输入的采样。
- `--audio wav`：与以前相同，用 `ffmpeg` 把输入转成 44100 Hz、双声道、16 位 PCM 的 WAV（加 `-map_metadata -1 -fflags +bitexact -flags:a +bitexact`），原样放进歌曲包（条目 `audio.wav`，清单版本 1，没有 `audio` 字段）。

分析用解码结果的单声道混音（左右声道的平均）。

**B. 节拍。**

1. 起音强度曲线：`librosa.onset.onset_strength`，`hop_length = 256`。
2. 全局速度：在 70 ≤ BPM < 180、步长 0.01 的范围内搜索，使 `Σ ACF(k · lag)`（k ∈ {1, 2, 4, 8, 16}，`lag` 为一拍对应的帧数，非整数处线性插值）最大。
3. 粗相位：在 [0, 一拍) 内以 1 ms 为步长搜索，使起音强度曲线在各拍位置上的取值之和最大。粗相位只作为下一步的搜索起点，它可能有几十毫秒的系统误差。
4. 精细起音曲线：分三个频带（低于 200 Hz、200 到 2000 Hz、高于 2000 Hz）计算能量包络（10 ms 汉宁窗，步长 1 ms），取 `log(1e−6 + E)` 的一阶差分并做半波整流，三个频带相加。曲线上第 k 个点对应的时刻必须是该包络窗口的中心时刻。
5. 精修相位：把精细起音曲线按一拍周期 P 折叠叠加（1 ms 一格，再做 5 ms 滑动平均），在粗相位的 ±P/4 范围内找峰值（抛物线插值），得到相位 φ1。
6. 逐窗测量：以 (φ1, P) 为网格，每 16 拍一个窗口（首尾相接，不重叠）。对每个窗口，只用窗口内的精细起音曲线按同样方法折叠，在 ±P/4 范围内找峰值，得到该窗口的偏移 δ（峰值位置减去网格位置，秒）和显著度 ρ（峰值 ÷ 折叠曲线的平均值）。搜索范围从 0.4.0 起收窄为 ±min(P/4, 0.060 秒)，搜索中心是上一个可靠窗口的累计偏移（第一个窗口为 0）：范围太宽时，切分节奏较强的段落会把十六分音符位置（P/4 处）误认成拍点，之后的网格整体错位。ρ ≥ 2.0、并且峰值不在搜索范围的两个端点上（即它是范围内部的一个真正的极大值）的窗口为"可靠窗口"；只有可靠窗口才更新累计偏移。可靠窗口少于 4 个时，跳过第 7 步，直接采用恒定网格 (φ1, P)，模式记为 `constant`。
7. 线性修正：对可靠窗口的 (窗口中心时刻 c, δ) 做 Theil–Sen 直线拟合：斜率 b 为所有窗口对的两点斜率的中位数，截距 a 为 `δ − b·c` 的中位数。修正后的周期 `P' = P·(1 + b)`，相位 `φ' = φ1·(1 + b) + a`，最终 BPM = 60 / P'。这一步用来消除速度估计的微小误差（万分之一的速度误差在 5 分钟里会累积成 30 ms）。
8. 模式判断：残差 `r = δ − (a + b·c)`（只看可靠窗口）。若 `|r|` 的中位数 ≤ 8 ms 且第 90 百分位 ≤ 20 ms，模式为 `constant`，拍点 = `φ' + i·P'`。否则模式为 `piecewise`，拍点 = 恒定网格 `φ' + i·P'` 加上残差在各可靠窗口中心之间的线性插值（首个可靠窗口之前、末个可靠窗口之后保持边缘值）。把 φ' 对 P' 取模到 [0, P')，`firstBeatSec` 就是这个值。`manifest.json` 里的 `bpm` 保留 2 位小数。
9. 小节相位：假定 4/4 拍。在 4 种相位中，选择使"拍位置上的低频带（低于 200 Hz）起音强度之和"最大的那一种作为每小节第 1 拍。

**C. 格点显著度。** 每拍四等分得到 16 分格点。格点 `s` 的显著度 = 归一化起音强度曲线在该格点时刻 ±30 ms 内的最大值。归一化：除以以该时刻为中心、±8 秒窗口内的第 95 百分位数，再夹到 [0, 1]。

**D. 可用范围。** 首个音符时刻 ≥ 1.0 秒；末个音符（含长音符的 `end`）≤ 音频时长 − 1.0 秒。某小节所有格点的显著度都低于 0.15 时，该小节不放音符。

**E. 强度分级。** 每小节的均方根能量，做 4 小节滑动平均，按所有非静音小节的第 30、第 70 百分位分成低、中、高三级。

**F. 选音符头。**

- 每个难度可用的最细格点：取"拍、8 分、16 分"中时长不小于下限的最细一级。下限：easy 240 ms，normal 130 ms，hard 130 ms。若一拍的时长都小于下限，则只用隔拍。
- 每小节的音符头配额 = round(目标密度 × 小节时长)，不少于 1（静音小节为 0）。目标密度（个/秒）：

| | 低 | 中 | 高 |
|---|---|---|---|
| easy | 0.90 | 1.30 | 1.70 |
| normal | 1.40 | 2.10 | 2.80 |
| hard | 2.00 | 3.00 | 4.00 |

- 小节内按"显著度 + 位置加分"从高到低选取，直到用完配额。位置加分：第 1 拍 +0.25，其余整拍 +0.15，8 分的后半拍 +0.05，16 分的奇数位 0。显著度低于 0.15 的格点不选（配额可以用不完）。
- 限制（按难度）：

| | easy | normal | hard |
|---|---|---|---|
| 连续被选中的相邻 8 分格点，最多 | 4 个 | 4 个 | 8 个 |
| 16 分奇数位格点可选的显著度下限 | 0.5 | 0.5 | 0.35 |
| 全曲 16 分奇数位音符头占音符头总数的上限 | 15% | 15% | 35% |
| 连续被选中的相邻 16 分格点，最多 | 不另设限 | 不另设限 | 4 个 |

  16 分奇数位的格点另外还要求紧邻（前或后一个 16 分格点）已被选中，三个难度相同。

（0.3.0 起三个难度整体上移：原来的 normal 参数给了 easy，原来的 hard 参数给了 normal，hard 是新增的高手档。）

**G. 长音符。**

- 目标占比（占音符总数）：hold 10%（允许 7% 到 13%），slide 5%（允许 3% 到 7%）。三个难度相同。
- 候选：到下一个音符头的间隔 ≥ 1.5 拍的音符头。按"持续度"从高到低取用：持续度 = 音符头之后 1 拍内的平均能量 ÷ 音符头时刻 ±30 ms 内的能量。
- 候选不够时制造候选：在序号为 4 的倍数的小节（从第一个非静音小节起数，第 4、8、12……个）里，把最后一个落在整拍上的音符头变成长音符，并删除被它覆盖的后续音符头；按时间顺序逐个进行，直到达到目标占比。
- 类型：把选中的候选按时间排序，每 3 个里的第 3 个为 slide，其余为 hold；slide 达到占比上限后全部为 hold。
- 时长：hold 取 {1, 1.5, 2, 3, 4} 拍中不超过"间隔 − 0.5 拍"的最大值。slide 短的为 1 拍，间隔 ≥ 3 拍时为 2 拍；若一拍时长小于 0.5 秒，两者各自翻倍。
- 节拍点：`t` 之后每隔半拍一个，直到 `end` 之前（不含 `end`）。若半拍时长小于 200 ms，改为每隔一拍。
- 长音符结束后至少留 0.150 秒才能有下一个音符头（第 3 节规则 11）；不满足时缩短长音符的时长，仍不满足则把它退回 tap。

**H. 乐段与序号。** 序号（`label`）在每个乐段开头从 1 重新开始。一个乐段约等于四句旋律，长度固定为 S 个小节，位置由音色变化决定。`group` 就是乐段的编号。

1. 小节与范围。小节的划分与 C 到 F 相同（每 16 个格点一个小节）。记小节线时刻为 `bars[0..nb]`，`first` = 第一个非静音小节的下标，`last` = 最后一个非静音小节的下标 + 1。
2. 乐段长度 S。命令行给了 `--section-bars` 时用给定值（1 到 64 的整数）。否则在 {4, 8, 16} 中取使 `|ln(S × 小节时长 / 18)|` 最小的一个（即最接近 18 秒），小节时长 = 240 ÷ BPM 秒；相同时取较小的。
3. 每小节的音色特征。`mel = librosa.feature.melspectrogram(y=单声道信号（float32）, sr=44100, n_fft=2048, hop_length=512, n_mels=12, fmax=11000)`，`db = librosa.power_to_db(mel + 1e-10)`（其余参数用默认值）。第 `i` 小节的特征 `M[i]` = `db` 在帧区间 `[round(bars[i] × 44100 / 512), round(bars[i+1] × 44100 / 512))`（夹到有效帧范围内）上对时间的平均，是一个 12 维向量；区间为空时取全 −100。
4. 小节线的变化量。对 `w ∈ {1, 2, 4}`，对满足 `first + w ≤ b ≤ last − w` 的小节线 `b`：`d_w(b)` = 12 个频带上 `|mean(M[b : b+w]) − mean(M[b−w : b])|` 的平均值。把 `d_w` 除以它在所有有定义的 `b` 上的中位数（中位数为 0 时除以 1），再把大于 3.0 的值压到 3.0。`n(b)` = 在 `b` 处有定义的那几个 `w` 的结果的平均值。`n` 的定义域是 `first + 1 ≤ b ≤ last − 1`。
5. 相位 φ。命令行给了 `--section-start T` 时，φ =（离 `T` 最近的小节线的下标）mod S。否则对 φ = 0 … S − 1，计算 `n(b)` 在定义域内所有 `b ≡ φ (mod S)` 上的平均值，取平均值最大的 φ；相差不到 1e-9 时取较小的 φ；某个 φ 没有任何 `b` 时不参与比较；定义域为空时 φ = `first` mod S。
6. 乐段边界。边界集合 = `first`、`last`，以及所有满足 `first < b < last` 且 `b ≡ φ (mod S)` 的小节线。相邻两个边界之间是一个乐段。乐段多于一个时：第一个乐段的长度小于 S ÷ 2 个小节，就把它并入第二个；最后一个乐段的长度小于 S ÷ 2 个小节，就把它并入倒数第二个。
7. 分配。音符头按所在小节（格点序号整除 16）归入乐段。没有音符的乐段跳过。某个乐段的音符超过 99 个时，在它的中间小节线（两端下标之和整除 2）把它一分为二，如此反复，直到每段都不超过 99 个或者只剩 1 个小节。`group` 按时间顺序从 1 起编号，`label` 在乐段内从 1 递增。摆放（I）里"组起点"指乐段起始小节线对应的格点。

**I. 摆放。**

- 随机数：`random.Random(种子字符串)`。每组的种子字符串 = `种子|难度|节奏指纹`，节奏指纹 = 该组所有音符的"相对组起点的 16 分格点序号 + 类型 + 时长拍数"拼成的字符串。这样节奏相同的乐句会得到相同的摆放。
- 候选位置：x ∈ {150, 250, …, 1050}，y ∈ {230, 315, 400, 485, 570, 655, 740}。
- 参考点：上一个音符的位置；上一个是 slide 时取其轨道终点。本组第一个音符的参考点是上一组最后一个音符的位置（间隔超过 1.3 秒或没有上一组时，无参考点，从全部候选中随机）。
- 与参考点的距离范围，按与上一个音符头（或上一个长音符的 `end`）的时间间隔 Δt 决定：

| Δt（秒） | 距离范围 |
|---|---|
| ≤ 0.20 | [150, 200] |
| (0.20, 0.35] | [170, 260] |
| (0.35, 0.65] | [230, 420] |
| (0.65, 1.30] | [250, 560] |
| > 1.30 | [200, 800] |

- Δt ≤ 0.35 时，新位置必须与参考点在同一侧（都满足 x < 600，或都满足 x ≥ 600）。
- 不重叠：与"可见时间段有重叠"的其他音符，圈心距离 ≥ 170；与这些音符的折线上任意一点（每 40 采样一个点）的距离 ≥ 120。可见时间段 = [`t − approachMs/1000`, `endTime + 0.15`]。
- 在满足条件的候选中均匀随机取一个。没有满足的：先把距离范围放宽为 [下限 ÷ 1.5, 上限 × 1.5]；仍没有，把 170 降为 150；仍没有，取满足不重叠条件且离参考点最远的候选。
- `dir`：参考点存在且 Δt ≤ 1.30 时，取从本音符指向参考点的方向；否则取从本音符指向 (600, 470) 的方向；两点重合时取 270。然后检查光球起点是否满足第 3 节规则 7，不满足就按 +15°、−15°、+30°、−30°……的顺序旋转，取第一个满足的。结果四舍五入为整数。
- hold 的轨迹：总长 `L = 420 ×（end − t）`，上限 1500。`L ≤ 420` 时为一条直线；否则为锯齿线：每段长 200，相对主轴方向交替偏 +60° 和 −60°，最后一段取剩余长度（不足 20 时并入前一段）。主轴方向在 8 个方向（0°、45°、……、315°）中随机排序后依次尝试，取第一个使所有顶点都在路径区内的；都不行则把偏角改为 ±75° 再试一轮；仍不行则取顶点越界总量最小的方向，并把越界顶点夹回路径区。
- slide 的轨道：1 拍（或翻倍后的短滑动）为长 400 的直线，或"200 + 200、转 90°"的折线，二者随机；2 拍（或翻倍后的长滑动）为半径 200 的半圆弧，均匀采样成 17 个顶点。方向在 8 个方向中随机排序后依次尝试，取第一个使所有顶点都在路径区内、且满足不重叠条件的。都不行时把该音符退回 hold（时长不变）。

**J. 输出。**

- `level` = round(clamp(该难度的平均密度 × 3, 1, 10))，平均密度 = 音符数 ÷（末个音符时刻 − 首个音符时刻）。
- 用与第 3 节完全一致的规则自检三张谱面，任何一条不过就报错退出，不生成文件。
- 写出歌曲包（第 4 节）。
- 指定 `--debug-dir` 时另外写出：`report.json`（BPM、首拍、拍点模式、乐段长度 `sectionBars`、相位 `sectionPhase`、合并之后各乐段的起始时刻 `sectionStarts`（秒，3 位小数）、各难度的乐段数 `groups` 与最大序号 `maxLabel`、各难度的音符数 / 各类型数量 / 平均密度 / 16 分奇数位占比 / 音符头时刻到最近精细起音峰的偏差的中位数与第 90 百分位）、`beats.csv`（所有拍点时刻）、`click_easy.wav` / `click_normal.wav` / `click_hard.wav`（原曲降低 6 dB 后叠加每个音符头时刻的 1500 Hz、20 ms 短音，单声道 22050 Hz，用于人耳检查）。

## 13. 测试约定

- N1：`node --test tests/core/*.test.mjs`，使用 Node.js 22 自带的测试运行器，不装任何依赖。N3 的纯逻辑测试放在 `tests/game/*.test.mjs`，用同样的方式运行。
- N2：`python -m unittest discover -s chartgen/tests`，测试用的音频在测试里现场合成，不读取任何真实歌曲。
- N3、N4：在 `app/dev/` 下提供自测页面。自测页面完成后把结果以一行 JSON 写入 `document.title`，并写入页面上 id 为 `result` 的元素。
- 任何测试都不得依赖网络。

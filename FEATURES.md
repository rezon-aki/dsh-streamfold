# dsh-streamfold —— 功能与边界清单

> 功能矩阵按 **0.7.3 历史基线**描述：`lib/client.js` sha256 `697dde75894639930a971419bfee652c1c52bb3114b41519e7a44d242c7422c3` / 3811 行 / 258950 B；`package.json` `0.7.3`。当前发布 **0.7.19**（2026-12-22；含入场动效 enter-anim / enter-think / enter-duration / enter-subrow、跟尾修复 follow-exec-notice / follow-send-detach / wheel-rearm、思考小窗一次性展开 expand-motion、收到执行请求新行抖动 turn-trigger-jitter）；发布物 `lib/client.js` **262023 B / 3975 行 / sha256 `31a14535…`**（上限 262,144，余 121 B），accept **23/23**（matrix-31a14535.json；含合并后的 `static-check`（含 grep-zero 关键字）、`probe-planA`（含 ownrow 官方行零标记/零 observer）、`probe-follow`（含空闲首帧/置顶条导航）、`probe-release-official` setFold 分支、`client-apply` 0.7.9 段，各含负向对照；以及既有 adapt030/adapt031 扩展与 `probe-issue7` R1c 钳位用例+负向③）；最近 UI 改动（入场动效、小窗弹出/展开、跟尾修复、turn-trigger 抖动、wheel-rearm）只有假 DOM/探针与静态证据，未做整轮真机复测；foldtoggle 返修/样式对齐仍未真机复测；0.3.0-rc.2 真机验证见 HANDOFF 第 30/31/32/33/34 轮；`lib/index.js` 12 行占位。
> 插件形态：DSH Web 客户端的**纯展示增强**。宿主半区只是让客户端模块系统找到浏览器半区的条目（不读写文件、不注册路由、不导出 Config）；**全部功能在浏览器半区 `lib/client.js`**。

## 0. 一句话

运行中的那一轮**只留一个会自动展开的思考小窗**，其它过程行收成一条折叠条；跑完把这一轮的思考与工具调用折起；全程滚动跟随、展开与收起都按帧推进，追求「水流般」的动效。

## 1. 功能清单

### A. 折叠（核心）

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| A1 | 非运行轮次全量折叠 | 开（`foldHistory`） | 过程行收成一条 **「已折叠 N 行 · 点击展开」** 条；点它展开/收起 |
| A2 | 「流式折叠开关」 | 默认开（`mode: "fold"`） | 设置页独立一行滑动开关（`role=switch`，描述「开启后工作步骤展示由流式折叠插件接管」）；开＝本插件接管（官方自动停在**完全展开**，两层折叠不打架），关＝官方档生效；官方四档行保持原样可见可操作 |
| A3 | 手动展开状态按轮记忆 | — | `manualState`（按 turn）；扫描不会把用户手动展开的轮次折回去 |
| A4 | 展开/收起动画 | 开（`animations`） | 三处高度动画统一走 `animateHeight`：收起/关闭 200ms、行展开 340ms（行高 >1200px 直接展开），逐帧推进、不用固定 CSS transition；关掉则全部瞬时 |
| A5 | 旧窗折叠宽限 | 2 秒（`supersedeDelay`，0~60） | 新的思考窗出现后，旧窗再等这么久才自动折回一行摘要 |
| A6 | 折叠内容不参与渲染 | — | 折叠行用 `hidden="until-found"`（内容仍在、跳过渲染），长会话的主要性能来源，同时可被 Ctrl+F 搜到；FULL 扫描跳过已折叠/隐藏行的 THINK 查询（展开该行时再收思考摘要，行内摘要保持） |
| A7 | 收起错峰：从下往上，每 3 行一组 | — | `FOLD_CHUNK = 3` / `FOLD_CHUNK_MS = 70`；组间 70ms |
| A8 | 展开错峰：从上往下，每 3 行一组 | — | 与收起方向相反、节奏相同（`unfoldBatch`）；错峰路径不消耗同帧动画配额，40 行也能全部展完 |
| A9 | 「瞬时」判据＝场景，不是行数 | — | 本批覆盖 **≥2 个轮次**（`data-chat-turn` 去重；加载、切会话、全量重排）⇒ 瞬时；**单轮一律错峰**，哪怕 40+ 行；单轮只保留时长护栏 `ceil(行数/3)×70ms > 2000ms`（≥85 行）才瞬时。行折叠与行内思考摘要批同判据 |
| A10 | 错峰期间新决策作废未播批次 | — | 收/展共用同一批错峰定时器；新一轮决策会清掉未播的收/展批次（对称） |

### B. 运行中展开

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| B1 | 自动展开本轮**最新那一个**思考窗 | 开（`autoExpandReasoning`） | 只展开最新一个；被取代的按 A5 折回 |
| B2 | 自动展开最新工具卡 | **关**（`autoExpandTools`） | 开则用官方卡片自己的折叠/内滚，不套本插件的限高窗 |
| B3 | 你点开的窗不会被自动收起 | — | 自动收起只作用于「被取代的」窗 |
| B4 | 思考/穿插正文限高小窗 | 高 **360px**（`windowHeight`） | 小窗内自己滚到底；回底按钮小窗与主窗口共用 |
| B5 | 自动展开挪出扫描帧 | — | 提问卡/思考/工具只登记，合成点击在**下一帧 rAF**（`clickQueue`），React 同步提交不计入扫描成本；提问卡自动展开另受 reset/adoption 窗口门约束（容器未绑定/恢复未落定不登记，落定后补扫再排；`runClickQueue` 不早于容器绑定，settle force 保留） |
| B6 | 触底吸附只作用于**活动窗** | — | 只有**本轮 running 的最新思考正文**（activeWindow）跟尾/贴底；被取代、已跑完、上一轮的窗一律不吸附，避免多窗争抢主容器滚动 |
| B7 | 小窗自动弹出不掉底 | — | 思考小窗自动弹出时主对话页不掉底、不回弹，小窗自身保持贴底显示最新内容 |
| B8 | 小窗一次性展开用工具单行展开 | — | 思考小窗一次性展开改用与工具正文一致的单行展开动效（`dshsf-body-in`）；流式长高保持独立（按速度上限逐帧长高）；折叠与工具/上下文 reveal 逻辑不变 |

### C. 穿插正文

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| C1 | 折叠时保留穿插正文 | **开**（`keepInterleavedText`） | 带正文的行不被折进折叠条，用一条**横线**与正式回答分开（正文**不套**限高小窗） |

### D. LLM 提问保留

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| D1 | 提问不入折叠 | **开**（`keepUserQuestions`） | `ask_user_question` 工具卡**及其回复节点**（question-reply）都不进折叠条；开启时「跑完回到提问处」（F1）的落点改为本轮最后那张提问卡；关掉则随其余内容一起折 |

### E. 运动层（写权 / 目标 / 输入分类）

| # | 功能 | 说明 |
|---|---|---|
| E1 | 写权 `writer ∈ {us, reader}` | 只有两个赋值入口：读者真实输入、会话边界；本插件导航不交权 |
| E2 | 目标 `goal ∈ {tail, element, position, none}` | 本插件位置目标；换目标不换写权 |
| E3 | 一个滑行器 | `slide()` 是唯一移动律，主容器与小窗共用（指数追赶 + 精确落点） |
| E4 | 全接管官方吸附（除官方档） | `writer=us` 吞官方贴底写；`reader` 态与 `goal=none` 也吞；**`releaseReason === "reset"`（会话切换/容器变更/视图卸载）例外放行**；官方档全部放行 |
| E5 | 读者优先 | 真实输入（主容器上的滚轮/触摸/滚动条/翻页键/鼠标中键自动滚动）即撒手，读到末端自动取回；中键闩常驻到位置真的移动（误按后滚轮/回底即恢复）；向上滚轮/上翻页（ArrowUp/PageUp/Home）设约 500ms 采样闩：位移未落地时不被误判为末端拉回，到期按「输入前跟随且离底 ≤25px」恢复跟随、>25px 保持读者，输入前已读者不抢；普通读者真实回底 ≤0.5px 接回（reset 25px）；折叠收缩把 floor 钳到读者位置（浏览器钳位）不算读到末端，不取回（issue7c e2 `clampTop` 守卫） |
| E6 | 会话切换 / 视图卸载复位 | 侦听 `[data-conversation-session]` 变化，立刻复位跟随/折叠/提问卡登记等状态；运动态复位并入 `resetRuntimeCaches`（卸载/新代/换容器后写权、目标、导航、闩、速度全部归零）；**切 view tab 只卸载 Chat（`[data-chat-flow]` 消失、滚动容器不卸载）**同样按会话边界处理：丢容器绑定 + `release("reset")`，回来时官方恢复位置那笔放行，在末端则 rearm 继续跟尾 |
| E7 | 嵌套滚动不误判为主容器接管 | 在思考小窗、工具正文、穿插正文、上下文注入正文里滚动不释放主容器；滚到该嵌套区域**滚动边界**后继续滚，才交给主容器链式滚动。边界判定用「目标到嵌套区域根之间最近的可滚元素」（computed `overflowY ∈ auto\|scroll`）；命中的是不可滚包装层则维持早退；触摸/无 delta/纯横向 wheel 方向不可知 ⇒ 一律早退 |
| E8 | 读者态原生锚定（E4 的例外口） | 读者持写权（含 F0 松手）且折叠档：主容器带 `data-dshsf-anchor`，`[data-chat-flow]` 的 `overflow-anchor:none` 被覆盖为 `auto` ⇒ 位置基准交给浏览器（读者可见处），折叠等布局变化不再逐帧补写；交回写权/官方档/容器消失即摘 |

### F. 一次性移动与 settle

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| F0 | 正文到顶停下读正文（与 F1 二选一） | 关（默认 `settleToPrompt: true`；置 false 打开） | 正文输出时、触底吸附中，正文行顶部到达页面顶部 ⇒ 自动停止滑动、停在正文开头方便直接阅读（每轮一次；用户滚回底部恢复跟随后不再抢）；该模式下不做 F1。松手后主容器开原生 scroll anchoring（E8）：收尾折叠收缩正文上方内容时位置由浏览器补偿，插件不写 |
| F1 | 跑完一轮平滑回到本轮提问处 | 开（`settleToPrompt`） | 本轮最后一条用户发言之后有 LLM 提问卡（且 D1 开启）⇒ 落到那张卡并自动展开，否则仍是你那句话；你已经自己上滚过就不动你；动效关掉则直接到位 |
| F2 | 点「回到底部」平滑滑回底部 | 开（`showJumpButton`） | 按钮外观是官方的，**何时出现由本插件决定**（跟随中的轻微落后不显示，避免闪烁） |
| F3 | 点置顶条滑回那句话 | 见 G1 | 本插件导航，不交写权 |
| F4 | settle 先滑后折（9 个具名清理点） | — | `session` / `reader` / `nav` / `lost` / `timeout` / `done` / `manual` / `official` / `dispose`；协调未清时该轮折叠被压后 |
| F5 | 滑行中不被外来写顶掉目标 | — | `writer=us` 且目标是 element 时，外来写（赋值 / `scrollIntoView` / 官方导航）只放行落地、不改本插件目标；落点跳变会作废方向速度态（避免零步停帧） |
| F6 | 目标断连重试一次 | — | 提问行节点被 React 替换/移除时，按「最后一条 user 消息」重新导航一次，而不是停在原地 |
| F7 | 到位后 2s 有界观察窗口 | — | `NAV_WATCH_MS = 2000` / `NAV_WATCH_MAX = 4` / `NAV_WATCH_MIN_GAP_MS = 100` / `NAV_OBSERVE_EVERY = 2`：窗口内每 2 帧观察，偏差 >2px 且与上次纠正间隔 ≥100ms 才再纠正，最多 4 次；窗口到期/次数用尽/读者接管/新导航/换会话/卸载立即退出，零 rAF 与定时器残留 |
| F8 | 不可达目标有界终止 | — | 导航进入长顿后 `now - navStallSince >= 2 × NAV_STALL_MS`（2.4s）即由看门狗终止（首拍时刻由 `navBudget(距离)` 决定；实测 abort = 5900ms）（清导航目标 + 走既有超时清理），随后该轮折叠照常发生 |

### G. 置顶显示提问

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| G1 | 把「你正在看的那一轮」的提问钉在会话顶端 | 开（`pinPrompt`） | 跟着滚动换成当前轮；超过一行省略；它自己在视口里时自动让位；点它滑回那句发言。行文本变化会刷新文案（结构观察定向失效 + 原文兜底比较，等长改写也刷新） |

### H. 回尾

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| H1 | 发消息回到尾部 | 开（`returnToTail`） | 停在中途（看过置顶/跳转过轮次）时，**出现你新发的一条 user 消息**即滑回尾部；关掉则一律停在原地，只有滚到底或点回底才恢复跟随 |

### I. 火花特效（独立模块，同一套引擎两个用途）

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| I1 | 思考小窗底部「滚筒火星」 | 开（`sparks`） | 小窗滚得越快越亮越密，停住不磨；底边两端更密、朝窗口内迸 |
| I2 | 火花颜色 / 密度 | `#4fa8ff` / 1（0.2~3） | 核心自动提亮成白热 |
| I3 | 正文流式写头「锻打火星」 | 开（`forgeSparks`） | 每写一段从写头向四周飘一扇；停笔不发；速度 `forgeSpeed`(0.2~4)、寿命 `forgeLife`(0.2~5s，±30% 随机) |
| I4 | 关掉即完全不运行 | — | 不建画布、不排帧 |

### J. 搜索兼容

| # | 功能 | 说明 |
|---|---|---|
| J1 | 折叠行可被 Ctrl+F 搜到 | 折叠走 `hidden="until-found"`；搜索时把思考正文临时补挂载出来（`data-dshsf-search`），搜完藏回，界面外观不变 |
| J2 | 搜索期间撒手 | Ctrl+F 触发后**主容器与小窗一起交出写权**，搜索期不贴底；滚回窗尾或点回底恢复跟随 |

### K. 设置界面

| # | 功能 | 说明 |
|---|---|---|
| K1 | 双槽注册独立「流式折叠开关」行 | 注册在 `settings.general.group.display.item`（0.3.x 新槽优先）/ `settings.general.item`（0.2.x 旧槽兜底）（`id: streamfold`，`order: 13`）；任意时刻单 active 注册、无重复行；**不隐藏、不打标、不改官方四档行与其它官方设置行，不往官方下拉注入任何项**；开关为 `Toggle`（0.3.x 有官方公开 `Switch` 时复用，缺失/0.2.x 回退内置 button `role=switch`/`aria-checked`；`.dshsf-switch` 36×20、底色过渡 120ms + 滑块 `translateX(16px)`；行容器对齐官方 DeveloperToolsRow metrics；设置 UI 样式常驻 `UI_CSS`，native 档不丢外观） |
| K2 | 专属设置页「流式折叠」 | 注册在 `settings.section`（order 42），下面所有开关即时生效 |
| K3 | 「恢复默认」 | 重置为 `DEFAULTS` 并强制回到折叠接管（`chooseDisplay("fold")` → `setFold(true)`：官方档写回「完全展开」+ 注入样式），避免官方自折与本插件折叠叠加 |
| K4 | 设置存浏览器 localStorage | key = `dsh-streamfold`，按页面源站隔离；宿主不落任何文件 |

### L. 诊断与验收

| # | 入口 | 说明 |
|---|---|---|
| L1 | `__dshStreamfold.state()` | 当前设置 + 官方「工作步骤展示」取值快照 |
| L2 | `__dshStreamfold.set({...})` / `scan()` / `dispose()` | 运行时改设置 / 立即重扫一次 / 撤掉控制器与注入的样式/视觉/监听（`dispose` 幂等；`slots` 由宿主随卸载回收） |
| L3 | 逐帧追踪 / 成本聚合 | 0.7.10 起全部移出本体：由独立开发插件 `dsh-streamfold-dev` 在浏览器侧自采样（rAF 帧、长任务、MutationObserver 速率、内存），或直接用 DevTools/CDP 测量；**发布物无日志/自动探针/测试契约/逐帧采样**（控制面 `__dshStreamfold` 只剩 state/set/scan/get/chooseDisplay/dispose） |
| L4 | 聚合报表 `probe()/rows()/stats()` | 0.7.5 起已从本体迁出，发布物中不存在（火花的测试读数也改由门禁在自己的源码副本里注入，产品不带） |
| L5 | `npm test` | `test/spark.mjs`（27 断言）+ `test/contract.mjs` + `test/client-apply.mjs`（CI 唯一行为门；2026-12-17 合并重复 vm 夹具/helper，行为断言与负向对照保留）；当前 EXIT=0 |
| L6 | 验收矩阵与自检 | 维护者本地的 PASS/FAIL 验收矩阵（当前 2026-12-22 发布 0.7.19：**23/23** 於 sha `31a14535`，matrix-31a14535.json；wheel-rearm 验收 23/23；gateaudit 瘦身后 51→23：19 性能/计数套件 + repro-*/p3rest/removal/dump-command 砍出、grep-zero→static-check、ownrow→probe-planA、idle-frame/pin-nav→probe-follow；被砍文件归档 `.scratch/verify/removed-probes/`、冻结夹具归档 `.scratch/verify/fixtures-archive/`、dump 工具在 `.scratch/verify/`，均不进 verify；保留探针均带源码负向对照，motion-fixture 的冻结 before 对照已删、task-19 负向改 `variantOf` 内联反补丁；`client-apply` 重复夹具合并后断言未减）+ `--selftest` 负向对照（脏样本 static-check 必退 1、坏目标必退 2）；历史基线：发布 0.7.18 为 23/23（sha `a54ce1ed`，matrix-a54ce1ed.json）、发布 0.7.17 为 50/50，2026-12-16/17 候选曾 51/51（matrix-e4765a1e / 5bdae7f5 / b3d6db80 / 5c14a02a / 4ac4a42c）；`real-anchor` 手工真机三态 PASS；错峰/瞬时契约与活动窗吸附另有专项装置 |

### M. 行入场动效

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| M1 | 新行入场动效 | 开 | 跟尾滚动时新出现的会话行（顶层行与嵌套容器里的二级子行）从右侧滑入并淡入，可多行并行；每个子行最多播一次，已存在的行与重排/展开/折叠不重播；收到执行请求的提示行（turn-trigger）跳过入场 |
| M2 | 行入场动效时间 | 0.5 秒（`enterDuration`，0~3） | 设置页「行入场动效时间」；设为 0 只关闭滑入/淡入，仍保留防止吸底脱落的起始延迟与占位增长 |
| M3 | 启动节奏与占位增长 | — | 按当前吸底滚动速度设上限（60~2000 px/s），同一时刻只 1 行在长高（`--dshsf-emh`），突发多行不会瞬间把页面撑高 |

### N. 跟尾稳健性

| # | 功能 | 默认 | 说明 |
|---|---|---|---|
| N1 | 发送回复不脱离吸附 | — | 贴底跟随时发送回复及随后新一轮流式输出期间不脱离吸附；用户已主动滚离底部时保持既有语义，不强行拉回 |
| N2 | 收到执行请求不脱离吸附 | — | 出现「收到执行请求」类消息时不脱离贴底吸附；随后到达的流式输出继续平稳跟随到底部；用户已滚离底部时不强行拉回 |
| N3 | 收到执行请求新行不抖动 | — | 贴底跟随时 turn-trigger 新行插入不再抖动或回弹；旧轮折叠延后到追平后，且该类提示行跳过入场动效 |

## 2. 设置项全表（23 项）

| 键 | 默认 | 范围/取值 | 作用 |
|---|---|---|---|
| `mode` | `"fold"` | fold（开关开）/ native（开关关，官方档生效） | 「流式折叠开关」状态：开＝本插件接管（官方停完全展开）；关＝官方档生效（不改写官方当前档） |
| `foldHistory` | true | — | 非运行轮次是否自动折叠 |
| `keepInterleavedText` | true | — | 折叠时保留穿插正文 |
| `keepUserQuestions` | true | — | 提问卡及回复不入折叠；开启时 settle 落点为最后那张提问卡 |
| `followMaxSpeed` | 240 | 60~2000 | 跟随追赶速度上限（px/s） |
| `followMaxAccel` | 10000 | 2000~120000 | 跟随加速度上限（px/s²） |
| `windowHeight` | 360 | 80~1200 | 思考/穿插正文小窗最大高度（px） |
| `autoExpandReasoning` | true | — | 运行中自动展开思考 |
| `supersedeDelay` | 2 | 0~60 | 旧窗折叠宽限（秒） |
| `autoExpandTools` | false | — | 运行中自动展开工具 |
| `returnToTail` | true | — | 出现新 user 消息即回尾 |
| `smoothGrow` | 0.15 | 0.05~0.9 | 跟随平滑系数 |
| `showJumpButton` | true | — | 离底显示「回到底部」 |
| `settleToPrompt` | true | 二选一 | 正文到顶时：true = 跑完回到提问处（开启提问不入折叠时落到最后那张提问卡）；false = 停下读正文（正文输出时到页面顶部自动停止滑动，停在正文开头方便直接阅读） |
| `pinPrompt` | true | — | 置顶显示提问 |
| `animations` | true | — | 动效过渡 |
| `enterDuration` | 0.5 | 0~3 | 行入场固定视觉时长（秒）；0 = 只关滑入淡入，仍保留起始延迟与按吸顶速度上限的占位增长 |
| `sparks` | true | — | 小窗火花 |
| `sparkColor` | `#4fa8ff` | 颜色 | 火星颜色 |
| `forgeSparks` | true | — | 正文锻打火星 |
| `forgeSpeed` | 1 | 0.2~4 | 锻打速度倍率 |
| `forgeLife` | 1.3 | 0.2~5 | 锻打火星寿命（秒） |
| `sparkDensity` | 1 | 0.2~3 | 火花数量倍率 |

> 已删：`autoFollow`（改为除官方档外全接管官方吸附）、`injectMenu`（方案 A 不再注入官方下拉）。

## 3. 运行形态与技术约束

| 项 | 事实 |
|---|---|
| 无构建步骤 | 手写 `lib/`，`lib/client.js` 包在 `window.__ModuleLoader__.load({id, factory})` 里；只能 require 宿主模块（无相对引入）⇒ 事实上单文件 3811 行（0.7.3 基线）|
| 零依赖 / 零网络 | 不发网络请求、不接触凭据、不读写宿主文件；`lib/index.js` 不导出 Config、不注册路由 |
| DOM 契约 | 优先靠官方语义属性定位：`[data-chat-flow]`、`[data-chat-flow-kind]`、`[data-chat-turn]`、`[data-disclosure-row][aria-expanded]`、`[data-variant=think]`、`[data-tool]`、`[data-sample=bash]`、`[class*=_thinkBody]`、`[class*=_bodyWrap]`、`[data-context-injection-body]`、`[data-conversation-session]`。不使用 CSS module 哈希；少数官方稳定的 class 片段（`_thinkBody` / `_bodyWrap` / `_bodyScroll`）作兜底 |
| 兼容声明 | 顶层 `engines.dsh` / `dsh.engines.dsh` / `dsh.compatibility.dsh` 三处同源 `>=0.2.1-rc.1 <0.4.0`（DSH 启动门读顶层，插件面板与市场读 compatibility；`test/contract.mjs` 断言三处相等）；`dshReleases` 精确矩阵 = `0.2.1-rc.2` / `0.2.1-rc.4` / `0.2.2-rc.2` / `0.3.0-rc.2`（`0.2.0-rc.2` 属 0.7.0–0.7.8 历史行，低于下限，0.7.9+ 不再登记）；核实记录：`0.2.1-rc.2`（2026-10-17 契约面 + 真机复核）、`0.2.1-rc.4`（2026-11-02 契约面 rc.2→rc.4 包级 diff + 本机 rc.4 host）、`0.2.2-rc.2`（2026-12-13 本机宿主加载 + 47/47 门禁 / 发布基线）、`0.3.0-rc.2`（2026-12-16 加载/契约面核实：本机宿主 `evaluatePluginCompatibility` 通过 + loader `[active]` + 0.3.0-rc.2 源码 DOM 契约标记存在；同日 issue7c e1/e2 在本机宿主 0.3.0-rc.2（commit 7196f87）+ bsk/Chrome 159 上做 #7 A/B/C 真机复验（A 复现并修、B 未复现、C 终态贴底），见 HANDOFF 第 29 轮；**2026-12-17 adapt030 三处漂移适配**：设置分组槽位双槽协调器、`inherited-history` 不折叠、bash DisclosureRow 核实无需改 `lib/`；在本机 0.3.0-rc.2 + 隔离 shadow profile + Chrome 159 真机验证 R1 设置页/R2 fork/R3 bash 点击（见 HANDOFF 第 30 轮）；0.2.x 完整宿主真机未验）；**adapt031** 修复切官方档再切回折叠后样式表未重注入（`chooseDisplay("fold")` 补 `injectStyles()`，真机复测见 HANDOFF 第 31 轮）；**2026-12-17 foldtoggle**：设置页改为独立「流式折叠开关」——移除自绘 5 档行与官方行隐藏逻辑/标记/隐藏 observer，官方四档行始终可见可操作；开＝接管（官方写 verbose）、关＝官方档生效（不改写官方值）、开启时在官方行改档自动退出接管、关后保持当前官方值；0.3.0-rc.2 隔离 shadow + bsk/Chrome 159 真机复验（HANDOFF 第 32 轮）；**foldtoggle 返修（UI_CSS 常驻）/样式对齐（公开 Switch/官方 metrics）未真机复测**（HANDOFF 第 33 轮）；0.2.x 真机未验；`0.2.0-rc.2` 为 0.7.3 时代实测（历史行）；上界 `<0.4.0` 在 `includePrerelease` 下也放行 0.3.0 正式 / 0.3.x / 0.4.0 预发布（未实测）；npm latest 已到 `0.3.0-rc.3`，未登记（未在本机实测） |
| 加载 | 改 `lib/*.js` 后重载插件 + **刷新浏览器页面** |
| 验收 | `npm test`；另有维护者本地的验收矩阵（**23/23**，2026-12-22，0.7.19 发布 sha `31a14535`，wheel-rearm 验收 23/23；发布 0.7.18 为 23/23（sha `a54ce1ed`，gateaudit 瘦身后）、0.7.17 为 50/50 历史）与专项负向对照装置；性能/计数探针与冻结夹具归档在 `.scratch/verify/{removed-probes,fixtures-archive}/` |

## 4. 功能边界与残余（不要误读成「没缺陷」）

1. **自动展开点击目标的 `[aria-expanded]` 兜底（未修）**：`disclosureTarget` 的第二兜底是 `[aria-expanded]`（没有裸 `button` 兜底）；风险是根内其它可展开控件（设置区 / 工具卡）可能被命中，表现为自动展开偶发点错。真机触发未取证。
2. **扫描仍有残余全树查询**：本轮消除了行列表/running 标记/卡片计数的重复查询，FULL 扫描也不再查已折叠/隐藏行的 THINK；`syncTurns` 的提问保留判定与折叠摘要直查仍是每次扫描的主查询（12 轮夹具下 `ask_user_question` ≈36、`question-reply` ≈24、`_thinkBody` ≈24 次/扫描；折叠行所占份额已移除）。
3. **诊断面已全部移出本体（0.7.10）**：发布物不含 `__sfDiag()` / `probe()` / 逐帧轨迹 / 成本计数等任何诊断入口，也不打常规日志（仅保留失败路径的 `console.error`）；排障数据由 `dsh-streamfold-dev` 自采样或 DevTools/CDP 提供。原「`readCount` 轻微低估」口径随计数器一起废止。
4. **到位纠正有 2s / 4 次上界**：窗口外或次数用尽后的迟到落版不再纠正；连续漂移在 4 次后停止追赶。
5. **嵌套滚动边界是近似判定**：见 E7；部分「嵌套体越界后链式滚给父容器」的释放被牺牲。
6. **官方显式导航**：点击/输入驱动的导航会被接管；**没有输入前导**且位移能被同期布局变化解释（`|ΔscrollTop − ΔscrollHeight| ≤ 2`）的程序化导航才放行；其余一律接管为 `position` 滑行；`writer = reader` 态放行。
7. **依赖官方 DOM 语义**：设置页不再隐藏/打标官方行，官方四档行始终可见可操作；开启时在官方行改档靠官方 `configForms` 订阅 + 官方值快照判定（`nativeValue !== "verbose"` 且已 pin）自动退出接管，失效后果是可能不自动关开关（官方行仍可操作）；折叠整体依赖官方语义属性，官方改属性会让折叠整体失效（不是降级）。
8. **高 DPI 不可达目标**：历史上会永久卡住，现由看门狗在进入长顿后 ≤2×`NAV_STALL_MS`（2.4s）内终止（首拍由 `navBudget` 决定；实测 abort = 5900ms），折叠不再被永久压住。
9. **「停下读正文」的触发锚点 = 本轮最后一个有正文的 assistant-step**：多段正文（正文→工具→正文）会在最后一段开头停下；若该行之后还有较多工具/尾部内容，短正文也可能被后续内容顶过一屏而提前松手。另外：首次松手之前用户手动回底不会触发（继续跟随，不抢）。
10. **无独立行为门的开关（仅真机手测）**：`foldHistory`、`keepInterleavedText`、`showJumpButton` 目前没有独立行为门；Ctrl+F 搜索准备（分片挂载 / `hidden=until-found` 藏回 / `beforematch` 展开收回 / searchHold）与 `animations=false` 已由 `probe-p3search` / `probe-p3anim` 纳入 accept（各含负向对照）。
11. **读者态位置基准依赖浏览器原生 scroll anchoring（E8）**：读正文松手后，收尾折叠造成的上方收缩由浏览器补偿（Chromium 实现；夹具无真实布局引擎，门禁只验证开关与零写，贴不贴得住需真机看）；交回写权即关，us 态仍是插件自己写。（2026-12-15 再补中间层 `.scroll` 的 `:has(> [data-chat-flow])` 规则；2026-12-16 issue7c e2 真 Chromium/bsk `real-anchor` 三态 PASS：on host/.scroll 全 auto 并补偿 120px、no-scroll 与 off 钳到新 floor、两态差 20.00px；读者落末端另有 `clampTop` 钳位守卫兜底无锚定钳底不 rearm）
12. **真机 settle 收尾的物理像素取整停顿（2026-12-15 实测，未修）**：dpr=1.5 的 Chrome 真机上，一次性 `element` 导航收尾可能停在目标前约 1–2px（例 top 1565.333 / target 1563.667）直到长帧或后续交互才收敛；期间「到位」判定 `|want−top|≤0.5` 未达，issue7fix 的自动回尾（依赖 settle 到位）随之推迟。本轮约 1.5s 内收敛，未在 issue7fix 代码内处理；真机复测以 visible 前台窗口为准（后台 `hidden` 按设计不排帧/不扫描）。
13. **issue #7 后续真机边界（2026-12-16，issue7c）**：A「底部轻上滑被弹回」在 0.3.0-rc.2 + 旧候选（sha `5bdae7f5`）真机复现（真实轮次折叠把 floor 缩到读者位置以下，浏览器钳到新 floor 触发 rearm），e2 用 `clampTop` 守卫修复并在真机脚本对真实 DOM 收缩的钳位用例转绿、真实轮次 turn 11 折叠未 rearm（终态 gap 92.3，该次由原生锚定部分补偿、未现钳位）；B「流式/工具调用停跟」在 9 个真实模型 turn（含 bash sleep/多工具调用，focus=true、hidden=false）未复现，跟随逻辑未改，失焦可见/隐藏/遮挡、`dsh-deep-ptc-mode`、工具等待 >700ms 未验证；C「停下读正文点历史会话」的「没完全到底」在候选 R3 下 3/3 终态 gap 0.33、先上后下未观察到（H-C1 机制存在但未修，D4 不改跨会话锚定），D5 保留 >25px 官方阅读位置；0.7.17 发布包对照未测、Windows 滚轮未覆盖；本候选未再用真实轮次重演「锚定不补偿→钳位」时机（决定性 clamp 用例为脚本对真实 DOM 布局收缩，与 e1 真实折叠同为 floor 低于 top 触发浏览器钳位）。
14. **adapt030 真机边界与既有缺陷（2026-12-17）**：设置页双槽迁移在 0.3.0-rc.2 真机（隔离 shadow profile，Chrome 159）通过：我方行只在新槽 `settings.general.group.display.item`（旧槽无）、折叠档官方两行带隐藏标记且 computed display none、槽 outlet 内变异重贴、切官方档恢复、关/重开无残留；`inherited-history` 真实 fork 分隔行不折/不计数/不作锚点；bash 0.3.0 卡（`data-sample=bash`，根无 role/aria）原生点击内部 `[data-disclosure-row]` 开合成功、点正文不误收起、`animations=false` 同。未验证/既有缺陷：① 0.2.x 完整宿主真机未验（旧槽-only 夹具 + 既有 0.2.2 基线）；② **既有缺陷（适配031 已修，2026-12-17）**：切官方档再切回折叠后插件 `<style data-plugin-css="dsh-streamfold/styles">` 未重新注入（`injectStyles` 仅 `apply` 调用，官方档 `scanStructureInner` 移除）→ 官方行视觉不再隐藏、折叠 CSS 缺失，刷新恢复；adapt031 在 `chooseDisplay("fold")` 补 `injectStyles()` + `startOfficialRowHide()`，真机复测无需刷新恢复（见 HANDOFF 第 31 轮）；③ 真机未触发真实模型流式/真实 bash 调用（R2 为真实 UI fork；R3 用既有真实 0.3.0 卡 + bsk 原生点击；`autoExpandTools` 两态在真实 DOM 挂 `data-streaming` 模拟运行轮、最新工具卡为 `data-tool=dtodo` 非 bash，bash 自动展开仅 probe-autoopen-scan 夹具）；④ 观察域「body 变更零全文档查询」仅 probe-demand-minres F1b 夹具，未在真机量化；⑤ 官方新增「收起后显示的回复」（foldedReplies）行在官方档可见（D1 默认不隐藏），折叠档因官方强制 verbose 不渲染；⑥ 官方行重建用真实 DOM 变异（去标记 + 向槽 outlet 兄弟区插注释节点）模拟，未复现 React 真重挂载；shadow profile 仅 base+web-app+streamfold，不含用户其它插件。
15. **foldtoggle 真机边界（2026-12-17）**：0.3.0-rc.2 隔离 shadow profile + bsk/Chrome 159 真机 A–H 全 PASS（日志 `.scratch/foldtoggle-e2/verify-full2.log`，截图 `r-A…r-H`）：默认折叠档官方四档行/收起时机行可见、官方菜单四项齐全（当前完全展开）、开关 `role=switch`/`aria-checked`/0.18s 过渡/滑块右移 14px；关开关→`mode=native`、官方值不变、样式移除、扫描释放；开→`mode=fold`、官方写 verbose、样式重注入、官方行仍可见；开启时官方行选「详细」→开关自动关、静置 1.6s 不拉回；官方 DOM 零 `data-dshsf-*`；关/重开设置页与刷新无重复行；专属页「恢复默认」回 fold+verbose；真实会话（81 行/12 轮）折叠 26 行/11 chip ⇄ 关开关全展开（folded/foldRows/chip 0）⇄ 再开恢复 26/11；console 无 `[streamfold]` 错。未验证：0.2.x 完整宿主真机（旧槽-only 由 `probe-planA` 四场景 + `motion-fixture` B3 夹具覆盖）；真机未触发真实模型流式（H 为真实历史会话折叠/展开，设置页交互为真实 bsk 点击）；「设置列表容器无插件 MutationObserver」仅 `probe-planA`（原 ownrow 并入）/F1 夹具断言（真机验证官方行零 `data-dshsf-*`、零隐藏、无标记）；**foldtoggle 返修（UI_CSS 常驻）与样式对齐（公开 Switch/官方 metrics）未做真机复测**（测试 stub 无 Switch ⇒ 回退 button 分支覆盖；真实 0.3.x Switch 分支仅静态代码路径）；真机 Agent Window 被其他窗口遮挡时 `document.hidden` 按设计不排帧，验证时临时置顶窗口、结束后已恢复。
16. **0.7.19 入场/小窗/跟尾改动边界（2026-12-22）**：最近多项改动（子行入场、小窗弹出/展开、发送回复与收到执行请求跟尾、turn-trigger 抖动、wheel-rearm）只有假 DOM/探针与静态证据，未做整轮真机复测；`turn-trigger-jitter` 的 C2 残余（settle 已起滑后新轮先上后下）按决策未修；`lib/client.js` 距 262,144 B 上限仅余 121 B。

## 5. 性能口径（确定性装置计数；2026-10 历史基线，不是当前构建的真机数据）

| 场景 | 指标 | 复测结果 |
|---|---|---|
| 一次 element 滑行（独立复测，34 帧） | 强制布局读 | `strongReads` 7.76 → 4.76 /帧（**−39%**）；`scrollTop` 读 12.71 → 5.59 /帧（**−56%**）；到位仍 12px、无往返 |
| 同场景（修复方装置，29 帧） | 总强排读 | 619 → 328（**−47%**）；每帧 21.34 → 11.31；峰值 28 → 18 |
| 一次扫描（12 轮夹具） | `querySelector/All` 总次数 | 153 → 130（**−15%**）；`countCards` 整树查询 48 → 0；RUNNING 2 → 1 |
| 一次扫描（穿插正文判定） | 总查询 | 300 → 263（**−12%**）；`[data-turn-process-inline]` 48 → 12 |
| 帧路径回底按钮查询（60 帧窗口） | 查询次数 | 60 → 0（复用登记表） |
| 2s 观察窗口 | rect 读 | 119 → 59（每 2 帧观察）；窗口 120 帧/2000ms，到期 rAF 与定时器均 0 |

> 以上均为确定性装置内的**读次数/查询次数**，是 2026-10 的历史基线，不是真实毫秒或 FPS，也不代表 0.7.17（sha `83f9b513…`）或 0.7.18（sha `a54ce1ed…`）的实测性能；真实掉帧取决于 DOM 脏度与 React 提交节奏。

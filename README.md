# 影游工坊 · 互动影游创作平台

一句话创意 → **策划 → 剧本（剧情树）→ 检查点 1 → 分镜 → 元素素材 → 关键帧 → 检查点 2 → 视频脚本 → 视频 → 试玩**。
整条流水线在服务端后台运行（关闭浏览器也会继续），只在两个检查点暂停等创作者确认；视频按依赖自动排队生成，失败后自动诊断并修复重试。
视频模型接入火山方舟 **Seedance 2.0 Fast / Mini**、Sand AI **MAGI-2** 与阿里云百炼 **万相 3.0 / 3.0 Prime / 2.7**，生图接入火山方舟 **Seedream**（均为官方标准接口），创作时可按项目或按片段选择视频模型。所有视频模型使用同一套分层参考工作方式。

核心能力是**提示词导演 Agent**：把创作者朴素的视频描述，按《Seedance 2.0 系列提示词指南》和官方 `sd2-pe` 优化技能，改写成结构化的标准化视频创作脚本，再由确定性的渲染器拼装最终提示词，并经过规范 Lint 检查。

> 调研结论与官方接口细节见 [`docs/research.md`](docs/research.md)。规则依据为官方文档：[Seedance 2.0 提示词指南](https://docs.volcengine.com/docs/ark/seedance-2-0-prompt-guide?lang=zh)、[创建视频任务 API](https://ark.volcengine.com/region:cn-beijing/docs/create-video-generation-task-api)、[Sand AI 开放平台](https://platform.sand.ai/docs/get-started)、[万相 3.0 API 参考](https://help.aliyun.com/zh/model-studio/wan3-video-generation-api-reference)、[万相 3.0 Prompt 指南](https://help.aliyun.com/zh/model-studio/wan3-video-generation-prompt-guide)。执行 `npm run fetch-docs` 可把官方文档原文下载到本地 `docs/reference/`（版权归原作者，不随仓库分发）。

## 快速开始

```bash
npm install
cp .env.example .env          # 可选：也可以启动后在「设置」页填写
npm run dev                   # server :8787 + web :5173，打开 http://localhost:5173
```

生产模式：`npm run build && npm start`，访问 http://localhost:8787（服务端会同时托管前端）。

**不配置任何 Key 也能体验完整流程**：首页点击「载入示例《雨夜便利店》」。这时视频与生图都是模拟模式（视频用分镜预演卡片、图片用占位图代替），提示词改写使用规则引擎。

| 配置 | 用途 |
|---|---|
| `ARK_API_KEY` | Seedance 2.0 Fast / Mini 视频生成、Seedream 生图（元素参考图与关键帧）；同一个 Key 也可作为创作 Agent 的 LLM（方舟上的 Doubao / DeepSeek / Kimi） |
| `SEEDREAM_MODEL_ID` | 可选：生图模型，默认 `doubao-seedream-5-5-261028`（Seedream 5.5），也可选 5.0 pro / 5.0 flash / 4.0 或 Endpoint ID |
| `SAND_API_KEY` | MAGI-2 视频生成（目前为邀请制 Beta） |
| `DASHSCOPE_API_KEY` + `DASHSCOPE_WORKSPACE_ID` + `DASHSCOPE_REGION` | 万相 3.0 / 3.0 Prime / 2.7 视频生成（阿里云百炼）。接口地址为业务空间专属域名 `https://{WorkspaceId}.{地域}.maas.aliyuncs.com/api/v1`，业务空间 ID 留空时用旧版公共域名 |
| `DEEPSEEK_API_KEY` / `MOONSHOT_API_KEY` / `ANTHROPIC_API_KEY` / `GEZI_API_KEY` | 可选：DeepSeek、Kimi、Anthropic、格子 API 作为创作 Agent 的 LLM |
| `AWS_BEARER_TOKEN_BEDROCK` 或 `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY` | 可选：Amazon Bedrock（Mantle / Runtime 两个端点）上的 GPT-6 系列与 Claude |
| `PUBLIC_BASE_URL` | 可选：Seedance 的参考视频只接受公网 URL。要用本地上传的视频做参考/编辑/延长时需要配置 |

所有 LLM 渠道都可以在「设置」页配置：选择渠道与模型（预置 / 在线拉取 / 自定义 ID）、修改各协议的 Endpoint 或单个模型的 Endpoint，并一键"保存并测试"。完整变量见 [`.env.example`](.env.example)。

## 功能一览

- **首页**：一句话创意，加上规模（精简/标准/史诗）、画幅、风格和默认模型，即可一键自动创作；可勾选「检查点自动通过」全自动生成到视频。支持示例项目、导入/导出 JSON。
- **工作台**
  - 左栏：策划（策划 Agent、风格锚定词、默认生成参数）、元素库（角色/场景/道具：稳定特征、完整外观设定、音色、AI 生成或上传的参考图）、数值变量（数值 / 标记）、全局校验。
  - 中间：剧情树画布。拖拽连线即可新建选项；条件选项显示为虚线，分🔒锁定和◇隐藏两种；节点上显示片段、脚本、视频的完成度。
  - 右栏：
    - **创作 Agent 面板**：9 个阶段的进度、一键创作 / 继续 / 停止、单阶段补全或重做、检查点入口和运行日志（服务端流水线日志与本地操作合并显示）。
    - **节点检查器**：剧情与分支（条件、数值变化、编剧 Agent 改写）；片段的 ①分镜 ②素材 ③视频脚本 ④生成，以及自动诊断修复记录；节点的关键帧画格。
  - 顶栏：「剧情概览」（检查点 1）与「关键帧画册」（检查点 2）。
- **提示词工坊**：在项目之外单独使用的改写工具，接受任意朴素提示词和多模态素材，输出标准化脚本，可直接生成视频。
- **试玩**：按剧情树逐片段播放，在抉择点做选择；还没有视频的片段用关键帧画格做「漫画预演」（缓慢推近 + 旁白）。未满足条件的选项会被锁定或隐藏；带变量调试面板，可回退上一步，支持多结局。
- **设置**：配置创作 Agent 的 LLM 渠道（7 个渠道、模型选择、Endpoint 修正）、视频与生图模型、模拟模式，并可逐个测试连通性。

## 创作流水线

```
一句话创意
 ① 策划 Agent ────→ 基调、视觉风格锚定、梗概、世界观、主要人物（身份与性格）
 ② 编剧 Agent ────→ 剧情树（节点 / 选项 / 条件 / 数值变化 / 结局）+ 数值变量 + 主要场景（含空间布局）
 ③ 检查点 1 ──────→ 剧情概览：纯文字的剧情走向与抉择，可让编剧 Agent 按要求修改      ⏸ 等待确认
 ④ 分镜导演 Agent ─→ 片段（=一次视频生成）× 镜头；每个镜头的站位调度、是否反打；片段开场状态（连戏）
 ⑤ 美术设计 Agent ─→ 按剧本与分镜拆开设计：面部与发型 / 服装 / 体型 / 音色、场景布局、关键道具
    参考图 ────────→ Seedream 分层参考图：角色 正脸·侧脸·人台服装，场景 主视角空镜·反打空镜·平面图，道具
 ⑥ 分镜画师 ──────→ 每个片段一张站位分镜板（实景 + 道具 + 白模人偶，一格一镜）+ 抉择瞬间（必出）/ 结局效果画格
 ⑦ 检查点 2 ──────→ 关键帧画册：逐张重画 / 改描述或逐格调度 / 上传替换 / 重新规划节点  ⏸ 等待确认
 ⑧ 提示词导演 Agent → 同步分层素材（正脸 + 服装 + 站位板 + 空镜 + 道具）→ 标准化视频脚本
 ⑨ 视频队列 ──────→ 按依赖排队生成；失败 → 错误分类 → 诊断 Agent → 自动修复 → 重新提交
```

- **服务端执行**（`server/src/pipeline/`）：流水线在服务端后台运行，状态与日志持久化在 SQLite，服务重启后自动从中断处继续。每个阶段都是「补齐缺失」的幂等操作，可以单独补全或强制重做。
- **为什么剧本先于元素**：先确定剧情与分镜，再按剧本约束（谁在哪些场景出场、做什么动作、时代背景）设计外观与道具，元素更准确，也只为真正出场的元素出图。
- **分层参考（默认，项目设置「视频参考方式」可切回「渲染首帧」）**：视频模型拿到「人物站在场景里」的合成图时，会把人物、服装、背景当成一个整体去模仿，几张参考图互相污染。所以每张参考图只承载一个元素的一种属性：
  - 角色：**正脸大头照**（只有头部）管长相；**服装图**（整套服装穿在无头人台上，正面 + 背面，不出现人脸）管穿着；**侧脸**只用于生成效果画格，默认不送入视频模型（官方指南：多视图易被识别成多个人，引起双胞胎）。
  - 场景：没有人的**主视角空镜**；分镜里有反打镜头时再生成**反打空镜**；**俯视平面图**只用于画站位板，不送入视频模型。
  - 道具：单个物体、纯色背景。
  - 构图与站位：每个片段一张**站位分镜板**——实景空镜 + 道具 + 浅灰色无五官的白模人偶，一格对应一个镜头，只表达人物的站位、朝向、姿态、动作与机位。画站位板时不使用任何人物参考图。
  - 送入视频模型的顺序（重要的在前，承接时给尾帧留 1 张）：每个角色的正脸 + 服装 → 站位板 → 空镜（含反打）→ 道具。上限按模型取：Seedance 9 张，MAGI-2 与万相 3.0 10 张，万相 2.7 参考图 + 参考视频合计 5 个。超出上限时依次舍弃道具、第 3/4 个角色的服装、反打空镜、场景主空镜（站位板里已有实景）、前两个角色的服装。提示词写成「林夏的面部特征参考@图片1（大头照），服装参考@图片2（人台服装图）；@图片5 为本段分镜站位图，只作分镜指导，不要把整张宫格当作单个画面生成；各格按顺序对应镜头1–3……画面中不出现白模人偶」。
  - **换模型时方法不变**：Seedance、MAGI-2、万相都走同一套分层参考与站位板。万相官方支持多宫格故事板、白模参考与主体参考，写法上用「图N」指代素材，平台在发送时把 `@图片N` 转成 `图N`、`{台词}` 转成 `：“台词”`、`<音效>` 转成 `音效：…`（脚本编辑器里可展开查看实际发送的写法）。MAGI-2 的官方文档没有给出素材指代写法，沿用 `@图片N`。
- **站位与连戏**：分镜导演 Agent 为每个镜头写出站位调度（画面左/中/右 × 前/中/后景、朝向、移动路线、与道具的接触），遵守轴线规则并标记反打；每个片段带「开场状态」（位置、手持道具、服装/妆容状态），承接上一片段的结束状态。
- **抉择与结局画格**是带真实人物形象的效果图（正脸 + 侧脸 + 服装 + 空镜做参考），用于检查点 2 与试玩展示。站位板直接由分镜生成，只有抉择/结局节点才调用画格 LLM。
- **项目同步**：项目带修订号。浏览器保存时若服务端已更新（流水线、生图写入），返回 409 与最新版本，浏览器把尚未保存的本地修改重放到最新版本上再保存，两边的修改都不会丢。

### 视频队列与失败自动修复

- **依赖**：只有被分镜标记为「同一连续镜头」的片段才承接上一片段尾帧（参考承接），它们会等上一片段生成并选定后再提交；其余片段用自己的分层参考与站位板独立生成，并行提交（同时最多 4 个）。上一片段无法自动完成时，自动改为独立生成，不会卡住整个队列。
- **错误分类**（`shared/errors.ts`，依据方舟官方错误码文档）：
  - 账号 / 额度 / 模型未开通：停止队列并给出处理建议（自动重试没有意义）。
  - 限流 / 服务繁忙 / 网络：退避后原样重试。
  - 内容类（输入/输出审核、版权、真人、任务类型冲突、参数不合法）：交给诊断 Agent。
- **诊断 Agent**：结合错误码、提示词、素材、承接方式和此前的修复记录判断原因，从「重写脚本 / 重画关键帧 / 取消承接 / 精简素材 / 缩短时长 / 人工处理」中选择动作执行后重新提交；没有 LLM 时使用规则方案。例如 `OutputVideoSensitiveContentDetected.PolicyViolation`（输出疑似涉及版权）会取消对上一片段尾帧的继承、按「更具原创辨识度的面孔」重画关键帧，并去掉可能联想到知名作品的措辞。
- 每个片段默认最多自动修复 3 次，仍失败时标记为「需要处理」，不阻塞其他片段；所有诊断与修复记录都保存在片段上。

## 提示词导演 Agent

```
分镜片段 + 素材 ──→ 提示词导演 Agent ──→ 标准化视频创作脚本（JSON）──→ 确定性渲染器 ──→ 最终提示词 ──→ 规范 Lint ──→ 视频模型
```

**提示词导演 Agent**（`server/src/harness/`）的工作流程，与官方 sd2-pe 技能一致：
1. **任务分类**：由平台根据素材与承接方式确定，分为 文生 / 全模态参考 / 首帧 / 首尾帧 / 编辑 / 延长。编辑和延长任务禁止写「参考@视频N」。
2. **复杂度判定**：路径 A 为简单视频，一段式；路径 B 为复杂影视化场景，用三段论（总体设定+主体定义 / 镜头分镜 / 风格+约束包）。
3. **素材映射**：素材按同类顺序编号为 `@图片N/@视频N/@音频N`，并生成主体定义，例如「林夏的面部特征参考@图片1（大头照），服装参考@图片2（人台服装图）」；站位板写成用途声明，每个镜头的站位与对应格一致，镜头1 从片段的开场状态开始。
4. **八大要素审查**：缺失项按默认策略自动补全，并在优化报告中披露；只在遇到关键歧义时才提问。
5. **分镜四要素重写**：运镜 → 动作表情 → 位置空间 → 音频。动作写成低缓连续的小动作，情绪用身体细节外化，并使用特殊符号 `（音乐）<音效>{台词}【字幕】`。
6. **约束包**：画质包、稳定包、字幕兜底、水印/Logo 兜底、双胞胎兜底（多人时启用）、风格锚定，均由渲染器统一拼装。
7. **规范 Lint**（`shared/compiler.ts`）检查以下内容：
   - 镜头写法：绝对秒数、一镜多运镜、运镜缺失
   - 素材引用：断句歧义、Asset ID、素材引用越界或未引用、任务类型误判
   - 约束与风格：兜底包缺失、风格锚定
   - 内容规范：抽象情绪、高爆发动作、台词语言混用、人物超过 4 人
   - 参数：素材数量和组合超限、时长/分辨率越界、提示词长度

LLM 输出采用结构化 JSON（OpenAI 兼容渠道用 `response_format`，Claude 用 `output_config.format`，详见下一节）。输出先经过 Zod 校验，失败时自动带上错误信息修复一次。没有配置 LLM 时，降级到规则引擎，提供结构化拼装、事件拆镜、情绪外化和约束包。

**片段首帧与承接**（解决多片段画面连续性与角色一致性）：
- 独立生成（默认）：正脸、服装、站位板、空镜、道具按全模态参考提交。「渲染首帧」方式下，片段关键帧作为首帧参考；只有关键帧一张图时按图生视频（首帧）提交。
- 参考承接：上一片段的尾帧作为 `@图片1` 首帧参考，可以和分层参考、站位板共存。始终按全模态参考提交，即使只有尾帧一张图也不会退化成严格首帧。
- 首帧承接（严格）：上一片段的尾帧作为 `first_frame`，以图生视频方式生成（官方规定首帧/首尾帧与全模态参考互斥，此时角色参考图不会传入）。

Seedance 直接返回尾帧（`return_last_frame`）；MAGI-2 与万相的尾帧由 ffmpeg 抽取。

## 创作 Agent 的 LLM 渠道

`shared/llm.ts` 是渠道与模型目录，每个预置模型的参数都按对应渠道的官方文档配置（核对来源见 [`docs/research.md` §4](docs/research.md)）。`server/src/llm/` 按协议分发：OpenAI 兼容 Chat Completions 走自带的 HTTP 客户端，Claude 一律走官方 SDK（`@anthropic-ai/sdk`、`@anthropic-ai/bedrock-sdk`）。

| 渠道 | 协议与默认 Endpoint | 鉴权 | 预置模型 |
|---|---|---|---|
| 火山方舟 | Chat API `https://ark.cn-beijing.volces.com/api/v3` | ARK API Key（与视频共用） | Doubao Seed 2.1 Pro / Lite；DeepSeek V4.1 Flash、V4.1 Flash Economy、V4 Pro、V4 Flash；Kimi K3.1 Pro |
| DeepSeek 开放平台 | `https://api.deepseek.com` | Bearer | `deepseek-flash`（V4.1 Flash）、`deepseek-v4-pro` |
| Kimi 开放平台 | `https://api.moonshot.cn/v1` | Bearer | `kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`kimi-k3`；`kimi-k2.6`、`kimi-k2.7-code`（2026-12 下线） |
| Anthropic | `https://api.anthropic.com` | API Key（官方 SDK） | Claude Opus 5.5、Sonnet 5.5、Haiku 5.5 |
| Bedrock · Mantle | GPT：`https://bedrock-mantle.{region}.api.aws/openai/v1`；Claude：`…/anthropic` | Bedrock API Key（Bearer）或 SigV4（`bedrock-mantle`） | GPT-6.1 Sol、GPT-6 Sol、GPT-6 Astra、GPT-6 Luna、Claude Opus 5.5、Claude Sonnet 5 |
| Bedrock · Runtime | GPT：`https://bedrock-runtime.{region}.amazonaws.com/openai/v1`；Claude：InvokeModel | Bedrock API Key（Bearer）或 SigV4（`bedrock`） | GPT-6.2 Sol、GPT-6.2 Astra、GPT-6.1 Terra、GPT-6.1 Sol、Claude Opus 5.5、Sonnet 5.5、Haiku 5.5 |
| 格子 API | OpenAI 兼容 `https://api.geziapi.com/v1`；Claude 原生 `https://api.geziapi.com` | Bearer `sk-…` | GPT-5.5、GPT-5.4、Claude Opus 4.6、Claude Sonnet 4.6、DeepSeek V3.2（以模型广场为准，可在线拉取） |

按渠道规范处理的参数：
- **结构化输出**：方舟、Kimi、Bedrock GPT、格子 GPT 用 `response_format: json_schema`（`strict: true`）；DeepSeek 官方和 Kimi K2.x 只支持 `json_object`，平台会把 JSON Schema 写进系统提示词（DeepSeek 要求提示词含 json 字样）；Claude 用 `output_config.format`。
- **推理强度**：方舟 Doubao 用 `reasoning_effort`（minimal 关闭思考）；DeepSeek、Kimi K3（及方舟上的 DeepSeek / Kimi）只有 low/high/max 三档有效；Bedrock GPT-6 系列为 none–max；Claude 用 `output_config.effort`。Kimi K3.1 Pro 不传 `thinking`，`temperature` 等固定参数一律不传。
- **输出长度**：Kimi 与 Bedrock GPT 用 `max_completion_tokens`；思维链计入输出长度的模型（方舟 DeepSeek V4.1 Flash、DeepSeek 官方、Kimi、Bedrock GPT）默认预算 65536。
- **流式**：Bedrock 上 GPT-6 Sol / Luna / Astra、GPT-6.2 Astra、GPT-6.1 Terra 的 JSON Schema 只支持非流式，平台对这些模型改用非流式请求（HTTP 超时放宽到 20 分钟）。
- **模型 ID**：Bedrock Runtime 上 GPT 与 Claude 都要用跨区域推理配置文件 ID（`global.` / `us.`），Mantle 上用 `openai.` / `anthropic.` 前缀的模型 ID。
- **服务端 fallbacks**：只有 Anthropic 官方 API 的 Opus 5.5 启用；Bedrock 与第三方网关不支持，不发送。
- **降级**：渠道以 400 拒绝某个参数时，自动按"JSON Schema → JSON 模式（去掉推理强度）→ 提示词约束"逐级重试，适配自定义模型和聚合网关。

## 视频模型接入

| 模型 | 接口 | 说明 |
|---|---|---|
| Seedance 2.0 Fast / Mini | `POST/GET {ARK_BASE_URL}/contents/generations/tasks` | 本地图片/音频以 Base64 传入，视频需公网 URL；返回尾帧；URL 24h 有效，成功后自动转存到 `data/gen/` |
| MAGI-2 | `POST/GET https://api.sand.ai/v2/generations`；首尾帧走官方 Ark 兼容接口 | 本地素材先 `POST /v1/assets` 上传（int64 ID 按字符串处理，按 sha256 缓存）；1080p、4–30s；URL 60 分钟有效，自动转存 |

| 万相 3.0 / 3.0 Prime | `POST {DASHSCOPE_BASE_URL}/services/aigc/video-generation/video-synthesis`（`X-DashScope-Async: enable`），`GET {DASHSCOPE_BASE_URL}/tasks/{task_id}` | All-in-One：按 `input.media[].type` 自动路由文生、首帧/首尾帧、全模态参考、编辑、延长；480P/720P/1080P、2–30s（支持智能时长）；参考图 10 / 视频 5 / 音频 5；图片以 Base64 传入，本地视频/音频上传到百炼临时存储（`oss://`，48 小时有效，请求带 `X-DashScope-OssResourceResolve: enable`）；默认关闭 `prompt_extend`；URL 24h 有效，自动转存 |
| 万相 2.7 | 同上 | Model ID 填前缀，按任务选 `wan2.7-t2v` / `-i2v`（首帧、首尾帧、视频续写 `first_clip`）/ `-r2v`（参考图 + 参考视频合计 ≤5）/ `-videoedit`（待编辑视频 + 参考图 ≤4）；720P/1080P、2–15s；不支持参考音频 |

MAGI-2 没有公开的提示词指南，沿用同一套工程化脚本结构与分层参考，仅按 MAGI-2 的参数（时长、分辨率、素材上限）做适配。万相按《万相 3.0 Prompt 指南》追加适配规则：故事板只作分镜指导的声明、逐格描述、台词与音效写法。

万相 2.6 及更早的模型没有接入：2.6 参考生视频走旧版协议，参考素材只能是单个角色（用 `character1` 指代），不能传场景空镜和站位板，和分层参考不兼容；2.5 及更早的模型没有参考生视频。

## 生图模型接入

| 模型 | 接口 | 说明 |
|---|---|---|
| Seedream 5.5 / 5.0 pro / 5.0 flash / 4.0 | `POST {ARK_BASE_URL}/images/generations` | 与 Seedance 共用方舟 Key；`size` 用宽x高（16:9 为 `2048x1152`，满足各型号像素范围）；`watermark=false`；`response_format=b64_json`；5.x 带 `output_format=jpeg`，4.0 带 `sequential_image_generation=disabled`（5.x 不支持该参数）；参考图 5.x 最多 10 张、4.0 最多 14 张，单张传字符串、多张传数组 |

分层参考图：角色先生成正脸大头照（只有头部、纯色背景、原创面孔）、人台服装图（不出现人脸），再以正脸为参考生成侧脸；场景先生成主视角空镜，再以它为参考生成反打空镜与俯视平面图；道具图为单物体。站位板按镜头数排成宫格（1–2 格横排，3–4 格为 2×2），每格保持作品画幅，总像素约 236 万。旧项目里已有的全身照在没有服装图时继续作为妆造参考。限流（429）与服务繁忙时自动退避重试，进程内最多 3 张并发。

## 目录结构

```
shared/            前后端共用：类型、视频/生图模型能力表、LLM 渠道与模型目录（llm.ts）、脚本编译器与 Lint、片段编译（segment.ts）、
                   流水线定义（pipeline.ts）、错误分类（errors.ts）、生图提示词（imagePrompts.ts）、阶段结果合并（apply.ts）、剧情树工具、素材解析
server/src/
  harness/         创作 Agent：knowledge.ts（规则知识库）、schemas.ts、stages.ts（策划/剧本/分镜/脚本）、visual.ts（元素设计/关键帧规划）、diagnose.ts（失败诊断）
  pipeline/        服务端流水线：runner.ts（阶段编排、检查点、断点恢复）、queue.ts（视频依赖队列与自动修复）、images.ts（参考图与关键帧生图）
  image/           Seedream 生图适配器（含模拟模式占位图）
  llm/             LLM 适配层：target.ts（解析渠道/模型/Endpoint）、openai.ts（OpenAI 兼容）、anthropic.ts（Claude 官方 SDK）、http.ts（SigV4）
  video/           视频模型适配器（Seedance / MAGI-2 / 万相 / Mock）、任务轮询与转存
  routes.ts        REST + NDJSON 流式接口
  demo.ts          示例项目
server/test/       单元测试 + 假服务集成测试（校验请求体与官方接口一致）
web/src/           React + Vite + Tailwind + React Flow 前端
docs/              调研报告（docs/reference/ 为本地下载的官方文档，不入库）
scripts/           fetch-docs.mjs：下载官方文档原文
data/              运行数据（SQLite、上传素材、生成视频；已 gitignore）
```

## 测试

```bash
npm test          # 编译器/Lint/剧情树单元测试 + Seedance/MAGI-2/万相 假服务集成测试 + 7 个 LLM 渠道的请求参数测试
                  # + 流水线端到端测试（假 LLM / Seedream / Seedance：检查点暂停与确认、关键帧、依赖排队、版权审核失败的诊断与修复）
npm run typecheck
```

## 当前范围与后续

- 暂未包含用户注册与登录（按需求先搭建核心功能）；项目数据保存在本地 SQLite。
- 生图与视频的真实调用只用假服务验证过请求格式；首次使用请在「设置」中分别测试。
- 暂未实现「接缝过渡视频」（用首尾帧模式在两段正片之间补一段过渡）。
- 分层参考与站位板的实际效果（Seedream 能否稳定画出无脸人台与白模宫格、各视频模型是否会把白模人偶画进视频）还没有用真实接口验证；效果不好时可在项目设置切回「渲染首帧」。
- 参考图（Seedream）仍需火山方舟 Key；只配置百炼 Key 时可以生成视频，但不会自动生成分层参考图。
- 暂不支持同一角色的多套服装（换装戏需要手动上传第二张服装图并在片段素材中替换）。
- 可扩展方向：
  - 节点内 QTE 和限时互动
  - 剪辑轨道和字幕
  - 导出可独立分发的播放器包
  - 多用户与权限

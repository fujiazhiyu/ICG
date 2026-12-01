# 调研报告：互动影游创作平台与视频模型接口

> 调研时间：2026-11-28。执行 `npm run fetch-docs` 可把官方文档原文下载到本地 `docs/reference/`（版权归原作者，不随仓库分发）。

## 1. 前沿创作平台的 Harness 拆解

### 1.1 腾讯光子 · 造化工坊（互动影游）
来源：[官方创作指南](https://zaohua.qq.com/academy/guide/ivideo)、[新浪实测文章](https://k.sina.com.cn/article_2603380640_9b2c6fa000101cayi.html)

**创作管线（官方"15 分钟"路径）**：说个创意 → 挑画幅及风格 → 生成剧本和剧情树 → 生成复用资产 → 一键出分镜和视频 → 试玩发布。

| 阶段 | AI 产出 | 创作者 |
|---|---|---|
| 创意 / 上传剧本 | 意图理解，确认时长、节点数、分支数 | 描述创意 |
| 画幅与风格 | 风格选择卡（2D / 3D / 真人，30+ 细分） | 选择，全片统一 |
| 策划案 | 3 份策划案（互动选择权、创作规模、故事呈现重点） | 挑选、改标题/简介/主题 |
| 互动叙事大纲 | 主线节点、互动节点、结局方向 | 确认 |
| 剧本 + 剧情树 | 场号 + 场景描述 + 台词；剧情树 | 直接改 |
| 元素库 | 从剧本提取角色/场景/道具（名称、描述、定稿图） | 编辑、定稿 |
| 分镜脚本 → 分镜示意图 → 视频 | 每节点镜头描述（可 @ 引用资产） | 润色、重生成 |
| 剪辑与互动 | QTE、变量调整、条件分支、密码登录、自定义互动 | 配置参数与路由 |
| 试玩 → 发布 | — | 检查分支与衔接 |

**数据模型要点**：节点（场景、角色、画面描述、选项）；选项（文案、跳转、解锁条件、变量变化）；变量只有「数值」与「标记」两类；条件不满足时「锁定（可见不可点）」或「隐藏」；剧情树禁止死循环；结局节点汇总所有路径的数值区间做平衡检查；资产 = 主图 + 多张定稿图，`@资产` 自动注入描述，是保持角色一致的核心手段。

### 1.2 LiblibAI · LibTV
来源：[十字路口实测](https://m.aitntnews.com/newDetail.html?newId=23267)、[腾讯云开发者文章](https://cloud.tencent.com/developer/article/2649453)、[libtv-skills](https://github.com/libtv-labs/libtv-skills)

- 无限画布 + 节点工作流（文本 / 图片 / 视频 / 音频 / 脚本节点），节点间连线引用上游产物。
- "Agent 出初稿，人在画布上精修"；同时为人类与 Agent 设计，后端 Agent 负责剧本 → 角色设定（正/侧面）→ 分镜脚本 → 逐帧分镜图 → 生视频 → 剪辑。
- 对外通过 OpenAPI 会话接口 + Skill 暴露能力；模型不自研，按节点选择 Seedance / Kling / Wan 等。

### 1.3 剪映 ICG Studio / 游点灵 / filmgame
来源：[站长之家](https://www.chinaz.com/2026/1008/1780696.shtml)、[21 经济网](https://www.21jingji.com/article/20261126/herald/5a841a1cd1f1419942dfe048cb7a3254.html)、[游点灵](https://watcha.cn/products/craft-qq)、[filmgame](https://github.com/mmlong818/filmgame)

- 剪映 ICG Studio：创作者定主线与关键抉择点，与 Agent 对话在任意节点生成支线剧情与分镜；全局资产管理。
- 游点灵（CraftBuddy）：通用 AI 游戏创作平台，对话式生成可玩内容（非专门的互动影游工具）。
- filmgame（开源）：世界锚点 → 规模规划（精简/标准/史诗）→ 章/幕/节点结构 → 场景工坊 → 全局校验（死路、断链变量、不可达结局）+ 预览。
- 行业痛点：多分支下的场景与镜头一致性、长篇改编的拆解能力、多端分发规格。

### 1.4 对本平台的设计启发
1. **分阶段 Agent + 每步可人工接管**（造化工坊、LibTV）→ 本平台的 策划 / 剧情树 / 分镜 / 脚本 四个 Agent，均可单独重跑并附加修改要求。
2. **元素库是一致性的核心**（造化工坊资产、LibTV 角色设定图）→ 角色「2–3 个稳定特征 + 大头照 + 全身照 + 音色」，并按官方素材策略自动配置到片段。
3. **数值 + 标记两类变量、锁定/隐藏两种条件表现、禁止死循环**（造化工坊）→ 直接采用。
4. **全局校验**（filmgame）→ 死路、不可达、未接线、变量断链、循环检测。
5. **片段 = 一次视频生成，片段间尾帧承接**（Seedance `return_last_frame`）→ 解决多片段画面连续性。

## 2. Seedance 2.0 系列（火山方舟）

来源：[提示词指南](https://docs.volcengine.com/docs/ark/seedance-2-0-prompt-guide?lang=zh)、[Seedance 2.0 教程](https://docs.volcengine.com/docs/ark/seedance-2-0?lang=zh)、[创建视频任务 API](https://ark.volcengine.com/region:cn-beijing/docs/create-video-generation-task-api)、官方提示词优化技能 sd2-pe

| | Seedance 2.0 Fast | Seedance 2.0 Mini |
|---|---|---|
| Model ID | `doubao-seedance-2-0-fast-260128` | `doubao-seedance-2-0-mini-260615` |
| 分辨率 | 480p / 720p | 480p / 720p |
| 时长 | 4–15 秒（或 -1 智能） | 4–15 秒（或 -1 智能） |
| 画幅 | 21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16 / adaptive | 同左 |
| 参考上限 | 图 9、视频 3（总 ≤15s）、音频 3（总 ≤15s，不可单独） | 同左 |

- 接口：`POST /api/v3/contents/generations/tasks`，`GET /api/v3/contents/generations/tasks/{id}`；`content[]` 中 `image_url`（role：`first_frame` / `last_frame` / `reference_image`）、`video_url`（`reference_video`）、`audio_url`（`reference_audio`）。首帧/首尾帧与全模态参考**互斥**。
- 图片/音频可用 Base64，**视频只能是公网 URL**；生成视频 URL 有效期 24 小时；`return_last_frame=true` 返回尾帧，可用于"尾帧接首帧"生成连续视频。
- 不支持直接上传含真人人脸的参考素材（可用本账号模型产物、预置虚拟人像、已授权素材）。

**提示词规范（Harness 的核心规则来源）**：进阶公式「精准主体 + 动作细节 + 场景环境 + 光影色调 + 镜头运镜 + 视觉风格 + 画质 + 约束条件」；任务分类（参考 / 编辑 / 延长 / 组合）；路径 A 一段式 / 路径 B 三段论；`镜头1/镜头2` 而非绝对秒数；一镜一运镜；动作低缓连续、肢体细化、情绪外化；`@图片N` 引用与主体定义、断句防歧义；特殊符号 `（音乐）<音效>{台词}【字幕】`；画质包 / 稳定包 / 字幕兜底 / 水印 Logo 兜底 / 双胞胎兜底 / 风格锚定；中文 ≤500 字。

## 3. MAGI-2（Sand AI）

来源：[Sand AI 开放平台文档](https://platform.sand.ai/docs/get-started)（create-generation / get-generation / upload-asset / ark-generations / limits / model-pricing）

- 原生接口：`POST https://api.sand.ai/v2/generations`（`model`、`parts[]`、`duration`、`aspectRatio`、`resolution=1080p`、`generateAudio`、`enhancePrompt`、`seed`），`GET /v2/generations/{id}`（`queued/processing/succeeded/failed/canceled`，`output.videoUrl` 60 分钟有效）。
- 本地素材：`POST /v1/assets`（multipart）→ int64 资产 ID（需按字符串处理避免精度丢失），以 `assetId` 或 `asset://<id>` 引用。
- 首/尾帧：官方 **Ark 兼容接口** `POST /compatible/ark/api/v3/contents/generations/tasks`（原生接口不支持 role）。不得传 `watermark`、`return_last_frame` 等字段。
- 规格：1080p，4–30 秒，图 10 / 视频 5（总 ≤30s）/ 音频 5（总 ≤30s）；限流 20 次/分钟创建、5 个并发；价格 0.08 USD/秒。
- 现状：**邀请制 Beta**，暂不支持自助充值。
- 素材指代：create-generation 文档只说明 `reference_image` 最多 10 张，**没有给出提示词里指向某一张参考图的写法**，也没有提示词指南。平台沿用与 Seedance、万相一致的分层参考与 `@图片N` 编号（parts 数组里同类素材按顺序排列）。

## 4. 创作 Agent 的 LLM 渠道（2026-11-28 核对）

平台的预置参数全部来自以下官方文档；`server/test/llm.test.ts` 用本地假服务逐条校验请求的 URL、鉴权头与请求体。

### 4.1 火山方舟（DeepSeek / Kimi / Doubao）
来源：[模型列表](https://ark.volcengine.com/region:cn-beijing/docs/model-list)、[Chat API](https://ark.volcengine.com/region:cn-beijing/docs/chat-api)、[深度思考](https://ark.volcengine.com/region:cn-beijing/docs/deep-thinking)、[结构化输出](https://ark.volcengine.com/region:cn-beijing/docs/structured-output-beta)

- DeepSeek 系列 Model ID：`deepseek-v4-1-flash-261017`、`deepseek-v4-1-flash-260910`、`deepseek-v4-1-flash-economy-261017`、`deepseek-v4-pro-ga-260813`、`deepseek-v4-flash-ga-260731`；Kimi：`kimi-k3-1-pro-261024`。均支持深度思考、工具调用、结构化输出。
- `reasoning_effort` 映射：DeepSeek V4.1 Flash 系列 none 关闭思考、minimal→low、medium/xhigh→high；DeepSeek V4 Pro/Flash GA none/minimal 关闭、medium→low；Kimi K3.1 Pro 始终思考、**不使用 `thinking` 参数**、low/medium→low。
- `max_tokens`：DeepSeek V4.1 Flash 系列同时限制回答与思维链（默认 128K）；其他模型只限制回答长度。
- Kimi K3.1 Pro 的 `temperature` 固定 1.0、`presence_penalty` 固定 0，传其他值会报错；doubao-seed-2.0 及后续、deepseek-v4.1-flash 不支持 `presence_penalty`。

### 4.2 DeepSeek 开放平台
来源：[首次调用 API](https://api-docs.deepseek.com/zh-cn/)、[模型 & 价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing)、[JSON Output](https://api-docs.deepseek.com/zh-cn/guides/json_mode)、[思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode)、[Chat Completion](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion)

- Base URL `https://api.deepseek.com`（Anthropic 格式为 `/anthropic`）；模型 `deepseek-flash`（V4.1 Flash 1017）、`deepseek-v4-pro`（V4 Pro 0813）。旧名 `deepseek-chat` / `deepseek-reasoner` 已于 2026-07-24 停用。
- JSON Output 只支持 `response_format: {type: "json_object"}`，提示词必须含 json 字样并给出格式样例；非 JSON 内容会被替换为空格。
- 思考模式默认开启；`reasoning_effort` 可选 none/low/high/max（minimal→low，medium/xhigh→high）；`max_tokens` 1–393216，思考模式默认 64K。思考模式下 temperature 等采样参数不生效。

### 4.3 Kimi 开放平台
来源：[Chat Completions](https://platform.kimi.com/docs/api/chat)、[模型列表](https://platform.kimi.com/docs/models)、[模型参数参考](https://platform.kimi.com/docs/api/models-overview)、[JSON Mode](https://platform.kimi.com/docs/guide/use-json-mode-feature-of-kimi-api)

- Base URL `https://api.moonshot.cn/v1`；可用模型 `kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`kimi-k3`；`kimi-k2.6`、`kimi-k2.7-code(-highspeed)` 仅老用户可用，2026 年 12 月底下线；moonshot-v1 与 K2 早期模型均已下线。
- `max_tokens` 已弃用，使用 `max_completion_tokens`（K3 系列默认 131072，最大 1048576）。
- K3 系列始终思考，用顶层 `reasoning_effort`（low/high/max，默认 max），不支持 `thinking`；K2.6 / K2.7 Code 不支持 `reasoning_effort`。`temperature`、`top_p`、`n`、penalty 均为固定值，传其他值会报错。
- `response_format` 支持 `json_object` 与 `json_schema`（Structured Output）。

### 4.4 Amazon Bedrock（Mantle 与 Runtime）
来源：[Inference endpoints](https://docs.aws.amazon.com/bedrock/latest/userguide/endpoints.html)、[OpenAI APIs（Responses / Chat Completions）](https://docs.aws.amazon.com/bedrock/latest/userguide/bedrock-mantle.html)、各模型卡（[GPT-6.2 Sol](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-6-2-sol.html) 等）、[Claude in Amazon Bedrock](https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock)、[Claude on Bedrock（InvokeModel）](https://platform.claude.com/docs/en/build-with-claude/claude-on-amazon-bedrock-legacy)

| 模型 | Mantle（`https://bedrock-mantle.{region}.api.aws`） | Runtime（`https://bedrock-runtime.{region}.amazonaws.com`） |
|---|---|---|
| GPT-6.2 Sol / 6.2 Astra / 6.1 Sol / 6.1 Terra / 6 Sol / 6 Astra / 6 Luna | `/openai/v1`（不是 `/v1`），模型 ID `openai.gpt-6.2-sol` 等，us-east-1（6 Astra 另含 us-west-2） | `/openai/v1`，必须用跨区域推理配置文件 `global.openai.…` / `us.openai.…`（6.1 Terra 文档要求 `us.`） |
| Claude Opus 5.5 / Sonnet 5.5 / Haiku 5.5 / Sonnet 5 | Messages API `/anthropic/v1/messages`，模型 ID `anthropic.claude-opus-5-5` 等 | InvokeModel `/model/{id}/invoke-with-response-stream`，`global.anthropic.claude-opus-5-5` 等 |

- 支持的 API：GPT-6 系列在 Runtime 上支持 Responses / Chat Completions / Converse / Invoke，在 Mantle 上支持 Responses / Chat Completions；Claude 在 Mantle 上只支持 Messages。
- GPT-6 系列：`reasoning_effort` none/low/medium/high/xhigh/max（默认 medium）；`max_completion_tokens`（最大 128K）；JSON Schema 用 `response_format.json_schema` 且 `strict: true`、所有字段 required、`additionalProperties: false`。GPT-6.1 Sol、GPT-6.2 Sol 的 JSON Schema 支持流式；GPT-6 Sol / Luna 以及 Runtime 上的 GPT-6 Astra、GPT-6.2 Astra、GPT-6.1 Terra 只写明支持非流式。
- 鉴权：Bedrock API Key 以 `Authorization: Bearer` 发送（OpenAI SDK 必须用这种方式），或用 AWS 凭证做 SigV4 签名（Mantle 服务名 `bedrock-mantle`，Runtime 服务名 `bedrock`）。短期 API Key 只在生成它的区域有效。
- Claude：两个端点都支持 `output_config.format`（结构化输出）与 effort；**不支持服务端 `fallbacks`**。官方 TypeScript SDK 为 `@anthropic-ai/bedrock-sdk` 的 `AnthropicBedrockMantle`（Mantle）与 `AnthropicBedrock`（Runtime，请求体带 `anthropic_version`）。

### 4.5 格子 API
来源：[格子 API 帮助文档](https://static.geziapi.com/docs/help.html)

- 聚合平台，Key 为 `sk-` 开头，`Authorization: Bearer`。OpenAI 兼容接口 Base URL `https://api.geziapi.com/v1`（Chat Completions、Responses）；Claude Code 方式的 Anthropic 原生接口 Base URL 为 `https://api.geziapi.com`（不加 `/v1`，`ANTHROPIC_AUTH_TOKEN`）。
- `GET /v1/models` 返回可用模型（与 OpenAI 格式一致，含 `supported_endpoint_types`）；模型名必须与模型广场一字不差，分组（倍率）在创建 Key 时选择，默认 auto 低价优先。
- 文档示例中的模型名：`claude-opus-4-6`、`claude-sonnet-4-6`、`gpt-5.5`、`gpt-5.4`、`deepseek-v3.2-251201`。文档未说明各模型支持哪些结构化输出参数，平台对它们采用"先严格、被拒（400）再降级"的策略。

## 5. 生图（Seedream）与错误码（2026-12-01 核对）

来源：火山方舟《图片生成 API》`docs.volcengine.com/docs/zh/ark/image-generation-api.md`、《Seedream 4.0-5.0 提示词指南》`seedream-4-0-5-0-prompt-guide.md`、《Seedream 5.5》`seedream-5-5.md`、《模型列表》`model-list.md`、《错误码》`error-codes.md`（`npm run fetch-docs` 下载到 `docs/reference/`）。

### 5.1 图片生成 API
- `POST https://ark.cn-beijing.volces.com/api/v3/images/generations`，API Key 鉴权（与 Seedance 同一个 Key）。
- 模型（模型列表）：`doubao-seedream-5-5-261028`（Seedream 5.5；2026-12-05 起默认 50 IPM）、`doubao-seedream-5-0-pro-260628`、`doubao-seedream-5-0-flash-260915`（500 IPM）、`doubao-seedream-4-0-260415`（500 IPM，支持组图）。
- `image`：string / string[]，URL 或 `data:image/<小写格式>;base64,…`；5.5 / 5.0 最多 10 张参考图，4.0 最多 14 张。
- `size`：方式 1 为分辨率档位（`1K`/`1.5K`/`2K`，在提示词里描述宽高比），方式 2 为 `宽x高`，两者不可混用。方式 2 的总像素范围：5.5 为 [1280x720, 2880x2880]，5.0 为 [1280x720, 2048x2048x1.1025]，4.0 为 [1280x720, 4096x4096]；宽高比 [1/16, 16]。本平台按画幅取 1.5K 档位的映射值（16:9 → `2048x1152`，1:1 → `1536x1536`，3:4 → `1344x1792` 等），同时满足所有型号。
- `output_format`（png/jpeg）只有 5.x 支持；`sequential_image_generation` 只有 4.0 支持（5.x 明确"不支持配置"）；`watermark` 默认 true（右下角"AI 生成"），本平台默认关闭；`response_format` 默认 `url`（24 小时有效），本平台用 `b64_json` 直接落盘。
- 响应：`data[].b64_json | url`、`data[].size`；组图失败项带 `data[].error`；顶层 `error.code / message`。

### 5.2 提示词要点（官方指南）
- 自然语言写清"主体 + 行为 + 环境"，再补风格、色彩、光影、构图；写明图片用途（如"角色设定图""电影分镜画格"）。
- 参考图生图：先指明要保留的参考对象（"参考图1中的人物形象"），再描述要生成的画面；多图时逐一说明"图N"的作用。
- 中文提示词不超过 300 字。

### 5.3 错误码（用于视频失败诊断）
- 审核类（400）：`InputText/InputImage/InputVideo/InputAudioSensitiveContentDetected`（输入敏感）、`*.PolicyViolation`（可能涉及版权）、`Input(Image|Video)SensitiveContentDetected.PrivacyInformation`（含真人）、`Output(Video|Audio|Image)SensitiveContentDetected`（生成结果敏感）、`OutputVideoSensitiveContentDetected.PolicyViolation`（生成的视频可能涉及版权）。
- 参数类（400）：`InvalidParameter.TaskTypeMismatch`（模型按提示词与素材判定的任务类型与请求不一致）、`InvalidParameter.TaskTypeConstraint`、`InvalidParameter`、`MissingParameter`。
- 账号类：`AuthenticationError`（401）、`AccountOverdueError` / `OperationDenied.ServiceOverdue`（欠费）、`ModelNotOpen` / `InvalidEndpointOrModel.NotFound`（未开通 / 不存在）、`SetLimitExceeded`（安心体验模式用量上限）。
- 限流类（429）：`RateLimitExceeded.*`、`ModelAccount(Rpm|Tpm|Ipm)RateLimitExceeded`、`ServerOverloaded`、`RequestBurstTooFast`、`QuotaExceeded`（排队任务数超限时）等。
- 平台据此把失败分为"需要人工（账号/额度/开通）""可原样重试（限流/繁忙/网络）""需要修改输入（审核/版权/参数）"三类，分别停止队列、退避重试、交给诊断 Agent 修复（`shared/errors.ts`）。


## 6. 分层参考与站位板（2026-12-01 核对）

来源：《Seedance 2.0 系列提示词指南》（`seedance-2-0-prompt-guide`）的「人脸参考不准确」「双胞胎问题」「视频延长画质劣化」「图片参考」各节，以及官方 sd2-pe 优化技能；另参考短剧制作中的"绿幕式"分层参考经验。

- **人脸参考要独立**：指南把"参考图混用"（人脸与全身/姿态/服装/细节图合并在一张图里）和"人脸占比过小"列为人脸不准、中途换脸、撞脸明星被审核拦截的根因；解决方案是单独一张只含头部的大头照，并在提示词中写"面部特征参考图片1（大头照），妆造参考图片2"，越需要精准参考的素材越靠前。
- **不用多视图**：人物三视图 / 多视图易被识别成多个主体，引起 ID 漂移与双胞胎；sd2-pe 技能会主动建议把多视图拆成大头照 + 全身照，也建议把九宫格拆成单图。
- **服装可以单独参考**：多元素参考示例"图片1里的女孩身着图片2中的服装"——人物与服装分别给图，各自绑定。
- **分镜图可以做构图参考**：指南有"多宫格分镜图参考"（各分镜构图按顺序出现）与"分镜图参考"（参考图片3中的分镜构图…切换至图片4的画面和构图）两类示例。
- **白模**：指南在"视频延长画质劣化"中建议先把视频转成"纯白 3D 模型、无色彩无纹理"的白模视频再续写——模型能从白模里读出结构与运动，而不继承外观。
- **限制**：图片参考最多 9 张；首帧/首尾帧与全模态参考互斥（站位板只能作参考图，不能作首帧）；不支持直接上传含真人人脸的参考素材。

平台据此的实现见 README「分层参考」一节：正脸 / 人台服装 / 侧脸（只用于生图）/ 主视角与反打空镜 / 平面图（只用于生图）/ 道具，以及每个片段一张白模站位分镜板。

## 7. 万相（阿里云百炼，2026-12-01 核对）

来源：[万相 3.0 API 参考](https://help.aliyun.com/zh/model-studio/wan3-video-generation-api-reference)、[万相 3.0 调用指南](https://help.aliyun.com/zh/model-studio/wan3-video-generation-guide)、[万相 3.0 Prompt 指南](https://help.aliyun.com/zh/model-studio/wan3-video-generation-prompt-guide)、[万相 2.7 文生视频](https://help.aliyun.com/zh/model-studio/text-to-video-api-reference) / [图生视频](https://help.aliyun.com/zh/model-studio/image-to-video-general-api-reference) / [参考生视频](https://help.aliyun.com/zh/model-studio/wan-video-to-video-api-reference) / [视频编辑](https://help.aliyun.com/zh/model-studio/wan-video-editing-api-reference) API 参考、[上传临时文件](https://help.aliyun.com/zh/model-studio/get-temporary-file-url)、[模型价格](https://help.aliyun.com/zh/model-studio/model-pricing)、[错误码](https://help.aliyun.com/zh/model-studio/error-code)（在帮助中心页面地址后加 `.md` 可取得 Markdown 原文，`npm run fetch-docs` 会下载到 `docs/reference/`）。

### 7.1 接口
- 创建：`POST https://{WorkspaceId}.{地域}.maas.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis`，必须带 `X-DashScope-Async: enable`；返回 `output.task_id`（24 小时内可查）。2.x 文档说明旧域名 `https://dashscope.aliyuncs.com`（新加坡 `dashscope-intl`）仍可用；万相 3.0 文档只列出业务空间专属域名（北京、新加坡、东京、法兰克福、弗吉尼亚、香港）。
- 查询：`GET {base}/tasks/{task_id}`，`task_status` 为 PENDING / RUNNING / SUCCEEDED / FAILED / CANCELED / UNKNOWN；成功返回 `output.video_url`（24 小时有效）与 `usage.output_video_duration`；失败带 `output.code / message`。官方建议约 15 秒轮询一次。
- 本地文件：图片可用 `data:{mime};base64,…`；视频/音频需公网 URL 或临时 URL。临时 URL：`GET {旧域名}/api/v1/uploads?action=getPolicy&model=<模型>` 取上传凭证，表单直传 OSS（`OSSAccessKeyId / Signature / policy / x-oss-object-acl / x-oss-forbid-overwrite / key / success_action_status / file`），得到 `oss://{upload_dir}/{文件名}`，48 小时有效且与模型绑定；调用模型时必须带 `X-DashScope-OssResourceResolve: enable`。只有北京与新加坡提供。

### 7.2 万相 3.0 / 3.0 Prime（`wan3.0-video` / `wan3.0-video-prime`）
- All-in-One：只传 prompt 为文生；`media[].type` 为 `first_frame` / `last_frame` 为首帧/首尾帧；`reference_image`（≤10）/ `reference_video`（≤5，总 ≤15 秒）/ `reference_audio`（≤5，总 ≤15 秒）为全模态参考；`reference_video` + 提示词里的"编辑 / 延长"意图为编辑与延长；另有 `file` / `link`（文档、网页）。首帧/首尾帧与参考类素材**互斥**（错误信息："The two modes are mutually exclusive"）。
- 参数：`resolution` 480P / 720P / 1080P（默认 1080P）；`ratio` adaptive（默认）/ 21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16；`duration` 2–30 或 -1（智能时长），有视频输入时输入 + 输出 ≤30 秒；`audio`（默认 true）；`seed`；`prompt_extend`（默认 true）；`watermark`（默认 false）。prompt ≤20000 字符。
- Prime：能力对齐标准版；资源紧张时个别任务降级为标准版推理并按标准版计费（`usage.served_model`）。
- 价格（北京，2026-12-01）：标准版 480P 0.3 / 720P 0.6 / 1080P 1.2 元/秒（标注限时 7 折）；Prime 0.45 / 0.9 / 1.8 元/秒。

**Prompt 指南中与分层参考直接相关的内容**：
- 任务类型表把「主体参考（人/物/场景/虚拟角色的参考图）」「多宫格分镜 / 故事板参考」「白模参考 / 渲染」「关键帧参考」都列为正式能力。
- 素材按上传顺序编号，图片、视频、音频分别计数，写"图N / 视频N / 音频N"；两个及以上必须写编号；同一素材可按形象、动作、音色等不同用途分开引用。示例写法"图2 作为男性角色唯一形象参考；图3 作为女性角色唯一形象参考"、"主体锁定：小女孩图6、棒棒糖图7"。
- 故事板：开头声明故事板只用于分镜指导（"禁止将故事板作为单张图像生成视频"），按从左上到右下逐格描述景别、运镜与主体位置，宫格没体现的环境/光线由提示词补充；分段数量不必与宫格一一对应。
- 多镜头："镜头序号 + 时间戳 + 分镜内容"，也接受只标序号的写法（"镜头1：远景……"）。台词写成"角色 + 说话动词 + 冒号 + 引号内容"；不要台词时写"无台词"。

### 7.3 万相 2.7（按任务拆成四个模型）
- `wan2.7-t2v`：prompt ≤5000；720P / 1080P；ratio 16:9 / 9:16 / 1:1 / 4:3 / 3:4；2–15 秒；可选 `audio_url`；无 `audio` 开关。
- `wan2.7-i2v`：`first_frame`（+ `last_frame`）或 `first_clip`（视频续写，`duration` 为含原视频的总时长）；可选 `driving_audio`；不传 ratio（按输入画面比例）；2–15 秒。
- `wan2.7-r2v`：`reference_image` + `reference_video` 合计 ≤5，可再加 1 张 `first_frame`；每个主体参考只含一个角色；参考图可以是背景；"当参考图片为多宫格（故事板图像）时，提示词建议按照多分镜的形式描述……建议单次仅输入一张多宫格图"；含参考视频时 2–10 秒，否则 2–15 秒；音色用参考素材上的 `reference_voice`。
- `wan2.7-videoedit`：1 段 `video`（2–10 秒）+ ≤4 张 `reference_image`；`duration` 默认 0（沿用原视频）。
- 价格（北京）：720P 0.6 / 1080P 1 元/秒。

### 7.4 未接入的型号
- 万相 2.6（`wan2.6-r2v` / `-r2v-flash` 等）走旧版协议：参考素材放在 `reference_urls`，用 "character1、character2" 指代，**每个参考只能是单个角色**，不能传场景空镜和站位板，与分层参考不兼容。2.6-r2v-flash 720P 有声 0.3 元/秒、无声 0.15 元/秒，是最便宜的参考生视频型号。
- 万相 2.5 及更早（t2v / i2v / kf2v）没有参考生视频。

### 7.5 错误码（用于失败诊断）
`DataInspectionFailed`（输入或输出疑似敏感内容，按错误信息里的 Input / Output 区分）、`IPInfringementSuspect`（输入涉嫌知识产权侵权）、`InvalidApiKey`、`Arrearage`（欠费）、`AllocationQuota.FreeTierOnly`（免费额度用完即停）、`Throttling.*`（限流）、`ModelNotFound` / `Model.AccessDenied`、`InternalError.*`、`InvalidParameter`、`InvalidFile.*`。

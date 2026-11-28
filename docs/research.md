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

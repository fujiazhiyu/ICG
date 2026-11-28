# 影游工坊 · 互动影游创作平台

一句话创意 → **策划 → 剧情树 → 分镜 → 标准化视频创作脚本 → 视频生成 → 试玩**。
视频模型接入火山方舟 **Seedance 2.0 Fast / Mini** 与 Sand AI **MAGI-2**（均为官方标准接口），创作时可按项目或按片段选择模型。

核心能力是**提示词导演 Agent**：把创作者朴素的视频描述，按《Seedance 2.0 系列提示词指南》和官方 `sd2-pe` 优化技能，改写成结构化的标准化视频创作脚本，再由确定性的渲染器拼装最终提示词，并经过规范 Lint 检查。

> 调研结论与官方接口细节见 [`docs/research.md`](docs/research.md)。规则依据为官方文档：[Seedance 2.0 提示词指南](https://docs.volcengine.com/docs/ark/seedance-2-0-prompt-guide?lang=zh)、[创建视频任务 API](https://ark.volcengine.com/region:cn-beijing/docs/create-video-generation-task-api)、[Sand AI 开放平台](https://platform.sand.ai/docs/get-started)。执行 `npm run fetch-docs` 可把官方文档原文下载到本地 `docs/reference/`（版权归原作者，不随仓库分发）。

## 快速开始

```bash
npm install
cp .env.example .env          # 可选：也可以启动后在「设置」页填写
npm run dev                   # server :8787 + web :5173，打开 http://localhost:5173
```

生产模式：`npm run build && npm start`，访问 http://localhost:8787（服务端会同时托管前端）。

**不配置任何 Key 也能体验完整流程**：首页点击「载入示例《雨夜便利店》」。这时视频为模拟模式，用分镜预演卡片代替视频；提示词改写使用规则引擎。

| 配置 | 用途 |
|---|---|
| `ARK_API_KEY` | Seedance 2.0 Fast / Mini 视频生成；也可作为创作 Agent 的 LLM（Doubao，默认 `doubao-seed-2-1-pro-260915`） |
| `SAND_API_KEY` | MAGI-2 视频生成（目前为邀请制 Beta） |
| `ANTHROPIC_API_KEY` | 可选：用 Claude（默认 `claude-opus-5-5`）作为创作 Agent 的 LLM |
| `PUBLIC_BASE_URL` | 可选：Seedance 的参考视频只接受公网 URL。要用本地上传的视频做参考/编辑/延长时需要配置 |

## 功能一览

- **首页**：一句话创意，加上规模（精简/标准/史诗）、画幅、风格和默认模型，即可一键自动创作；支持示例项目、导入/导出 JSON。
- **工作台**
  - 左栏：策划（策划 Agent、风格锚定词、默认生成参数）、元素库（角色/场景/道具，每项含 2–3 个稳定特征、大头照、全身照、音色）、数值变量（数值 / 标记）、全局校验。
  - 中间：剧情树画布。拖拽连线即可新建选项；条件选项显示为虚线，分🔒锁定和◇隐藏两种；节点上显示片段、脚本、视频的完成度。
  - 右栏：
    - **创作 Agent 面板**：展示管线进度、批量操作（补全分镜/脚本、生成缺失视频）和运行日志。
    - **节点检查器**：剧情与分支（条件、数值变化、编剧 Agent 改写），以及片段的 ①分镜 ②素材 ③视频脚本 ④生成。
- **提示词工坊**：在项目之外单独使用的改写工具，接受任意朴素提示词和多模态素材，输出标准化脚本，可直接生成视频。
- **试玩**：按剧情树逐片段播放，在抉择点做选择；未满足条件的选项会被锁定或隐藏；带变量调试面板，可回退上一步，支持多结局。
- **设置**：配置 LLM 与视频模型 Key、模型 ID 和模拟模式，并可测试连通性。

## 创作 Harness 设计

```
一句话创意
  └─ 策划 Agent ──→ 策划案 + 元素库（角色稳定特征/音色）+ 数值变量
       └─ 编剧 Agent ──→ 剧情树（节点 / 选项 / 条件 / 数值变化 / 结局）→ 自动布局 + 结构校验
            └─ 分镜 Agent ──→ 片段（=一次视频生成）× 镜头（一镜一运镜·动作·位置·台词·音效）
                 └─ 提示词导演 Agent（核心）──→ 标准化视频创作脚本（JSON）
                      └─ 确定性渲染器 ──→ 最终提示词 ──→ 规范 Lint ──→ 视频模型
```

**提示词导演 Agent**（`server/src/harness/`）的工作流程，与官方 sd2-pe 技能一致：
1. **任务分类**：由平台根据素材与承接方式确定，分为 文生 / 全模态参考 / 首帧 / 首尾帧 / 编辑 / 延长。编辑和延长任务禁止写「参考@视频N」。
2. **复杂度判定**：路径 A 为简单视频，一段式；路径 B 为复杂影视化场景，用三段论（总体设定+主体定义 / 镜头分镜 / 风格+约束包）。
3. **素材映射**：素材按同类顺序编号为 `@图片N/@视频N/@音频N`，并生成主体定义，例如「林夏的面部特征参考@图片1（大头照），妆造参考@图片2（全身照）」。
4. **八大要素审查**：缺失项按默认策略自动补全，并在优化报告中披露；只在遇到关键歧义时才提问。
5. **分镜四要素重写**：运镜 → 动作表情 → 位置空间 → 音频。动作写成低缓连续的小动作，情绪用身体细节外化，并使用特殊符号 `（音乐）<音效>{台词}【字幕】`。
6. **约束包**：画质包、稳定包、字幕兜底、水印/Logo 兜底、双胞胎兜底（多人时启用）、风格锚定，均由渲染器统一拼装。
7. **规范 Lint**（`shared/compiler.ts`）检查以下内容：
   - 镜头写法：绝对秒数、一镜多运镜、运镜缺失
   - 素材引用：断句歧义、Asset ID、素材引用越界或未引用、任务类型误判
   - 约束与风格：兜底包缺失、风格锚定
   - 内容规范：抽象情绪、高爆发动作、台词语言混用、人物超过 4 人
   - 参数：素材数量和组合超限、时长/分辨率越界、提示词长度

LLM 输出采用结构化 JSON（方舟 `response_format: json_schema` / Claude `output_config.format`）。输出先经过 Zod 校验，失败时自动带上错误信息修复一次。没有配置 LLM 时，降级到规则引擎，提供结构化拼装、事件拆镜、情绪外化和约束包。

**片段承接**（解决多片段画面连续性）：
- 参考承接：上一片段的尾帧作为 `@图片1` 首帧参考，可以和角色、场景参考共存。
- 首帧承接（严格）：上一片段的尾帧作为 `first_frame`，以图生视频方式生成。

Seedance 直接返回尾帧（`return_last_frame`）；MAGI-2 的尾帧由 ffmpeg 抽取。批量生成时会按依赖关系等待上一片段完成，再提交下一个片段。

## 视频模型接入

| 模型 | 接口 | 说明 |
|---|---|---|
| Seedance 2.0 Fast / Mini | `POST/GET {ARK_BASE_URL}/contents/generations/tasks` | 本地图片/音频以 Base64 传入，视频需公网 URL；返回尾帧；URL 24h 有效，成功后自动转存到 `data/gen/` |
| MAGI-2 | `POST/GET https://api.sand.ai/v2/generations`；首尾帧走官方 Ark 兼容接口 | 本地素材先 `POST /v1/assets` 上传（int64 ID 按字符串处理，按 sha256 缓存）；1080p、4–30s；URL 60 分钟有效，自动转存 |

MAGI-2 没有公开的提示词指南，因此沿用同一套工程化脚本结构，仅按 MAGI-2 的参数（时长、分辨率、素材上限）做适配。

## 目录结构

```
shared/            前后端共用：类型、模型能力表、脚本编译器与 Lint、剧情树工具、素材解析
server/src/
  harness/         创作 Agent：knowledge.ts（规则知识库）、schemas.ts、stages.ts
  llm/             LLM 适配层（方舟 Doubao / Anthropic Claude）
  video/           视频模型适配器（Seedance / MAGI-2 / Mock）、任务轮询与转存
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
npm test          # 编译器/Lint/剧情树单元测试 + Seedance/MAGI-2/方舟 LLM 假服务集成测试
npm run typecheck
```

## 当前范围与后续

- 暂未包含用户注册与登录（按需求先搭建核心功能）；项目数据保存在本地 SQLite。
- 暂未接入生图模型（如 Seedream）。角色参考图需要上传，也可以把生成视频的尾帧存入元素库。
- 可扩展方向：
  - 节点内 QTE 和限时互动
  - 剪辑轨道和字幕
  - 导出可独立分发的播放器包
  - 服务端批量任务队列
  - 多用户与权限

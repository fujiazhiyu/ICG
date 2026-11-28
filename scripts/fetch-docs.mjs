// 下载官方文档原文到 docs/reference/（版权归原作者，仅供本地参考，不随仓库分发）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/reference');
fs.mkdirSync(out, { recursive: true });

const DOCS = {
  'seedance-2.0-prompt-guide.md': 'https://docs.volcengine.com/docs/zh/ark/seedance-2-0-prompt-guide.md',
  'seedance-2.0-tutorial.md': 'https://docs.volcengine.com/docs/zh/ark/seedance-2-0.md',
  'ark-create-video-task-api.md': 'https://docs.volcengine.com/docs/zh/ark/create-video-generation-task-api.md',
  'ark-get-video-task-api.md': 'https://docs.volcengine.com/docs/zh/ark/get-video-generation-task-api.md',
  'seedance-sd2-pe-skill.md': 'https://arkdocs.tos-cn-beijing.volces.com/files/video-generation/SKILL.md',
  // 创作 Agent 的 LLM 渠道
  'ark-model-list.md': 'https://docs.volcengine.com/docs/zh/ark/model-list.md',
  'ark-chat-api.md': 'https://docs.volcengine.com/docs/zh/ark/chat-api.md',
  'ark-deep-thinking.md': 'https://docs.volcengine.com/docs/zh/ark/deep-thinking.md',
  'ark-structured-output.md': 'https://docs.volcengine.com/docs/zh/ark/structured-output-beta.md',
  'kimi-chat-api.md': 'https://platform.kimi.com/docs/api/chat.md',
  'kimi-models.md': 'https://platform.kimi.com/docs/models.md',
  'kimi-models-overview.md': 'https://platform.kimi.com/docs/api/models-overview.md',
  'claude-in-amazon-bedrock.md': 'https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock.md',
  'claude-on-amazon-bedrock-invokemodel.md': 'https://platform.claude.com/docs/en/build-with-claude/claude-on-amazon-bedrock-legacy.md',
  // 以下为 HTML 页面（DeepSeek / AWS / 格子 没有提供 Markdown 源）
  'deepseek-chat-api.html': 'https://api-docs.deepseek.com/zh-cn/api/create-chat-completion',
  'deepseek-thinking-mode.html': 'https://api-docs.deepseek.com/zh-cn/guides/thinking_mode',
  'bedrock-endpoints.html': 'https://docs.aws.amazon.com/bedrock/latest/userguide/endpoints.html',
  'bedrock-openai-apis.html': 'https://docs.aws.amazon.com/bedrock/latest/userguide/bedrock-mantle.html',
  'gezi-help.html': 'https://static.geziapi.com/docs/help.html',
};

for (const [name, url] of Object.entries(DOCS)) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    fs.writeFileSync(path.join(out, name), await res.text());
    console.log(`✓ ${name}`);
  } catch (e) {
    console.log(`✗ ${name}：${e.message}（${url}）`);
  }
}

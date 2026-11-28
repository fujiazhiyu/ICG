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

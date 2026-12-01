import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { DATA_DIR, GEN_DIR, PORT, UPLOAD_DIR, WEB_DIST, publicSettings } from './config';
import { api } from './routes';
import { startPoller } from './video/service';
import { llmLabel } from './llm';
import { resumeAll } from './pipeline/runner';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '80mb' }));
app.use('/api', api);
// 只公开素材与生成产物目录（数据库与 settings.json 不可访问）
const mediaOpts = { fallthrough: false, maxAge: '7d', index: false, dotfiles: 'deny' } as const;
app.use('/files/uploads', express.static(UPLOAD_DIR, mediaOpts));
app.use('/files/gen', express.static(GEN_DIR, mediaOpts));
app.use('/files', (_req, res) => void res.status(404).end());

if (fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
  app.use(express.static(WEB_DIST, { index: false }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/files')) return next();
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
}

startPoller();
setTimeout(() => resumeAll(), 1500).unref();
app.listen(PORT, async (err?: Error) => {
  if (err) {
    console.error(`\n  启动失败：端口 ${PORT} 不可用（${err.message}）。请关闭占用端口的进程，或设置 PORT 环境变量。\n`);
    process.exit(1);
  }
  const s = await publicSettings();
  console.log(`\n  互动影游创作平台 · server  http://localhost:${PORT}`);
  console.log(`  LLM: ${llmLabel()}   视频: ${s.mockVideo ? '模拟模式' : '真实生成'}   生图: ${s.image.mode === 'real' ? s.image.modelId : s.image.mode === 'mock' ? '模拟模式' : '未配置'}   ffmpeg: ${s.ffmpeg ? '可用' : '不可用'}`);
  console.log(`  数据目录: ${DATA_DIR}`);
  if (!fs.existsSync(path.join(WEB_DIST, 'index.html'))) console.log('  前端未构建：开发模式请访问 http://localhost:5173（npm run dev），或先执行 npm run build');
  console.log('');
});

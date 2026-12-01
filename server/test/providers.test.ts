// 集成测试：用本地假服务模拟火山方舟（Chat + 视频任务）、Sand AI（资产 + v2 + Ark 兼容）与阿里云百炼（万相任务 + 临时存储），
// 校验请求体是否符合官方接口约定，并走通 轮询 → 转存 → 尾帧 的全流程。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import type { VideoParams } from '../../shared/types';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ifs-test-'));
const calls: { method: string; url: string; body: string; headers: http.IncomingHttpHeaders }[] = [];
let server: http.Server;
let base = '';
let videoBytes: Buffer;
const pollCount: Record<string, number> = {};

const SCRIPT_JSON = {
  taskType: 'reference',
  path: 'B',
  setting: '雨夜便利店，冷白日光灯与霓虹倒影',
  subjectDefs: ['林夏@图片1 为齐肩黑短发、藏青色制服的店员'],
  materialNotes: [],
  body: '',
  shots: [
    { camera: '固定镜头', shotSize: '中景', text: '固定镜头，中景，林夏低头缓慢码放硬币，<窗外密集的雨声>' },
    { camera: '缓慢推近', shotSize: '近景', text: '镜头缓慢推近，林夏抬头，手指停在半空，微微屏住呼吸' },
  ],
  style: '电影写实风格，冷青色调',
  quality: '高清，细节丰富，电影质感，色彩自然，光影柔和',
  packs: { quality: true, stability: true, noSubtitle: true, noWatermark: true, antiTwin: false, positional: '' },
  extraConstraints: [],
  report: { filled: ['挂载画质包'], issues: ['原描述缺少运镜'], principles: ['一镜一运镜'] },
  questions: [],
};

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((r) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => r(Buffer.concat(chunks).toString('latin1')));
  });
}

before(async () => {
  const ff = (await import('ffmpeg-static')).default as unknown as string;
  const mp4 = path.join(tmp, 'v.mp4');
  execFileSync(ff, ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=24', '-pix_fmt', 'yuv420p', mp4], { stdio: 'ignore' });
  videoBytes = fs.readFileSync(mp4);

  server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    calls.push({ method: req.method!, url: req.url!, body, headers: req.headers });
    const json = (code: number, o: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(typeof o === 'string' ? o : JSON.stringify(o));
    };
    const u = req.url!;
    if (u === '/api/v3/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const text = JSON.stringify(SCRIPT_JSON);
      for (let i = 0; i < text.length; i += 40) res.write(`data: ${JSON.stringify({ model: 'doubao-test', choices: [{ delta: { content: text.slice(i, i + 40) } }] })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    if (u === '/api/v3/contents/generations/tasks' && req.method === 'POST') return json(200, { id: 'cgt-1' });
    if (u.startsWith('/api/v3/contents/generations/tasks/')) {
      const n = (pollCount.ark = (pollCount.ark ?? 0) + 1);
      if (n === 1) return json(200, { id: 'cgt-1', status: 'running' });
      return json(200, { id: 'cgt-1', status: 'succeeded', duration: 5, content: { video_url: `${base}/files/out.mp4?sig=1`, last_frame_url: `${base}/files/last.jpg` } });
    }
    if (u === '/v1/assets') return json(200, '{"id": 1234567890123456789}');
    if (u === '/v2/generations') return json(202, { id: '987' });
    if (u === '/v2/generations/987')
      return json(200, { id: '987', status: 'succeeded', output: { videoUrl: `${base}/files/out.mp4`, urlExpiresAt: new Date(Date.now() + 3600e3).toISOString() }, error: null, createdAt: new Date().toISOString() });
    if (u === '/compatible/ark/api/v3/contents/generations/tasks') return json(200, { id: '555' });
    if (u === '/compatible/ark/api/v3/contents/generations/tasks/555') return json(200, { id: '555', status: 'succeeded', content: { video_url: `${base}/files/out.mp4` } });
    // ---- 阿里云百炼（万相） ----
    if (u === '/dashscope/api/v1/services/aigc/video-generation/video-synthesis' && req.method === 'POST') {
      const n = (pollCount.wanCreate = (pollCount.wanCreate ?? 0) + 1);
      const b = JSON.parse(Buffer.from(body, 'latin1').toString('utf8'));
      if (b.input?.prompt === 'FAIL') return json(200, { output: { task_id: 'wan-fail', task_status: 'PENDING' }, request_id: 'r' });
      return json(200, { output: { task_id: `wan-${n}`, task_status: 'PENDING' }, request_id: `req-${n}` });
    }
    if (u === '/dashscope/api/v1/tasks/wan-fail')
      return json(200, { output: { task_id: 'wan-fail', task_status: 'FAILED', code: 'DataInspectionFailed', message: 'Output data may contain inappropriate content.' } });
    if (u.startsWith('/dashscope/api/v1/tasks/wan-')) {
      const id = u.split('/').pop()!;
      const n = (pollCount[id] = (pollCount[id] ?? 0) + 1);
      if (n === 1) return json(200, { output: { task_id: id, task_status: 'RUNNING' } });
      return json(200, { output: { task_id: id, task_status: 'SUCCEEDED', video_url: `${base}/files/out.mp4?wan=1` }, usage: { served_model: 'wan3.0-video', output_video_duration: 6, duration: 6 } });
    }
    if (u.startsWith('/dashscope/api/v1/uploads?'))
      return json(200, {
        request_id: 'up',
        data: { policy: 'pol', signature: 'sig', upload_dir: 'dashscope-instant/abc/2026-12-01/x', upload_host: `${base}/oss-upload`, expire_in_seconds: 300, max_file_size_mb: 100, capacity_limit_mb: 999, oss_access_key_id: 'ak', x_oss_object_acl: 'private', x_oss_forbid_overwrite: 'true' },
      });
    if (u === '/oss-upload' && req.method === 'POST') {
      res.writeHead(200);
      return res.end();
    }
    if (u.startsWith('/files/out.mp4')) {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      return res.end(videoBytes);
    }
    if (u === '/files/last.jpg') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    }
    json(404, { error: { message: 'not found ' + u } });
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    DATA_DIR: path.join(tmp, 'data'),
    ARK_API_KEY: 'test-ark',
    ARK_BASE_URL: `${base}/api/v3`,
    SAND_API_KEY: 'test-sand',
    SAND_BASE_URL: base,
    DASHSCOPE_API_KEY: 'test-ds',
    DASHSCOPE_BASE_URL: `${base}/dashscope/api/v1`,
    MOCK_VIDEO: '0',
    LLM_PROVIDER: 'ark',
    ARK_LLM_MODEL: 'doubao-test',
    PUBLIC_BASE_URL: '',
  });
});

after(() => {
  server?.close();
});

const params = (model: VideoParams['model'], extra: Partial<VideoParams> = {}): VideoParams => ({ model, duration: 5, ratio: '16:9', resolution: model === 'magi-2' ? '1080p' : '720p', generateAudio: true, watermark: false, ...extra });

async function writeUpload(name: string, bytes: Buffer) {
  const { UPLOAD_DIR } = await import('../src/config');
  fs.writeFileSync(path.join(UPLOAD_DIR, name), bytes);
  return `/files/uploads/${name}`;
}
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

async function waitDone(id: string) {
  const { pollOnce } = await import('../src/video/service');
  for (let i = 0; i < 5; i++) {
    const g = await pollOnce(id);
    if (g && !['queued', 'running'].includes(g.status)) return g;
  }
  throw new Error('timeout');
}

test('方舟 Doubao：结构化输出请求 + SSE 解析 + Zod 校验', async () => {
  const { runScript } = await import('../src/harness/stages');
  const events: string[] = [];
  const r = await runScript(
    { model: 'seedance-2.0-fast', durationSec: 8, visualStyle: '电影写实', beat: '林夏在收银台后码硬币，抬头看到门口的男人', materials: [], taskType: 't2v', characters: [{ name: '林夏', features: '齐肩黑短发', voice: '' }] },
    (e) => events.push(e.type),
  );
  assert.equal(r.script.engine, 'llm');
  assert.equal(r.script.taskType, 't2v'); // 以平台判定为准
  assert.equal(r.script.shots.length, 2);
  const call = calls.find((c) => c.url === '/api/v3/chat/completions')!;
  assert.equal(call.headers.authorization, 'Bearer test-ark');
  const body = JSON.parse(Buffer.from(call.body, 'latin1').toString('utf8'));
  assert.equal(body.model, 'doubao-test');
  assert.equal(body.stream, true);
  assert.equal(body.response_format.type, 'json_schema');
  assert.equal(body.response_format.json_schema.strict, true);
  assert.equal(body.response_format.json_schema.schema.additionalProperties, false);
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /一镜一运镜/);
  assert.match(body.messages[1].content, /朴素描述/);
  assert.ok(events.includes('progress'));
});

test('Seedance：请求体符合方舟视频任务接口，成功后转存视频与尾帧', async () => {
  const { createGeneration } = await import('../src/video/service');
  const local = await writeUpload('ref.png', PNG);
  const g = await createGeneration({
    prompt: '镜头1：测试',
    params: params('seedance-2.0-fast'),
    taskType: 'reference',
    inputs: [
      { kind: 'image', role: 'reference_image', ref: local, token: '图片1', label: '' },
      { kind: 'video', role: 'reference_video', ref: 'https://cdn.example.com/cam.mp4', token: '视频1', label: '' },
    ],
  });
  assert.equal(g.status, 'queued', g.error ?? '');
  const call = calls.find((c) => c.url === '/api/v3/contents/generations/tasks' && c.method === 'POST')!;
  const body = JSON.parse(Buffer.from(call.body, 'latin1').toString('utf8'));
  assert.equal(body.model, 'doubao-seedance-2-0-fast-260128');
  assert.deepEqual(body.content[0], { type: 'text', text: '镜头1：测试' });
  assert.equal(body.content[1].type, 'image_url');
  assert.equal(body.content[1].role, 'reference_image');
  assert.match(body.content[1].image_url.url, /^data:image\/png;base64,/);
  assert.deepEqual(body.content[2], { type: 'video_url', video_url: { url: 'https://cdn.example.com/cam.mp4' }, role: 'reference_video' });
  assert.equal(body.return_last_frame, true);
  assert.equal(body.resolution, '720p');
  assert.equal(body.ratio, '16:9');
  assert.equal(body.duration, 5);
  assert.equal(body.generate_audio, true);
  assert.equal(body.watermark, false);
  const done = await waitDone(g.id);
  assert.equal(done.status, 'succeeded');
  assert.equal(done.durationSec, 5);
  assert.ok(done.videoUrl && fs.existsSync(path.join(process.env.DATA_DIR!, done.videoUrl.replace('/files/', ''))));
  assert.ok(done.lastFrameUrl);
});

test('Seedance：本地参考视频且未配置 PUBLIC_BASE_URL 时给出明确错误', async () => {
  const { createGeneration } = await import('../src/video/service');
  const local = await writeUpload('local.mp4', videoBytes);
  const g = await createGeneration({ prompt: '向后延长@视频1', params: params('seedance-2.0-mini'), taskType: 'extend', inputs: [{ kind: 'video', role: 'reference_video', ref: local, token: '视频1', label: '' }] });
  assert.equal(g.status, 'failed');
  assert.match(g.error!, /公网 URL/);
});

test('MAGI-2：本地素材上传 /v1/assets（int64 精度）+ 原生 /v2/generations + ffmpeg 抽尾帧', async () => {
  const { createGeneration } = await import('../src/video/service');
  const local = await writeUpload('magi.png', Buffer.concat([PNG, Buffer.from('x')]));
  const g = await createGeneration({ prompt: '测试', params: params('magi-2', { duration: 12, seed: 7 }), taskType: 'reference', inputs: [{ kind: 'image', role: 'reference_image', ref: local, token: '图片1', label: '' }] });
  assert.equal(g.status, 'queued', g.error ?? '');
  const upload = calls.filter((c) => c.url === '/v1/assets');
  assert.equal(upload.length, 1);
  assert.equal(upload[0].headers.authorization, 'Bearer test-sand');
  assert.match(upload[0].headers['content-type'] ?? '', /multipart\/form-data/);
  const body = JSON.parse(calls.find((c) => c.url === '/v2/generations')!.body);
  assert.equal(body.model, 'magi-2');
  assert.equal(body.aspectRatio, '16:9');
  assert.equal(body.resolution, '1080p');
  assert.equal(body.duration, 12);
  assert.equal(body.seed, 7);
  assert.equal(body.watermark, undefined);
  assert.deepEqual(body.parts[1], { type: 'reference_image', image: { assetId: '1234567890123456789' } });
  const done = await waitDone(g.id);
  assert.equal(done.status, 'succeeded');
  assert.ok(done.videoUrl);
  assert.ok(done.lastFrameUrl, 'MAGI-2 不返回尾帧时应由 ffmpeg 抽取');
  // 同一文件再次使用时命中资产缓存
  await createGeneration({ prompt: '再来', params: params('magi-2'), taskType: 'reference', inputs: [{ kind: 'image', role: 'reference_image', ref: local, token: '图片1', label: '' }] });
  assert.equal(calls.filter((c) => c.url === '/v1/assets').length, 1);
});

test('MAGI-2：首帧任务走官方 Ark 兼容接口', async () => {
  const { createGeneration } = await import('../src/video/service');
  const local = await writeUpload('frame.png', Buffer.concat([PNG, Buffer.from('frame')]));
  const g = await createGeneration({ prompt: '他转身走进雨里', params: params('magi-2'), taskType: 'first_frame', inputs: [{ kind: 'image', role: 'first_frame', ref: local, token: '图片1', label: '' }] });
  assert.equal(g.status, 'queued', g.error ?? '');
  const body = JSON.parse(calls.find((c) => c.url === '/compatible/ark/api/v3/contents/generations/tasks')!.body);
  assert.equal(body.content[1].role, 'first_frame');
  assert.match(body.content[1].image_url.url, /^asset:\/\/\d+$/);
  assert.equal(body.ratio, '16:9');
  assert.equal(body.watermark, undefined);
  const done = await waitDone(g.id);
  assert.equal(done.status, 'succeeded');
});

test('参数校验：首帧与参考混用、超限直接失败', async () => {
  const { createGeneration } = await import('../src/video/service');
  const g = await createGeneration({
    prompt: 'x',
    params: params('seedance-2.0-fast'),
    taskType: 'first_frame',
    inputs: [
      { kind: 'image', role: 'first_frame', ref: 'https://a/1.png', token: '图片1', label: '' },
      { kind: 'audio', role: 'reference_audio', ref: 'https://a/1.mp3', token: '音频1', label: '' },
    ],
  });
  assert.equal(g.status, 'failed');
  assert.match(g.error!, /不可混用/);
});

// ---------------- 万相（阿里云百炼） ----------------
const wanCalls = () => calls.filter((c) => c.url === '/dashscope/api/v1/services/aigc/video-generation/video-synthesis');
const wanBody = (i = -1) => JSON.parse(Buffer.from(wanCalls().at(i)!.body, 'latin1').toString('utf8'));

test('万相 3.0：全模态参考请求体、@图片N → 图N、本地视频上传临时存储（oss://）、轮询与转存', async () => {
  const { createGeneration } = await import('../src/video/service');
  const face = await writeUpload('wan-face.png', Buffer.concat([PNG, Buffer.from('wan')]));
  const clip = await writeUpload('wan-motion.mp4', videoBytes);
  const prompt = '林夏@图片1 为齐肩黑短发的店员，服装参考@图片2；@图片3 为本段分镜站位图。\n\n镜头1：固定镜头，林夏抬头轻声说{你来了}，<窗外的雨声>，参考@视频1 的动作节奏。';
  const g = await createGeneration({
    prompt,
    params: params('wan3.0-video', { ratio: 'adaptive', duration: 12 }),
    taskType: 'reference',
    inputs: [
      { kind: 'image', role: 'reference_image', ref: face, token: '图片1', label: '' },
      { kind: 'image', role: 'reference_image', ref: 'https://cdn.example.com/outfit.png', token: '图片2', label: '' },
      { kind: 'image', role: 'reference_image', ref: 'https://cdn.example.com/board.png', token: '图片3', label: '' },
      { kind: 'video', role: 'reference_video', ref: clip, token: '视频1', label: '' },
      { kind: 'audio', role: 'reference_audio', ref: 'https://cdn.example.com/voice.mp3', token: '音频1', label: '' },
    ],
  });
  assert.equal(g.status, 'queued', g.error ?? '');
  // 临时存储：先 getPolicy（与模型绑定），再表单直传 OSS
  const policy = calls.find((c) => c.url.startsWith('/dashscope/api/v1/uploads?'))!;
  assert.match(policy.url, /action=getPolicy&model=wan3\.0-video$/);
  assert.equal(policy.headers.authorization, 'Bearer test-ds');
  const oss = calls.find((c) => c.url === '/oss-upload')!;
  assert.match(oss.headers['content-type'] ?? '', /multipart\/form-data/);
  for (const f of ['OSSAccessKeyId', 'Signature', 'policy', 'x-oss-object-acl', 'x-oss-forbid-overwrite', 'key', 'success_action_status']) assert.ok(oss.body.includes(`name="${f}"`), f);

  const call = wanCalls().at(-1)!;
  assert.equal(call.headers.authorization, 'Bearer test-ds');
  assert.equal(call.headers['x-dashscope-async'], 'enable');
  assert.equal(call.headers['x-dashscope-ossresourceresolve'], 'enable');
  const body = wanBody();
  assert.equal(body.model, 'wan3.0-video');
  assert.equal(body.input.prompt.includes('@'), false);
  assert.match(body.input.prompt, /林夏图1 为齐肩黑短发的店员，服装参考图2；图3 为本段分镜站位图/);
  assert.match(body.input.prompt, /轻声说：“你来了”，音效：窗外的雨声，参考视频1 的动作节奏/);
  assert.deepEqual(body.input.media.map((m: { type: string }) => m.type), ['reference_image', 'reference_image', 'reference_image', 'reference_video', 'reference_audio']);
  assert.match(body.input.media[0].url, /^data:image\/png;base64,/);
  assert.equal(body.input.media[1].url, 'https://cdn.example.com/outfit.png');
  assert.match(body.input.media[3].url, /^oss:\/\/dashscope-instant\/abc\/2026-12-01\/x\/[0-9a-f]{24}\.mp4$/);
  assert.deepEqual(body.parameters, { resolution: '720P', watermark: false, prompt_extend: false, ratio: 'adaptive', duration: 12, audio: true });
  const done = await waitDone(g.id);
  assert.equal(done.status, 'succeeded');
  assert.equal(done.durationSec, 6);
  assert.ok(done.videoUrl && done.lastFrameUrl, '万相不返回尾帧时应由 ffmpeg 抽取');
  // 同一文件同一模型再次使用时命中临时存储缓存
  await createGeneration({ prompt: '参考@视频1', params: params('wan3.0-video'), taskType: 'reference', inputs: [{ kind: 'video', role: 'reference_video', ref: clip, token: '视频1', label: '' }] });
  assert.equal(calls.filter((c) => c.url === '/oss-upload').length, 1);
});

test('万相 3.0 Prime：首尾帧任务只传 first_frame / last_frame，不带 OSS 解析头', async () => {
  const { createGeneration } = await import('../src/video/service');
  const g = await createGeneration({
    prompt: '他转身走进雨里',
    params: params('wan3.0-video-prime', { generateAudio: false, seed: 42, enhancePrompt: true }),
    taskType: 'first_last_frame',
    inputs: [
      { kind: 'image', role: 'first_frame', ref: 'https://cdn.example.com/a.png', token: '图片1', label: '' },
      { kind: 'image', role: 'last_frame', ref: 'https://cdn.example.com/b.png', token: '图片2', label: '' },
    ],
  });
  assert.equal(g.status, 'queued', g.error ?? '');
  const body = wanBody();
  assert.equal(body.model, 'wan3.0-video-prime');
  assert.deepEqual(body.input.media, [
    { type: 'first_frame', url: 'https://cdn.example.com/a.png' },
    { type: 'last_frame', url: 'https://cdn.example.com/b.png' },
  ]);
  assert.equal(body.parameters.audio, false);
  assert.equal(body.parameters.seed, 42);
  assert.equal(body.parameters.prompt_extend, true);
  assert.equal(wanCalls().at(-1)!.headers['x-dashscope-ossresourceresolve'], undefined);
});

test('万相 2.7：按任务选用 t2v / i2v / r2v / videoedit 模型与对应参数', async () => {
  const { createGeneration } = await import('../src/video/service');
  const img = (n: number, role: 'reference_image' | 'first_frame' = 'reference_image') => ({ kind: 'image' as const, role, ref: `https://cdn.example.com/${n}.png`, token: `图片${n}`, label: '' });
  const vid = { kind: 'video' as const, role: 'reference_video' as const, ref: 'https://cdn.example.com/src.mp4', token: '视频1', label: '' };

  await createGeneration({ prompt: '雨夜街头', params: params('wan2.7', { duration: 15 }), taskType: 't2v', inputs: [] });
  let b = wanBody();
  assert.equal(b.model, 'wan2.7-t2v');
  assert.equal(b.input.media, undefined);
  assert.equal(b.parameters.ratio, '16:9');
  assert.equal(b.parameters.duration, 15);
  assert.equal(b.parameters.audio, undefined, '2.7 没有 audio 参数');

  await createGeneration({ prompt: '她回头', params: params('wan2.7'), taskType: 'first_frame', inputs: [img(1, 'first_frame')] });
  b = wanBody();
  assert.equal(b.model, 'wan2.7-i2v');
  assert.deepEqual(b.input.media, [{ type: 'first_frame', url: 'https://cdn.example.com/1.png' }]);
  assert.equal(b.parameters.ratio, undefined, '2.7 图生视频按首帧比例');

  await createGeneration({ prompt: '林夏@图片1 站在@图片2 的便利店里', params: params('wan2.7'), taskType: 'reference', inputs: [img(1), img(2)] });
  b = wanBody();
  assert.equal(b.model, 'wan2.7-r2v');
  assert.equal(b.input.prompt, '林夏图1 站在图2 的便利店里');
  assert.equal(b.parameters.ratio, '16:9');

  await createGeneration({ prompt: '严格编辑 @视频1，把外套换成@图片1 的款式', params: params('wan2.7'), taskType: 'edit', inputs: [img(1), vid] });
  b = wanBody();
  assert.equal(b.model, 'wan2.7-videoedit');
  assert.deepEqual(b.input.media.map((m: { type: string }) => m.type), ['video', 'reference_image']);
  assert.equal(b.parameters.duration, undefined, '编辑默认沿用原视频时长');

  await createGeneration({ prompt: '向后延长 @视频1', params: params('wan2.7', { duration: 10 }), taskType: 'extend', inputs: [vid] });
  b = wanBody();
  assert.equal(b.model, 'wan2.7-i2v');
  assert.deepEqual(b.input.media, [{ type: 'first_clip', url: 'https://cdn.example.com/src.mp4' }]);

  // 参考合计上限 5、不支持参考音频
  const tooMany = await createGeneration({ prompt: 'x', params: params('wan2.7'), taskType: 'reference', inputs: [img(1), img(2), img(3), img(4), img(5), vid] });
  assert.equal(tooMany.status, 'failed');
  assert.match(tooMany.error!, /上限|超过/);
  const audio = await createGeneration({ prompt: 'x', params: params('wan2.7'), taskType: 'reference', inputs: [img(1), { kind: 'audio', role: 'reference_audio', ref: 'https://cdn.example.com/a.mp3', token: '音频1', label: '' }] });
  assert.equal(audio.status, 'failed');
  assert.match(audio.error!, /不支持参考音频/);
});

test('万相：任务失败时带回官方错误码，便于自动诊断', async () => {
  const { createGeneration } = await import('../src/video/service');
  const g = await createGeneration({ prompt: 'FAIL', params: params('wan3.0-video'), taskType: 't2v', inputs: [] });
  const done = await waitDone(g.id);
  assert.equal(done.status, 'failed');
  assert.match(done.error!, /DataInspectionFailed/);
});

test('万相提示词写法转换与参考图预算', async () => {
  const { adaptPromptForModel, imageBudget } = await import('../../shared/models');
  assert.equal(adaptPromptForModel('林夏@图片1 说{好}', 'seedance-2.0-fast'), '林夏@图片1 说{好}');
  assert.equal(adaptPromptForModel('林夏@图片1 说{好}', 'magi-2'), '林夏@图片1 说{好}');
  assert.equal(adaptPromptForModel('林夏@图片12 低声说：{好}。<门铃声>；参考@视频2、@音频1', 'wan3.0-video'), '林夏图12 低声说：“好”。音效：门铃声；参考视频2、音频1');
  assert.equal(imageBudget('seedance-2.0-fast'), 9);
  assert.equal(imageBudget('magi-2'), 10);
  assert.equal(imageBudget('wan3.0-video'), 10);
  assert.equal(imageBudget('wan2.7'), 5);
  assert.equal(imageBudget('wan2.7', 2), 3);
});

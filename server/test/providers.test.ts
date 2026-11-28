// 集成测试：用本地假服务模拟火山方舟（Chat + 视频任务）与 Sand AI（资产 + v2 + Ark 兼容），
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

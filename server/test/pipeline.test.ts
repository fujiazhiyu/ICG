// 创作流水线端到端测试：用本地假服务模拟 LLM（方舟 Chat）、Seedream 生图与 Seedance 视频任务，
// 走通 策划 → 剧本 → 检查点1 → 分镜 → 元素素材 → 关键帧 → 检查点2 → 视频脚本 → 视频（含依赖排队与失败诊断修复）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Generation, PipelineState, Project } from '../../shared/types';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ifs-pipe-'));
let server: http.Server;
let base = '';
const llmCalls: { name: string; user: string }[] = [];
const imageBodies: Record<string, unknown>[] = [];
const videoTasks: { id: string; body: Record<string, unknown>; prompt: string; createdAt: number }[] = [];
const taskPolls: Record<string, number> = {};
const succeededAt: Record<string, number> = {};
const failedOnce = new Set<string>();
let taskSeq = 0;
const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((r) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => r(Buffer.concat(chunks).toString('utf8')));
  });
}

/** 从 Harness 的 user 消息中取出上下文 JSON（位于消息开头） */
function ctxOf(user: string): Record<string, unknown> {
  try {
    const end = user.indexOf('\n\n');
    return JSON.parse(end > 0 ? user.slice(0, end) : user);
  } catch {
    return {};
  }
}

const SCRIPT = (beat: string) => ({
  taskType: 'reference',
  path: 'B',
  setting: `场景：${beat}`,
  subjectDefs: [],
  materialNotes: [],
  body: '',
  shots: [
    { camera: '固定镜头', shotSize: '中景', text: '固定镜头，中景，林夏低头码放硬币，<窗外雨声>' },
    { camera: '缓慢推近', shotSize: '近景', text: '镜头缓慢推近，林夏抬头，手指停在半空' },
  ],
  style: '电影写实风格，冷青色调',
  quality: '高清，细节丰富，电影质感，色彩自然，光影柔和',
  packs: { quality: true, stability: true, noSubtitle: true, noWatermark: true, antiTwin: false, positional: '' },
  extraConstraints: [],
  report: { filled: [], issues: [], principles: [] },
  questions: [],
});

function llmAnswer(name: string, user: string): unknown {
  switch (name) {
    case 'plan':
      return {
        title: '雨夜便利店',
        logline: '暴雨夜，便利店店员林夏遇见一个浑身湿透的陌生人',
        genre: '悬疑',
        theme: '信任',
        world: '现代都市',
        tone: '压抑',
        visualStyle: '电影写实风格，冷青色调',
        characters: [
          { name: '林夏', role: '主角', description: '夜班店员，冷静敏锐' },
          { name: '陌生人', role: '神秘人', description: '浑身湿透的男人' },
        ],
      };
    case 'story_graph':
      return {
        variables: [{ name: '信任', type: 'number', initial: 0, min: 0, max: 10, description: '对陌生人的信任' }],
        scenes: [{ name: '便利店', description: '雨夜的街角便利店', layout: '玻璃门在南侧，收银台在门左手边，货架三排纵向排列' }],
        extraCharacters: [],
        nodes: [
          { key: 'n1', title: '雨夜来客', kind: 'start', synopsis: '陌生人推门而入', scene: '便利店', characters: ['林夏', '陌生人'], endingType: 'none', choices: [
            { label: '递上毛巾', target: 'n2', conditions: [], condMode: 'all', lockMode: 'lock', effects: [{ variable: '信任', op: 'add', value: 2 }] },
            { label: '报警', target: 'n3', conditions: [], condMode: 'all', lockMode: 'lock', effects: [] },
          ] },
          { key: 'n2', title: '暗巷', kind: 'story', synopsis: '陌生人带她走进暗巷', scene: '便利店', characters: ['林夏', '陌生人'], endingType: 'none', choices: [
            { label: '继续', target: 'n4', conditions: [], condMode: 'all', lockMode: 'lock', effects: [] },
          ] },
          { key: 'n3', title: '警笛', kind: 'ending', synopsis: '警察赶到，陌生人消失', scene: '便利店', characters: ['林夏'], endingType: 'bad', choices: [] },
          { key: 'n4', title: '黎明', kind: 'ending', synopsis: '雨停了，真相大白', scene: '便利店', characters: ['林夏', '陌生人'], endingType: 'good', choices: [] },
        ],
      };
    case 'storyboard': {
      const title = (ctxOf(user).节点 as { 标题?: string })?.标题 ?? '?';
      const shot = { camera: '固定镜头', shotSize: '中景', angle: '平视', action: '林夏缓慢抬头', location: '收银台后', blocking: '林夏在画面右侧中景、收银台后，面向画面左侧的门口', reverse: false, dialogue: [], sfx: '雨声', music: '' };
      const rev = { ...shot, shotSize: '全景', blocking: '从店内看向门口：林夏背对镜头在画面右侧前景，门外雨幕', reverse: true };
      return {
        segments: [
          { title: '开场', beat: `${title}·片段1`, durationSec: 8, characters: ['林夏'], continuesPrevious: false, startState: '林夏站在收银台后整理硬币', shots: [shot, rev] },
          { title: '延续', beat: `${title}·片段2`, durationSec: 8, characters: ['林夏'], continuesPrevious: true, startState: '承接上一片段：林夏仍在收银台后', shots: [shot] },
        ],
      };
    }
    case 'asset_design':
      return {
        characters: [
          { name: '林夏', features: '齐肩黑短发，藏青色店员制服', appearance: '二十五岁左右，鹅蛋脸，左眼下一颗小痣，齐肩黑短发', outfit: '藏青色店员制服马甲，白色衬衫，黑色长裤，白色帆布鞋', build: '偏瘦，约 165cm', voice: '清亮的青年女声' },
          { name: '陌生人', features: '湿透的黑色风衣，短寸头', appearance: '三十岁左右，眉尾一道浅疤，短寸头', outfit: '湿透的黑色长风衣，深灰高领毛衣，黑色皮靴', build: '高大，约 185cm', voice: '低沉沙哑的男声' },
        ],
        scenes: [{ name: '便利店', features: '冷白日光灯，玻璃门', description: '雨夜，玻璃上满是雨痕', layout: '玻璃门在南侧，收银台在门左手边，货架三排纵向排列' }],
        props: [{ name: '硬币', features: '旧铜色', description: '收银台上的一摞硬币' }],
      };
    case 'keyframe_plan':
      return {
        panels: [
          { kind: 'segment', segment: 1, caption: '雨声中的来客', prompt: '林夏站在收银台后抬头看向门口', characters: ['林夏'], scene: '便利店', props: ['硬币'] },
          { kind: 'segment', segment: 2, caption: '对视', prompt: '林夏与陌生人隔着货架对视', characters: ['林夏', '陌生人'], scene: '便利店', props: [] },
          { kind: 'beat', segment: 1, caption: '水滴落下', prompt: '陌生人风衣下摆滴落雨水', characters: ['陌生人'], scene: '便利店', props: [] },
        ],
      };
    case 'video_script': {
      const m = user.match(/【朴素描述】(.*)/);
      return SCRIPT(m?.[1] ?? '');
    }
    case 'diagnose':
      return {
        summary: '画面中的写实人脸疑似与真实演员相似，需要更换首帧并改写描述',
        actions: [
          { type: 'regenerate_keyframe', instruction: '人物面孔更具原创辨识度' },
          { type: 'rewrite_script', instruction: '去掉可能联想到知名作品的描述' },
        ],
      };
    default:
      throw new Error('unexpected schema ' + name);
  }
}

before(async () => {
  server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const json = (code: number, o: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    const u = req.url!;
    if (u === '/api/v3/chat/completions') {
      const body = JSON.parse(raw);
      const name = body.response_format?.json_schema?.name ?? 'unknown';
      const user = body.messages.find((m: { role: string }) => m.role === 'user')?.content ?? '';
      llmCalls.push({ name, user });
      const text = JSON.stringify(llmAnswer(name, user));
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        for (let i = 0; i < text.length; i += 200) res.write(`data: ${JSON.stringify({ model: 'doubao-test', choices: [{ delta: { content: text.slice(i, i + 200) } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model: 'doubao-test', choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      return json(200, { model: 'doubao-test', choices: [{ message: { content: text }, finish_reason: 'stop' }] });
    }
    if (u === '/api/v3/images/generations') {
      const body = JSON.parse(raw);
      imageBodies.push(body);
      return json(200, { model: body.model, created: 1, data: [{ b64_json: JPEG.toString('base64'), size: body.size }], usage: { generated_images: 1 } });
    }
    if (u === '/api/v3/contents/generations/tasks' && req.method === 'POST') {
      const body = JSON.parse(raw);
      const id = `cgt-${++taskSeq}`;
      const prompt = (body.content as { type: string; text?: string }[]).find((c) => c.type === 'text')?.text ?? '';
      videoTasks.push({ id, body, prompt, createdAt: Date.now() });
      return json(200, { id });
    }
    if (u.startsWith('/api/v3/contents/generations/tasks/')) {
      const id = u.split('/').pop()!;
      const t = videoTasks.find((x) => x.id === id)!;
      const n = (taskPolls[id] = (taskPolls[id] ?? 0) + 1);
      if (n === 1) return json(200, { id, status: 'running' });
      // 「暗巷·片段1」第一次生成时模拟输出版权审核失败
      if (t.prompt.includes('暗巷·片段1') && !failedOnce.has('暗巷')) {
        failedOnce.add('暗巷');
        return json(200, { id, status: 'failed', error: { code: 'OutputVideoSensitiveContentDetected.PolicyViolation', message: 'The request failed because the output video may be related to copyright restrictions. Request ID: x' } });
      }
      succeededAt[id] = succeededAt[id] ?? Date.now();
      return json(200, { id, status: 'succeeded', duration: 8, content: { video_url: `${base}/files/out.mp4`, last_frame_url: `${base}/files/last.jpg` } });
    }
    if (u.startsWith('/files/out.mp4')) {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      return res.end(Buffer.from('fake-mp4'));
    }
    if (u === '/files/last.jpg') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(JPEG);
    }
    json(404, { error: { message: 'not found ' + u } });
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    DATA_DIR: path.join(tmp, 'data'),
    ARK_API_KEY: 'test-ark',
    ARK_BASE_URL: `${base}/api/v3`,
    MOCK_VIDEO: '0',
    LLM_CHANNEL: 'ark',
    ARK_LLM_MODEL: 'doubao-test',
    SEEDREAM_MODEL_ID: 'doubao-seedream-5-5-261028',
    SEEDANCE_POLL_MS: '100',
    PIPELINE_TICK_MS: '150',
  });
  const { startPoller } = await import('../src/video/service');
  startPoller();
});

after(() => {
  server?.close();
  setTimeout(() => process.exit(0), 50).unref();
});

async function waitFor(projectId: string, pred: (s: PipelineState) => boolean, ms = 30_000): Promise<PipelineState> {
  const { getState } = await import('../src/pipeline/runner');
  const t0 = Date.now();
  for (;;) {
    const s = getState(projectId);
    if (pred(s)) return s;
    if (s.status === 'error') throw new Error(`流水线出错：${s.error}\n${s.log.map((l) => `[${l.stage}] ${l.message}`).join('\n')}`);
    if (Date.now() - t0 > ms) throw new Error(`等待超时：${s.status} ${s.current}\n${s.log.slice(-15).map((l) => `[${l.stage}] ${l.message}`).join('\n')}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('错误分类：方舟输出版权审核、鉴权、限流、欠费', async () => {
  const { classifyFailure } = await import('../../shared/errors');
  const c = classifyFailure('OutputVideoSensitiveContentDetected.PolicyViolation The request failed because the output video may be related to copyright restrictions.');
  assert.equal(c.category, 'output_copyright');
  assert.equal(c.humanRequired, false);
  assert.ok(c.actions.includes('drop_continuity'));
  assert.equal(classifyFailure('Seedance 创建任务失败：401 AuthenticationError The API key ...').category, 'auth');
  assert.equal(classifyFailure('429 ModelAccountIpmRateLimitExceeded IPM limit').category, 'rate_limit');
  assert.equal(classifyFailure('403 AccountOverdueError ...').humanRequired, true);
  // 阿里云百炼（万相）错误码
  assert.equal(classifyFailure('DataInspectionFailed Output data may contain inappropriate content.').category, 'output_moderation');
  assert.equal(classifyFailure('万相创建任务失败：400 DataInspectionFailed Input data may contain inappropriate content.').category, 'input_text');
  assert.equal(classifyFailure('400 IPInfringementSuspect Input data is suspected of being involved in IP infringement.').category, 'input_text_copyright');
  assert.equal(classifyFailure('400 Arrearage Access denied, please make sure your account is in good standing.').humanRequired, true);
  assert.equal(classifyFailure('403 AllocationQuota.FreeTierOnly The free tier of the model has been exhausted.').category, 'billing');
  assert.equal(classifyFailure('429 Throttling.RateQuota Requests rate limit exceeded').category, 'rate_limit');
  assert.equal(classifyFailure('401 InvalidApiKey Invalid API-key provided.').category, 'auth');
  assert.equal(classifyFailure('InputImageSensitiveContentDetected.PrivacyInformation input image may contain real person').category, 'input_real_person');
  assert.equal(classifyFailure('上一片段的尾帧不可用（尚未生成成功，或未能抽取尾帧）').category, 'reference');
});

test('参考承接：只有尾帧一张图时仍是全模态参考，不再退化成严格首帧；关键帧作首帧参考', async () => {
  const { deriveTaskType, effectiveMaterials } = await import('../../shared/compiler');
  assert.equal(deriveTaskType([], 'reference', true), 'reference');
  assert.equal(deriveTaskType([], 'first_frame', true), 'first_frame');
  const kf = { id: 'm1', kind: 'image' as const, source: { type: 'keyframe' as const, nodeId: 'n', keyframeId: 'k' }, purpose: 'first_frame' as const, label: '关键帧', auto: true };
  const face = { id: 'm2', kind: 'image' as const, source: { type: 'url' as const, url: 'http://x/a.png' }, purpose: 'face' as const, label: '脸' };
  assert.equal(deriveTaskType([kf, face], 'none', false), 'reference');
  assert.equal(deriveTaskType([kf], 'none', false), 'first_frame');
  // 承接上一片段时，上一片段尾帧替代关键帧作为首帧参考
  const eff = effectiveMaterials([kf, face], 'reference', true);
  assert.deepEqual(eff.map((m) => m.source.type), ['prevLastFrame', 'url']);
});

test('分层参考素材：重要的在前、不超过 9 张、承接时给尾帧留位；侧脸与平面图不送视频模型；旧版全身照兜底', async () => {
  const { newProject, newNode, newSegment, newShot } = await import('../../shared/graph');
  const { syncAutoMaterials } = await import('../../shared/inputs');
  const { boardImageJob } = await import('../../shared/imagePrompts');
  const img = (role: string, i: number) => ({ id: `img_${role}_${i}`, url: `/files/${role}_${i}.jpg`, role: role as never });
  const chars = [0, 1, 2, 3].map((i) => ({ id: `c${i}`, kind: 'character' as const, name: `角色${i}`, features: `特征${i}`, description: '', voice: '', images: [img('face', i), img('profile', i), img('outfit', i)] }));
  chars[3].images = [img('face', 3), img('full', 3)]; // 旧项目：没有服装图，只有全身照
  const scene = { id: 's1', kind: 'scene' as const, name: '大殿', features: '', description: '', voice: '', images: [img('scene', 0), img('scene_reverse', 0), img('plan', 0)] };
  const props = [0, 1].map((i) => ({ id: `p${i}`, kind: 'prop' as const, name: `道具${i}`, features: '', description: '', voice: '', images: [img('ref', i)] }));
  const seg = newSegment({ shots: [newShot({ blocking: '角色0 在左', reverse: true }), newShot({})], characterIds: chars.map((c) => c.id) });
  const node = newNode({ sceneId: 's1', characterIds: chars.map((c) => c.id) });
  node.segments = [seg];
  node.keyframes = [{ id: 'kf1', kind: 'segment', mode: 'board', segmentId: seg.id, caption: '', prompt: '', panels: ['a', 'b'], characterIds: [], sceneId: 's1', propIds: ['p0', 'p1'], image: { url: '/files/board.jpg', model: 'x', prompt: '', createdAt: 0 }, status: 'done' }];
  const project = newProject({ assets: [...chars, scene, ...props], nodes: [node] }) as Project;

  const mats = syncAutoMaterials(project, node, seg);
  assert.equal(mats.length, 9);
  const src = (m: (typeof mats)[number]) => (m.source.type === 'asset' ? m.source.imageId : m.source.type);
  // 4 张正脸全部保留；第 3、4 个角色的服装与道具优先被舍弃；侧脸、平面图从不送入
  assert.deepEqual(mats.map(src), ['img_face_0', 'img_outfit_0', 'img_face_1', 'img_outfit_1', 'img_face_2', 'img_face_3', 'keyframe', 'img_scene_0', 'img_scene_reverse_0']);
  assert.ok(!mats.some((m) => /profile|plan/.test(src(m))));
  assert.equal(mats.find((m) => m.source.type === 'keyframe')?.purpose, 'storyboard');

  // 承接上一片段：尾帧占 1 张，自动素材最多 8 张；站位板仍然带入
  seg.continuity = 'reference';
  const cont = syncAutoMaterials(project, node, seg);
  assert.equal(cont.length, 8);
  assert.ok(cont.some((m) => m.purpose === 'storyboard'));

  // 2 个角色时：正脸 + 服装都有；旧项目没有服装图时用全身照
  seg.continuity = 'none';
  seg.characterIds = ['c0', 'c3'];
  const two = syncAutoMaterials(project, node, seg);
  assert.deepEqual(two.map((m) => m.purpose), ['face', 'outfit', 'face', 'full', 'storyboard', 'scene', 'scene', 'prop', 'prop']);

  // 按视频模型的参考上限配素材：万相 2.7 参考合计 ≤5，先舍弃场景主空镜（站位板里已有实景），保留脸 + 服装 + 站位板
  seg.params = { ...seg.params, model: 'wan2.7' };
  assert.deepEqual(syncAutoMaterials(project, node, seg).map((m) => m.purpose), ['face', 'outfit', 'face', 'full', 'storyboard']);
  seg.continuity = 'reference';
  assert.deepEqual(syncAutoMaterials(project, node, seg).map((m) => m.purpose), ['face', 'outfit', 'face', 'storyboard']);
  seg.continuity = 'none';
  // MAGI-2 / 万相 3.0 上限 10 张：4 个角色时比 Seedance 多保留第 3 个角色的服装，道具仍被舍弃
  seg.characterIds = chars.map((c) => c.id);
  for (const model of ['magi-2', 'wan3.0-video'] as const) {
    seg.params = { ...seg.params, model };
    const ten = syncAutoMaterials(project, node, seg);
    assert.equal(ten.length, 10, model);
    assert.ok(ten.some((m) => m.source.type === 'asset' && m.source.imageId === 'img_outfit_2'), model);
    assert.equal(ten.filter((m) => m.purpose === 'prop').length, 0, model);
  }
  seg.params = { ...seg.params, model: undefined };

  // 站位板的生图任务：宫格尺寸与参考图
  const job = boardImageJob(project, node, { ...node.keyframes[0], grid: undefined, characterIds: ['c0'] });
  assert.deepEqual(job.grid, [2, 1]);
  assert.equal(job.refs.length, 5);
  assert.ok(!job.refs.some((u) => /face|outfit|profile/.test(u)));
  assert.match(job.prompt, /第1格为反打视角/);
});

test('Seedream 请求体：5.x 带 output_format、不带组图参数；4.0 相反；单图为字符串、多图为数组', async () => {
  const { buildImageBody } = await import('../src/image/seedream');
  const { UPLOAD_DIR } = await import('../src/config');
  fs.writeFileSync(path.join(UPLOAD_DIR, 'a.jpg'), JPEG);
  const b5 = buildImageBody('doubao-seedream-5-5-261028', { prompt: 'p', refs: ['/files/uploads/a.jpg'], size: '2048x1152' });
  assert.equal(b5.output_format, 'jpeg');
  assert.equal(b5.sequential_image_generation, undefined);
  assert.equal(b5.watermark, false);
  assert.equal(b5.response_format, 'b64_json');
  assert.equal(typeof b5.image, 'string');
  assert.match(b5.image as string, /^data:image\/jpeg;base64,/);
  const b4 = buildImageBody('doubao-seedream-4-0-260415', { prompt: 'p', refs: ['/files/uploads/a.jpg', '/files/uploads/a.jpg'], size: '1536x1536' });
  assert.equal(b4.sequential_image_generation, 'disabled');
  assert.equal(b4.output_format, undefined);
  assert.ok(Array.isArray(b4.image));
  const bEp = buildImageBody('ep-20261201-xxx', { prompt: 'p', refs: [], size: '1536x1536' });
  assert.equal(bEp.output_format, undefined);
  assert.equal(bEp.image, undefined);
});

test('修订号：浏览器用旧修订号保存会冲突，服务端原子更新会递增修订号', async () => {
  const db = await import('../src/db');
  const { newProject } = await import('../../shared/graph');
  const p = db.saveProject(newProject({ id: 'proj_rev', title: 'A' }));
  const s1 = db.saveProjectChecked({ ...p, title: 'B' });
  assert.equal(s1.rev, 1);
  db.updateProject('proj_rev', (d) => void (d.title = 'server'));
  assert.equal(db.projectRev('proj_rev'), 2);
  assert.throws(() => db.saveProjectChecked({ ...s1, title: 'C' }), (e: unknown) => e instanceof db.RevConflict && (e as InstanceType<typeof db.RevConflict>).current.title === 'server');
  // 没有改动时不写入
  db.updateProject('proj_rev', () => false);
  assert.equal(db.projectRev('proj_rev'), 2);
});

test('一键创作流水线：检查点暂停 → 确认后继续 → 关键帧 → 依赖排队生成视频 → 失败诊断修复', { timeout: 90_000 }, async () => {
  const db = await import('../src/db');
  const { newProject } = await import('../../shared/graph');
  const runner = await import('../src/pipeline/runner');
  const p0 = newProject({ id: 'proj_pipe', plan: { idea: '暴雨夜的便利店来了一个浑身湿透的陌生人', logline: '', genre: '', theme: '', world: '', tone: '', visualStyle: '电影写实风格', scale: 'mini' } });
  db.saveProject(p0);

  // ---- 策划 → 剧本 → 检查点 1 暂停 ----
  runner.startPipeline('proj_pipe');
  let st = await waitFor('proj_pipe', (s) => s.status === 'waiting_review');
  assert.equal(st.current, 'review_story');
  let p = db.getProject('proj_pipe')!;
  assert.equal(p.title, '雨夜便利店');
  assert.equal(p.nodes.length, 4);
  assert.equal(p.variables[0].name, '信任');
  assert.ok(p.assets.some((a) => a.kind === 'scene' && a.name === '便利店'), '剧本阶段从剧情中建立场景');
  assert.ok(!p.assets.some((a) => a.kind === 'character' && a.features), '策划阶段不设计人物外观');
  assert.equal(p.nodes.flatMap((n) => n.segments).length, 0, '检查点 1 之前不做分镜');
  assert.ok(!llmCalls.some((c) => c.name === 'storyboard'));

  // ---- 确认 → 分镜 → 元素素材 → 关键帧 → 检查点 2 暂停 ----
  runner.approve('proj_pipe', 'review_story');
  st = await waitFor('proj_pipe', (s) => s.status === 'waiting_review' && s.current === 'review_keyframes');
  p = db.getProject('proj_pipe')!;
  const lin = p.assets.find((a) => a.name === '林夏')!;
  assert.match(lin.appearance ?? '', /小痣/);
  // 分层参考图：角色 正脸 / 服装（人台）/ 侧脸；场景 主视角空镜 / 反打空镜（分镜有反打）/ 平面图
  assert.deepEqual(lin.images.map((i) => i.role).sort(), ['face', 'outfit', 'profile']);
  assert.match(lin.outfit ?? '', /帆布鞋/);
  const shop = p.assets.find((a) => a.kind === 'scene' && a.name === '便利店')!;
  assert.deepEqual(shop.images.map((i) => i.role).sort(), ['plan', 'scene', 'scene_reverse']);
  assert.match(shop.layout ?? '', /收银台/);
  assert.ok(p.assets.find((a) => a.kind === 'prop' && a.name === '硬币')?.images.length, '道具也生成参考图');
  // 元素设计在分镜之后：设计 Agent 能看到分镜内容
  const design = llmCalls.find((c) => c.name === 'asset_design')!;
  assert.match(design.user, /雨夜来客·片段1/);
  assert.ok(llmCalls.findIndex((c) => c.name === 'asset_design') > llmCalls.findIndex((c) => c.name === 'storyboard'));
  // 分镜带站位与连戏
  const seg0 = p.nodes[0].segments[0];
  assert.match(seg0.shots[0].blocking ?? '', /画面右侧/);
  assert.equal(seg0.shots[1].reverse, true);
  assert.match(seg0.startState ?? '', /整理硬币/);
  // 关键帧：每个片段一张站位分镜板（格数 = 镜头数）；抉择节点必有抉择画格；结局节点必有结局画格
  for (const n of p.nodes) {
    const kfs = n.keyframes ?? [];
    for (const s of n.segments) {
      const b = kfs.find((k) => k.kind === 'segment' && k.segmentId === s.id);
      assert.equal(b?.mode, 'board', `「${n.title}」每个片段都有站位板`);
      assert.equal(b?.panels?.length, s.shots.length);
    }
    if (n.choices.length >= 2) assert.ok(kfs.some((k) => k.kind === 'choice' && k.image), '抉择节点有抉择画格（并已出图）');
    if (n.kind === 'ending') assert.ok(kfs.some((k) => k.kind === 'ending' && k.image), '结局节点有结局画格');
    assert.ok(kfs.every((k) => k.image && k.status === 'done'));
  }
  // 生图请求：Seedream 5.5 参数
  assert.ok(imageBodies.every((b) => b.model === 'doubao-seedream-5-5-261028' && b.watermark === false && b.output_format === 'jpeg' && b.sequential_image_generation === undefined));
  // 正脸：只有头部、不带服装描述；服装：无头人台、不参考人脸；侧脸：参考正脸
  const faceBody = imageBodies.find((b) => String(b.prompt).includes('林夏的正面大头照'))!;
  assert.equal(faceBody.image, undefined);
  assert.doesNotMatch(String(faceBody.prompt), /制服/);
  const outfitBody = imageBodies.find((b) => String(b.prompt).startsWith('服装设定图：林夏'))!;
  assert.match(String(outfitBody.prompt), /无头人台/);
  assert.equal(outfitBody.image, undefined);
  const profileBody = imageBodies.find((b) => String(b.prompt).includes('正侧面大头照') && String(b.prompt).includes('参考图1'))!;
  assert.equal(typeof profileBody.image, 'string');
  // 站位板：空镜 + 反打空镜 + 平面图做参考，人物画成白模人偶，不带任何人物参考图
  const boardBody = imageBodies.find((b) => String(b.prompt).startsWith('电影分镜站位图') && String(b.prompt).includes('第2格'))!;
  assert.match(String(boardBody.prompt), /白模人偶/);
  assert.match(String(boardBody.prompt), /第2格为反打视角/);
  // 参考图 = 主视角空镜 + 反打空镜 + 平面图 + 开场状态里提到的道具（硬币）；没有任何人物参考图
  assert.equal((boardBody.image as string[]).length, 4);
  assert.match(String(boardBody.prompt), /图1为「便利店」的主视角空镜；图2为同一空间的反打视角空镜；图3为该空间的俯视平面布局；图4为道具「硬币」/);
  assert.doesNotMatch(String(boardBody.prompt), /正脸|服装参考|大头照/);
  assert.equal(boardBody.size, '2896x816', '2 格横排宫格，每格 16:9');
  // 抉择效果画格：逐一说明正脸 / 侧脸 / 服装
  const choiceBody = imageBodies.find((b) => String(b.prompt).includes('这是角色面临抉择的悬停瞬间'))!;
  assert.match(String(choiceBody.prompt), /图1为林夏的正脸，图2为林夏的侧脸，图3为林夏的服装（只参考服装款式与颜色，人台不画出）/);
  assert.equal(choiceBody.size, '2048x1152');
  // 单出口节点（暗巷）没有抉择/结局画格：站位板直接由分镜生成，不调用画格 LLM
  assert.equal(llmCalls.filter((c) => c.name === 'keyframe_plan').length, 3);
  assert.equal(videoTasks.length, 0, '检查点 2 之前不生成视频');

  // ---- 确认 → 视频脚本 → 视频（依赖排队、失败自动修复） ----
  runner.approve('proj_pipe', 'review_keyframes');
  st = await waitFor('proj_pipe', (s) => s.status === 'done', 60_000);
  p = db.getProject('proj_pipe')!;
  const gens = new Map(db.listGenerations({ projectId: 'proj_pipe' }).map((g) => [g.id, g] as [string, Generation]));
  for (const n of p.nodes)
    for (const s of n.segments) {
      const g = s.selectedTakeId ? gens.get(s.selectedTakeId) : null;
      assert.equal(g?.status, 'succeeded', `「${n.title}/${s.title}」已选用成功的视频`);
      assert.ok(s.script?.materialsSig, '脚本记录了素材签名');
    }
  // 第一个片段：分层参考 → 全模态参考（正脸 + 服装 + 站位板 + 主视角空镜 + 反打空镜 + 道具；不送侧脸与平面图）
  const first = videoTasks.find((t) => t.prompt.includes('雨夜来客·片段1'))!;
  assert.equal(first.body.model, 'doubao-seedance-2-0-fast-260128');
  const imgs = (first.body.content as { type: string; role?: string }[]).filter((c) => c.type === 'image_url');
  assert.equal(imgs.length, 6);
  assert.ok(imgs.every((c) => c.role === 'reference_image'));
  const s0 = p.nodes[0].segments[0];
  assert.deepEqual(s0.materials.map((m) => m.purpose), ['face', 'outfit', 'storyboard', 'scene', 'scene', 'prop']);
  assert.match(first.prompt, /@图片3 为本段分镜站位图，只作分镜指导，不要把整张宫格当作单个画面生成；各格按顺序对应镜头1–2/);
  // 依赖：承接上一片段的片段在上一片段成功之后才提交
  for (const title of ['雨夜来客', '黎明']) {
    const a = videoTasks.find((t) => t.prompt.includes(`${title}·片段1`))!;
    const b = videoTasks.find((t) => t.prompt.includes(`${title}·片段2`))!;
    assert.ok(succeededAt[a.id] && b.createdAt >= succeededAt[a.id], `「${title}」片段2 等片段1 完成后才提交`);
  }
  // 失败诊断与修复：版权审核失败 → 诊断 Agent → 重画关键帧 + 重写脚本 → 重新提交成功
  const alley = p.nodes.find((n) => n.title === '暗巷')!;
  const seg1 = alley.segments[0];
  assert.equal(seg1.repairs?.length, 1);
  const rec = seg1.repairs![0];
  assert.equal(rec.category, 'output_copyright');
  assert.equal(rec.by, 'llm');
  assert.deepEqual(rec.actions.map((a) => a.type), ['regenerate_keyframe', 'rewrite_script']);
  assert.equal(videoTasks.filter((t) => t.prompt.includes('暗巷·片段1')).length, 2, '修复后重新提交');
  const diag = llmCalls.find((c) => c.name === 'diagnose')!;
  assert.match(diag.user, /OutputVideoSensitiveContentDetected\.PolicyViolation/);
  assert.ok(imageBodies.some((b) => String(b.prompt).includes('修改要求：人物面孔更具原创辨识度')), '关键帧按诊断要求重画');
  assert.ok(st.log.some((l) => l.message.includes('诊断（诊断 Agent）')));
  assert.equal(st.stages.videos.status, 'done');
});

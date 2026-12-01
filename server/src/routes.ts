import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Material, Project, VideoModelKey, VideoParams } from '../../shared/types';
import { VIDEO_MODELS } from '../../shared/models';
import { deriveTaskType, tokenizeMaterials } from '../../shared/compiler';
import { newProject, uid } from '../../shared/graph';
import { DASHSCOPE_REGIONS, UPLOAD_DIR, getFfmpeg, publicSettings, saveStored, settings, type SettingsPatch as SettingsPatchType } from './config';
import * as db from './db';
import { listChannelModels, llmAvailable, llmJson, llmLabel } from './llm';
import { LLM_CHANNELS, type LlmChannelKey } from '../../shared/llm';
import { runGraph, runPlan, runReviseNode, runScript, runStoryboard, scriptRequestForSegment, type Emit } from './harness/stages';
import { ensureRequiredPanels, runAssetDesign, runKeyframePlan } from './harness/visual';
import { applyAssetDesign, applyKeyframePlan } from '../../shared/apply';
import * as pipeline from './pipeline/runner';
import { generateAssetImage, generateKeyframeImage } from './pipeline/images';
import { generateImage, imageAvailable } from './image/seedream';
import { createGeneration, pollOnce } from './video/service';
import { buildDemoProject } from './demo';

const run = promisify(execFile);
export const api = express.Router();

// ---------- 工具 ----------
/** NDJSON 流式响应：{type:'status'|'progress'|'result'|'error'} 每行一个事件 */
async function stream(res: Response, fn: (emit: Emit) => Promise<unknown>) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const send = (o: unknown) => res.write(JSON.stringify(o) + '\n');
  let lastProgress = 0;
  const emit: Emit = (ev) => {
    if (ev.type === 'progress') {
      const now = Date.now();
      if (now - lastProgress < 250) return;
      lastProgress = now;
    }
    send(ev);
  };
  const heartbeat = setInterval(() => send({ type: 'ping' }), 15000);
  try {
    const data = await fn(emit);
    send({ type: 'result', data });
  } catch (e) {
    send({ type: 'error', message: (e as Error).message });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
}

const wrap = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => async (req: Request, res: Response) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e) {
    if (!res.headersSent) res.status(400).json({ error: (e as Error).message });
  }
};

// ---------- 元信息 / 设置 ----------
api.get('/health', (_req, res) => res.json({ ok: true }));

api.get(
  '/meta',
  wrap(async () => ({ models: VIDEO_MODELS, settings: await publicSettings(), llm: { available: llmAvailable(), label: llmLabel() } })),
);

api.get('/settings', wrap(() => publicSettings()));

const PROTOCOLS = ['openai-chat', 'anthropic-messages', 'bedrock-invoke'] as const;
const CHANNEL_KEYS = Object.keys(LLM_CHANNELS) as [LlmChannelKey, ...LlmChannelKey[]];
const KEY_FIELDS = ['arkApiKey', 'anthropicApiKey', 'deepseekApiKey', 'moonshotApiKey', 'geziApiKey', 'bedrockApiKey', 'awsAccessKeyId', 'awsSecretAccessKey', 'awsSessionToken'] as const;

const SettingsPatch = z.object({
  llmChannel: z.enum(['auto', 'none', ...CHANNEL_KEYS]).optional(),
  llmModels: z
    .partialRecord(z.enum(CHANNEL_KEYS), z.object({ model: z.string(), protocol: z.enum(PROTOCOLS).optional(), endpoint: z.string().optional() }))
    .optional(),
  llmEndpoints: z.partialRecord(z.enum(CHANNEL_KEYS), z.partialRecord(z.enum(PROTOCOLS), z.string())).optional(),
  bedrockMantleRegion: z.string().regex(/^[a-z0-9-]*$/, 'AWS 区域格式如 us-east-1').optional(),
  bedrockRuntimeRegion: z.string().regex(/^[a-z0-9-]*$/, 'AWS 区域格式如 us-east-1').optional(),
  ...Object.fromEntries(KEY_FIELDS.map((k) => [k, z.string().optional()])),
  sandApiKey: z.string().optional(),
  dashscopeApiKey: z.string().optional(),
  dashscopeWorkspaceId: z.string().regex(/^[A-Za-z0-9-]*$/, '业务空间 ID 只包含字母、数字与连字符').optional(),
  dashscopeRegion: z.enum(['', ...DASHSCOPE_REGIONS] as [string, ...string[]]).optional(),
  dashscopeBaseUrl: z.string().optional(),
  arkBaseUrl: z.string().optional(),
  sandBaseUrl: z.string().optional(),
  publicBaseUrl: z.string().optional(),
  modelIds: z.record(z.string(), z.string()).optional(),
  imageModelId: z.string().optional(),
  mockVideo: z.boolean().nullable().optional(),
  clearKeys: z.array(z.enum([...KEY_FIELDS, 'sandApiKey', 'dashscopeApiKey'])).optional(),
});
api.put(
  '/settings',
  wrap(async (req) => {
    const patch = SettingsPatch.parse(req.body) as SettingsPatchType;
    saveStored(patch);
    return publicSettings();
  }),
);

/** 拉取渠道在线模型列表 */
api.post(
  '/llm/models',
  wrap(async (req) => {
    const channel = z.enum(CHANNEL_KEYS).parse(req.body?.channel);
    return { models: await listChannelModels(channel) };
  }),
);

api.post(
  '/settings/test',
  wrap(async (req) => {
    const target = String(req.body?.target);
    const s = settings();
    if (target === 'llm') {
      const channel = req.body?.channel ? z.enum(CHANNEL_KEYS).parse(req.body.channel) : undefined;
      const t0 = Date.now();
      const r = await llmJson({
        name: 'ping',
        system: '你是连通性测试助手。只输出 JSON。',
        user: '请回复 ok=true，并用一句中文问好。',
        schema: z.object({ ok: z.boolean(), reply: z.string() }),
        effort: 'low',
        maxTokens: 8000,
        channel,
      });
      return { ok: true, message: `${llmLabel(channel)}（${r.model}，${((Date.now() - t0) / 1000).toFixed(1)}s${r.repaired ? '，经过一次修复' : ''}）：${r.data.reply}` };
    }
    if (target === 'ark') {
      if (!s.arkApiKey) throw new Error('未配置 ARK_API_KEY');
      const r = await fetch(`${s.arkBaseUrl}/contents/generations/tasks?page_size=1`, { headers: { Authorization: `Bearer ${s.arkApiKey}` } });
      if (!r.ok) throw new Error(`方舟返回 ${r.status}：${(await r.text()).slice(0, 200)}`);
      return { ok: true, message: '火山方舟视频接口连通正常' };
    }
    if (target === 'image') {
      if (s.imageMode === 'off') throw new Error('未配置火山方舟 API Key');
      const t0 = Date.now();
      const r = await generateImage({ prompt: '产品摄影：一只白色陶瓷马克杯放在浅色木桌上，柔和的自然窗光，背景简洁，画面中不要出现文字', refs: [], size: '1280x720', caption: '生图测试' });
      return { ok: true, message: `${s.imageMode === 'mock' ? '模拟模式：已生成占位图' : `Seedream 生图正常（${r.model}，${((Date.now() - t0) / 1000).toFixed(1)}s）`}：${r.url}` };
    }
    if (target === 'sand') {
      if (!s.sandApiKey) throw new Error('未配置 SAND_API_KEY');
      const r = await fetch(`${s.sandBaseUrl}/v2/generations/1`, { headers: { Authorization: `Bearer ${s.sandApiKey}` } });
      if (r.status === 401 || r.status === 403) throw new Error(`Sand AI 鉴权失败（${r.status}）`);
      return { ok: true, message: `Sand AI 接口可达（HTTP ${r.status}，404 表示鉴权通过但任务不存在）` };
    }
    if (target === 'dashscope') {
      if (!s.dashscopeApiKey) throw new Error('未配置 DASHSCOPE_API_KEY');
      // 查询一个不存在的任务：鉴权失败返回 401/403，鉴权通过时返回任务状态 UNKNOWN 或 4xx 参数错误
      const r = await fetch(`${s.dashscopeBaseUrl}/tasks/00000000-0000-0000-0000-000000000000`, { headers: { Authorization: `Bearer ${s.dashscopeApiKey}` } });
      const text = await r.text();
      if (r.status === 401 || r.status === 403) throw new Error(`百炼鉴权失败（${r.status}）：${text.slice(0, 200)}`);
      return { ok: true, message: `百炼接口可达（${s.dashscopeBaseUrl}，HTTP ${r.status}）` };
    }
    throw new Error('未知测试目标');
  }),
);

// ---------- 项目 ----------
api.get('/projects', wrap(() => db.listProjects()));

api.post(
  '/projects',
  wrap((req) => {
    const body = (req.body ?? {}) as Partial<Project>;
    const p = newProject({ ...body, id: uid('proj'), createdAt: Date.now(), updatedAt: Date.now() });
    return db.saveProject(p);
  }),
);

api.post('/projects/demo', wrap(() => db.saveProject(buildDemoProject())));

api.post(
  '/projects/import',
  wrap((req) => {
    const p = req.body as Project;
    if (!p || !Array.isArray(p.nodes) || !p.plan) throw new Error('不是有效的项目 JSON');
    const copy: Project = { ...p, id: uid('proj'), title: `${p.title}（导入）`, updatedAt: Date.now() };
    return db.saveProject(copy);
  }),
);

api.get(
  '/projects/:id',
  wrap((req) => {
    const p = db.getProject(String(req.params.id));
    if (!p) throw new Error('项目不存在');
    return p;
  }),
);

/** 浏览器保存：按修订号做乐观并发控制；冲突时返回 409 与服务端最新版本，由浏览器合并本地改动后重试 */
api.put('/projects/:id', (req, res) => {
  const p = req.body as Project;
  if (!p || p.id !== req.params.id) return void res.status(400).json({ error: '项目 ID 不匹配' });
  p.updatedAt = Date.now();
  try {
    const saved = db.saveProjectChecked(p);
    res.json({ ok: true, updatedAt: saved.updatedAt, rev: saved.rev });
  } catch (e) {
    if (e instanceof db.RevConflict) return void res.status(409).json({ error: 'conflict', project: e.current });
    res.status(400).json({ error: (e as Error).message });
  }
});

api.get(
  '/projects/:id/rev',
  wrap((req) => {
    const rev = db.projectRev(String(req.params.id));
    if (rev === null) throw new Error('项目不存在');
    return { rev };
  }),
);

// ---------- 创作流水线（服务端后台执行） ----------
const STAGE_KEYS = ['plan', 'story', 'review_story', 'storyboard', 'assets', 'keyframes', 'review_keyframes', 'scripts', 'videos'] as const;
const PipelineOptionsBody = z.object({ autoApprove: z.boolean().optional(), generateVideos: z.boolean().optional(), maxRepairs: z.number().int().min(0).max(10).optional() });

api.get(
  '/projects/:id/pipeline',
  wrap((req) => {
    const id = String(req.params.id);
    const rev = db.projectRev(id);
    if (rev === null) throw new Error('项目不存在');
    return { pipeline: pipeline.getState(id), running: pipeline.isRunning(id), rev };
  }),
);

api.post(
  '/projects/:id/pipeline/start',
  wrap((req) => {
    const b = z
      .object({
        from: z.enum(STAGE_KEYS).optional(),
        single: z.boolean().optional(),
        force: z.array(z.enum(STAGE_KEYS)).optional(),
        instruction: z.string().optional(),
        options: PipelineOptionsBody.optional(),
      })
      .parse(req.body ?? {});
    return pipeline.startPipeline(String(req.params.id), b);
  }),
);

api.post('/projects/:id/pipeline/stop', wrap((req) => pipeline.stopPipeline(String(req.params.id))));

api.post(
  '/projects/:id/pipeline/options',
  wrap((req) => pipeline.updateOptions(String(req.params.id), PipelineOptionsBody.parse(req.body ?? {}))),
);

api.post(
  '/projects/:id/pipeline/approve',
  wrap((req) => {
    const b = z.object({ stage: z.enum(['review_story', 'review_keyframes']), resume: z.boolean().optional() }).parse(req.body ?? {});
    return pipeline.approve(String(req.params.id), b.stage, b.resume ?? true);
  }),
);

// ---------- 生图（元素参考图 / 关键帧画格），结果直接写入服务端项目 ----------
api.post(
  '/projects/:id/images/asset',
  wrap(async (req) => {
    const b = z.object({ assetId: z.string(), role: z.enum(['face', 'profile', 'outfit', 'full', 'scene', 'scene_reverse', 'plan', 'ref']), instruction: z.string().optional() }).parse(req.body ?? {});
    const image = await generateAssetImage(String(req.params.id), b.assetId, b.role, b.instruction);
    return { image, rev: db.projectRev(String(req.params.id)) };
  }),
);

api.post(
  '/projects/:id/images/keyframe',
  wrap(async (req) => {
    const b = z.object({ nodeId: z.string(), keyframeId: z.string(), instruction: z.string().optional() }).parse(req.body ?? {});
    await generateKeyframeImage(String(req.params.id), b.nodeId, b.keyframeId, b.instruction);
    return { ok: true, rev: db.projectRev(String(req.params.id)) };
  }),
);

/** 重新规划某个节点的关键帧画格并生成图片（流式进度） */
api.post('/projects/:id/keyframes/plan', (req, res) =>
  stream(res, async (emit) => {
    const id = String(req.params.id);
    const nodeId = String(req.body?.nodeId ?? '');
    const project = db.getProject(id);
    const node = project?.nodes.find((n) => n.id === nodeId);
    if (!project || !node) throw new Error('节点不存在');
    const kfs = llmAvailable() ? (await runKeyframePlan(project, nodeId, emit, req.body?.instruction)).keyframes : ensureRequiredPanels(project, node, []);
    db.updateProject(id, (d) => applyKeyframePlan(d, nodeId, kfs));
    if (imageAvailable()) {
      emit({ type: 'status', message: `生成 ${kfs.length} 张画格…` });
      await Promise.all(kfs.map((k) => generateKeyframeImage(id, nodeId, k.id).catch(() => undefined)));
    }
    return { count: kfs.length, rev: db.projectRev(id) };
  }),
);

/** 元素设计（按剧本设计外观与音色），结果直接写入服务端项目 */
api.post('/projects/:id/assets/design', (req, res) =>
  stream(res, async (emit) => {
    const id = String(req.params.id);
    const project = db.getProject(id);
    if (!project) throw new Error('项目不存在');
    if (!llmAvailable()) throw new Error('需要先配置创作 Agent 的 LLM');
    const r = await runAssetDesign(project, emit);
    db.updateProject(id, (d) => applyAssetDesign(d, r));
    return { updated: r.updates.length, added: r.added.length, llm: r.llm, rev: db.projectRev(id) };
  }),
);

api.delete(
  '/projects/:id',
  wrap((req) => {
    db.deleteProject(String(req.params.id));
    return { ok: true };
  }),
);

// ---------- 上传 ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } });
const ALLOWED = /^(image\/(png|jpe?g|webp|gif|bmp|tiff|heic|heif)|video\/(mp4|quicktime)|audio\/(mpeg|mp3|wav|x-wav|wave))$/;

async function probeDuration(p: string): Promise<number | null> {
  const ff = await getFfmpeg();
  if (!ff) return null;
  try {
    await run(ff, ['-i', p], { timeout: 20_000 });
  } catch (e) {
    const m = String((e as { stderr?: string }).stderr ?? '').match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return null;
}

api.post(
  '/uploads',
  upload.single('file'),
  wrap(async (req) => {
    const f = req.file;
    if (!f) throw new Error('缺少文件');
    if (!ALLOWED.test(f.mimetype)) throw new Error(`不支持的文件类型：${f.mimetype}（图片 jpg/png/webp…，视频 mp4/mov，音频 mp3/wav）`);
    const sha = crypto.createHash('sha256').update(f.buffer).digest('hex');
    const kind = f.mimetype.split('/')[0];
    const existing = db.findUploadBySha(sha);
    if (existing) return { id: existing.id, url: `/files/${existing.rel_path}`, mime: existing.mime, kind: existing.kind, name: f.originalname, durationSec: existing.duration };
    const id = uid('up');
    const ext = path.extname(f.originalname).toLowerCase() || '.' + f.mimetype.split('/')[1].replace('quicktime', 'mov').replace('mpeg', 'mp3').replace('jpeg', 'jpg');
    const rel = `uploads/${id}${ext}`;
    const abs = path.join(UPLOAD_DIR, `${id}${ext}`);
    fs.writeFileSync(abs, f.buffer);
    const duration = kind === 'image' ? null : await probeDuration(abs);
    db.insertUpload({ id, sha256: sha, name: Buffer.from(f.originalname, 'latin1').toString('utf8'), mime: f.mimetype, size: f.size, rel_path: rel, kind, duration, created_at: Date.now() });
    return { id, url: `/files/${rel}`, mime: f.mimetype, kind, name: Buffer.from(f.originalname, 'latin1').toString('utf8'), durationSec: duration };
  }),
);

// ---------- Harness（创作 Agent） ----------
api.post('/harness/plan', (req, res) =>
  stream(res, (emit) => {
    const b = req.body ?? {};
    if (!String(b.idea ?? '').trim()) throw new Error('请先输入创意');
    return runPlan({ idea: String(b.idea), scale: b.scale ?? 'mini', visualStyle: b.visualStyle, genre: b.genre, ratio: b.ratio }, emit);
  }),
);

api.post('/harness/graph', (req, res) => stream(res, (emit) => runGraph(req.body.project as Project, emit, req.body.instruction)));

api.post('/harness/storyboard', (req, res) =>
  stream(res, (emit) => runStoryboard(req.body.project as Project, String(req.body.nodeId), emit, req.body.instruction)),
);

api.post('/harness/script', (req, res) =>
  stream(res, (emit) => {
    const { project, nodeId, segmentId, instruction, answers } = req.body ?? {};
    const r = scriptRequestForSegment(project as Project, nodeId, segmentId, { instruction, answers });
    return runScript(r, emit);
  }),
);

api.post('/harness/revise-node', (req, res) =>
  stream(res, (emit) => runReviseNode(req.body.project as Project, String(req.body.nodeId), String(req.body.instruction ?? ''), emit)),
);

/** 提示词工坊：任意朴素提示词 + 素材 → 标准化脚本 */
api.post('/harness/studio', (req, res) =>
  stream(res, (emit) => {
    const b = req.body ?? {};
    const materials = tokenizeMaterials((b.materials ?? []) as Material[]);
    const model = (b.model ?? 'seedance-2.0-fast') as VideoModelKey;
    return runScript(
      {
        model,
        durationSec: Number(b.durationSec ?? 8),
        visualStyle: String(b.visualStyle ?? ''),
        beat: String(b.text ?? ''),
        materials,
        taskType: deriveTaskType(materials),
        characters: (b.characters ?? []) as { name: string; features: string; voice: string }[],
        scene: null,
        answers: b.answers,
        instruction: b.instruction,
        previous: b.previous ?? null,
        effort: b.effort,
      },
      emit,
    );
  }),
);

// ---------- 生成任务 ----------
const GenBody = z.object({
  projectId: z.string().nullable().optional(),
  nodeId: z.string().nullable().optional(),
  segmentId: z.string().nullable().optional(),
  prompt: z.string(),
  taskType: z.enum(['t2v', 'reference', 'first_frame', 'first_last_frame', 'edit', 'extend']),
  params: z.object({
    model: z.enum(Object.keys(VIDEO_MODELS) as [VideoModelKey, ...VideoModelKey[]]),
    duration: z.number(),
    ratio: z.string(),
    resolution: z.string(),
    generateAudio: z.boolean(),
    watermark: z.boolean().default(false),
    seed: z.number().optional(),
    enhancePrompt: z.boolean().optional(),
  }),
  inputs: z.array(
    z.object({
      kind: z.enum(['image', 'video', 'audio']),
      role: z.enum(['reference_image', 'first_frame', 'last_frame', 'reference_video', 'reference_audio']),
      ref: z.string(),
      token: z.string(),
      label: z.string(),
    }),
  ),
});

api.post(
  '/generations',
  wrap(async (req) => {
    const b = GenBody.parse(req.body);
    return createGeneration({ ...b, params: b.params as VideoParams });
  }),
);

api.get(
  '/generations',
  wrap((req) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : undefined;
    return db.listGenerations({ projectId, studio: req.query.studio === '1', limit: Number(req.query.limit ?? 500) });
  }),
);

api.get(
  '/generations/:id',
  wrap((req) => {
    const g = db.getGeneration(String(req.params.id));
    if (!g) throw new Error('任务不存在');
    return g;
  }),
);

api.post('/generations/:id/refresh', wrap(async (req) => pollOnce(String(req.params.id), true)));

api.delete(
  '/generations/:id',
  wrap((req) => {
    db.deleteGeneration(String(req.params.id));
    return { ok: true };
  }),
);

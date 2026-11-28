// 编译器 / Lint / 剧情树工具的单元测试
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Material } from '../../shared/types';
import {
  buildRuleScript,
  deriveTaskType,
  effectiveMaterials,
  emptyScript,
  lintPrompt,
  renderPrompt,
  tokenizeMaterials,
} from '../../shared/compiler';
import { applyEffects, choiceAvailable, initVars, newChoice, newNode, newProject, newSegment, previousSegment, validateProject } from '../../shared/graph';
import { resolveInputs } from '../../shared/inputs';

const img = (id: string, purpose: Material['purpose'], label = ''): Material => ({ id, kind: 'image', source: { type: 'url', url: `https://x/${id}.png` }, purpose, label });
const vid = (id: string, purpose: Material['purpose']): Material => ({ id, kind: 'video', source: { type: 'url', url: `https://x/${id}.mp4` }, purpose, label: '' });
const aud = (id: string): Material => ({ id, kind: 'audio', source: { type: 'url', url: `https://x/${id}.mp3` }, purpose: 'voice', label: '' });

test('素材按同类顺序编号', () => {
  const t = tokenizeMaterials([img('a', 'face'), vid('v', 'camera'), img('b', 'full'), aud('s')]);
  assert.deepEqual(t.map((x) => x.token), ['图片1', '视频1', '图片2', '音频1']);
});

test('任务类型判定', () => {
  assert.equal(deriveTaskType([]), 't2v');
  assert.equal(deriveTaskType([img('a', 'face')]), 'reference');
  assert.equal(deriveTaskType([img('a', 'first_frame')]), 'first_frame');
  assert.equal(deriveTaskType([img('a', 'first_frame'), img('b', 'last_frame')]), 'first_last_frame');
  assert.equal(deriveTaskType([vid('v', 'edit_target')]), 'edit');
  assert.equal(deriveTaskType([vid('v', 'extend_target'), img('a', 'style')]), 'extend');
  // 首帧承接（严格）会丢弃其他参考
  assert.equal(deriveTaskType([img('a', 'face')], 'first_frame', true), 'first_frame');
  assert.equal(effectiveMaterials([img('a', 'face')], 'first_frame', true).length, 1);
  // 参考承接：上一片段尾帧排在最前，成为 @图片1
  const eff = tokenizeMaterials(effectiveMaterials([img('a', 'face')], 'reference', true));
  assert.equal(eff[0].source.type, 'prevLastFrame');
  assert.equal(eff[1].token, '图片2');
  assert.equal(deriveTaskType([img('a', 'face')], 'reference', true), 'reference');
});

test('路径 B 三段论渲染 + 约束包', () => {
  const s = emptyScript('reference');
  s.path = 'B';
  s.setting = '傍晚悬崖竹林，烟雨江湖电影感';
  s.subjectDefs = ['将@图片1中的红衣女子定义为女主'];
  s.shots = [
    { camera: '缓慢推近', shotSize: '中景', text: '镜头从女主侧面中景缓慢推进，她拿起酒壶喝酒' },
    { camera: '固定镜头', shotSize: '特写', text: '镜头1：女主神情转为冷冽' },
  ];
  s.style = '冷调低饱和，电影胶片质感';
  s.packs.antiTwin = true;
  const p = renderPrompt(s, { materials: tokenizeMaterials([img('a', 'character')]) });
  const paras = p.split('\n\n');
  assert.equal(paras.length, 3);
  assert.match(paras[1], /^镜头1：镜头从女主/);
  assert.match(paras[1], /\n镜头2：女主神情/); // 去掉了模型自带的「镜头1：」前缀
  assert.match(paras[2], /不要生成水印/);
  assert.match(paras[2], /双胞胎/);
  assert.match(paras[2], /保持无字幕/);
});

test('参考模式自动补「首帧为@图片N」', () => {
  const mats = tokenizeMaterials(effectiveMaterials([img('a', 'face', '林夏')], 'reference', true));
  const s = emptyScript('reference');
  s.body = '林夏@图片2 抬头看向门口';
  const p = renderPrompt(s, { materials: mats });
  assert.match(p, /首帧为@图片1/);
});

test('promptOverride 优先', () => {
  const s = emptyScript();
  s.body = 'x';
  s.promptOverride = '手写提示词';
  assert.equal(renderPrompt(s, { materials: [] }), '手写提示词');
});

test('Lint 规则', () => {
  const ctx = { model: 'seedance-2.0-fast' as const, materials: tokenizeMaterials([img('a', 'face')]), taskType: 'reference' as const, characterCount: 2, visualStyle: '2D 日漫风格', durationSec: 10 };
  const bad = '镜头1：0-3s 镜头缓慢推近同时向右平移，@图片1跑向门口，参考@图片3的衣服，她非常开心。asset-123';
  const rules = new Set(lintPrompt(bad, ctx).map((i) => i.rule));
  for (const r of ['镜头顺序优先于绝对时间', '一镜一运镜', '断句防歧义', '素材引用越界', 'Asset ID 屏蔽', '水印/Logo 兜底', '字幕兜底', '双胞胎兜底', '风格锚定', '情绪外化']) assert.ok(rules.has(r), `缺少规则 ${r}`);
  const editCtx = { ...ctx, materials: tokenizeMaterials([vid('v', 'edit_target')]), taskType: 'edit' as const };
  assert.ok(lintPrompt('参考@视频1，把香水换成面霜', editCtx).some((i) => i.rule === '任务类型误判'));
  const audioOnly = { ...ctx, materials: tokenizeMaterials([aud('s')]) };
  assert.ok(lintPrompt('x', audioOnly).some((i) => i.rule === '素材组合' && i.level === 'error'));
  assert.ok(!lintPrompt('x', { ...audioOnly, model: 'magi-2' }).some((i) => i.rule === '素材组合'));
  assert.ok(lintPrompt('x', { ...ctx, durationSec: 20 }).some((i) => i.rule === '时长'));
  assert.ok(!lintPrompt('x', { ...ctx, model: 'magi-2', durationSec: 20 }).some((i) => i.rule === '时长'));
});

test('规则引擎改写：情绪外化 + 分镜拆分 + 主体绑定', () => {
  const mats = tokenizeMaterials([img('a', 'face', '林夏（大头照）'), img('b', 'full', '林夏（全身照）'), img('c', 'scene', '便利店')]);
  const s = buildRuleScript({ beat: '林夏走进便利店，然后她非常紧张地看向门口', materials: mats, characters: [{ name: '林夏', features: '齐肩短发' }], visualStyle: '电影写实', taskType: 'reference' });
  assert.equal(s.path, 'B');
  assert.match(s.subjectDefs[0], /林夏的面部特征参考@图片1（大头照），妆造参考@图片2（全身照）/);
  assert.ok(s.materialNotes.some((n) => n.includes('@图片3')));
  assert.ok(s.shots.some((x) => /眼神闪躲|敲击/.test(x.text)));
  const p = renderPrompt(s, { materials: mats });
  assert.ok(!lintPrompt(p, { model: 'seedance-2.0-fast', materials: mats, taskType: 'reference', characterCount: 1, visualStyle: '电影写实', durationSec: 8 }).some((i) => i.level === 'error'));
});

test('首帧任务不在提示词中引用图片', () => {
  const mats = tokenizeMaterials(effectiveMaterials([], 'first_frame', true));
  const s = buildRuleScript({ beat: '男人转身走进雨里', materials: mats, characters: [], visualStyle: '', taskType: 'first_frame' });
  assert.ok(!/图片\d/.test(renderPrompt(s, { materials: mats })));
});

test('剧情树：条件、数值、承接与校验', () => {
  const p = newProject();
  p.variables = [{ id: 'v1', name: '信任', type: 'number', initial: 0, min: 0, max: 5, description: '' }];
  const a = newNode({ kind: 'start', title: 'A' });
  const b = newNode({ title: 'B' });
  const e = newNode({ kind: 'ending', title: 'E', endingType: 'good' });
  const orphan = newNode({ title: '孤岛' });
  a.choices = [newChoice({ label: '去B', targetId: b.id, effects: [{ varId: 'v1', op: 'add', value: 9 }] })];
  b.choices = [newChoice({ label: '结局', targetId: e.id, conditions: [{ varId: 'v1', op: '>=', value: 3 }] })];
  a.segments = [newSegment({ title: 'a1' }), newSegment({ title: 'a2' })];
  b.segments = [newSegment({ title: 'b1' })];
  p.nodes = [a, b, e, orphan];
  p.startNodeId = a.id;
  const vars = applyEffects(a.choices[0].effects, initVars(p.variables), p.variables);
  assert.equal(vars.v1, 5); // 被 max 截断
  assert.ok(choiceAvailable(b.choices[0], vars));
  assert.ok(!choiceAvailable(b.choices[0], initVars(p.variables)));
  assert.equal(previousSegment(p, a.id, a.segments[1].id)?.segment.title, 'a1');
  assert.equal(previousSegment(p, b.id, b.segments[0].id)?.segment.title, 'a2'); // 唯一父节点的最后片段
  const issues = validateProject(p);
  assert.ok(issues.some((i) => i.nodeId === orphan.id && i.level === 'warn'));
  assert.ok(issues.some((i) => i.nodeId === orphan.id && i.level === 'error')); // 死路
});

test('请求输入解析：首帧模式与参考模式的 role', () => {
  const mats = tokenizeMaterials(effectiveMaterials([img('a', 'last_frame')], 'first_frame', true));
  const r = resolveInputs(null, mats, 'first_last_frame', 'gen_prev');
  assert.deepEqual(r.inputs.map((i) => [i.role, i.ref]), [['first_frame', 'gen:gen_prev:lastFrame'], ['last_frame', 'https://x/a.png']]);
  const r2 = resolveInputs(null, tokenizeMaterials([img('a', 'face'), vid('v', 'camera'), aud('s')]), 'reference', null);
  assert.deepEqual(r2.inputs.map((i) => i.role), ['reference_image', 'reference_video', 'reference_audio']);
  const r3 = resolveInputs(null, tokenizeMaterials(effectiveMaterials([], 'reference', true)), 'first_frame', null);
  assert.equal(r3.missing.length, 1);
});

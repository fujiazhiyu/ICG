// 剧情树工具：工厂函数、条件求值、结构校验（参考 filmgame 的全局校验与造化工坊的连线规则）
import type {
  Choice,
  Condition,
  Effect,
  Project,
  Segment,
  Shot,
  StoryNode,
  ValidationIssue,
  Variable,
} from './types';

export function uid(prefix = ''): string {
  const r = Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  return prefix ? `${prefix}_${r}` : r;
}

export function newShot(partial: Partial<Shot> = {}): Shot {
  return { id: uid('shot'), camera: '', shotSize: '', angle: '', action: '', location: '', dialogue: [], sfx: '', music: '', ...partial };
}

export function newSegment(partial: Partial<Segment> = {}): Segment {
  return {
    id: uid('seg'),
    title: '片段',
    beat: '',
    durationSec: 8,
    shots: [],
    materials: [],
    continuity: 'none',
    script: null,
    params: {},
    takeIds: [],
    selectedTakeId: null,
    ...partial,
  };
}

export function newChoice(partial: Partial<Choice> = {}): Choice {
  return { id: uid('ch'), label: '继续', targetId: null, conditions: [], condMode: 'all', lockMode: 'lock', effects: [], ...partial };
}

export function newNode(partial: Partial<StoryNode> = {}): StoryNode {
  return {
    id: uid('node'),
    title: '新节点',
    kind: 'story',
    synopsis: '',
    sceneId: null,
    characterIds: [],
    segments: [],
    choices: [],
    position: { x: 0, y: 0 },
    ...partial,
  };
}

export function newProject(partial: Partial<Project> = {}): Project {
  const now = Date.now();
  return {
    id: uid('proj'),
    title: '未命名互动影游',
    createdAt: now,
    updatedAt: now,
    plan: { logline: '', genre: '', theme: '', world: '', tone: '', visualStyle: '电影写实风格', scale: 'mini', idea: '' },
    settings: { ratio: '16:9', defaultModel: 'seedance-2.0-fast', resolution: '720p', defaultDuration: 8, generateAudio: true, watermark: false },
    assets: [],
    variables: [],
    nodes: [],
    startNodeId: null,
    cover: null,
    ...partial,
  };
}

// ---------------- 条件与变量 ----------------
export type VarState = Record<string, number>;

export function initVars(vars: Variable[]): VarState {
  const s: VarState = {};
  for (const v of vars) s[v.id] = v.initial;
  return s;
}

export function evalCondition(c: Condition, state: VarState): boolean {
  const v = state[c.varId] ?? 0;
  switch (c.op) {
    case '>=': return v >= c.value;
    case '<=': return v <= c.value;
    case '>': return v > c.value;
    case '<': return v < c.value;
    case '==': return v === c.value;
    case '!=': return v !== c.value;
  }
}

export function choiceAvailable(ch: Choice, state: VarState): boolean {
  if (!ch.conditions.length) return true;
  const r = ch.conditions.map((c) => evalCondition(c, state));
  return ch.condMode === 'any' ? r.some(Boolean) : r.every(Boolean);
}

export function applyEffects(effects: Effect[], state: VarState, vars: Variable[]): VarState {
  const next = { ...state };
  for (const e of effects) {
    const def = vars.find((v) => v.id === e.varId);
    let val = e.op === 'add' ? (next[e.varId] ?? 0) + e.value : e.value;
    if (def?.type === 'flag') val = val ? 1 : 0;
    if (def?.min !== undefined && def.min !== null) val = Math.max(def.min, val);
    if (def?.max !== undefined && def.max !== null) val = Math.min(def.max, val);
    next[e.varId] = val;
  }
  return next;
}

export function describeCondition(c: Condition, vars: Variable[]): string {
  const v = vars.find((x) => x.id === c.varId);
  if (v?.type === 'flag') return `${v.name}${c.value ? '为是' : '为否'}`;
  return `${v?.name ?? '?'} ${c.op} ${c.value}`;
}

export function describeEffect(e: Effect, vars: Variable[]): string {
  const v = vars.find((x) => x.id === e.varId);
  if (v?.type === 'flag') return `${v.name} → ${e.value ? '是' : '否'}`;
  return e.op === 'add' ? `${v?.name ?? '?'} ${e.value >= 0 ? '+' : ''}${e.value}` : `${v?.name ?? '?'} = ${e.value}`;
}

// ---------------- 图结构 ----------------
export function parentsOf(project: Project, nodeId: string): StoryNode[] {
  return project.nodes.filter((n) => n.choices.some((c) => c.targetId === nodeId));
}

/** 片段承接的「上一段」：同节点前一片段；首片段则取唯一父节点的最后一个片段 */
export function previousSegment(project: Project, nodeId: string, segmentId: string): { node: StoryNode; segment: Segment } | null {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const idx = node.segments.findIndex((s) => s.id === segmentId);
  if (idx > 0) return { node, segment: node.segments[idx - 1] };
  const parents = parentsOf(project, nodeId).filter((p) => p.segments.length > 0);
  if (parents.length === 1) {
    const p = parents[0];
    return { node: p, segment: p.segments[p.segments.length - 1] };
  }
  return null;
}

export function reachableFrom(project: Project, startId: string | null): Set<string> {
  const seen = new Set<string>();
  if (!startId) return seen;
  const stack = [startId];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = project.nodes.find((x) => x.id === id);
    n?.choices.forEach((c) => c.targetId && stack.push(c.targetId));
  }
  return seen;
}

function findCycle(project: Project): string[] | null {
  const color = new Map<string, number>();
  const parent = new Map<string, string>();
  for (const start of project.nodes) {
    if (color.get(start.id)) continue;
    const stack: [string, number][] = [[start.id, 0]];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [id, i] = top;
      if (i === 0) color.set(id, 1);
      const n = project.nodes.find((x) => x.id === id);
      const targets = (n?.choices || []).map((c) => c.targetId).filter(Boolean) as string[];
      if (i < targets.length) {
        top[1] += 1;
        const t = targets[i];
        if (color.get(t) === 1) {
          const cyc = [t];
          let cur = id;
          while (cur !== t && cur) {
            cyc.push(cur);
            cur = parent.get(cur)!;
          }
          return cyc.reverse();
        }
        if (!color.get(t)) {
          parent.set(t, id);
          stack.push([t, 0]);
        }
      } else {
        color.set(id, 2);
        stack.pop();
      }
    }
  }
  return null;
}

export function validateProject(project: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const ids = new Set(project.nodes.map((n) => n.id));
  const varIds = new Set(project.variables.map((v) => v.id));
  if (!project.nodes.length) return [{ level: 'info', message: '剧情树为空，先生成或添加节点' }];
  const start = project.startNodeId && ids.has(project.startNodeId) ? project.startNodeId : null;
  if (!start) issues.push({ level: 'error', message: '未设置开场节点' });
  const reach = reachableFrom(project, start);
  const endings = project.nodes.filter((n) => n.kind === 'ending');
  if (!endings.length) issues.push({ level: 'warn', message: '没有任何结局节点' });

  for (const n of project.nodes) {
    if (start && !reach.has(n.id)) issues.push({ level: 'warn', nodeId: n.id, message: `「${n.title}」从开场不可达（未接线）` });
    if (n.kind !== 'ending' && n.choices.length === 0) issues.push({ level: 'error', nodeId: n.id, message: `「${n.title}」不是结局但没有任何出口（剧情死路）` });
    if (n.kind === 'ending' && n.choices.length > 0) issues.push({ level: 'warn', nodeId: n.id, message: `结局「${n.title}」仍有选项，玩家会继续游玩` });
    for (const c of n.choices) {
      if (!c.targetId) issues.push({ level: 'error', nodeId: n.id, message: `「${n.title}」的选项「${c.label}」未连接目标节点` });
      else if (!ids.has(c.targetId)) issues.push({ level: 'error', nodeId: n.id, message: `「${n.title}」的选项「${c.label}」指向不存在的节点` });
      for (const cond of c.conditions) if (!varIds.has(cond.varId)) issues.push({ level: 'error', nodeId: n.id, message: `选项「${c.label}」的条件引用了已删除的变量` });
      for (const e of c.effects) if (!varIds.has(e.varId)) issues.push({ level: 'error', nodeId: n.id, message: `选项「${c.label}」的数值变化引用了已删除的变量` });
    }
    const visible = n.choices.filter((c) => !c.conditions.length || c.lockMode === 'lock');
    if (n.kind !== 'ending' && n.choices.length > 0 && visible.length === 0)
      issues.push({ level: 'warn', nodeId: n.id, message: `「${n.title}」的所有选项都带隐藏条件，玩家可能无路可走` });
    if (!n.segments.length) issues.push({ level: 'info', nodeId: n.id, message: `「${n.title}」还没有分镜片段` });
    for (const s of n.segments) {
      if (!s.script) issues.push({ level: 'info', nodeId: n.id, segmentId: s.id, message: `「${n.title} / ${s.title}」尚未生成视频脚本` });
      else if (!s.selectedTakeId) issues.push({ level: 'info', nodeId: n.id, segmentId: s.id, message: `「${n.title} / ${s.title}」尚未生成视频` });
    }
  }
  const cyc = findCycle(project);
  if (cyc) {
    const names = cyc.map((id) => project.nodes.find((n) => n.id === id)?.title ?? id);
    issues.push({ level: 'warn', message: `检测到循环：${names.join(' → ')} → ${names[0]}（请确认循环带有退出条件）` });
  }
  return issues;
}

/** 自动布局：按 BFS 层级从左到右排列 */
export function autoLayout(project: Project): Project {
  const start = project.startNodeId ?? project.nodes[0]?.id;
  const level = new Map<string, number>();
  if (start) {
    const q: string[] = [start];
    level.set(start, 0);
    while (q.length) {
      const id = q.shift()!;
      const n = project.nodes.find((x) => x.id === id);
      for (const c of n?.choices || []) {
        if (c.targetId && !level.has(c.targetId)) {
          level.set(c.targetId, (level.get(id) ?? 0) + 1);
          q.push(c.targetId);
        }
      }
    }
  }
  let maxL = Math.max(0, ...level.values());
  const rows = new Map<number, number>();
  const nodes = project.nodes.map((n) => {
    let l = level.get(n.id);
    if (l === undefined) l = ++maxL;
    const r = rows.get(l) ?? 0;
    rows.set(l, r + 1);
    return { ...n, position: { x: l * 340, y: r * 210 } };
  });
  // 垂直居中
  const byLevel = new Map<number, StoryNode[]>();
  nodes.forEach((n) => {
    const l = Math.round(n.position.x / 340);
    byLevel.set(l, [...(byLevel.get(l) || []), n]);
  });
  const maxRows = Math.max(...[...byLevel.values()].map((v) => v.length));
  byLevel.forEach((list) => {
    const offset = ((maxRows - list.length) * 210) / 2;
    list.forEach((n) => (n.position.y += offset));
  });
  return { ...project, nodes };
}

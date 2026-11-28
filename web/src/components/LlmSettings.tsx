// 设置页 ·「创作 Agent · LLM」：渠道选择、各渠道凭证 / Endpoint / 区域、模型选择（预置 / 在线列表 / 自定义）与连通性测试
import { CheckCircle2, ChevronDown, ChevronRight, ExternalLink, ListRestart, PlugZap, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { LlmKeyField, PublicSettings } from '../../../shared/types';
import {
  LLM_CHANNELS,
  LLM_CHANNEL_LIST,
  PROTOCOL_LABEL,
  channelProtocols,
  fillRegion,
  findModelSpec,
  type LlmChannel,
  type LlmChannelKey,
  type LlmModelSpec,
  type LlmProtocol,
} from '../../../shared/llm';
import { api } from '../lib/api';
import { Badge, Button, Field, Input, Section, Select, cx } from './ui';

export interface LlmChoiceForm {
  model: string;
  protocol?: LlmProtocol;
  endpoint?: string;
  custom?: boolean;
}

export interface LlmForm {
  mode: string;
  models: Record<LlmChannelKey, LlmChoiceForm>;
  endpoints: Record<LlmChannelKey, Partial<Record<LlmProtocol, string>>>;
  regions: { mantle: string; runtime: string };
  keys: Partial<Record<LlmKeyField, string>>;
  clearKeys: LlmKeyField[];
}

const CHANNEL_KEY_FIELD: Partial<Record<LlmChannelKey, { field: LlmKeyField; label: string; placeholder: string }>> = {
  deepseek: { field: 'deepseekApiKey', label: 'DeepSeek API Key', placeholder: 'sk-…' },
  moonshot: { field: 'moonshotApiKey', label: 'Moonshot API Key', placeholder: 'sk-…' },
  anthropic: { field: 'anthropicApiKey', label: 'Anthropic API Key', placeholder: 'sk-ant-…' },
  gezi: { field: 'geziApiKey', label: '格子 API Key', placeholder: 'sk-…（控制台 → API 密钥）' },
};

const isPreset = (ch: LlmChannelKey, model: string, protocol?: LlmProtocol) =>
  LLM_CHANNELS[ch].models.some((m) => m.id === model && (!protocol || m.protocol === protocol));

export function initLlmForm(s: PublicSettings): LlmForm {
  const models = {} as LlmForm['models'];
  const endpoints = {} as LlmForm['endpoints'];
  for (const ch of LLM_CHANNEL_LIST) {
    const c = s.llm.channels[ch.key].choice;
    models[ch.key] = { model: c.model, protocol: c.protocol, endpoint: c.endpoint ?? '', custom: !isPreset(ch.key, c.model, c.protocol) };
    endpoints[ch.key] = { ...s.llm.channels[ch.key].endpointOverrides };
  }
  return { mode: s.llm.mode, models, endpoints, regions: { ...s.llm.regions }, keys: {}, clearKeys: [] };
}

/** 只提交与服务端不同的字段，避免把默认模型"钉死"在 settings.json 里 */
export function buildLlmPatch(s: PublicSettings, f: LlmForm): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (f.mode !== s.llm.mode) patch.llmChannel = f.mode;
  const llmModels: Record<string, unknown> = {};
  const llmEndpoints: Record<string, unknown> = {};
  for (const ch of LLM_CHANNEL_LIST) {
    const cur = s.llm.channels[ch.key];
    const m = f.models[ch.key];
    const protocol = m.custom ? (m.protocol ?? channelProtocols(ch)[0]) : undefined;
    const next = { model: m.model.trim(), ...(protocol ? { protocol } : {}), ...(m.endpoint?.trim() ? { endpoint: m.endpoint.trim() } : {}) };
    const prev = { model: cur.choice.model, ...(cur.choice.protocol ? { protocol: cur.choice.protocol } : {}), ...(cur.choice.endpoint ? { endpoint: cur.choice.endpoint } : {}) };
    if (next.model && JSON.stringify(next) !== JSON.stringify(prev)) llmModels[ch.key] = next;
    const eps: Record<string, string> = {};
    for (const p of channelProtocols(ch)) {
      const v = (f.endpoints[ch.key][p] ?? '').trim();
      if (v !== (cur.endpointOverrides[p] ?? '')) eps[p] = v;
    }
    if (Object.keys(eps).length) llmEndpoints[ch.key] = eps;
  }
  if (Object.keys(llmModels).length) patch.llmModels = llmModels;
  if (Object.keys(llmEndpoints).length) patch.llmEndpoints = llmEndpoints;
  if (f.regions.mantle !== s.llm.regions.mantle) patch.bedrockMantleRegion = f.regions.mantle.trim();
  if (f.regions.runtime !== s.llm.regions.runtime) patch.bedrockRuntimeRegion = f.regions.runtime.trim();
  for (const [k, v] of Object.entries(f.keys)) if (v?.trim()) patch[k] = v.trim();
  if (f.clearKeys.length) patch.clearKeys = f.clearKeys;
  return patch;
}

type TestState = { ok: boolean; message: string; loading?: boolean };

/** 与 Field 相同的排版，但外层不是 <label>：右侧放按钮时，按钮不会变成标签的关联控件 */
function Row({ label, hint, right, children }: { label: string; hint?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium tracking-wide text-ink-300">{label}</span>
        {right}
      </div>
      {children}
      {hint && <div className="mt-1 text-[11px] leading-snug text-ink-400">{hint}</div>}
    </div>
  );
}

function SpecSummary({ spec }: { spec: LlmModelSpec }) {
  const structured =
    spec.protocol !== 'openai-chat'
      ? 'output_config.format（JSON Schema）'
      : spec.structured === 'json_schema'
        ? `response_format=json_schema（strict）${spec.schemaStreaming ? '' : '，非流式'}`
        : spec.structured === 'json_object'
          ? 'response_format=json_object + 提示词附 Schema'
          : '提示词约束 + 本地校验';
  const effort = spec.effort ? `${spec.protocol === 'openai-chat' ? 'reasoning_effort' : 'output_config.effort'}：低 ${spec.effort.low} / 中 ${spec.effort.medium} / 高 ${spec.effort.high}` : '不传推理强度参数';
  const tokens = spec.protocol === 'openai-chat' ? `${spec.maxTokensParam}=${spec.defaultMaxTokens}（上限 ${spec.maxOutput}）` : `max_tokens=${spec.defaultMaxTokens}（上限 ${spec.maxOutput}）`;
  return (
    <div className="space-y-0.5 rounded-lg border border-ink-700/60 bg-ink-900/40 px-2.5 py-2 text-[11px] leading-relaxed text-ink-300">
      <div>
        <span className="text-ink-400">协议：</span>
        {PROTOCOL_LABEL[spec.protocol]}
      </div>
      <div>
        <span className="text-ink-400">结构化输出：</span>
        {structured}
      </div>
      <div>
        <span className="text-ink-400">推理强度：</span>
        {effort}
      </div>
      <div>
        <span className="text-ink-400">输出长度：</span>
        {tokens}
      </div>
      {spec.note && <div className="text-amber-200/80">{spec.note}</div>}
      <div className="text-ink-500">参数被渠道拒绝（400）时自动降级：JSON Schema → JSON 模式 → 提示词约束。</div>
    </div>
  );
}

export function LlmSettings({
  s,
  form,
  setForm,
  saveFirst,
}: {
  s: PublicSettings;
  form: LlmForm;
  setForm: (fn: (f: LlmForm) => LlmForm) => void;
  /** 测试 / 拉取模型前先保存当前修改；返回最新设置 */
  saveFirst: () => Promise<PublicSettings | null>;
}) {
  const [open, setOpen] = useState<LlmChannelKey | null>(s.llm.channel);
  const [tests, setTests] = useState<Partial<Record<LlmChannelKey, TestState>>>({});
  const [fetched, setFetched] = useState<Partial<Record<LlmChannelKey, { id: string; protocol: LlmProtocol }[]>>>({});
  const [fetching, setFetching] = useState<LlmChannelKey | null>(null);

  const setModel = (ch: LlmChannelKey, patch: Partial<LlmChoiceForm>) => setForm((f) => ({ ...f, models: { ...f.models, [ch]: { ...f.models[ch], ...patch } } }));
  const setEndpoint = (ch: LlmChannelKey, p: LlmProtocol, v: string) => setForm((f) => ({ ...f, endpoints: { ...f.endpoints, [ch]: { ...f.endpoints[ch], [p]: v } } }));
  const setKey = (k: LlmKeyField, v: string) => setForm((f) => ({ ...f, keys: { ...f.keys, [k]: v }, clearKeys: f.clearKeys.filter((x) => x !== k) }));
  const toggleClear = (k: LlmKeyField) => setForm((f) => ({ ...f, clearKeys: f.clearKeys.includes(k) ? f.clearKeys.filter((x) => x !== k) : [...f.clearKeys, k], keys: { ...f.keys, [k]: '' } }));

  const test = async (ch: LlmChannelKey) => {
    setTests((x) => ({ ...x, [ch]: { ok: false, message: '保存并测试中…', loading: true } }));
    try {
      await saveFirst();
      const r = await api.testSettings('llm', ch);
      setTests((x) => ({ ...x, [ch]: r }));
    } catch (e) {
      setTests((x) => ({ ...x, [ch]: { ok: false, message: (e as Error).message } }));
    }
  };

  const fetchModels = async (ch: LlmChannelKey) => {
    setFetching(ch);
    try {
      await saveFirst();
      const r = await api.llmModels(ch);
      setFetched((x) => ({ ...x, [ch]: r.models }));
      setTests((x) => ({ ...x, [ch]: { ok: true, message: `已拉取 ${r.models.length} 个模型，可在模型下拉框中选择` } }));
    } catch (e) {
      setTests((x) => ({ ...x, [ch]: { ok: false, message: (e as Error).message } }));
    } finally {
      setFetching(null);
    }
  };

  const keyInput = (field: LlmKeyField, label: string, placeholder: string, hint?: string) => {
    const has = s.llm.keys[field];
    const clearing = form.clearKeys.includes(field);
    return (
      <Row
        label={label}
        hint={hint}
        right={
          <span className="flex items-center gap-1.5">
            {clearing ? <Badge tone="red">保存后清除</Badge> : has ? <Badge tone="green">已配置</Badge> : <Badge tone="amber">未配置</Badge>}
            {has && (
              <button type="button" className="text-[11px] text-ink-400 hover:text-rose-300" onClick={() => toggleClear(field)}>
                {clearing ? '撤销' : '清除'}
              </button>
            )}
          </span>
        }
      >
        <Input type="password" autoComplete="off" aria-label={label} value={form.keys[field] ?? ''} onChange={(e) => setKey(field, e.target.value)} placeholder={has ? '••••••（留空则不修改）' : placeholder} />
      </Row>
    );
  };

  const credentials = (ch: LlmChannel) => {
    if (ch.key === 'ark')
      return (
        <div className="text-[11px] text-ink-300">
          使用下方「火山方舟 · Seedance 2.0」中的 ARK API Key（与视频生成共用）：{s.hasArkKey ? <Badge tone="green">已配置</Badge> : <Badge tone="amber">未配置</Badge>}
        </div>
      );
    const single = CHANNEL_KEY_FIELD[ch.key];
    if (single) return keyInput(single.field, single.label, single.placeholder);
    const regionKey = ch.region === 'mantle' ? 'mantle' : 'runtime';
    return (
      <div className="space-y-3">
        <div className="text-[11px] leading-relaxed text-ink-400">
          Bedrock 两种鉴权二选一：<b className="text-ink-200">Bedrock API Key</b>（Authorization: Bearer，优先）或 <b className="text-ink-200">AWS 访问密钥</b>（SigV4 签名，服务名 {ch.key === 'bedrock-mantle' ? 'bedrock-mantle' : 'bedrock'}）。凭证在 Mantle 与 Runtime 之间共用。
        </div>
        {keyInput('bedrockApiKey', 'Bedrock API Key', 'ABSK…', '短期 Key 仅在生成它的区域有效；IAM 身份需有 bedrock:InvokeModel（Runtime）或 bedrock-mantle:CreateInference（Mantle）权限')}
        <div className="grid grid-cols-2 gap-3">
          {keyInput('awsAccessKeyId', 'AWS Access Key ID', 'AKIA…')}
          {keyInput('awsSecretAccessKey', 'AWS Secret Access Key', 'Secret Access Key')}
        </div>
        {keyInput('awsSessionToken', 'AWS Session Token（临时凭证，可选）', '可选')}
        <Field label={`AWS 区域（${ch.key === 'bedrock-mantle' ? 'Mantle' : 'Runtime'}）`} hint={ch.key === 'bedrock-mantle' ? 'GPT-6 系列在 Mantle 上仅 us-east-1 可用（GPT-6 Astra 另含 us-west-2）' : '跨区域推理配置文件（global./us.）需从已启用的源区域发起，如 us-east-1'}>
          <Input value={form.regions[regionKey]} onChange={(e) => setForm((f) => ({ ...f, regions: { ...f.regions, [regionKey]: e.target.value } }))} placeholder="us-east-1" />
        </Field>
      </div>
    );
  };

  const modelPicker = (ch: LlmChannel) => {
    const m = form.models[ch.key];
    const protocols = channelProtocols(ch);
    const online = (fetched[ch.key] ?? []).filter((x) => !ch.models.some((p) => p.id === x.id));
    const selectValue = m.custom ? (online.some((x) => x.id === m.model) ? `online:${m.model}` : '__custom') : m.model;
    const spec = findModelSpec(ch.key, m.model || ch.defaultModel, m.custom ? (m.protocol ?? protocols[0]) : undefined);
    return (
      <div className="space-y-3">
        <Row
          label="模型"
          right={
            ch.canListModels ? (
              <Button size="xs" variant="ghost" icon={<ListRestart className="size-3.5" />} loading={fetching === ch.key} onClick={() => void fetchModels(ch.key)}>
                拉取在线模型列表
              </Button>
            ) : undefined
          }
        >
          <Select
            aria-label="模型"
            value={selectValue}
            onChange={(e) => {
              const v = e.target.value;
              if (v === '__custom') setModel(ch.key, { custom: true, model: m.custom ? m.model : '', protocol: m.protocol ?? protocols[0] });
              else if (v.startsWith('online:')) {
                const item = online.find((x) => `online:${x.id}` === v)!;
                setModel(ch.key, { custom: true, model: item.id, protocol: item.protocol });
              } else setModel(ch.key, { custom: false, model: v, protocol: undefined });
            }}
          >
            <optgroup label="预置模型（参数已按官方文档配置）">
              {ch.models.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label} · {x.id}
                </option>
              ))}
            </optgroup>
            {online.length > 0 && (
              <optgroup label="在线模型列表">
                {online.map((x) => (
                  <option key={x.id} value={`online:${x.id}`}>
                    {x.id}
                  </option>
                ))}
              </optgroup>
            )}
            <option value="__custom">自定义模型 ID…</option>
          </Select>
        </Row>
        {m.custom && selectValue === '__custom' && (
          <div className={cx('grid gap-3', protocols.length > 1 ? 'grid-cols-[1fr_200px]' : 'grid-cols-1')}>
            <Field label="自定义模型 ID" hint={ch.key === 'ark' ? '方舟模型 ID（如 doubao-seed-2-1-pro-260915）或推理接入点 ID（ep-…）' : '与渠道控制台显示的名称一字不差'}>
              <Input value={m.model} onChange={(e) => setModel(ch.key, { model: e.target.value })} placeholder="model id" />
            </Field>
            {protocols.length > 1 && (
              <Field label="调用协议">
                <Select value={m.protocol ?? protocols[0]} onChange={(e) => setModel(ch.key, { protocol: e.target.value as LlmProtocol })}>
                  {protocols.map((p) => (
                    <option key={p} value={p}>
                      {PROTOCOL_LABEL[p]}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}
        <SpecSummary spec={spec} />
        <Field label="仅此模型的 Endpoint（可选）" hint="填写后优先于下方渠道 Endpoint，用于修正个别模型的路径（如 Mantle 上部分模型走 /v1 而非 /openai/v1）">
          <Input value={m.endpoint ?? ''} onChange={(e) => setModel(ch.key, { endpoint: e.target.value })} placeholder={s.llm.channels[ch.key].endpoints[spec.protocol] ?? ''} />
        </Field>
      </div>
    );
  };

  const endpointsEditor = (ch: LlmChannel) => {
    const region = ch.region === 'mantle' ? form.regions.mantle : form.regions.runtime;
    return (
      <div className="space-y-3">
        {channelProtocols(ch).map((p) => {
          const def = ch.key === 'ark' ? s.arkBaseUrl : fillRegion(ch.endpoints[p]!, region || 'us-east-1');
          return (
            <Field key={p} label={`${PROTOCOL_LABEL[p]} Endpoint`} hint={`留空使用默认：${def}${ch.region ? '（{region} 会替换为区域）' : ''}`}>
              <Input value={form.endpoints[ch.key][p] ?? ''} onChange={(e) => setEndpoint(ch.key, p, e.target.value)} placeholder={ch.endpoints[p]} />
            </Field>
          );
        })}
      </div>
    );
  };

  const effective = s.llm.channel ? LLM_CHANNELS[s.llm.channel] : null;

  return (
    <Section title="创作 Agent · LLM" right={<Badge tone={s.llm.channel ? 'accent' : 'amber'}>当前：{s.llm.label}</Badge>}>
      <div className="space-y-3">
        <Field label="使用渠道" hint="自动：按 火山方舟 → Anthropic → DeepSeek → Kimi → 格子 → Bedrock Runtime → Bedrock Mantle 的顺序，使用第一个已配置凭证的渠道">
          <Select value={form.mode} onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value }))}>
            <option value="auto">自动{s.llm.mode === 'auto' && effective ? `（当前：${effective.label}）` : ''}</option>
            <option value="none">不使用 LLM（仅规则引擎）</option>
            {LLM_CHANNEL_LIST.map((ch) => (
              <option key={ch.key} value={ch.key}>
                {ch.label}
                {s.llm.channels[ch.key].configured ? '' : '（未配置凭证）'}
              </option>
            ))}
          </Select>
        </Field>

        <div className="divide-y divide-ink-700/60 overflow-hidden rounded-lg border border-ink-700/60">
          {LLM_CHANNEL_LIST.map((ch) => {
            const st = s.llm.channels[ch.key];
            const isOpen = open === ch.key;
            const active = s.llm.channel === ch.key;
            const m = form.models[ch.key];
            const t = tests[ch.key];
            return (
              <div key={ch.key} className={cx(active && 'bg-accent-500/5')}>
                <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-ink-700/30" onClick={() => setOpen(isOpen ? null : ch.key)}>
                  {isOpen ? <ChevronDown className="size-3.5 text-ink-400" /> : <ChevronRight className="size-3.5 text-ink-400" />}
                  <span className="text-xs font-medium text-ink-100">{ch.label}</span>
                  <span className="hidden text-[11px] text-ink-400 sm:inline">{ch.vendor}</span>
                  <span className="ml-auto flex items-center gap-1.5">
                    <span className="max-w-[180px] truncate font-mono text-[10px] text-ink-400">{m.model}</span>
                    {active && <Badge tone="accent">使用中</Badge>}
                    {st.configured ? <Badge tone="green">已配置</Badge> : <Badge tone="neutral">未配置</Badge>}
                  </span>
                </button>
                {isOpen && (
                  <div className="space-y-4 border-t border-ink-700/40 px-3 py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-400">
                      <span>鉴权：{ch.auth}</span>
                      <a className="inline-flex items-center gap-0.5 text-accent-300 hover:underline" href={ch.docs} target="_blank" rel="noreferrer">
                        官方文档 <ExternalLink className="size-3" />
                      </a>
                    </div>
                    {credentials(ch)}
                    {modelPicker(ch)}
                    {endpointsEditor(ch)}
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" icon={<PlugZap className="size-3.5" />} loading={t?.loading} onClick={() => void test(ch.key)}>
                        保存并测试
                      </Button>
                      {form.mode !== ch.key && (
                        <Button size="sm" variant="ghost" onClick={() => setForm((f) => ({ ...f, mode: ch.key }))}>
                          设为创作 Agent 渠道
                        </Button>
                      )}
                    </div>
                    {t && (
                      <div className={cx('flex items-start gap-1.5 text-xs', t.loading ? 'text-ink-300' : t.ok ? 'text-emerald-300' : 'text-rose-300')}>
                        {!t.loading && (t.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> : <XCircle className="mt-0.5 size-3.5 shrink-0" />)}
                        <span className="break-all">{t.message}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </Section>
  );
}

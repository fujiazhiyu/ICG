import { CheckCircle2, KeyRound, PlugZap, Save, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PublicSettings, VideoModelKey } from '../../../shared/types';
import { MODEL_LIST } from '../../../shared/models';
import { IMAGE_MODELS } from '../../../shared/images';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { Badge, Button, Field, Input, Section, Select, cx, useToast } from '../components/ui';
import { LlmSettings, buildLlmPatch, initLlmForm, type LlmForm } from '../components/LlmSettings';

export default function Settings() {
  const { refresh } = useMeta();
  const toast = useToast();
  const [s, setS] = useState<PublicSettings | null>(null);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [llmForm, setLlmForm] = useState<LlmForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [tests, setTests] = useState<Record<string, { ok: boolean; message: string; loading?: boolean }>>({});

  const reset = (x: PublicSettings) => {
    setS(x);
    setForm({
      arkBaseUrl: x.arkBaseUrl,
      sandBaseUrl: x.sandBaseUrl,
      publicBaseUrl: x.publicBaseUrl,
      modelIds: x.modelIds,
      imageModelId: x.image.modelId,
      mockVideo: 'keep',
      arkApiKey: '',
      sandApiKey: '',
      dashscopeApiKey: '',
      dashscopeWorkspaceId: x.dashscopeWorkspaceId,
      dashscopeRegion: x.dashscopeRegion,
      dashscopeBaseUrl: x.dashscopeBaseUrlOverride,
    });
    setLlmForm(initLlmForm(x));
  };
  useEffect(() => {
    api.settings().then(reset);
  }, []);
  if (!s || !llmForm) return null;
  const f = (k: string) => (form[k] as string) ?? '';
  const set = (k: string, v: unknown) => setForm((x) => ({ ...x, [k]: v }));

  const save = async (silent = false): Promise<PublicSettings | null> => {
    setSaving(true);
    try {
      const patch: Record<string, unknown> = { ...form, ...buildLlmPatch(s, llmForm) };
      if (patch.mockVideo === 'keep') delete patch.mockVideo;
      else if (patch.mockVideo === 'auto') patch.mockVideo = null;
      else patch.mockVideo = patch.mockVideo === 'on';
      for (const k of ['arkApiKey', 'sandApiKey', 'dashscopeApiKey']) if (!patch[k]) delete patch[k];
      const next = await api.saveSettings(patch);
      reset(next);
      await refresh();
      if (!silent) toast('设置已保存', 'success');
      return next;
    } catch (e) {
      toast((e as Error).message, 'error');
      if (silent) throw e;
      return null;
    } finally {
      setSaving(false);
    }
  };

  const test = async (t: 'ark' | 'sand' | 'image' | 'dashscope') => {
    setTests((x) => ({ ...x, [t]: { ok: false, message: '测试中…', loading: true } }));
    try {
      const r = await api.testSettings(t);
      setTests((x) => ({ ...x, [t]: r }));
    } catch (e) {
      setTests((x) => ({ ...x, [t]: { ok: false, message: (e as Error).message } }));
    }
  };
  const TestRow = ({ t }: { t: string }) =>
    tests[t] ? (
      <div className={cx('mt-2 flex items-start gap-1.5 text-xs', tests[t].loading ? 'text-ink-300' : tests[t].ok ? 'text-emerald-300' : 'text-rose-300')}>
        {!tests[t].loading && (tests[t].ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> : <XCircle className="mt-0.5 size-3.5 shrink-0" />)}
        {tests[t].message}
      </div>
    ) : null;
  const KeyState = ({ has }: { has: boolean }) => (has ? <Badge tone="green">已配置</Badge> : <Badge tone="amber">未配置</Badge>);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-4 px-6 py-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold">设置</h1>
            <p className="mt-1 text-xs text-ink-400">密钥仅保存在服务端 data/settings.json（优先级高于 .env），不会回传到浏览器。</p>
          </div>
          <Button variant="primary" icon={<Save className="size-4" />} loading={saving} onClick={() => void save()}>
            保存
          </Button>
        </div>

        <LlmSettings s={s} form={llmForm} setForm={(fn) => setLlmForm((x) => (x ? fn(x) : x))} saveFirst={() => save(true)} />

        <Section title="火山方舟 · Seedance 2.0" right={<KeyState has={s.hasArkKey} />}>
          <div className="space-y-3">
            <Field label="ARK API Key" hint="在方舟控制台「API Key 管理」获取；需先开通 Seedance 2.0 Fast / Mini 模型">
              <Input type="password" value={f('arkApiKey')} onChange={(e) => set('arkApiKey', e.target.value)} placeholder={s.hasArkKey ? '••••••（留空则不修改）' : 'ARK API Key'} />
            </Field>
            <Field label="Base URL">
              <Input value={f('arkBaseUrl')} onChange={(e) => set('arkBaseUrl', e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              {(['seedance-2.0-fast', 'seedance-2.0-mini'] as VideoModelKey[]).map((k) => (
                <Field key={k} label={`${k} Model ID`}>
                  <Input value={(form.modelIds as Record<string, string>)?.[k] ?? ''} onChange={(e) => set('modelIds', { ...(form.modelIds as object), [k]: e.target.value })} />
                </Field>
              ))}
            </div>
            <Field label="PUBLIC_BASE_URL（可选）" hint="Seedance 的参考视频只接受公网 URL。若需用本地上传的视频做参考/编辑/延长，请把本服务部署到公网并填写外部访问地址，如 https://studio.example.com">
              <Input value={f('publicBaseUrl')} onChange={(e) => set('publicBaseUrl', e.target.value)} placeholder="https://…" />
            </Field>
            <Button size="sm" variant="outline" icon={<PlugZap className="size-3.5" />} onClick={() => void test('ark')}>
              测试方舟视频接口
            </Button>
            <TestRow t="ark" />
          </div>
        </Section>

        <Section
          title="生图 · Seedream（元素参考图 / 关键帧）"
          right={<Badge tone={s.image.mode === 'real' ? 'green' : s.image.mode === 'mock' ? 'amber' : 'neutral'}>{s.image.mode === 'real' ? '已启用' : s.image.mode === 'mock' ? '模拟模式（占位图）' : '未配置方舟 Key'}</Badge>}
        >
          <div className="space-y-3">
            <div className="text-[11px] leading-relaxed text-ink-400">
              与 Seedance 共用上方的火山方舟 API Key，调用 <code>POST /images/generations</code>。需要先在方舟控制台「开通管理」开通所选 Seedream 模型。模拟视频模式下也会改用占位图，不产生费用。
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="生图模型">
                <Select value={IMAGE_MODELS.some((m) => m.id === f('imageModelId')) ? f('imageModelId') : '__custom'} onChange={(e) => set('imageModelId', e.target.value === '__custom' ? '' : e.target.value)}>
                  {IMAGE_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} · {m.note}
                    </option>
                  ))}
                  <option value="__custom">自定义 Model ID / Endpoint ID…</option>
                </Select>
              </Field>
              <Field label="Model ID">
                <Input value={f('imageModelId')} onChange={(e) => set('imageModelId', e.target.value)} placeholder="doubao-seedream-… 或 ep-…" />
              </Field>
            </div>
            <Button size="sm" variant="outline" icon={<PlugZap className="size-3.5" />} disabled={s.image.mode === 'off'} onClick={() => void save(true).then(() => test('image'))}>
              保存并测试生图（生成 1 张 1280×720 测试图，按量计费）
            </Button>
            <TestRow t="image" />
          </div>
        </Section>

        <Section title="Sand AI · MAGI-2" right={<KeyState has={s.hasSandKey} />}>
          <div className="space-y-3">
            <Field label="SAND API Key" hint="Sand AI 开放平台（platform.sand.ai）创建；MAGI-2 目前为邀请制 Beta">
              <Input type="password" value={f('sandApiKey')} onChange={(e) => set('sandApiKey', e.target.value)} placeholder={s.hasSandKey ? '••••••（留空则不修改）' : 'SAND API Key'} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Base URL">
                <Input value={f('sandBaseUrl')} onChange={(e) => set('sandBaseUrl', e.target.value)} />
              </Field>
              <Field label="MAGI-2 Model ID">
                <Input value={(form.modelIds as Record<string, string>)?.['magi-2'] ?? ''} onChange={(e) => set('modelIds', { ...(form.modelIds as object), 'magi-2': e.target.value })} />
              </Field>
            </div>
            <Button size="sm" variant="outline" icon={<PlugZap className="size-3.5" />} onClick={() => void test('sand')}>
              测试 Sand AI 接口
            </Button>
            <TestRow t="sand" />
          </div>
        </Section>

        <Section title="阿里云百炼 · 万相 3.0 / 2.7" right={<KeyState has={s.hasDashscopeKey} />}>
          <div className="space-y-3">
            <Field label="DASHSCOPE API Key" hint="在百炼控制台「API Key」页面创建；Key、业务空间与地域必须属于同一地域，跨地域调用会失败">
              <Input type="password" value={f('dashscopeApiKey')} onChange={(e) => set('dashscopeApiKey', e.target.value)} placeholder={s.hasDashscopeKey ? '••••••（留空则不修改）' : 'sk-…'} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="业务空间 ID" hint="百炼控制台业务空间详情页可查。万相 3.0 的官方文档只列出业务空间专属域名">
                <Input value={f('dashscopeWorkspaceId')} onChange={(e) => set('dashscopeWorkspaceId', e.target.value)} placeholder="留空则使用旧版公共域名" />
              </Field>
              <Field label="地域">
                <Select value={f('dashscopeRegion') || 'cn-beijing'} onChange={(e) => set('dashscopeRegion', e.target.value)}>
                  {[
                    ['cn-beijing', '华北2（北京）'],
                    ['ap-southeast-1', '新加坡'],
                    ['ap-northeast-1', '日本（东京）'],
                    ['eu-central-1', '德国（法兰克福）'],
                    ['us-east-1', '美国（弗吉尼亚）'],
                    ['cn-hongkong', '中国香港'],
                  ].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l} · {v}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Base URL（可选，覆盖上面两项）" hint={`当前生效：${s.dashscopeBaseUrl}`}>
              <Input value={f('dashscopeBaseUrl')} onChange={(e) => set('dashscopeBaseUrl', e.target.value)} placeholder="https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/api/v1" />
            </Field>
            <div className="grid grid-cols-3 gap-3">
              {(
                [
                  ['wan3.0-video', '万相 3.0 Model ID'],
                  ['wan3.0-video-prime', '万相 3.0 Prime Model ID'],
                  ['wan2.7', '万相 2.7 Model ID 前缀'],
                ] as [VideoModelKey, string][]
              ).map(([k, l]) => (
                <Field key={k} label={l}>
                  <Input value={(form.modelIds as Record<string, string>)?.[k] ?? ''} onChange={(e) => set('modelIds', { ...(form.modelIds as object), [k]: e.target.value })} />
                </Field>
              ))}
            </div>
            <div className="text-[11px] leading-relaxed text-ink-400">
              万相 2.7 填前缀即可，平台按任务自动拼成 <code>-t2v</code> / <code>-i2v</code> / <code>-r2v</code> / <code>-videoedit</code>。本地视频与音频素材会上传到百炼免费临时存储（48 小时有效）；配置了 PUBLIC_BASE_URL 时改用公网地址。
            </div>
            <Button size="sm" variant="outline" icon={<PlugZap className="size-3.5" />} onClick={() => void save(true).then(() => test('dashscope'))}>
              保存并测试百炼接口
            </Button>
            <TestRow t="dashscope" />
          </div>
        </Section>

        <Section title="模拟视频模式" right={<Badge tone={s.mockVideo ? 'amber' : 'green'}>{s.mockVideo ? '当前：模拟' : '当前：真实生成'}</Badge>}>
          <Field label="视频生成方式" hint="模拟模式不调用任何视频模型，用分镜预演卡片代替视频，便于在没有 Key 时走通创作与试玩全流程">
            <Select value={f('mockVideo')} onChange={(e) => set('mockVideo', e.target.value)}>
              <option value="keep">保持当前</option>
              <option value="auto">自动（未配置任何视频 Key 时模拟）</option>
              <option value="on">强制模拟</option>
              <option value="off">真实生成</option>
            </Select>
          </Field>
          <div className="mt-2 text-[11px] text-ink-400">ffmpeg：{s.ffmpeg ? '可用（用于 MAGI-2 / 万相尾帧抽取与素材时长探测）' : '不可用'}</div>
        </Section>

        <Section title="视频模型能力" right={<KeyRound className="size-4 text-ink-400" />}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-ink-400">
                <tr className="border-b border-ink-700">
                  <th className="py-1.5 pr-3 font-medium">模型</th>
                  <th className="pr-3 font-medium">分辨率</th>
                  <th className="pr-3 font-medium">时长</th>
                  <th className="pr-3 font-medium">参考上限（图/视频/音频）</th>
                  <th className="font-medium">计费</th>
                </tr>
              </thead>
              <tbody>
                {MODEL_LIST.map((m) => (
                  <tr key={m.key} className="border-b border-ink-700/50 align-top">
                    <td className="py-2 pr-3">
                      <div className="font-medium text-ink-100">{m.label}</div>
                      <div className="text-[10px] text-ink-400">{m.vendor}</div>
                    </td>
                    <td className="pr-3">{m.resolutions.join(' / ')}</td>
                    <td className="pr-3">{m.durationRange.join('–')}s</td>
                    <td className="pr-3">
                      {m.maxImages} / {m.maxVideos} / {m.maxAudios}
                    </td>
                    <td>{m.pricing}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      </div>
    </div>
  );
}

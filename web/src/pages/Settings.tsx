import { CheckCircle2, KeyRound, PlugZap, Save, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PublicSettings, VideoModelKey } from '../../../shared/types';
import { MODEL_LIST } from '../../../shared/models';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { Badge, Button, Field, Input, Section, Select, cx, useToast } from '../components/ui';

export default function Settings() {
  const { refresh } = useMeta();
  const toast = useToast();
  const [s, setS] = useState<PublicSettings | null>(null);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [tests, setTests] = useState<Record<string, { ok: boolean; message: string; loading?: boolean }>>({});

  useEffect(() => {
    api.settings().then((x) => {
      setS(x);
      setForm({ llmProvider: 'keep', arkLlmModel: x.arkLlmModel, anthropicModel: x.anthropicModel, arkBaseUrl: x.arkBaseUrl, sandBaseUrl: x.sandBaseUrl, publicBaseUrl: x.publicBaseUrl, modelIds: x.modelIds, mockVideo: 'keep' });
    });
  }, []);
  if (!s) return null;
  const f = (k: string) => (form[k] as string) ?? '';
  const set = (k: string, v: unknown) => setForm((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      const patch: Record<string, unknown> = { ...form };
      if (patch.llmProvider === 'keep') delete patch.llmProvider;
      if (patch.mockVideo === 'keep') delete patch.mockVideo;
      else if (patch.mockVideo === 'auto') patch.mockVideo = null;
      else patch.mockVideo = patch.mockVideo === 'on';
      for (const k of ['arkApiKey', 'sandApiKey', 'anthropicApiKey']) if (!patch[k]) delete patch[k];
      const next = await api.saveSettings(patch);
      setS(next);
      setForm((x) => ({ ...x, arkApiKey: '', sandApiKey: '', anthropicApiKey: '' }));
      await refresh();
      toast('设置已保存', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const test = async (t: 'llm' | 'ark' | 'sand') => {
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
          <Button variant="primary" icon={<Save className="size-4" />} loading={saving} onClick={save}>
            保存
          </Button>
        </div>

        <Section title="创作 Agent · LLM" right={<Badge tone="accent">当前：{s.llmProvider === 'ark' ? `Doubao · ${s.arkLlmModel}` : s.llmProvider === 'anthropic' ? `Claude · ${s.anthropicModel}` : '未配置'}</Badge>}>
          <div className="space-y-3">
            <Field label="LLM 提供方" hint="自动：有火山方舟 Key 时用 Doubao（与 Seedance 共用一个 Key），否则用 Claude">
              <Select value={f('llmProvider')} onChange={(e) => set('llmProvider', e.target.value)}>
                <option value="keep">保持当前（{s.llmProvider}）</option>
                <option value="auto">自动</option>
                <option value="ark">火山方舟 Doubao</option>
                <option value="anthropic">Anthropic Claude</option>
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Doubao 模型 ID" hint="方舟控制台模型列表中的 Model ID 或 Endpoint ID">
                <Input value={f('arkLlmModel')} onChange={(e) => set('arkLlmModel', e.target.value)} />
              </Field>
              <Field label="Claude 模型 ID">
                <Input value={f('anthropicModel')} onChange={(e) => set('anthropicModel', e.target.value)} />
              </Field>
            </div>
            <Field label="Anthropic API Key" right={<KeyState has={s.hasAnthropicKey} />}>
              <Input type="password" value={f('anthropicApiKey')} onChange={(e) => set('anthropicApiKey', e.target.value)} placeholder={s.hasAnthropicKey ? '••••••（留空则不修改）' : 'sk-ant-…'} />
            </Field>
            <Button size="sm" variant="outline" icon={<PlugZap className="size-3.5" />} onClick={() => void test('llm')}>
              测试 LLM
            </Button>
            <TestRow t="llm" />
          </div>
        </Section>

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

        <Section title="模拟视频模式" right={<Badge tone={s.mockVideo ? 'amber' : 'green'}>{s.mockVideo ? '当前：模拟' : '当前：真实生成'}</Badge>}>
          <Field label="视频生成方式" hint="模拟模式不调用任何视频模型，用分镜预演卡片代替视频，便于在没有 Key 时走通创作与试玩全流程">
            <Select value={f('mockVideo')} onChange={(e) => set('mockVideo', e.target.value)}>
              <option value="keep">保持当前</option>
              <option value="auto">自动（未配置任何视频 Key 时模拟）</option>
              <option value="on">强制模拟</option>
              <option value="off">真实生成</option>
            </Select>
          </Field>
          <div className="mt-2 text-[11px] text-ink-400">ffmpeg：{s.ffmpeg ? '可用（用于 MAGI-2 尾帧抽取与素材时长探测）' : '不可用'}</div>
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

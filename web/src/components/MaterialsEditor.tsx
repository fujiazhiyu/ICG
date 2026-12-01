import { ArrowDown, ArrowUp, AudioLines, Film, ImageIcon, Library, Link2, Upload, Video, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Generation, Material, MaterialKind, MaterialPurpose, Project, TokenizedMaterial } from '../../../shared/types';
import { PURPOSE_LABEL, tokenizeMaterials } from '../../../shared/compiler';
import { ROLE_LABEL } from '../../../shared/imagePrompts';
import type { VideoModelSpec } from '../../../shared/models';
import { uid } from '../../../shared/graph';
import { api } from '../lib/api';
import { Badge, Button, IconBtn, Input, Modal, Select, cx, useToast } from './ui';

const PURPOSES: Record<MaterialKind, MaterialPurpose[]> = {
  image: ['face', 'outfit', 'full', 'character', 'scene', 'prop', 'style', 'storyboard', 'first_frame', 'last_frame', 'other'],
  video: ['camera', 'motion', 'effect', 'style', 'edit_target', 'extend_target', 'other'],
  audio: ['voice', 'music', 'other'],
};

export function materialPreview(m: Material, project?: Project | null, gens?: Map<string, Generation>, prevTake?: Generation | null): string | null {
  const s = m.source;
  if (s.type === 'asset') return project?.assets.find((a) => a.id === s.assetId)?.images.find((i) => i.id === s.imageId)?.url ?? null;
  if (s.type === 'upload' || s.type === 'url') return s.url;
  if (s.type === 'generation') {
    const g = gens?.get(s.generationId);
    return (s.what === 'video' ? g?.videoUrl : g?.lastFrameUrl) ?? null;
  }
  if (s.type === 'prevLastFrame') return prevTake?.lastFrameUrl ?? null;
  return null;
}

function Thumb({ kind, url }: { kind: MaterialKind; url: string | null }) {
  return (
    <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-ink-700 bg-ink-900">
      {kind === 'image' && url ? (
        <img src={url} className="size-full object-cover" />
      ) : kind === 'video' && url ? (
        <video src={url} className="size-full object-cover" muted />
      ) : kind === 'audio' ? (
        <AudioLines className="size-4 text-ink-400" />
      ) : kind === 'video' ? (
        <Film className="size-4 text-ink-400" />
      ) : (
        <ImageIcon className="size-4 text-ink-400" />
      )}
    </div>
  );
}

export function MaterialsEditor({
  materials,
  onChange,
  spec,
  project,
  gens,
  prefix = [],
  prevTake,
}: {
  materials: Material[];
  onChange: (m: Material[]) => void;
  spec: VideoModelSpec;
  project?: Project | null;
  gens?: Map<string, Generation>;
  prefix?: Material[];
  prevTake?: Generation | null;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [picker, setPicker] = useState<'asset' | 'gen' | 'url' | null>(null);
  const [urlForm, setUrlForm] = useState({ url: '', kind: 'image' as MaterialKind });
  const tokens: TokenizedMaterial[] = tokenizeMaterials([...prefix, ...materials]);
  const tokenOf = (id: string) => tokens.find((t) => t.id === id)?.token ?? '';
  const count = (k: MaterialKind) => tokens.filter((t) => t.kind === k).length;

  const update = (id: string, patch: Partial<Material>) => onChange(materials.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= materials.length) return;
    const next = [...materials];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    const added: Material[] = [];
    try {
      for (const f of Array.from(files)) {
        const r = await api.upload(f);
        const kind = r.kind as MaterialKind;
        added.push({
          id: uid('mat'),
          kind,
          source: { type: 'upload', uploadId: r.id, url: r.url, mime: r.mime, name: r.name, durationSec: r.durationSec ?? undefined },
          purpose: kind === 'image' ? 'character' : kind === 'video' ? 'camera' : 'voice',
          label: r.name.replace(/\.[^.]+$/, ''),
        });
      }
      onChange([...materials, ...added]);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const succeededGens = gens ? [...gens.values()].filter((g) => g.status === 'succeeded' && (g.videoUrl || g.lastFrameUrl)).sort((a, b) => b.createdAt - a.createdAt) : [];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-400">
        <Badge tone={count('image') > spec.maxImages ? 'red' : 'neutral'}>图片 {count('image')}/{spec.maxImages}</Badge>
        <Badge tone={count('video') > spec.maxVideos ? 'red' : 'neutral'}>视频 {count('video')}/{spec.maxVideos}</Badge>
        <Badge tone={count('audio') > spec.maxAudios ? 'red' : 'neutral'}>音频 {count('audio')}/{spec.maxAudios}</Badge>
        <span className="ml-auto">建议 4–5 个：角色图 1–2 + 场景图 1 + 运镜视频 1 + 音频 1</span>
      </div>

      {prefix.map((m) => (
        <div key={m.id} className="flex items-center gap-2 rounded-lg border border-dashed border-accent-500/40 bg-accent-500/5 p-1.5">
          <Thumb kind={m.kind} url={materialPreview(m, project, gens, prevTake)} />
          <Badge tone="accent">@{tokenOf(m.id)}</Badge>
          <div className="min-w-0 flex-1 text-xs text-ink-200">
            {m.label}
            <div className="text-[10px] text-ink-400">由「承接方式」自动加入 · {PURPOSE_LABEL[m.purpose]}</div>
          </div>
        </div>
      ))}

      {materials.map((m, i) => (
        <div key={m.id} className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-850 p-1.5">
          <Thumb kind={m.kind} url={materialPreview(m, project, gens, prevTake)} />
          <div className="flex w-14 shrink-0 flex-col items-start gap-1">
            <Badge tone="accent">@{tokenOf(m.id)}</Badge>
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-[110px_1fr] gap-1.5">
            <Select value={m.purpose} onChange={(e) => update(m.id, { purpose: e.target.value as MaterialPurpose })} className="h-7 text-xs">
              {PURPOSES[m.kind].map((p) => (
                <option key={p} value={p}>
                  {PURPOSE_LABEL[p]}
                </option>
              ))}
            </Select>
            <Input value={m.label} onChange={(e) => update(m.id, { label: e.target.value })} placeholder="素材内容说明（帮助 Agent 理解）" className="h-7 text-xs" />
          </div>
          <div className="flex shrink-0 items-center">
            <IconBtn title="上移" onClick={() => move(i, -1)} disabled={i === 0}>
              <ArrowUp className="size-3.5" />
            </IconBtn>
            <IconBtn title="下移" onClick={() => move(i, 1)} disabled={i === materials.length - 1}>
              <ArrowDown className="size-3.5" />
            </IconBtn>
            <IconBtn title="移除" onClick={() => onChange(materials.filter((x) => x.id !== m.id))}>
              <X className="size-3.5" />
            </IconBtn>
          </div>
        </div>
      ))}

      {!materials.length && !prefix.length && <div className="rounded-lg border border-dashed border-ink-700 py-4 text-center text-xs text-ink-400">无参考素材 → 文生视频</div>}

      <div className="flex flex-wrap gap-1.5">
        {project && (
          <Button size="sm" variant="outline" icon={<Library className="size-3.5" />} onClick={() => setPicker('asset')}>
            从元素库
          </Button>
        )}
        <Button size="sm" variant="outline" icon={<Upload className="size-3.5" />} loading={uploading} onClick={() => fileRef.current?.click()}>
          上传图片/视频/音频
        </Button>
        {gens && (
          <Button size="sm" variant="outline" icon={<Video className="size-3.5" />} onClick={() => setPicker('gen')}>
            引用已生成视频
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={<Link2 className="size-3.5" />} onClick={() => setPicker('url')}>
          远程 URL
        </Button>
        <input ref={fileRef} type="file" multiple hidden accept="image/*,video/mp4,video/quicktime,audio/mpeg,audio/wav,audio/x-wav" onChange={(e) => onFiles(e.target.files)} />
      </div>
      <div className="text-[10px] leading-snug text-ink-400">
        素材编号按同类顺序计数（与请求顺序一致），越需要精准参考的素材越靠前。人物参考请用「大头照 + 全身照」，不要用三视图。
        {spec.videoNeedsPublicUrl && ' Seedance 的参考视频需公网 URL（远程链接、24 小时内的生成结果，或配置 PUBLIC_BASE_URL）。'}
      </div>

      <Modal open={picker === 'asset'} onClose={() => setPicker(null)} title="从元素库选择参考图" width={760}>
        {project && project.assets.some((a) => a.images.length) ? (
          <div className="space-y-4">
            {project.assets
              .filter((a) => a.images.length)
              .map((a) => (
                <div key={a.id}>
                  <div className="mb-1.5 text-xs font-medium text-ink-200">
                    {a.name} <span className="text-ink-400">· {a.features}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {a.images.map((img) => (
                      <button
                        key={img.id}
                        onClick={() => {
                          const purpose: MaterialPurpose =
                            img.role === 'face' || img.role === 'profile' ? 'face' : img.role === 'outfit' ? 'outfit' : img.role === 'full' ? 'full' : a.kind === 'prop' ? 'prop' : a.kind === 'scene' ? 'scene' : 'character';
                          const suffix = ROLE_LABEL[img.role] ?? '';
                          onChange([...materials, { id: uid('mat'), kind: 'image', source: { type: 'asset', assetId: a.id, imageId: img.id }, purpose, label: `${a.name}${suffix ? `（${suffix}）` : ''}：${a.features}` }]);
                          setPicker(null);
                        }}
                        className="group relative size-24 overflow-hidden rounded-lg border border-ink-600 hover:border-accent-400"
                      >
                        <img src={img.url} className="size-full object-cover" />
                        <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px]">{ROLE_LABEL[img.role]}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-ink-400">元素库中还没有图片。请先在左侧「元素库」为角色/场景上传参考图。</div>
        )}
      </Modal>

      <Modal open={picker === 'gen'} onClose={() => setPicker(null)} title="引用已生成的视频 / 尾帧" width={820}>
        {succeededGens.length ? (
          <div className="grid grid-cols-3 gap-3">
            {succeededGens.map((g) => (
              <div key={g.id} className="rounded-lg border border-ink-700 bg-ink-850 p-2">
                {g.videoUrl ? <video src={g.videoUrl} poster={g.lastFrameUrl ?? undefined} className="aspect-video w-full rounded bg-black object-contain" /> : <div className="flex aspect-video items-center justify-center rounded bg-ink-900 text-[11px] text-ink-400">模拟视频</div>}
                <div className="mt-1.5 line-clamp-2 text-[10px] text-ink-400">{g.prompt}</div>
                <div className="mt-1.5 flex gap-1">
                  <Button size="xs" variant="outline" disabled={!g.videoUrl && !g.mock} onClick={() => { onChange([...materials, { id: uid('mat'), kind: 'video', source: { type: 'generation', generationId: g.id, what: 'video' }, purpose: 'extend_target', label: '已生成视频' }]); setPicker(null); }}>
                    作为视频
                  </Button>
                  <Button size="xs" variant="outline" disabled={!g.lastFrameUrl} onClick={() => { onChange([...materials, { id: uid('mat'), kind: 'image', source: { type: 'generation', generationId: g.id, what: 'lastFrame' }, purpose: 'first_frame', label: '已生成视频的尾帧' }]); setPicker(null); }}>
                    尾帧作为图片
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-ink-400">还没有成功的生成结果</div>
        )}
      </Modal>

      <Modal
        open={picker === 'url'}
        onClose={() => setPicker(null)}
        title="添加远程素材"
        width={520}
        footer={
          <Button
            variant="primary"
            disabled={!/^https?:\/\//.test(urlForm.url)}
            onClick={() => {
              onChange([...materials, { id: uid('mat'), kind: urlForm.kind, source: { type: 'url', url: urlForm.url }, purpose: urlForm.kind === 'image' ? 'character' : urlForm.kind === 'video' ? 'camera' : 'voice', label: '' }]);
              setUrlForm({ url: '', kind: 'image' });
              setPicker(null);
            }}
          >
            添加
          </Button>
        }
      >
        <div className="space-y-3">
          <Select value={urlForm.kind} onChange={(e) => setUrlForm({ ...urlForm, kind: e.target.value as MaterialKind })}>
            <option value="image">图片</option>
            <option value="video">视频</option>
            <option value="audio">音频</option>
          </Select>
          <Input value={urlForm.url} onChange={(e) => setUrlForm({ ...urlForm, url: e.target.value })} placeholder="https://…（需公网可直接下载）" />
        </div>
      </Modal>
    </div>
  );
}

export function KindIcon({ kind, className }: { kind: MaterialKind; className?: string }) {
  const C = kind === 'image' ? ImageIcon : kind === 'video' ? Film : AudioLines;
  return <C className={cx('size-3.5', className)} />;
}

// 示例项目：无需任何 API Key 即可体验剧情树、分镜、脚本编译与试玩
import type { Asset, Project, Segment, Shot, StoryNode, Variable } from '../../shared/types';
import { autoLayout, newChoice, newNode, newProject, newSegment, newShot, uid } from '../../shared/graph';
import { buildRuleScript, deriveTaskType, effectiveMaterials, tokenizeMaterials } from '../../shared/compiler';

type ShotIn = Partial<Shot> & { action: string };

export function buildDemoProject(): Project {
  const linxia: Asset = { id: uid('asset'), kind: 'character', name: '林夏', features: '齐肩黑短发，藏青色便利店制服，左胸别着橙色工牌', description: '主角｜24 岁夜班店员，谨慎、心软，习惯用观察代替提问', voice: '清亮略带沙哑的青年女声，语速偏慢', images: [] };
  const guchen: Asset = { id: uid('asset'), kind: 'character', name: '顾沉', features: '湿透的黑色长风衣，银灰色短发，右手缠着白色绷带', description: '神秘来客｜沉默寡言，似乎在躲避什么人', voice: '低沉温润带细碎颗粒感的青年男声', images: [] };
  const store: Asset = { id: uid('asset'), kind: 'scene', name: '雨夜便利店', features: '冷白色日光灯，玻璃门上挂着风铃，收银台旁摆着透明雨伞架', description: '凌晨的 24 小时便利店，窗外暴雨，霓虹倒影在湿漉漉的地面上', voice: '', images: [] };
  const street: Asset = { id: uid('asset'), kind: 'scene', name: '雨夜街口', features: '红色电话亭，闪烁的路灯，积水倒映霓虹招牌', description: '便利店门外的十字路口，雨幕中偶有车灯掠过', voice: '', images: [] };
  const trust: Variable = { id: uid('var'), name: '信任值', type: 'number', initial: 0, min: 0, max: 10, description: '林夏对顾沉的信任程度，决定能否跟他离开' };
  const key: Variable = { id: uid('var'), name: '收下钥匙', type: 'flag', initial: 0, min: 0, max: 1, description: '是否收下了顾沉留下的铜钥匙（解锁隐藏结局）' };

  const p = newProject({
    title: '雨夜便利店',
    plan: {
      idea: '凌晨的便利店里来了一个浑身湿透的陌生人',
      logline: '暴雨夜，夜班店员林夏收留了一个被追踪的陌生人，一把钥匙改变了她的命运',
      genre: '悬疑 / 都市情感',
      theme: '在不确定中选择信任',
      world: '现代都市，台风登陆前的深夜，城市被暴雨笼罩',
      tone: '克制、潮湿、暗流涌动，结尾留有温度',
      visualStyle: '电影写实风格，冷青色调与霓虹暖光对比，雨夜质感',
      scale: 'mini',
    },
    settings: { ratio: '16:9', defaultModel: 'seedance-2.0-fast', resolution: '720p', defaultDuration: 10, generateAudio: true, watermark: false },
    assets: [linxia, guchen, store, street],
    variables: [trust, key],
  });

  const seg = (title: string, beat: string, shots: ShotIn[], durationSec = 10, continuity: Segment['continuity'] = 'none') =>
    newSegment({ title, beat, durationSec, continuity, shots: shots.map((s) => newShot(s)) });

  const n1 = newNode({
    title: '午夜来客', kind: 'start', sceneId: store.id, characterIds: [linxia.id, guchen.id],
    synopsis: '凌晨两点，暴雨。林夏独自值夜班，风铃响起，一个浑身湿透、右手缠着绷带的男人走进店里，站在雨伞架前一动不动。',
    segments: [
      seg('风铃响起', '林夏在收银台后整理零钱，门口风铃响起，一个湿透的男人走进来', [
        { camera: '固定镜头', shotSize: '中景', angle: '平视', action: '林夏低头缓慢地把硬币一枚枚码进收银抽屉，指尖动作轻而规律', location: '收银台后', sfx: '窗外密集的雨声，日光灯轻微的电流声' },
        { camera: '缓慢推近', shotSize: '全景', angle: '从收银台视角', action: '玻璃门被推开，顾沉低着头走进来，风衣下摆滴着水，在门口停住脚步', location: '店门口', sfx: '风铃清脆地响了两声' },
        { camera: '固定镜头', shotSize: '近景', angle: '平视', action: '林夏抬起头，手指停在半空，目光落在他缠着绷带的右手上，微微屏住呼吸', location: '收银台后' },
      ]),
      seg('雨伞架前', '男人站在雨伞架前看了很久，抬头与林夏对视，选择即将到来', [
        { camera: '缓慢推近', shotSize: '中近景', angle: '侧面', action: '顾沉站在透明雨伞架前，伸出左手又缓缓收回，雨水顺着银灰色短发滴落', location: '雨伞架旁' },
        { camera: '固定镜头', shotSize: '特写', angle: '平视', action: '顾沉缓缓抬头看向收银台，眼神疲惫而警惕，嘴唇动了动却没有出声', sfx: '远处隐约传来警笛声' },
      ], 8, 'reference'),
    ],
  });
  const n2 = newNode({
    title: '伞下的交易', sceneId: street.id, characterIds: [linxia.id, guchen.id],
    synopsis: '林夏把伞递给他。男人道谢后在柜台上留下一把铜钥匙，说"如果我天亮前没回来，替我保管它"，随后消失在雨幕里。',
    segments: [
      seg('递伞', '林夏递出雨伞，男人留下一把铜钥匙后走进雨里', [
        { camera: '固定镜头', shotSize: '中景', angle: '过肩镜头', action: '林夏从架子上取下一把透明雨伞，双手递过去，顾沉迟疑片刻后接住', location: '收银台前', dialogue: [{ speaker: '林夏', text: '雨太大了，拿着吧', tone: '轻声' }] },
        { camera: '缓慢推近', shotSize: '特写', angle: '俯拍', action: '顾沉把一枚铜钥匙轻轻放在柜台上，用指尖推向林夏', dialogue: [{ speaker: '顾沉', text: '天亮前我没回来，替我保管它', tone: '低声' }] },
        { camera: '跟随', shotSize: '全景', angle: '平视', action: '顾沉撑开伞走出店门，背影缓缓没入雨夜街口的霓虹倒影里', location: '雨夜街口', sfx: '雨点敲打伞面的声音' },
      ], 12),
    ],
  });
  const n3 = newNode({
    title: '监控里的影子', sceneId: store.id, characterIds: [linxia.id, guchen.id],
    synopsis: '林夏假装没看见。男人离开后，凌晨三点的监控画面里，他又出现在门外，隔着玻璃门静静看着她。',
    segments: [
      seg('凌晨三点', '林夏盯着监控屏幕，发现那个男人又站在门外', [
        { camera: '固定镜头', shotSize: '近景', angle: '侧面', action: '林夏盯着收银台下的监控小屏幕，手指无意识地攥紧制服衣角', location: '收银台后' },
        { camera: '缓慢推近', shotSize: '全景', angle: '从店内看向玻璃门', action: '雨幕中顾沉静静站在玻璃门外，没有推门，只是抬手轻轻敲了两下玻璃', sfx: '指节敲击玻璃的轻响' },
      ]),
    ],
  });
  const n4 = newNode({
    title: '真相', sceneId: store.id, characterIds: [linxia.id, guchen.id],
    synopsis: '男人坦白自己在躲避追债人，他需要在天亮前离开这座城市。他问林夏，愿不愿意和他一起走。',
    segments: [
      seg('坦白', '两人隔着收银台对话，男人说出真相并发出邀请', [
        { camera: '固定镜头', shotSize: '中景', angle: '平视', action: '顾沉双手撑在收银台上，肩膀微微下沉，长长地呼出一口气', dialogue: [{ speaker: '顾沉', text: '他们在找我，我必须在天亮前离开', tone: '压低声音' }] },
        { camera: '缓慢推近', shotSize: '近景', angle: '过肩镜头', action: '林夏抬眼看着他，嘴唇抿紧，手指在柜台边缘轻轻敲了两下又停住' },
        { camera: '固定镜头', shotSize: '特写', angle: '平视', action: '顾沉向她伸出缠着绷带的手，掌心向上，停在半空等待回答', dialogue: [{ speaker: '顾沉', text: '你愿意和我一起走吗', tone: '平静' }] },
      ], 12),
    ],
  });
  const e1 = newNode({ title: '黎明之前', kind: 'ending', endingType: 'good', sceneId: street.id, characterIds: [linxia.id, guchen.id], synopsis: '林夏摘下工牌放在柜台上，两人撑着同一把伞走进雨里，远处天边泛起微光。',
    segments: [seg('同一把伞', '两人撑伞走向天边的微光', [
      { camera: '缓慢拉远', shotSize: '全景', angle: '背面', action: '林夏与顾沉并肩撑着同一把透明雨伞，缓慢走向街口尽头，脚步逐渐一致', location: '雨夜街口', music: '温柔的钢琴旋律渐起' },
      { camera: '升镜头', shotSize: '远景', angle: '航拍', action: '雨势渐小，两人的身影在路灯下变小，天边泛起淡淡的鱼肚白' },
    ])] });
  const e2 = newNode({ title: '警笛声', kind: 'ending', endingType: 'bad', sceneId: store.id, characterIds: [linxia.id], synopsis: '林夏报了警。红蓝警灯照亮玻璃门，男人已经不见了，只在门外的积水里留下一串脚印。',
    segments: [seg('红蓝光', '警灯闪烁，门外只剩脚印', [
      { camera: '固定镜头', shotSize: '中景', angle: '从店外看向店内', action: '红蓝警灯光在玻璃门上交替闪烁，林夏站在门内，双手抱臂微微发抖', sfx: '警笛声由远及近' },
      { camera: '缓慢推近', shotSize: '特写', angle: '俯拍', action: '门外积水里一串脚印被雨点慢慢打散' },
    ], 8)] });
  const e3 = newNode({ title: '又一个夜班', kind: 'ending', endingType: 'normal', sceneId: store.id, characterIds: [linxia.id], synopsis: '林夏摇了摇头。男人笑了笑，独自走进雨里。天亮了，她把那把伞放回架子上，像什么都没发生过。',
    segments: [seg('天亮了', '天亮后林夏把伞放回原处', [
      { camera: '固定镜头', shotSize: '中景', angle: '平视', action: '晨光照进店里，林夏把那把透明雨伞缓缓插回伞架，停顿片刻后转身走回收银台', music: '安静的环境音乐' },
    ], 6)] });
  const e4 = newNode({ title: '柜子里的信', kind: 'ending', endingType: 'hidden', sceneId: store.id, characterIds: [linxia.id], synopsis: '林夏用铜钥匙打开了员工储物柜，里面是一封写给她的信——原来他们早就见过。',
    segments: [seg('铜钥匙', '钥匙打开储物柜，里面是一封信', [
      { camera: '缓慢推近', shotSize: '特写', angle: '平视', action: '林夏把铜钥匙缓缓插进储物柜的锁孔，手腕轻轻一转', sfx: '锁芯转动的咔哒声' },
      { camera: '固定镜头', shotSize: '近景', angle: '俯拍', action: '柜门打开，一封泛黄的信封静静躺在里面，林夏伸手取出，指尖微微颤抖，眼眶慢慢泛红' },
    ], 8)] });

  n1.choices = [
    newChoice({ label: '递给他一把伞', targetId: n2.id, effects: [{ varId: trust.id, op: 'add', value: 2 }] }),
    newChoice({ label: '假装没看见', targetId: n3.id, effects: [{ varId: trust.id, op: 'add', value: -1 }] }),
  ];
  n2.choices = [
    newChoice({ label: '收下钥匙', targetId: n4.id, effects: [{ varId: key.id, op: 'set', value: 1 }, { varId: trust.id, op: 'add', value: 1 }] }),
    newChoice({ label: '追出去还给他', targetId: n4.id, effects: [{ varId: trust.id, op: 'add', value: 2 }] }),
  ];
  n3.choices = [
    newChoice({ label: '报警', targetId: e2.id }),
    newChoice({ label: '开门让他进来', targetId: n4.id, effects: [{ varId: trust.id, op: 'add', value: 1 }] }),
  ];
  n4.choices = [
    newChoice({ label: '跟他走', targetId: e1.id, conditions: [{ varId: trust.id, op: '>=', value: 3 }], lockMode: 'lock' }),
    newChoice({ label: '留在店里', targetId: e3.id }),
    newChoice({ label: '打开员工储物柜', targetId: e4.id, conditions: [{ varId: key.id, op: '==', value: 1 }], lockMode: 'hide' }),
  ];

  const nodes: StoryNode[] = [n1, n2, n3, n4, e1, e2, e3, e4];
  // 用规则引擎为每个片段生成标准化脚本
  for (const n of nodes) {
    n.segments.forEach((s, i) => {
      const hasPrev = i > 0;
      const mats = tokenizeMaterials(effectiveMaterials(s.materials, s.continuity, hasPrev));
      const taskType = deriveTaskType(s.materials, s.continuity, hasPrev);
      const chars = p.assets.filter((a) => n.characterIds.includes(a.id));
      s.script = buildRuleScript({ beat: s.beat, shots: s.shots, materials: mats, characters: chars, sceneName: p.assets.find((a) => a.id === n.sceneId)?.name, visualStyle: p.plan.visualStyle, taskType });
    });
  }
  return autoLayout({ ...p, nodes, startNodeId: n1.id });
}

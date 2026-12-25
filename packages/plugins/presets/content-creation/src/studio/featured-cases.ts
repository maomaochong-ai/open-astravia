import neonRainVideo from "../assets/samples/neon-rain.mp4";
import cyberChanganVideo from "../assets/samples/cyber-changan.mp4";
import { UPSTREAM_COVERS, UPSTREAM_STILLS } from "../assets/preview-assets";
import { getTemplateWorkflowGraph } from "./template-workflows";
import { UPSTREAM_TEMPLATE_CASES } from "./upstream-templates";

export type AspectRatio = "16:9" | "9:16" | "1:1" | "4:3" | "3:4";

export interface TemplateBeat {
  title: string;
  description: string;
  time?: string;
}

export interface CanvasNodeData {
  label?: string;
  nodeType?: string;
  status?: string;
  model?: string;
  aspectRatio?: string;
  resolution?: string;
  durationSec?: number;
  mode?: string;
  voiceId?: string;
  speakerVoice?: string;
  audioTrackKind?: string;
  dialogueText?: string;
  prompt?: string;
  /** Remote media URL carried by ported upstream templates. */
  mediaUrl?: string;
  mediaMimeType?: string;
  mediaKind?: "image" | "video" | "audio";
  mediaName?: string;
  [key: string]: unknown;
}

export interface CanvasNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data?: CanvasNodeData;
}

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

const COVER_BY_PATH: Record<string, string> = {
  "/covers/ab-compare.jpg": UPSTREAM_COVERS["ab-compare"],
  "/covers/cyber-changan.jpg": UPSTREAM_COVERS["cyber-changan"],
  "/covers/digital-lipsync.jpg": UPSTREAM_COVERS["digital-lipsync"],
  "/covers/mecha-wasteland.jpg": UPSTREAM_COVERS["mecha-wasteland"],
  "/covers/midnight-call.jpg": UPSTREAM_COVERS["midnight-call"],
  "/covers/neon-rain.jpg": UPSTREAM_COVERS["neon-rain"],
  "/covers/twist-revenge.jpg": UPSTREAM_COVERS["twist-revenge"],
  "/covers/xianxia-sword.jpg": UPSTREAM_COVERS["xianxia-sword"],
  "/covers/last-ferry.webp": UPSTREAM_COVERS["last-ferry"],
  "/covers/pet-ip.svg": UPSTREAM_COVERS["pet-ip"],
  "/covers/game-ads.webp": UPSTREAM_STILLS["ig-game-cyber-boss"],
};

export function templateCoverUrl(path: string): string {
  const mapped = COVER_BY_PATH[path];
  if (mapped) return mapped;
  console.warn(`[content-creation] Unknown template cover path "${path}"; using fallback cover.`);
  return UPSTREAM_COVERS["neon-rain"];
}

const neonRainSample = {
  poster: templateCoverUrl("/covers/neon-rain.jpg"),
  video: neonRainVideo,
};
const cyberChanganSample = {
  poster: templateCoverUrl("/covers/cyber-changan.jpg"),
  video: cyberChanganVideo,
};

export type FeaturedCategory =
  | 'recommended'
  | 'short-drama'
  | 'comic-drama'
  | 'pet-ip'
  | 'game-ad'
  | 'commercial'
  | 'mv'
  | 'workflow';

export const FEATURED_CATEGORIES = [
  { id: 'recommended', zh: '推荐', en: 'Featured' },
  { id: 'short-drama', zh: '短剧', en: 'Short Drama' },
  { id: 'comic-drama', zh: '漫剧', en: 'Motion Comic' },
  { id: 'pet-ip', zh: '萌宠IP', en: 'Pet IP' },
  { id: 'game-ad', zh: '游戏买量', en: 'Game Ads' },
  { id: 'commercial', zh: '广告带货', en: 'Commercial' },
  { id: 'mv', zh: '科幻MV', en: 'Sci-Fi & MV' },
  { id: 'workflow', zh: '工作流', en: 'Workflows' },
] as const;

export function remixMetaLine(zh: boolean, category: FeaturedCategory, ratio: string, duration?: string) {
  const label = FEATURED_CATEGORIES.find(item => item.id === category);
  return [zh ? 'AI 复刻' : 'AI Remix', zh ? label?.zh : label?.en, ratio, duration].filter(Boolean).join(' · ');
}

export interface FeaturedCanvasCase {
  id: string;
  serverTemplateId?: string;
  remakeSampleId?: string;
  /** When set, the card navigates to this route instead of building a canvas. */
  route?: string;
  /** Real poster image that replaces the generated gradient when present. */
  coverUrl?: string;
  sample?: { poster: string; video: string };
  category: Exclude<FeaturedCategory, 'recommended'>;
  kind: string;
  aspectRatio: AspectRatio;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  badgeZh: string;
  badgeEn: string;
  nodeCount: number;
  estCost: string;
  posterGradient: string;
  posterAccent: string;
  posterTagZh: string;
  posterTagEn: string;
  coverImage?: string;
  coverPosition?: string;
  durationLabel?: string;
  episodesLabel?: string;
  sourceUrl?: string;
  creationPrompt?: string;
  models?: string[];
  beats?: TemplateBeat[];
  workflowMode?: 'canvas' | 'agent-remix';
  nodes?: CanvasNode[];
  hasBundle?: boolean;
  tags?: string[];
  author?: string;
  featured?: boolean;
  isOfficial?: boolean;
  buildGraph?: () => { nodes: CanvasNode[]; edges: CanvasEdge[] };
  /** Lazy graph loader for large ported upstream template catalog entries. */
  loadGraph?: () => Promise<{ nodes: CanvasNode[]; edges: CanvasEdge[] }>;
  /** First workflow nodes kept inline so the detail modal can preview without loading the graph. */
  previewNodes?: CanvasNode[];
  /** Template media comes from each node's `mediaUrl`; never cycle placeholder media. */
  graphMedia?: boolean;
}

const BUILTIN_FEATURED_CANVAS_CASES: FeaturedCanvasCase[] = [
  {
    id: 'case-neon-rain',
    remakeSampleId: 'sample-neon-rain',
    sample: neonRainSample,
    serverTemplateId: 'tpl-short-drama-9x16',
    category: 'short-drama',
    kind: 'short-drama',
    aspectRatio: '9:16',
    titleZh: '霓虹雨夜 · 都市悬疑短剧',
    titleEn: 'Neon Rain · Cyber Suspense Drama',
    subtitleZh: 'AI 导演拆镜 + 关键帧 + H3 推镜 + 配音成片',
    subtitleEn: 'AI Director + Keyframe + H3 Motion + TTS + Stitch',
    badgeZh: '热门范例',
    badgeEn: 'Popular',
    nodeCount: 6,
    estCost: '~$0.21',
    durationLabel: '00:10',
    posterGradient: 'linear-gradient(135deg, #09131f 0%, #122a40 48%, #3c1238 100%)',
    posterAccent: '#38bdf8',
    posterTagZh: '悬疑短剧',
    posterTagEn: 'NOIR DRAMA',
    coverImage: templateCoverUrl('/covers/neon-rain.jpg'),
    coverPosition: 'center 22%',
    buildGraph: () => getTemplateWorkflowGraph("tpl-short-drama-9x16"),
  },
  {
    id: 'case-cyber-changan',
    remakeSampleId: 'sample-cyber-changan',
    sample: cyberChanganSample,
    serverTemplateId: 'tpl-comic-changan-16x9',
    category: 'comic-drama',
    kind: 'comic-drama',
    aspectRatio: '16:9',
    titleZh: '赛博长安 · 国风漫剧工作流',
    titleEn: "Cyber Chang'an · Guofeng Motion Comic",
    subtitleZh: '双漫剧画格 + H3 / MAGI-2 动效 + 旁白合成',
    subtitleEn: '2 Comic Panels + H3 / MAGI-2 Motion + Voiceover',
    badgeZh: '漫剧精选',
    badgeEn: 'Comic',
    nodeCount: 7,
    estCost: '~$0.34',
    durationLabel: '00:10',
    posterGradient: 'linear-gradient(135deg, #12101a 0%, #271b3d 52%, #592616 100%)',
    posterAccent: '#f0b429',
    posterTagZh: '国风赛博',
    posterTagEn: 'GUOFENG COMIC',
    coverImage: templateCoverUrl('/covers/cyber-changan.jpg'),
    coverPosition: 'center 32%',
    buildGraph: () => getTemplateWorkflowGraph("tpl-comic-changan-16x9"),
  },
  {
    id: 'case-xianxia-sword',
    category: 'comic-drama',
    kind: 'comic-drama',
    aspectRatio: '9:16',
    titleZh: '青锋破云 · 仙侠动态漫剧',
    titleEn: 'Cloudbreaker · Xianxia Motion Comic',
    subtitleZh: '悬崖御剑 + 万剑归宗双镜动态漫 + 剑修配音',
    subtitleEn: 'Cliff Swordsman + Spirit Blade Array + Voiceover',
    badgeZh: '国风漫剧',
    badgeEn: 'Xianxia',
    nodeCount: 7,
    estCost: '~$0.26',
    posterGradient: 'linear-gradient(135deg, #0a1b1f 0%, #143642 50%, #1f5c63 100%)',
    posterAccent: '#2dd4bf',
    posterTagZh: '古风仙侠',
    posterTagEn: 'XIANXIA',
    coverImage: templateCoverUrl('/covers/xianxia-sword.jpg'),
    coverPosition: 'center 28%',
    buildGraph: () => ({
      nodes: [
        {
          id: 'xx-premise',
          type: 'text',
          position: { x: 80, y: 420 },
          data: {
            label: '仙侠剧情设定',
            nodeType: 'text',
            status: 'idle',
            aspectRatio: '9:16',
            prompt:
              '云海悬崖之巅，白衣青锋剑修陆沉孤身挡在护山大阵前，漫天赤雷压境，他抬手御剑破开云海。',
          },
        },
        {
          id: 'xx-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '画格 1 · 悬崖御剑',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 Chinese xianxia motion comic illustration, young white-robed swordsman standing on misty cliff edge facing crimson lightning clouds, glowing jade flying sword hovering behind, crisp ink linework',
          },
        },
        {
          id: 'xx-img-2',
          type: 'image',
          position: { x: 560, y: 700 },
          data: {
            label: '画格 2 · 万剑破云',
            nodeType: 'image',
            status: 'idle',
            model: 'openai/gpt-image-2.5-flare/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 dramatic xianxia anime panel, hundreds of luminous cyan spirit swords parting dark storm clouds above ancient mountain temple, golden rune array glowing in the sky',
          },
        },
        {
          id: 'xx-vid-1',
          type: 'video',
          position: { x: 970, y: 80 },
          data: {
            label: '动效 1 · 御剑蓄势',
            nodeType: 'video',
            status: 'idle',
            model: 'minimax/h3-developer/image-to-video',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'White robes billowing fiercely in mountain wind, glowing sword vibrating with cyan energy, slow crane push-in.',
          },
        },
        {
          id: 'xx-vid-2',
          type: 'video',
          position: { x: 970, y: 700 },
          data: {
            label: '动效 2 · 万剑归宗',
            nodeType: 'video',
            status: 'idle',
            model: 'sand-ai/magi-2/image-to-video',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Hundreds of glowing swords streak across dark clouds tearing open a golden beam of sunlight.',
          },
        },
        {
          id: 'xx-tts',
          type: 'audio',
          position: { x: 970, y: 1320 },
          data: {
            label: '剑修台词配音',
            nodeType: 'audio',
            status: 'idle',
            model: 'google/gemini-2.5-flash-tts',
            mode: 'text-to-speech',
            voiceId: 'Fenrir',
            speakerVoice: 'Fenrir',
            audioTrackKind: 'voiceover',
            dialogueText: '此山之后乃人间烟火，今日雷劫再重，我自一剑挡之。',
            prompt: '此山之后乃人间烟火，今日雷劫再重，我自一剑挡之。',
          },
        },
        {
          id: 'xx-editor',
          type: 'editor',
          position: { x: 1470, y: 460 },
          data: {
            label: '仙侠漫剧成片',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio: '9:16',
            resolution: '1080p',
          },
        },
      ],
      edges: [
        { id: 'xxe-1', source: 'xx-premise', target: 'xx-img-1' },
        { id: 'xxe-2', source: 'xx-premise', target: 'xx-img-2' },
        { id: 'xxe-3', source: 'xx-img-1', target: 'xx-vid-1' },
        { id: 'xxe-4', source: 'xx-img-2', target: 'xx-vid-2' },
        { id: 'xxe-5', source: 'xx-premise', target: 'xx-tts' },
        { id: 'xxe-6', source: 'xx-vid-1', target: 'xx-editor' },
        { id: 'xxe-7', source: 'xx-vid-2', target: 'xx-editor' },
        { id: 'xxe-8', source: 'xx-tts', target: 'xx-editor' },
      ],
    }),
  },
  {
    id: 'case-twist-revenge',
    category: 'short-drama',
    kind: 'short-drama',
    aspectRatio: '9:16',
    titleZh: '黑卡归来 · 都市反转爽剧',
    titleEn: 'Black Card Reveal · Urban Twist Drama',
    subtitleZh: '黄金 3 秒钩子 + 身份揭晓双镜 + 强冲突对白',
    subtitleEn: '3-Sec Hook + Identity Reveal + Dialogue Cut',
    badgeZh: '竖屏爆款',
    badgeEn: 'Vertical',
    nodeCount: 7,
    estCost: '~$0.24',
    posterGradient: 'linear-gradient(135deg, #1b1210 0%, #3d2418 52%, #6e451e 100%)',
    posterAccent: '#f59e0b',
    posterTagZh: '反转爽剧',
    posterTagEn: 'TWIST DRAMA',
    coverImage: templateCoverUrl('/covers/twist-revenge.jpg'),
    coverPosition: 'center 18%',
    buildGraph: () => ({
      nodes: [
        {
          id: 'tw-premise',
          type: 'text',
          position: { x: 80, y: 420 },
          data: {
            label: '黄金 3 秒反转梗概',
            nodeType: 'text',
            status: 'idle',
            aspectRatio: '9:16',
            prompt:
              '高级宴会厅内，众人嘲笑穿风衣的女主苏清浅，下一秒酒店董事长推门鞠躬递上黑卡，全场鸦雀无声。',
          },
        },
        {
          id: 'tw-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '镜头 1 · 宴会厅对峙',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 glossy modern C-drama still, luxury crystal chandelier ballroom, poised young East Asian woman in minimalist trench coat standing calmly amid shocked guests, warm golden key light',
          },
        },
        {
          id: 'tw-img-2',
          type: 'image',
          position: { x: 560, y: 700 },
          data: {
            label: '镜头 2 · 亮牌特写',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 cinematic close-up, confident young East Asian woman raising a sleek matte-black titanium VIP card as spotlight hits her face, sharp eye contact, luxury hotel bokeh',
          },
        },
        {
          id: 'tw-vid-1',
          type: 'video',
          position: { x: 970, y: 80 },
          data: {
            label: '镜头 1 · 推镜压迫',
            nodeType: 'video',
            status: 'idle',
            model: 'minimax/h3-developer/image-to-video',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Smooth cinematic push-in toward the calm protagonist as guests turn their heads in shock.',
          },
        },
        {
          id: 'tw-vid-2',
          type: 'video',
          position: { x: 970, y: 700 },
          data: {
            label: '镜头 2 · 反转定格',
            nodeType: 'video',
            status: 'idle',
            model: 'alibaba/happywan/image-to-video',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Subtle confident smile as she lifts the black card, golden light glints across the edge.',
          },
        },
        {
          id: 'tw-tts',
          type: 'audio',
          position: { x: 970, y: 1320 },
          data: {
            label: '反转台词配音',
            nodeType: 'audio',
            status: 'idle',
            model: 'google/gemini-2.5-flash-tts',
            mode: 'text-to-speech',
            voiceId: 'Kore',
            speakerVoice: 'Kore',
            audioTrackKind: 'voiceover',
            dialogueText: '不好意思，这座酒店从今天起，姓苏。',
            prompt: '不好意思，这座酒店从今天起，姓苏。',
          },
        },
        {
          id: 'tw-editor',
          type: 'editor',
          position: { x: 1470, y: 460 },
          data: {
            label: '竖屏成片合成',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio: '9:16',
            resolution: '1080p',
          },
        },
      ],
      edges: [
        { id: 'twe-1', source: 'tw-premise', target: 'tw-img-1' },
        { id: 'twe-2', source: 'tw-premise', target: 'tw-img-2' },
        { id: 'twe-3', source: 'tw-img-1', target: 'tw-vid-1' },
        { id: 'twe-4', source: 'tw-img-2', target: 'tw-vid-2' },
        { id: 'twe-5', source: 'tw-premise', target: 'tw-tts' },
        { id: 'twe-6', source: 'tw-vid-1', target: 'tw-editor' },
        { id: 'twe-7', source: 'tw-vid-2', target: 'tw-editor' },
        { id: 'twe-8', source: 'tw-tts', target: 'tw-editor' },
      ],
    }),
  },
  {
    id: 'case-digital-lipsync',
    serverTemplateId: 'tpl-digital-human-lipsync',
    category: 'workflow',
    kind: 'video',
    aspectRatio: '9:16',
    titleZh: '数字人口型同步播报',
    titleEn: 'Digital Human Lip-Sync',
    subtitleZh: '主播定妆 + 自然动态底片 + TTS + Lip-Sync 对口型',
    subtitleEn: 'Portrait + Base Motion + TTS + Lip-Sync Cut',
    badgeZh: '口型同步',
    badgeEn: 'Lip-Sync',
    nodeCount: 5,
    estCost: '~$0.18',
    posterGradient: 'linear-gradient(135deg, #111326 0%, #1e2854 50%, #1d4e6b 100%)',
    posterAccent: '#818cf8',
    posterTagZh: '数字人',
    posterTagEn: 'LIP-SYNC',
    coverImage: templateCoverUrl('/covers/digital-lipsync.jpg'),
    coverPosition: 'center 18%',
    buildGraph: () => getTemplateWorkflowGraph("tpl-digital-human-lipsync"),
  },
  {
    id: 'case-ab-compare',
    serverTemplateId: 'tpl-ab-compare-h3-happywan',
    category: 'commercial',
    kind: 'video',
    aspectRatio: '9:16',
    titleZh: 'H3 vs HappyWan 同镜 A/B 盲测',
    titleEn: 'H3 vs HappyWan A/B Compare',
    subtitleZh: '单首帧分叉双模型并行对比动态表现与成本',
    subtitleEn: '1 Keyframe -> Parallel H3 & HappyWan Comparison',
    badgeZh: '1/10 成本',
    badgeEn: 'A/B Test',
    nodeCount: 4,
    estCost: '~$0.31',
    posterGradient: 'linear-gradient(135deg, #0d161a 0%, #163038 50%, #242142 100%)',
    posterAccent: '#60a5fa',
    posterTagZh: '双模型对比',
    posterTagEn: 'A/B BENCHMARK',
    coverImage: templateCoverUrl('/covers/ab-compare.jpg'),
    coverPosition: 'center center',
    buildGraph: () => getTemplateWorkflowGraph("tpl-ab-compare-h3-happywan"),
  },
  {
    id: 'case-mecha-wasteland',
    category: 'comic-drama',
    kind: 'comic-drama',
    aspectRatio: '16:9',
    titleZh: '铁穹纪元 · 废土机甲漫剧',
    titleEn: 'Iron Dome · Mecha Wasteland Comic',
    subtitleZh: '宽银幕机甲定妆 + 沙暴对峙动态漫 + 音效合成',
    subtitleEn: 'Widescreen Mecha Keyframe + Sandstorm Motion + SFX',
    badgeZh: '16:9 宽屏',
    badgeEn: 'Mecha',
    nodeCount: 5,
    estCost: '~$0.20',
    posterGradient: 'linear-gradient(135deg, #1c130e 0%, #3d2314 48%, #1e242b 100%)',
    posterAccent: '#fb923c',
    posterTagZh: '科幻漫剧',
    posterTagEn: 'MECHA SCI-FI',
    coverImage: templateCoverUrl('/covers/mecha-wasteland.jpg'),
    coverPosition: 'center 30%',
    buildGraph: () => ({
      nodes: [
        {
          id: 'mc-premise',
          type: 'text',
          position: { x: 80, y: 220 },
          data: {
            label: '废土机甲设定',
            nodeType: 'text',
            status: 'idle',
            aspectRatio: '16:9',
            prompt:
              '赤色沙暴席卷废弃核电铁穹，锈迹斑驳的重型机甲「赤隼-07」开启胸甲推进器，逆风迈向地平线上的巨型哨塔。',
          },
        },
        {
          id: 'mc-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '宽屏关键帧 · 赤隼机甲',
            nodeType: 'image',
            status: 'idle',
            model: 'openai/gpt-image-2.5-flare/text-to-image',
            aspectRatio: '16:9',
            resolution: '720p',
            prompt:
              'Widescreen 16:9 sci-fi graphic novel still, weathered crimson heavy mecha walking through raging orange sandstorm toward a colossal ruined tower, dramatic backlight, painterly ink detail',
          },
        },
        {
          id: 'mc-vid-1',
          type: 'video',
          position: { x: 1180, y: 80 },
          data: {
            label: '沙暴推进动态漫',
            nodeType: 'video',
            status: 'idle',
            model: 'minimax/h3-developer/image-to-video',
            aspectRatio: '16:9',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Heavy mecha stomps forward through swirling amber dust, reactor core ignites blue, low-angle tracking shot.',
          },
        },
        {
          id: 'mc-sfx',
          type: 'audio',
          position: { x: 1180, y: 440 },
          data: {
            label: '机甲轰鸣音效',
            nodeType: 'audio',
            status: 'idle',
            model: 'elevenlabs/sfx-v3/text-to-sound-effects',
            mode: 'text-to-sfx',
            audioTrackKind: 'sfx',
            prompt: 'Heavy mechanical footsteps, howling desert sandstorm, deep turbine ignition rumble.',
          },
        },
        {
          id: 'mc-editor',
          type: 'editor',
          position: { x: 1800, y: 220 },
          data: {
            label: '16:9 成片合成',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio: '16:9',
            resolution: '1080p',
          },
        },
      ],
      edges: [
        { id: 'mce-1', source: 'mc-premise', target: 'mc-img-1' },
        { id: 'mce-2', source: 'mc-img-1', target: 'mc-vid-1' },
        { id: 'mce-3', source: 'mc-premise', target: 'mc-sfx' },
        { id: 'mce-4', source: 'mc-vid-1', target: 'mc-editor' },
        { id: 'mce-5', source: 'mc-sfx', target: 'mc-editor' },
      ],
    }),
  },
  {
    id: 'case-midnight-call',
    category: 'short-drama',
    kind: 'short-drama',
    aspectRatio: '9:16',
    titleZh: '午夜来电 · 心理惊悚短剧',
    titleEn: 'Midnight Call · Psychological Thriller',
    subtitleZh: '强氛围单镜推进 + 低语悬疑配音 + 竖屏成片',
    subtitleEn: 'Atmospheric Push-In + Whisper VO + Vertical Cut',
    badgeZh: '微短剧',
    badgeEn: 'Thriller',
    nodeCount: 5,
    estCost: '~$0.14',
    posterGradient: 'linear-gradient(135deg, #0b0e17 0%, #1c1933 50%, #3b1322 100%)',
    posterAccent: '#f43f5e',
    posterTagZh: '心理惊悚',
    posterTagEn: 'THRILLER',
    coverImage: templateCoverUrl('/covers/midnight-call.jpg'),
    coverPosition: 'center 24%',
    buildGraph: () => ({
      nodes: [
        {
          id: 'mc2-premise',
          type: 'text',
          position: { x: 80, y: 240 },
          data: {
            label: '午夜悬疑开场',
            nodeType: 'text',
            status: 'idle',
            aspectRatio: '9:16',
            prompt:
              '凌晨三点的空荡地铁末班车，女主手机突然亮起自己发来的未读语音：“别在下一站下车，门外站着的不是你。”',
          },
        },
        {
          id: 'mc2-img-1',
          type: 'image',
          position: { x: 560, y: 80 },
          data: {
            label: '首帧 · 末班地铁冷光',
            nodeType: 'image',
            status: 'idle',
            model: 'google/nano-banana-3/text-to-image',
            aspectRatio: '9:16',
            resolution: '720p',
            prompt:
              'Vertical 9:16 cinematic thriller still, lone young woman inside flickering fluorescent empty late-night subway car staring at glowing phone screen, eerie reflections in dark window glass, 35mm film look',
          },
        },
        {
          id: 'mc2-vid-1',
          type: 'video',
          position: { x: 970, y: 80 },
          data: {
            label: '动态镜头 · 车厢闪烁',
            nodeType: 'video',
            status: 'idle',
            model: 'minimax/h3-developer/image-to-video',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 5,
            prompt: 'Subway overhead lights flicker subtly, slow tense zoom toward her startled reflection in the dark window.',
          },
        },
        {
          id: 'mc2-tts',
          type: 'audio',
          position: { x: 970, y: 700 },
          data: {
            label: '低语旁白配音',
            nodeType: 'audio',
            status: 'idle',
            model: 'google/gemini-2.5-flash-tts',
            mode: 'text-to-speech',
            voiceId: 'Aoede',
            speakerVoice: 'Aoede',
            audioTrackKind: 'voiceover',
            dialogueText: '别在下一站下车……站台玻璃里倒映的，不是你的影子。',
            prompt: '别在下一站下车……站台玻璃里倒映的，不是你的影子。',
          },
        },
        {
          id: 'mc2-editor',
          type: 'editor',
          position: { x: 1470, y: 240 },
          data: {
            label: '竖屏成片输出',
            nodeType: 'editor',
            status: 'idle',
            aspectRatio: '9:16',
            resolution: '1080p',
          },
        },
      ],
      edges: [
        { id: 'mc2e-1', source: 'mc2-premise', target: 'mc2-img-1' },
        { id: 'mc2e-2', source: 'mc2-img-1', target: 'mc2-vid-1' },
        { id: 'mc2e-3', source: 'mc2-premise', target: 'mc2-tts' },
        { id: 'mc2e-4', source: 'mc2-vid-1', target: 'mc2-editor' },
        { id: 'mc2e-5', source: 'mc2-tts', target: 'mc2-editor' },
      ],
    }),
  },
  {
    id: 'case-pet-detective',
    category: 'pet-ip',
    kind: 'pet-ip',
    aspectRatio: '9:16',
    titleZh: '萌宠侦探社 · 反差萌竖屏短剧',
    titleEn: 'Pet Detective Club · Cute Vertical Drama',
    subtitleZh: '固定宠物角色 + 拟人表情 + 反转剧情 + 竖屏成片',
    subtitleEn: 'Character-Locked Pet + Expressive Beats + Twist + Vertical Cut',
    badgeZh: '萌宠IP',
    badgeEn: 'Pet IP',
    nodeCount: 5,
    estCost: '~$0.18',
    durationLabel: '00:12',
    posterGradient: 'linear-gradient(135deg, #1b1033 0%, #4c2b6b 52%, #c05a7a 100%)',
    posterAccent: '#ffd7a8',
    posterTagZh: '萌宠短剧',
    posterTagEn: 'PET DRAMA',
    coverImage: templateCoverUrl('/covers/pet-ip.svg'),
    coverPosition: 'center 40%',
    creationPrompt: '为一只橘猫侦探和它的柯基搭档设计一条 9:16 竖屏反差萌短剧：前 3 秒用表情反差抓住注意力，中段出现线索反转，结尾留悬念并保留固定角色外观。',
    models: ['nano-banana-3/text-to-image', 'minimax/h3-developer/image-to-video', 'google/gemini-2.5-flash-tts'],
    beats: [
      { title: '3 秒反差', description: '橘猫侦探一脸严肃地推开门，柯基搭档却叼着线索蹦出来。', time: '00:00' },
      { title: '线索误导', description: '所有证据指向邻居鹦鹉，但镜头给出一枚不合常理的脚印。', time: '00:03' },
      { title: '萌宠反转', description: '橘猫掀开桌布，发现真凶是偷偷藏零食的仓鼠。', time: '00:08' },
      { title: '结尾留钩', description: '仓鼠递出一张写有下一案地址的纸条，画面定格。', time: '00:11' },
    ],
    tags: ['萌宠IP', '竖屏短剧', '反差萌'],
    buildGraph: () => ({
      nodes: [
        { id: 'pet-premise', type: 'text', position: { x: 0, y: 40 }, data: { label: '宠物侦探脚本', prompt: '橘猫侦探与柯基搭档调查零食失窃案，3 秒表情反差开场，结尾发现仓鼠真凶并留下新线索。' } },
        { id: 'pet-img', type: 'image', position: { x: 360, y: 40 }, data: { label: '萌宠主角定妆', prompt: 'Cinematic 9:16 portrait of a serious orange cat detective in a tiny trench coat and a cheerful corgi sidekick, warm studio lighting, expressive faces, consistent fur markings.', aspectRatio: '9:16', model: 'nano-banana-3/text-to-image' } },
        { id: 'pet-vid', type: 'video', position: { x: 720, y: 40 }, data: { label: '竖屏镜头视频', prompt: 'The cat detective pushes open a door with a deadpan expression while the corgi bounces in behind with a clue, smooth push-in, comedic timing.', aspectRatio: '9:16', durationSec: 5, model: 'minimax/h3-developer/image-to-video' } },
        { id: 'pet-audio', type: 'audio', position: { x: 720, y: 280 }, data: { label: '萌宠内心旁白', prompt: '橘猫侦探的冷酷内心独白，最后被仓鼠的零食声打断。', mode: 'tts', model: 'google/gemini-2.5-flash-tts' } },
        { id: 'pet-editor', type: 'editor', position: { x: 1080, y: 40 }, data: { label: '竖屏成片输出', aspectRatio: '9:16', resolution: '1080p' } },
      ],
      edges: [
        { id: 'pete-1', source: 'pet-premise', target: 'pet-img' },
        { id: 'pete-2', source: 'pet-img', target: 'pet-vid' },
        { id: 'pete-3', source: 'pet-premise', target: 'pet-audio' },
        { id: 'pete-4', source: 'pet-vid', target: 'pet-editor' },
        { id: 'pete-5', source: 'pet-audio', target: 'pet-editor' },
      ],
    }),
  },
  {
    id: 'case-game-cyber-boss',
    category: 'game-ad',
    kind: 'game-ad',
    aspectRatio: '9:16',
    titleZh: '赛博 Boss 实机买量 · 游戏 PV',
    titleEn: 'Cyber Boss Gameplay Ad · Game PV',
    subtitleZh: '实机高光 + 概念 CG + 角色特写 + 15 秒买量节奏',
    subtitleEn: 'Gameplay Hook + Concept CG + Hero Close-Up + 15s Performance Cut',
    badgeZh: '游戏买量',
    badgeEn: 'Game Ads',
    nodeCount: 5,
    estCost: '~$0.22',
    durationLabel: '00:15',
    posterGradient: 'linear-gradient(135deg, #061420 0%, #0b2a44 48%, #3a1160 100%)',
    posterAccent: '#52d6ff',
    posterTagZh: '游戏买量',
    posterTagEn: 'GAME UA',
    coverImage: templateCoverUrl('/covers/game-ads.webp'),
    coverPosition: 'center 35%',
    creationPrompt: '制作一条 9:16 游戏买量短视频：前 3 秒用 BOSS 战高光切入，中段展示角色技能特效与世界观 CG，最后用角色特写和下载行动号召收尾。',
    models: ['nano-banana-3/text-to-image', 'seedance-2.0/text-to-video', 'google/gemini-2.5-flash-tts'],
    beats: [
      { title: 'BOSS 高光', description: 'Boss 巨剑劈下瞬间闪避，蓝色刀光占满画面。', time: '00:00' },
      { title: '技能爆发', description: '角色跃起释放全屏技能，数据化粒子与霓虹城市叠加。', time: '00:05' },
      { title: '世界观 CG', description: '镜头拉远露出赛博都市与巨型机甲背影。', time: '00:10' },
      { title: '下载号召', description: '角色回头定格，出现游戏名与立刻下载提示。', time: '00:13' },
    ],
    tags: ['游戏买量', 'PV', '赛博'],
    buildGraph: () => ({
      nodes: [
        { id: 'ga-hook', type: 'text', position: { x: 0, y: 40 }, data: { label: '买量脚本', prompt: '3 秒 BOSS 高光开场，接技能爆发与世界观 CG，最后角色回头定格并给出下载号召。' } },
        { id: 'ga-img', type: 'image', position: { x: 360, y: 40 }, data: { label: '赛博 Boss 主视觉', prompt: 'Epic 9:16 game key art, cyberpunk armored boss with glowing blue blade facing a stylized hero in a neon rain city, dynamic composition, high contrast.', aspectRatio: '9:16', model: 'nano-banana-3/text-to-image' } },
        { id: 'ga-vid', type: 'video', position: { x: 720, y: 40 }, data: { label: '实机高光镜头', prompt: 'Fast game trailer shot: hero dodges a giant glowing blade, counterattacks with a blue skill burst, camera whip-pan, cinematic VFX.', aspectRatio: '9:16', durationSec: 6, model: 'seedance-2.0/text-to-video' } },
        { id: 'ga-audio', type: 'audio', position: { x: 720, y: 280 }, data: { label: '燃向旁白与音效', prompt: '低沉稳重的游戏宣传旁白：赛博都市的最后一位猎人，等你上线。', mode: 'tts', model: 'google/gemini-2.5-flash-tts' } },
        { id: 'ga-editor', type: 'editor', position: { x: 1080, y: 40 }, data: { label: '买量成片输出', aspectRatio: '9:16', resolution: '1080p' } },
      ],
      edges: [
        { id: 'gae-1', source: 'ga-hook', target: 'ga-img' },
        { id: 'gae-2', source: 'ga-img', target: 'ga-vid' },
        { id: 'gae-3', source: 'ga-hook', target: 'ga-audio' },
        { id: 'gae-4', source: 'ga-vid', target: 'ga-editor' },
        { id: 'gae-5', source: 'ga-audio', target: 'ga-editor' },
      ],
    }),
  },
  {
    id: 'case-last-ferry',
    category: 'mv',
    kind: 'mv',
    aspectRatio: '16:9',
    titleZh: '最后一班渡轮 · 科幻 MV',
    titleEn: 'The Last Ferry · Sci-Fi Music Video',
    subtitleZh: '节拍分镜 + 氛围插画 + 声画合成',
    subtitleEn: 'Beat Storyboard + Atmospheric Frames + Audio-Visual Cut',
    badgeZh: '科幻MV',
    badgeEn: 'Sci-Fi MV',
    nodeCount: 5,
    estCost: '~$0.20',
    durationLabel: '00:15',
    posterGradient: 'linear-gradient(135deg, #0d1c24 0%, #1e3d4d 52%, #4a5d66 100%)',
    posterAccent: '#9ad7e8',
    posterTagZh: '科幻MV',
    posterTagEn: 'SCI-FI MV',
    coverImage: templateCoverUrl('/covers/last-ferry.webp'),
    coverPosition: 'center 45%',
    creationPrompt: '围绕「最后一班渡轮」制作一条 16:9 科幻 MV：以海面渡轮画面为贯穿意象，按节拍切换回忆、信号灯和磁带特写，最后在副歌处拉远成雾海全景。',
    models: ['nano-banana-3/text-to-image', 'minimax/h3-developer/image-to-video', 'google/gemini-2.5-flash-tts'],
    beats: [
      { title: '前奏 · 雾海', description: '阴云下渡轮缓缓驶过镜头，海面只有引擎的低声。', time: '00:00' },
      { title: '主歌 · 磁带', description: '船舱里红色磁带转动，信号灯闪烁，记忆闪回。', time: '00:04' },
      { title: '副歌 · 远航', description: '镜头升到高空，渡轮拖着白色尾迹驶向雾中的群岛。', time: '00:09' },
      { title: '尾奏 · 信号', description: '信号塔发出最后一束光，画面渐暗留下海浪声。', time: '00:13' },
    ],
    tags: ['科幻MV', '渡轮', '氛围'],
    buildGraph: () => ({
      nodes: [
        { id: 'ferry-script', type: 'text', position: { x: 0, y: 40 }, data: { label: 'MV 节拍脚本', prompt: '16:9 科幻 MV：雾海渡轮开场，红色磁带与信号灯对应主歌，副歌拉远成群岛全景，尾奏留下信号光。' } },
        { id: 'ferry-img', type: 'image', position: { x: 360, y: 40 }, data: { label: '雾海渡轮主视觉', prompt: 'Cinematic 16:9 wide shot of a small white ferry crossing a cold misty sea toward rocky islands, overcast sky, muted teal palette, film grain.', aspectRatio: '16:9', model: 'nano-banana-3/text-to-image' } },
        { id: 'ferry-vid', type: 'video', position: { x: 720, y: 40 }, data: { label: '渡轮远航镜头', prompt: 'Slow drone pull-back over a white ferry leaving a wake across a dark misty sea, gentle waves, cinematic rhythm, 16:9.', aspectRatio: '16:9', durationSec: 6, model: 'minimax/h3-developer/image-to-video' } },
        { id: 'ferry-audio', type: 'audio', position: { x: 720, y: 280 }, data: { label: '氛围旁白与海浪', prompt: '低声旁白：最后一班渡轮离岸时，雾里传来旧磁带的回声。', mode: 'tts', model: 'google/gemini-2.5-flash-tts' } },
        { id: 'ferry-editor', type: 'editor', position: { x: 1080, y: 40 }, data: { label: '横屏 MV 成片', aspectRatio: '16:9', resolution: '1080p' } },
      ],
      edges: [
        { id: 'ferrye-1', source: 'ferry-script', target: 'ferry-img' },
        { id: 'ferrye-2', source: 'ferry-img', target: 'ferry-vid' },
        { id: 'ferrye-3', source: 'ferry-script', target: 'ferry-audio' },
        { id: 'ferrye-4', source: 'ferry-vid', target: 'ferry-editor' },
        { id: 'ferrye-5', source: 'ferry-audio', target: 'ferry-editor' },
      ],
    }),
  },
];

export const FEATURED_CANVAS_CASES: FeaturedCanvasCase[] = [
  ...BUILTIN_FEATURED_CANVAS_CASES,
  ...UPSTREAM_TEMPLATE_CASES,
];

import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import {
	RiArrowRightLine,
	RiCheckLine,
	RiCloseLine,
	RiExternalLinkLine,
	RiFileCopyLine,
	RiFullscreenExitLine,
	RiFullscreenLine,
	RiMore2Line,
	RiPauseFill,
	RiPictureInPicture2Line,
	RiPlayFill,
	RiShareLine,
	RiVolumeMuteLine,
	RiVolumeUpLine,
} from "../interactive/ig-icons";
import {
	Button,
	Dropdown,
	DropdownContent,
	DropdownItem,
	DropdownSeparator,
	DropdownTrigger,
	IconButton,
	Slider,
} from "../interactive/ig-ui";
import type { CanvasNode, FeaturedCanvasCase, FeaturedCategory, TemplateBeat } from "./featured-cases";
import { TemplateCoverImage } from "./template-cover-image";
import {
	formatModelLabel,
	normalizeCreationPrompt,
	resolveTemplateMode,
	shouldShowWorkflowNodes,
	type ResolvedTemplateMode,
} from "./template-helpers";
import { useMediaScrubber } from "./use-media-scrubber";

const buttonSizes = { sm: "sm", md: "md", lg: "lg" } as const;
const iconSizeStyles = { sm: "ig-btn-sm", md: "ig-btn-md", lg: "ig-btn-lg" } as const;
function buttonClasses(variant: string, size: string): string {
	return `ig-btn ig-btn-${variant} ig-btn-${size}`;
}

export { formatModelLabel, resolveTemplateMode, type ResolvedTemplateMode };


export function buildTemplateRemixPrompt(
  item: FeaturedCanvasCase,
  zh: boolean,
  translate?: (key: string, params?: Record<string, string | number>) => string,
): string {
  const normalizedPrompt = normalizeCreationPrompt(item.creationPrompt);
  if (normalizedPrompt) return normalizedPrompt;

  const graphNodes = item.nodes?.length
    ? item.nodes
    : (item.buildGraph?.().nodes ?? item.previewNodes ?? []);
  const nodePrompts = graphNodes
    .map((node) => {
      const data = node.data as { label?: string; prompt?: string; dialogueText?: string } | undefined;
      const text = (data?.prompt || data?.dialogueText || '').trim();
      if (!text) return '';
      return data?.label ? `[${data.label}] ${text}` : text;
    })
    .filter(Boolean)
    .slice(0, 4);
  if (nodePrompts.length > 0) {
    return nodePrompts.join('\n\n');
  }

  const title = zh ? item.titleZh : item.titleEn;
  const subtitle = zh ? item.subtitleZh : item.subtitleEn;
  const modelsText = item.models?.length ? ` (${item.models.slice(0, 4).join(', ')})` : '';
  const durationText = item.durationLabel
    ? (translate?.('studio.templates.prompt.targetDuration', { duration: item.durationLabel }) ?? (zh ? `，目标时长约 ${item.durationLabel}` : `, target duration ~${item.durationLabel}`))
    : '';

  if (translate) {
    const modelsHint = item.models?.length
      ? translate('studio.templates.prompt.recommendedModels', { models: item.models.slice(0, 4).join(' / ') })
      : '';
    const translated = translate('studio.templates.prompt.template', {
      title,
      ratio: item.aspectRatio,
      duration: durationText,
      subtitle,
      models: modelsHint,
    });
    if (translated) return translated;
  }
  if (zh) {
    return `参考「${title}」的节奏与镜头语言，帮我策划一条 ${item.aspectRatio} 的原创复刻作品${durationText}。\n核心参考：${subtitle}${modelsText ? `\n推荐参考模型：${item.models?.slice(0, 4).join(' / ')}` : ''}\n请先拆解 4 幕核心分镜（含黄金 3 秒钩子、冲突升级、反转高潮、结尾留钩），并给出可直接替换的主角人设、关键帧提示词与台词配音建议。`;
  }
  return `Create an original ${item.aspectRatio} remix inspired by "${title}"${durationText}.\nReference summary: ${subtitle}${modelsText}\nBreak down a 4-beat shot list (3-second hook, escalating conflict, twist payoff, ending hook) with swappable character descriptions, keyframe prompts, and dialogue cues.`;
}

function formatNodeTypeTag(type: string, zh: boolean): string {
  const key = type.toLowerCase();
  const map: Record<string, [string, string]> = {
    text: ['TEXT', 'TEXT'],
    director: ['DIRECTOR', 'DIRECTOR'],
    image: ['IMAGE', 'IMAGE'],
    video: ['VIDEO', 'VIDEO'],
    audio: ['AUDIO', 'AUDIO'],
    editor: ['EDITOR', 'EDITOR'],
    lipsync: ['LIPSYNC', 'LIPSYNC'],
    stage3d: ['3D STAGE', '3D STAGE'],
  };
  const found = map[key];
  return found ? (zh ? found[0] : found[1]) : key.toUpperCase().slice(0, 12);
}

function defaultBeatsForCategory(
  category: Exclude<FeaturedCategory, 'recommended'>,
  zh: boolean,
): TemplateBeat[] {
  if (!zh) {
    return [
      { title: '3-Second Hook', description: 'Open directly on the highest-tension frame or provocative line to stop the scroll.' },
      { title: 'Setup & Conflict', description: 'Establish character stakes, contrast, or core product problem in 1–2 crisp shots.' },
      { title: 'Twist / Payoff', description: 'Deliver the identity reveal, emotional turn, or visual transformation hero shot.' },
      { title: 'Cliffhanger / CTA', description: 'Hold on an expressive close-up with a next-episode hook or action prompt.' },
    ];
  }
  switch (category) {
    case 'comic-drama':
      return [
        { title: '高燃开篇画格', description: '强构图全景或特写直出世界观压迫感，首句独白/音效立刻抓人。' },
        { title: '人物登场立设', description: '固定主角画风与服饰特征，用 2 个对切画格交代立场与敌我冲突。' },
        { title: '技能 / 反转爆发', description: '动态漫效叠加粒子与运镜推拉，引爆本段情绪与视觉峰值。' },
        { title: '留白与下集钩子', description: '定格主角眼神特写或悬念字幕，顺滑衔接下一话连载。' },
      ];
    case 'pet-ip':
      return [
        { title: '萌宠反差定格', description: '固定 IP 主角正脸特写，用拟人化动作或夸张表情瞬间建立记忆点。' },
        { title: '日常小风波', description: '抛出生活化小任务或突发状况，保持统一场景光线与毛发一致性。' },
        { title: '神反转 / 暖心互动', description: '用俏皮配音或字幕放大情绪笑点，完成单集核心包袱。' },
        { title: '招牌收尾', description: '复用固定片尾动作或口头禅，强化系列日更账号的识别度。' },
      ];
    case 'game-ad':
      return [
        { title: '吸睛失败 / 选择钩子', description: '前 3 秒抛出紧迫危机或直观二选一难题，激发玩家“我上我也行”的冲动。' },
        { title: '爽感升级演示', description: '快速切换角色成长、数值暴涨或连招清屏画面，节奏紧凑不拖沓。' },
        { title: '高阶 Boss / 反转', description: '呈现核心玩法卖点或稀有奖励掉落，强化转化期待。' },
        { title: '强引导落地页', description: '定格游戏标题与福利卖点，配合口播引导点击试玩。' },
      ];
    case 'commercial':
      return [
        { title: '痛点 / 奇观开场', description: '用高质感微距镜头或反常识剧情切入，3 秒锁定目标人群注意力。' },
        { title: '主角产品亮相', description: '主视觉居中呈现核心外观与质感，突出 1 个最易懂的差异化卖点。' },
        { title: '场景对比实证', description: '放入真实使用前后的情绪与效果对比，增强信任与种草欲。' },
        { title: '品牌定版与口令', description: '干净收尾展示卖点标签与行动指引，方便批量替换不同 SKU。' },
      ];
    case 'mv':
      return [
        { title: '氛围建立前奏', description: '大景深空镜搭配光影呼吸感，跟随音乐前奏铺开情绪基调。' },
        { title: '主体入画踩点', description: '核心人物或意象在鼓点切入，镜头匀速推进强化沉浸感。' },
        { title: '副歌蒙太奇爆发', description: '高密度跨场景转场与视觉奇观呼应高潮旋律，拉满大片感。' },
        { title: '余韵淡出', description: '节奏放缓回到标志性构图，留出情绪回味空间。' },
      ];
    case 'workflow':
      return [
        { title: '输入脚本 / 素材', description: '填写主题梗概、台词文本或上传参考底图，定义输出画幅与风格。' },
        { title: '多路并行生成', description: '并行调用图像或视频模型生成候选镜头，支持同镜双模型对比。' },
        { title: '音画同步增强', description: '补充配音、口型同步或字幕轨道，校验节拍与情绪连贯性。' },
        { title: '合成导出成片', description: '汇总全部确认片段进入剪辑拼接节点，一键导出最终成片。' },
      ];
    case 'short-drama':
    default:
      return [
        { title: '黄金 3 秒冲突钩子', description: '直接切入压迫感最强的误解或危机瞬间，第一句台词即抛出核心矛盾。' },
        { title: '情绪铺垫与施压', description: '反派或环境持续加码，用近景微表情反打放大主角的隐忍与处境。' },
        { title: '身份揭晓 / 反转打脸', description: '关键信物或人物入场引爆局势翻转，切换节奏更快的特写连切。' },
        { title: '强钩子定格收尾', description: '留下一句悬念金句或新危机线索，自然衔接下一集连播。' },
      ];
  }
}

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
interface DetailVideoPlayerProps {
  video: string;
  poster?: string;
  showBackdrop: boolean;
  sourceUrl?: string;
  title: string;
  zh: boolean;
  stageRef: RefObject<HTMLDivElement | null>;
  onMediaDimensions: (width: number, height: number) => void;
  onError?: () => void;
}

function DetailVideoPlayer({
  video,
  poster,
  showBackdrop,
  sourceUrl,
  title,
  zh,
  stageRef,
  onMediaDimensions,
  onError,
}: DetailVideoPlayerProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const activeSrc = video;
  const { playing, currentTime, scrubberStep, onSeekPreview, onSeekCommit } = useMediaScrubber({
    mediaRef: videoRef as RefObject<HTMLMediaElement | null>,
    mediaKey: activeSrc,
    duration,
  });

  useEffect(() => {
    setFailed(false);
    setDuration(0);
    setMuted(true);
    setPlaybackRate(1);
  }, [video]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(stageRef.current && document.fullscreenElement === stageRef.current));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [stageRef]);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused || el.ended) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    const nextMuted = !el.muted;
    el.muted = nextMuted;
    if (!nextMuted && el.volume === 0) {
      el.volume = 1;
    }
    setMuted(nextMuted);
  };

  const applyPlaybackRate = (rate: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = rate;
    setPlaybackRate(rate);
  };

  const toggleFullscreen = () => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement === stage) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      void stage.requestFullscreen?.().catch(() => {});
    }
  };

  const togglePip = () => {
    const el = videoRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement === el) {
      void document.exitPictureInPicture?.().catch(() => {});
    } else {
      void el.requestPictureInPicture?.().catch(() => {});
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const el = videoRef.current;
    if (!el) return;
    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeekCommit(Math.max(0, currentTime - 5));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeekCommit(Math.min(duration || el.duration || 0, currentTime + 5));
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleMute();
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFullscreen();
    }
  };

  if (failed) {
    return (
      <div className="otv-tpl-media-error">
        {poster && <img src={poster} alt="" className="otv-tpl-media-cover" />}
        <div className="otv-tpl-media-error-scrim" role="alert">
          <p>{t('studio.templates.previewUnavailable')}</p>
          {sourceUrl && (
            <a
              className={buttonClasses('secondary', buttonSizes.sm)}
              href={sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <RiExternalLinkLine size={13} aria-hidden />
              {t('studio.templates.openSource')}
            </a>
          )}
        </div>
      </div>
    );
  }

  const maxDuration = duration > 0 ? duration : 1;
  const canPip = typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  return (
    <div
      className="otv-tpl-player"
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      {showBackdrop && poster && <img src={poster} alt="" aria-hidden className="otv-tpl-media-blur" />}
      <video
        ref={videoRef}
        className="otv-tpl-video"
        src={activeSrc}
        poster={poster}
        aria-label={title}
        autoPlay
        muted
        playsInline
        preload="metadata"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          }
          if (el.videoWidth > 0 && el.videoHeight > 0) {
            onMediaDimensions(el.videoWidth, el.videoHeight);
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onVolumeChange={(e) => {
          const el = e.currentTarget;
          setMuted(el.muted || el.volume === 0);
        }}
        onError={() => {
          setFailed(true);
          onError?.();
        }}
      />

      <div className="otv-tpl-player-hud" onClick={(e) => e.stopPropagation()}>
        <div className="otv-tpl-player-bar">
          <div className="otv-tpl-player-group">
            <Button
              type="button"
              variant="plain"
              className="otv-tpl-player-btn"
              aria-label={t(playing ? 'action.pause' : 'action.play')}
              onClick={togglePlay}
            >
              {playing ? <RiPauseFill size={16} aria-hidden /> : <RiPlayFill size={16} aria-hidden />}
            </Button>
            <span className="otv-tpl-player-time">
              {formatPlayerTime(currentTime)} / {formatPlayerTime(duration)}
            </span>
          </div>

          <div className="otv-tpl-player-group">
            <Button
              type="button"
              variant="plain"
              className="otv-tpl-player-btn"
              aria-label={t(muted ? 'action.unmute' : 'action.mute')}
              onClick={toggleMute}
            >
              {muted ? <RiVolumeMuteLine size={16} aria-hidden /> : <RiVolumeUpLine size={16} aria-hidden />}
            </Button>

            <Button
              type="button"
              variant="plain"
              className="otv-tpl-player-btn"
              aria-label={t(isFullscreen ? 'studio.editor.fullscreen.exit' : 'action.fullscreen')}
              onClick={toggleFullscreen}
            >
              {isFullscreen ? <RiFullscreenExitLine size={16} aria-hidden /> : <RiFullscreenLine size={16} aria-hidden />}
            </Button>

            <Dropdown>
              <DropdownTrigger
                render={
                  <Button
                    type="button"
                    variant="plain"
                    className="otv-tpl-player-btn"
                    aria-label={t('studio.templates.morePlayback')}
                  >
                    <RiMore2Line size={16} aria-hidden />
                  </Button>
                }
              />
              <DropdownContent
                container={stageRef.current ?? undefined}
                placement="top-end"
                positionerClassName="otv-od-positioner"
                className="otv-tpl-player-menu"
              >
                {PLAYBACK_RATES.map((rate) => (
                  <DropdownItem key={rate} onClick={() => applyPlaybackRate(rate)}>
                    <span className="otv-tpl-player-menu-row">
                      <span>{rate === 1 ? t('studio.templates.normalSpeed') : `${rate}x`}</span>
                      {playbackRate === rate && <RiCheckLine size={14} aria-hidden />}
                    </span>
                  </DropdownItem>
                ))}
                {canPip && (
                  <>
                    <DropdownSeparator />
                    <DropdownItem onClick={togglePip}>
                      <RiPictureInPicture2Line size={14} aria-hidden />
                      <span>{t('studio.templates.pictureInPicture')}</span>
                    </DropdownItem>
                  </>
                )}
              </DropdownContent>
            </Dropdown>
          </div>
        </div>

        <Slider
          label={t('studio.templates.seek')}
          className="otv-tpl-player-scrubber"
          min={0}
          max={maxDuration}
          step={scrubberStep}
          value={Math.min(currentTime, maxDuration)}
          onPreview={onSeekPreview}
          onCommit={onSeekCommit}
        />
      </div>
    </div>
  );
}

export interface TemplateCategoryMeta {
  id: FeaturedCategory;
  zh: string;
  en: string;
}

export interface TemplateDetailModalProps {
  item: FeaturedCanvasCase | null;
  allItems: readonly FeaturedCanvasCase[];
  categories: readonly TemplateCategoryMeta[];
  locale: string;
  busy?: boolean;
  openingCaseId?: string | null;
  onClose: () => void;
  onSelect: (next: FeaturedCanvasCase) => void;
  onSelectCategory: (cat: Exclude<FeaturedCategory, 'recommended'>) => void;
  onUse: (item: FeaturedCanvasCase) => void;
  toast?: (message: string) => void;
}

export function TemplateDetailModal({
  item,
  allItems,
  categories,
  locale,
  busy = false,
  openingCaseId = null,
  onClose,
  onSelect,
  onSelectCategory,
  onUse,
  toast,
}: TemplateDetailModalProps) {
  const { t } = useTranslation();
  const zh = locale.toLowerCase().startsWith('zh');
  const pushToast = (message: string) => toast?.(message);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const coverImgRef = useRef<HTMLImageElement>(null);
  const promptTimerRef = useRef<number | undefined>(undefined);
  const shareTimerRef = useRef<number | undefined>(undefined);
  const [activeTab, setActiveTab] = useState<'primary' | 'prompt'>('primary');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [modelsExpanded, setModelsExpanded] = useState(false);
  const [mediaDims, setMediaDims] = useState<{ id: string; w: number; h: number } | null>(null);
  const [failedCoverSrc, setFailedCoverSrc] = useState<string | null>(null);
  const [failedVideoKey, setFailedVideoKey] = useState<string | null>(null);
  const handleDismiss = () => {
    onClose();
  };

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (item && !el.open) {
      el.showModal();
    } else if (!item && el.open) {
      el.close();
    }
  }, [item]);

  useEffect(() => {
    return () => {
      window.clearTimeout(promptTimerRef.current);
      window.clearTimeout(shareTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setActiveTab('primary');
    window.clearTimeout(promptTimerRef.current);
    window.clearTimeout(shareTimerRef.current);
    setCopiedPrompt(false);
    setCopiedShare(false);
    setModelsExpanded(false);
    setMediaDims(null);
    setFailedCoverSrc(null);
    setFailedVideoKey(null);
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [item?.id]);

  useEffect(() => {
    const el = coverImgRef.current;
    if (item && el?.complete && el.naturalWidth > 0 && el.naturalHeight > 0) {
      setMediaDims({ id: item.id, w: el.naturalWidth, h: el.naturalHeight });
    }
  }, [item]);

  const mode: ResolvedTemplateMode = item ? resolveTemplateMode(item) : 'agent-remix';
  const hasWorkflow = mode === 'canvas' || mode === 'reference';
  const canOpenCanvas = mode === 'canvas';

  const previewNodes = useMemo<CanvasNode[]>(() => {
    if (!item) return [];
    if (item.nodes && item.nodes.length > 0) return item.nodes.slice(0, 10);
    if (item.buildGraph) return item.buildGraph().nodes.slice(0, 10);
    if (item.previewNodes && item.previewNodes.length > 0) return item.previewNodes.slice(0, 10);
    return [];
  }, [item]);

  const resolvedModels = useMemo<string[]>(() => {
    if (!item) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (raw: string | undefined) => {
      if (!raw) return;
      const label = formatModelLabel(raw);
      if (!label || seen.has(label.toLowerCase())) return;
      seen.add(label.toLowerCase());
      out.push(label);
    };
    for (const m of item.models ?? []) add(m);
    for (const n of previewNodes) {
      const model = (n.data as { model?: string } | undefined)?.model;
      add(model);
    }
    return out.slice(0, 8);
  }, [item, previewNodes]);

  const resolvedPrompt = useMemo(
    () => (item ? buildTemplateRemixPrompt(item, zh, (key, params) => t(key, params)) : ''),
    [item, zh],
  );

  const resolvedBeats = useMemo<TemplateBeat[]>(() => {
    if (!item) return [];
    if (item.beats && item.beats.length > 0) return item.beats;
    return defaultBeatsForCategory(item.category, zh);
  }, [item, zh]);

  const relatedItems = useMemo<FeaturedCanvasCase[]>(() => {
    if (!item) return [];
    const sameCat = allItems.filter((c) => c.id !== item.id && c.category === item.category);
    if (sameCat.length >= 4) return sameCat.slice(0, 4);
    const others = allItems.filter((c) => c.id !== item.id && c.category !== item.category);
    return [...sameCat, ...others].slice(0, 4);
  }, [allItems, item]);

  const categoryMeta = item ? categories.find((c) => c.id === item.category) : undefined;
  const categoryLabel = categoryMeta ? (zh ? categoryMeta.zh : categoryMeta.en) : '';
  const title = item ? (zh ? item.titleZh : item.titleEn) : '';
  const subtitle = item ? (zh ? item.subtitleZh : item.subtitleEn) : '';
  const resolvedCover = item?.coverImage;
  const rawPoster = item?.sample?.poster || item?.coverImage;
  const poster = rawPoster;
  const activeDims = item && mediaDims?.id === item.id ? mediaDims : null;
  const declaredPortraitVideo = Boolean(
    item?.sample?.video && (item.aspectRatio === '9:16' || item.aspectRatio === '3:4'),
  );
  const isPortraitStage = activeDims
    ? activeDims.h > activeDims.w * 1.05
    : declaredPortraitVideo;
  const isNarrowMedia = activeDims
    ? activeDims.w / activeDims.h < 1.5
    : Boolean(item?.sample?.video && (item.aspectRatio === '9:16' || item.aspectRatio === '3:4' || item.aspectRatio === '1:1' || item.aspectRatio === '4:3'));

  const modeLabel = t(
    mode === 'canvas'
      ? 'studio.templates.mode.fullCanvas'
      : mode === 'reference'
        ? 'studio.templates.mode.canvasBlueprint'
        : 'studio.templates.mode.remix',
  );

  const handleCopyPrompt = async () => {
    if (!resolvedPrompt) return;
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(resolvedPrompt);
      setCopiedPrompt(true);
      pushToast(t("studio.templates.copiedPrompt"));
      window.clearTimeout(promptTimerRef.current);
      promptTimerRef.current = window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      // Clipboard unavailable: fail silently.
    }
  };

  const handleShare = async () => {
    if (!item) return;
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const shareUrl = new URL('/featured', origin || 'https://local.invalid');
      shareUrl.searchParams.set('template', item.id);
      await navigator.clipboard.writeText(shareUrl.href);
      setCopiedShare(true);
      pushToast(t("studio.templates.copiedLink"));
      window.clearTimeout(shareTimerRef.current);
      shareTimerRef.current = window.setTimeout(() => setCopiedShare(false), 1800);
    } catch {
      // Clipboard unavailable: fail silently.
    }
  };

  const isMultiEpisode = Boolean(
    item?.episodesLabel &&
    !/^(单集|第[一1][集话章])$/.test(item.episodesLabel.trim()) &&
    /连载|合集|全集|季|\d+\s*[-–~]\s*\d+\s*[集话章]|共\s*\d+\s*[集话章]|EP0?1\s*[-–/]/i.test(item.episodesLabel),
  );
  const metric4Label = t(item?.durationLabel ? 'studio.templates.metric.duration' : item?.episodesLabel ? 'studio.templates.metric.episodes' : 'studio.templates.metric.duration');
  const metric4Value = item?.durationLabel || item?.episodesLabel || t('studio.templates.metric.approxDuration');
  const showWorkflowNodes = shouldShowWorkflowNodes(previewNodes.length);

  return (
    <dialog
      ref={dialogRef}
      className="otv-tpl-dialog"
      aria-labelledby="otv-tpl-dialog-title"
      data-testid="template-detail-dialog"
      onClose={handleDismiss}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleDismiss();
      }}
    >
      {item && (
        <>
          <header className="otv-tpl-dialog-header">
            <div className="otv-tpl-breadcrumb">
              <span className="otv-tpl-breadcrumb-current" title={title}>{title}</span>
            </div>
            <IconButton
              type="button"
              variant="ghost"
              size="md"
              aria-label={t('action.close')}
              icon={<RiCloseLine size={16} />}
              onClick={handleDismiss}
            />
          </header>

          <div ref={bodyRef} className="otv-tpl-dialog-body">
            <div className="otv-tpl-layout">
              <div className="otv-tpl-main">
                <div
                  ref={stageRef}
                  className="otv-tpl-media-stage"
                  data-portrait={isPortraitStage ? 'true' : 'false'}
                  style={{ background: item.posterGradient }}
                >
                  {item.sample?.video ? (
                    <DetailVideoPlayer
                      key={item.id}
                      video={item.sample.video}
                      poster={poster}
                      showBackdrop={isNarrowMedia}
                      sourceUrl={item.sourceUrl}
                      title={title}
                      zh={zh}
                      stageRef={stageRef}
                      onMediaDimensions={(w, h) => setMediaDims({ id: item.id, w, h })}
                      onError={() => setFailedVideoKey(`${item.id}:${item.sample?.video ?? ''}`)}
                    />
                  ) : resolvedCover && failedCoverSrc !== resolvedCover ? (
                    <>
                      {isNarrowMedia && (
                        <img src={resolvedCover} alt="" aria-hidden className="otv-tpl-media-blur" />
                      )}
                      <img
                        ref={coverImgRef}
                        src={resolvedCover}
                        alt={title}
                        className={isNarrowMedia ? 'otv-tpl-media-cover otv-tpl-media-cover-contain' : 'otv-tpl-media-cover'}
                        style={isNarrowMedia ? undefined : { objectPosition: item.coverPosition }}
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                            setMediaDims({ id: item.id, w: img.naturalWidth, h: img.naturalHeight });
                          }
                        }}
                        onError={() => setFailedCoverSrc(resolvedCover)}
                      />
                    </>
                  ) : (
                    <span className="otv-tpl-media-fallback">{title}</span>
                  )}

                  {(!item.sample?.video || failedVideoKey === `${item.id}:${item.sample.video}`) && item.episodesLabel && (
                    <span className="otv-tpl-media-tag">
                      {item.episodesLabel}
                    </span>
                  )}
                </div>
              </div>

              <div className="otv-tpl-inspector-slot">
                <aside className="otv-tpl-inspector">
                  <div className="otv-tpl-inspector-scroll">
                    <div className="otv-tpl-pills">
                      <span className="otv-tpl-pill otv-tpl-pill-mode" data-mode={mode}>
                        <span className="otv-tpl-dot" aria-hidden />
                        {modeLabel}
                      </span>
                      {categoryLabel && <span className="otv-tpl-pill">{categoryLabel}</span>}
                      <span className="otv-tpl-pill">{item.aspectRatio}</span>
                    </div>

                    <h2 className="otv-tpl-title otv-tpl-dialog-title" id="otv-tpl-dialog-title">{title}</h2>
                    {subtitle && <p className="otv-tpl-desc" title={subtitle}>{subtitle}</p>}

                    <div className="otv-tpl-metrics">
                      {hasWorkflow && (
                        <div className="otv-tpl-metric">
                          <span className="otv-tpl-metric-label">{t('studio.templates.metric.workflowNodes')}</span>
                          <strong className="otv-tpl-metric-val">
                            {t('studio.templates.metric.nodesUnit', { count: item.nodeCount })}
                          </strong>
                        </div>
                      )}
                      <div className="otv-tpl-metric">
                        <span className="otv-tpl-metric-label">{t('studio.templates.metric.estCost')}</span>
                        <strong className="otv-tpl-metric-val">{item.estCost || '~$0.25'}</strong>
                      </div>
                      <div className="otv-tpl-metric">
                        <span className="otv-tpl-metric-label">{metric4Label}</span>
                        <strong className="otv-tpl-metric-val" title={metric4Value}>{metric4Value}</strong>
                      </div>
                    </div>

                    {resolvedModels.length > 0 && (() => {
                      const MAX_VISIBLE_MODELS = 4;
                      const hiddenCount = resolvedModels.length - MAX_VISIBLE_MODELS;
                      const visibleModels = modelsExpanded || hiddenCount <= 0
                        ? resolvedModels
                        : resolvedModels.slice(0, MAX_VISIBLE_MODELS);
                      return (
                        <div className="otv-tpl-section">
                          <span className="otv-tpl-section-label">{t('studio.templates.section.models')}</span>
                          <div className="otv-tpl-chips">
                            {visibleModels.map((model) => (
                              <span key={model} className="otv-tpl-chip">{model}</span>
                            ))}
                            {hiddenCount > 0 && (
                              <Button
                                type="button"
                                variant="plain"
                                className="otv-tpl-chip otv-tpl-chip-toggle"
                                aria-expanded={modelsExpanded}
                                onClick={() => setModelsExpanded((prev) => !prev)}
                              >
                                {modelsExpanded ? t('studio.templates.modelsLess') : `+${hiddenCount}`}
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="otv-tpl-actions">
                    <div className="otv-tpl-actions-row">
                      <Button
                        type="button"
                        variant="primary"
                        size="lg"
                        className="otv-tpl-cta-primary"
                        data-testid="use-preview-template"
                        disabled={busy}
                        loading={openingCaseId === item.id}
                        onClick={() => {
                          onClose();
                          onUse(item);
                        }}
                      >
                        {t('studio.templates.remixTemplate')}
                      </Button>

                      {!canOpenCanvas && (
                        <IconButton
                          type="button"
                          variant="secondary"
                          size="lg"
                          aria-label={t(copiedPrompt ? 'studio.templates.promptCopied' : 'studio.templates.copyPrompt')}
                          title={t(copiedPrompt ? 'studio.templates.promptCopied' : 'studio.templates.copyPrompt')}
                          data-icon-tooltip={t(copiedPrompt ? 'studio.templates.promptCopied' : 'studio.templates.copyPrompt')}
                          icon={copiedPrompt ? <RiCheckLine size={16} /> : <RiFileCopyLine size={16} />}
                          onClick={() => void handleCopyPrompt()}
                        />
                      )}

                      {item.sourceUrl && (
                        <a
                          className={`${buttonClasses('secondary', iconSizeStyles.lg)} otv-tpl-icon-link`}
                          href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t(isMultiEpisode ? 'studio.templates.viewFullSeries' : 'studio.templates.openOriginal')}
                          aria-label={t(isMultiEpisode ? 'studio.templates.viewFullSeries' : 'studio.templates.openOriginal')}
                          data-icon-tooltip={t(isMultiEpisode ? 'studio.templates.viewFullSeries' : 'studio.templates.openOriginal')}
                          data-testid="template-source-link"
                        >
                          <RiExternalLinkLine size={16} aria-hidden />
                        </a>
                      )}

                      <IconButton
                        type="button"
                        variant="secondary"
                        size="lg"
                        aria-label={t('studio.templates.share')}
                        title={t(copiedShare ? 'studio.templates.linkCopied' : 'studio.templates.copyLink')}
                        data-icon-tooltip={t(copiedShare ? 'studio.templates.linkCopied' : 'studio.templates.copyLink')}
                        icon={copiedShare ? <RiCheckLine size={16} /> : <RiShareLine size={16} />}
                        onClick={() => void handleShare()}
                      />
                    </div>

                    {item.sourceUrl && isMultiEpisode && (
                      <a
                        className="otv-tpl-series-link"
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>{t('studio.templates.viewFullSeriesWithLabel', { label: item.episodesLabel ?? '' })}</span>
                        <RiExternalLinkLine size={12} aria-hidden />
                      </a>
                    )}

                    {isMultiEpisode && (
                      <p className="otv-tpl-footnote">
                        {t('studio.templates.serializedHint')}
                      </p>
                    )}
                  </div>
                </aside>
              </div>
            </div>

            <div className="otv-tpl-tabs-block">
              <div className="otv-tpl-tabs" role="tablist" aria-label={t('studio.templates.tabsLabel')}>
                <Button
                  type="button"
                  variant="plain"
                  role="tab"
                  aria-selected={activeTab === 'primary'}
                  className={`otv-tpl-tab ${activeTab === 'primary' ? 'active' : ''}`}
                  onClick={() => setActiveTab('primary')}
                >
                  {showWorkflowNodes
                    ? t('studio.templates.tab.workflowNodes', { count: item.nodeCount })
                    : t('studio.templates.tab.beats')}
                </Button>
                <Button
                  type="button"
                  variant="plain"
                  role="tab"
                  aria-selected={activeTab === 'prompt'}
                  className={`otv-tpl-tab ${activeTab === 'prompt' ? 'active' : ''}`}
                  onClick={() => setActiveTab('prompt')}
                >
                  {t('studio.templates.tab.prompt')}
                </Button>
              </div>

              <div className="otv-tpl-tab-panel" role="tabpanel">
                {activeTab === 'primary' ? (
                  showWorkflowNodes ? (
                    <div className="otv-tpl-workflow-wrap">
                      <div className="otv-tpl-node-grid">
                        {previewNodes.map((node, idx) => {
                          const data = node.data as { label?: string; nodeType?: string; model?: string } | undefined;
                          const typeTag = formatNodeTypeTag(data?.nodeType || node.type || 'node', zh);
                          const nodeLabel = data?.label || `${typeTag} ${idx + 1}`;
                          const nodeModel = data?.model ? formatModelLabel(data.model) : undefined;
                          return (
                            <div key={node.id || idx} className="otv-tpl-node-card">
                              <span className="otv-tpl-node-type">{typeTag}</span>
                              <strong className="otv-tpl-node-label" title={nodeLabel}>{nodeLabel}</strong>
                              {nodeModel && (
                                <span className="otv-tpl-node-model" title={nodeModel}>{nodeModel}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <p className="otv-tpl-workflow-note">
                        {zh
                          ? t('studio.templates.promptHint')
                          : 'Opening copies this workflow to your workspace without auto-generating.'}
                      </p>
                    </div>
                  ) : (
                    <div className="otv-tpl-workflow-wrap">
                      <div className="otv-tpl-beats-grid">
                        {resolvedBeats.map((beat, idx) => (
                          <div key={`${beat.title}-${idx}`} className="otv-tpl-beat-card">
                            <div className="otv-tpl-beat-head">
                              <span className="otv-tpl-beat-index">{String(idx + 1).padStart(2, '0')}</span>
                              {beat.time && <span className="otv-tpl-beat-time">{beat.time}</span>}
                            </div>
                            <strong className="otv-tpl-beat-title">{beat.title}</strong>
                            <p className="otv-tpl-beat-desc">{beat.description}</p>
                          </div>
                        ))}
                      </div>
                      {mode === 'reference' && item.nodeCount > 0 && (
                        <p className="otv-tpl-workflow-note">
                          {zh
                            ? `参考画布原含 ${item.nodeCount} 个节点，点击「一键做同款」将创建项目并把参考提示词写入 AI 导演台。`
                            : `Reference blueprint spans ${item.nodeCount} nodes. Remix creates a project with the reference prompt loaded into the AI Director node.`}
                        </p>
                      )}
                    </div>
                  )
                ) : (
                  <div className="otv-tpl-prompt-box">
                    <pre className="otv-tpl-prompt-text">{resolvedPrompt}</pre>
                    <div className="otv-tpl-prompt-actions">
                      <Button type="button" variant="secondary" size="sm" onClick={() => void handleCopyPrompt()}>
                        {copiedPrompt ? <RiCheckLine size={13} aria-hidden /> : <RiFileCopyLine size={13} aria-hidden />}
                        {t(copiedPrompt ? 'studio.templates.copied' : 'studio.templates.copyPromptShort')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {relatedItems.length > 0 && (
              <section className="otv-tpl-related">
                <div className="otv-tpl-related-head">
                  <h3>{t('studio.templates.related')}</h3>
                  {categoryLabel && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        onSelectCategory(item.category);
                        onClose();
                      }}
                    >
                      {t('studio.templates.allCategory', { category: categoryLabel })}
                      <RiArrowRightLine size={13} aria-hidden />
                    </Button>
                  )}
                </div>
                <div className="otv-tpl-related-grid">
                  {relatedItems.map((rel) => {
                    const relTitle = zh ? rel.titleZh : rel.titleEn;
                    const relMode = resolveTemplateMode(rel);
                    const relMeta =
                      relMode === 'canvas'
                        ? t('studio.templates.related.metaCanvas', { count: rel.nodeCount })
                        : relMode === 'reference'
                          ? t('studio.templates.related.metaBlueprint', { count: rel.nodeCount })
                          : `${rel.aspectRatio}${rel.durationLabel ? ` · ${rel.durationLabel}` : ''} · ${t('studio.templates.mode.remix')}`;
                    return (
                      <Button
                        key={rel.id}
                        type="button"
                        variant="plain"
                        className="otv-tpl-related-card"
                        onClick={() => onSelect(rel)}
                      >
                        <div className="otv-tpl-related-cover" style={{ background: rel.posterGradient }}>
                          {rel.coverImage ? (
                            <TemplateCoverImage
                              src={rel.coverImage}
                              objectPosition={rel.coverPosition}
                              fallback={<span className="otv-tpl-related-fallback">{relTitle}</span>}
                            />
                          ) : (
                            <span className="otv-tpl-related-fallback">{relTitle}</span>
                          )}
                        </div>
                        <strong className="otv-tpl-related-title" title={relTitle}>{relTitle}</strong>
                        <span className="otv-tpl-related-meta">{relMeta}</span>
                      </Button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}

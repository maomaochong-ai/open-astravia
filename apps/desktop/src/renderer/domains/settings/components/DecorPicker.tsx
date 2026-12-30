import { PixelMarioBlocks } from "@shared/components/mario/PixelMarioBlocks";
import { PluginBackgroundLayer } from "@shared/components/plugin-decor/PluginBackgroundLayer";
import { cn } from "@shared/lib/utils";
import { CHAT_BACKGROUND_COMPONENTS, isChatBackgroundId } from "@shared/theme/chat-background";
import { isNewSessionTextureId, NEW_SESSION_TEXTURE_COMPONENTS } from "@shared/theme/new-session-texture";
import { SELECT_TRIGGER_CLASS } from "@astravia-org/ui";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { Dialog as DialogPrimitive } from "radix-ui";
import { memo } from "react";
import type { CSSProperties, ReactNode } from "react";
import { AppearanceChoiceCard } from "./AppearanceChoiceCard";
import { StageWarmup } from "./StageWarmup";
import type {
	AppearanceChatBackgroundOption,
	AppearanceOrnamentOption,
	AppearanceTextureOption,
} from "./useAppearanceSettingsModel";

/** 装饰件、纹理、聊天背景的选项卡：说明文字挂成悬停提示，卡片上只留预览和名字。 */
function DecorCard({
	active,
	children,
	hint,
	label,
	onSelect,
}: {
	active: boolean;
	children: ReactNode;
	hint: string;
	label: string;
	onSelect: () => void;
}): JSX.Element {
	return (
		<AppearanceChoiceCard active={active} label={label} onClick={onSelect} title={hint}>
			{children}
		</AppearanceChoiceCard>
	);
}

/** 「无」：虚线圈 + 斜杠，与装饰件那档同款，一眼看得出这项什么都不画。 */
function NonePreview(): JSX.Element {
	return (
		<span className="flex h-full w-full items-center justify-center">
			<span className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-dashed border-muted-foreground/50">
				<span className="icon-[mdi--close] h-5 w-5 text-muted-foreground/60" />
			</span>
		</span>
	);
}

/**
 * 装饰件预览：卡片里居中摆着装饰件，别的什么都不画。
 *
 * 早先这里画的是迷你新会话页（文字骨架 + 输入框），想表达「它会出现在哪儿」，
 * 但四张卡并排时骨架线比装饰件本身还抢眼，反而看不清挑的是什么。位置信息交给
 * 上方那句说明，方格只管把东西呈清楚。
 */
function OrnamentPreview({ id, preview }: { id: AppearanceOrnamentOption["id"]; preview?: string }): JSX.Element {
	return (
		<div className="flex h-full w-full items-center justify-center">
			{preview ? (
				<img
					alt=""
					className="pointer-events-none h-auto max-h-[80%] w-24 select-none object-contain"
					draggable={false}
					src={preview}
				/>
			) : id === "mario" ? (
				// 马里奥的砖块是画出来的，没有静帧；预览里直接把蘑菇顶出来，一眼看得出这块能顶。
				// 顶出来的蘑菇整个探到砖块上方，方格里按砖块居中会偏上，往下补半个蘑菇的高度。
				<PixelMarioBlocks unit={2.25} popped className="pointer-events-none translate-y-[19px]" />
			) : (
				<NonePreview />
			)}
		</div>
	);
}

/**
 * 流光按整页尺寸算，原尺寸的色斑塞进这枚方格只剩一团均匀的光。
 * 预览里把光晕半径和色斑尺度按比例缩小、格距同步收紧，点阵才不至于只剩两三行。
 */
const AURORA_PREVIEW_VARS = {
	"--ns-aurora-radius": "60px",
	"--ns-aurora-field-scale": "0.12",
	"--ns-aurora-cell": "5px",
	"--ns-aurora-dot": "1.4px",
} as CSSProperties;

/**
 * 纹理预览：卡片里直接画一小块真的底衬，所见即所得。
 *
 * 复用新会话页那一档的实现而不是另画一张示意图：网格的疏密、淡出与那团光晕
 * 都由实现决定，另画一份迟早会和页面对不上。
 */
function TexturePreview({ id, pluginBackground }: Pick<AppearanceTextureOption, "id" | "pluginBackground">): JSX.Element {
	if (pluginBackground) return <PluginBackgroundLayer background={pluginBackground} fade="none" />;
	const Texture = isNewSessionTextureId(id) ? NEW_SESSION_TEXTURE_COMPONENTS[id] : null;
	return (
		<div className="relative h-full w-full" style={id === "aurora" ? AURORA_PREVIEW_VARS : undefined}>
			{Texture ? <Texture /> : <NonePreview />}
		</div>
	);
}

/** 聊天背景预览：与对话页同一个组件，只是不淡出边缘。 */
function ChatBackgroundPreview({
	id,
	pluginBackground,
}: Pick<AppearanceChatBackgroundOption, "id" | "pluginBackground">): JSX.Element {
	if (pluginBackground) return <PluginBackgroundLayer background={pluginBackground} fade="none" />;
	const Backdrop = isChatBackgroundId(id) ? CHAT_BACKGROUND_COMPONENTS[id] : null;
	return Backdrop ? <Backdrop fade="none" /> : <NonePreview />;
}

export const OrnamentCard = memo(function OrnamentCard({
	active,
	hint,
	id,
	label,
	onSelect,
	preview,
}: AppearanceOrnamentOption & {
	onSelect: (id: AppearanceOrnamentOption["id"]) => void;
}): JSX.Element {
	return (
		<DecorCard active={active} hint={hint} label={label} onSelect={() => onSelect(id)}>
			<OrnamentPreview id={id} preview={preview} />
		</DecorCard>
	);
});

export const TextureCard = memo(function TextureCard({
	active,
	hint,
	id,
	label,
	onSelect,
	pluginBackground,
}: AppearanceTextureOption & {
	onSelect: (id: AppearanceTextureOption["id"]) => void;
}): JSX.Element {
	return (
		<DecorCard active={active} hint={hint} label={label} onSelect={() => onSelect(id)}>
			<TexturePreview id={id} pluginBackground={pluginBackground} />
		</DecorCard>
	);
});

export const ChatBackgroundCard = memo(function ChatBackgroundCard({
	active,
	hint,
	id,
	label,
	onSelect,
	pluginBackground,
}: AppearanceChatBackgroundOption & {
	active: boolean;
	onSelect: (id: AppearanceChatBackgroundOption["id"]) => void;
}): JSX.Element {
	return (
		<DecorCard active={active} hint={hint} label={label} onSelect={() => onSelect(id)}>
			<ChatBackgroundPreview id={id} pluginBackground={pluginBackground} />
		</DecorCard>
	);
});

/**
 * 设置项右侧显示当前选项名，点开是与「主题颜色 · 查看更多」同款的舞台，四列挑选；
 * 选完不关，方便接着比。
 */
export function DecorPicker({
	active,
	children,
	labels,
}: {
	active?: string;
	children: ReactNode;
	labels: { title: string; description: string; close: string };
}): JSX.Element {
	const cards = (
		<div data-stage-backdrop className="grid w-[880px] max-w-full grid-cols-4 gap-x-5 gap-y-6">
			{children}
		</div>
	);
	return (
		<DialogPrimitive.Root>
			<StageWarmup id={labels.title}>{cards}</StageWarmup>
			<DialogPrimitive.Trigger asChild>
				<button
					type="button"
					aria-label={labels.title}
					className={cn(
						"flex h-8 w-auto min-w-24 max-w-60 items-center justify-between gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap text-foreground outline-none transition-colors",
						SELECT_TRIGGER_CLASS,
					)}
				>
					<span className="min-w-0 flex-1 truncate text-left">{active}</span>
					<span className="icon-[mdi--chevron-right] ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
				</button>
			</DialogPrimitive.Trigger>
			<StageDialogContent
				closeLabel={labels.close}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<>
						<DialogPrimitive.Title className="sr-only">{labels.title}</DialogPrimitive.Title>
						<DialogPrimitive.Description className="sr-only">{labels.description}</DialogPrimitive.Description>
						{cards}
					</>
				}
			/>
		</DialogPrimitive.Root>
	);
}

import { useTranslation } from "@astravia-org/plugin-sdk";
import { cn } from "@astravia-org/ui";
import {
	CONTENT_NODE_DEFINITIONS,
	type ContentNodeCategory,
	type ContentNodeDefinition,
} from "../node/definitions";
import type { ContentNodeKind } from "../project/types";
import { NodeKindIcon } from "../node/NodeKindIcon";

const CATEGORY_ORDER: ContentNodeCategory[] = ["input", "generation", "resource", "output"];
const NODE_ICON_CHIP_CLASS = "bg-muted/80 text-muted-foreground";

interface NodeDefinitionGridProps {
	definitions: readonly ContentNodeDefinition[];
	onSelect: (kind: ContentNodeKind) => void;
	showCategories?: boolean;
	compact?: boolean;
}

export function NodeDefinitionGrid({
	definitions,
	onSelect,
	showCategories = true,
	compact = false,
}: NodeDefinitionGridProps) {
	const { t } = useTranslation();

	if (definitions.length === 0) {
		return <p className="m-0 text-xs leading-normal text-muted-foreground">{t("nodeLibrary.empty")}</p>;
	}

	if (!showCategories) {
		return (
			<div className="mt-4 grid grid-cols-4 gap-1.5 max-[900px]:grid-cols-2">
				{definitions.map((definition) => (
					<NodeDefinitionButton key={definition.kind} definition={definition} onSelect={onSelect} compact={compact} />
				))}
			</div>
		);
	}

	return (
		<div className="mt-3 flex flex-col gap-4 pb-2">
			{CATEGORY_ORDER.map((category) => {
				const categoryDefinitions = definitions.filter((definition) => definition.category === category);
				if (categoryDefinitions.length === 0) return null;
				return (
					<section key={category} className="flex flex-col gap-2">
						<div className="flex items-center gap-2">
							<h4 className="m-0 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/90">
								{t(`node.category.${category}`)}
							</h4>
							<span className="h-px flex-1 bg-border/50" aria-hidden="true" />
						</div>
						<div className="grid grid-cols-2 gap-2">
							{categoryDefinitions.map((definition) => (
								<NodeDefinitionButton
									key={definition.kind}
									definition={definition}
									onSelect={onSelect}
									compact={compact}
								/>
							))}
						</div>
					</section>
				);
			})}
		</div>
	);
}

function NodeDefinitionButton({
	definition,
	onSelect,
	compact,
}: {
	definition: ContentNodeDefinition;
	onSelect: (kind: ContentNodeKind) => void;
	compact: boolean;
}) {
	const { t } = useTranslation();
	return (
		<button
			type="button"
			className={cn(
				"grid min-w-0 items-start gap-2.5 rounded-xl border border-border/50 bg-muted/20 text-left text-foreground transition-colors",
				"hover:border-primary/45 hover:bg-primary/5",
				compact ? "grid-cols-[30px_minmax(0,1fr)] p-2" : "grid-cols-[34px_minmax(0,1fr)] px-2.5 py-2.5",
			)}
			onClick={() => onSelect(definition.kind)}
		>
			<span
				className={cn(
					"grid shrink-0 place-items-center rounded-lg",
					NODE_ICON_CHIP_CLASS,
					compact ? "size-[30px]" : "size-[34px]",
				)}
			>
				<NodeKindIcon kind={definition.kind} className="size-4" />
			</span>
			<span className="flex min-w-0 flex-col gap-0.5">
				<strong className="truncate text-[11px] font-medium">{t(`node.kind.${definition.kind}`)}</strong>
				<span className={cn("text-[10px] leading-relaxed text-muted-foreground", compact && "hidden")}>
					{t(definition.descriptionKey)}
				</span>
			</span>
		</button>
	);
}

interface EmptyCanvasStarterProps {
	onAdd: (kind: ContentNodeKind) => void;
	onOpenAssets?: () => void;
	offsetLeft?: string;
	onContextMenu?: (clientX: number, clientY: number) => void;
}

const EMPTY_CANVAS_CARDS: readonly {
	key: string;
	kind?: ContentNodeKind;
	labelKey: string;
	titleKey: string;
	iconClass: string;
}[] = [
	{ key: "assets", labelKey: "canvas.empty.assets", titleKey: "canvas.empty.assetsHint", iconClass: "icon-[lucide--folder-plus]" },
	{ key: "image", kind: "image-generator", labelKey: "canvas.empty.image", titleKey: "canvas.empty.imageHint", iconClass: "icon-[lucide--image-plus]" },
	{ key: "video", kind: "video-generator", labelKey: "canvas.empty.video", titleKey: "canvas.empty.videoHint", iconClass: "icon-[lucide--video]" },
	{ key: "audio", kind: "audio-generator", labelKey: "canvas.empty.audio", titleKey: "canvas.empty.audioHint", iconClass: "icon-[lucide--audio-lines]" },
];

export function EmptyCanvasStarter({ onAdd, onOpenAssets, offsetLeft, onContextMenu }: EmptyCanvasStarterProps) {
	const { t } = useTranslation();

	return (
		<section
			className="otv-empty-canvas-overlay"
			data-testid="empty-canvas-starter"
			style={offsetLeft ? { left: offsetLeft } : undefined}
			onContextMenu={(event) => {
				if (!onContextMenu) return;
				if (!(event.target instanceof Element) || !event.target.closest(".otv-empty-card")) return;
				event.preventDefault();
				onContextMenu(event.clientX, event.clientY);
			}}
		>
			<div className="otv-empty-canvas-box">
				<div className="otv-empty-hint-pill">
					<span>{t("canvas.empty.doubleClick")}</span>
					<span className="icon-[lucide--mouse-pointer-click] otv-empty-hint-icon block size-3.5" aria-hidden="true" />
					<span>{t("canvas.empty.createNode")}</span>
				</div>
				<div className="otv-empty-cards-4">
					{EMPTY_CANVAS_CARDS.map((card) => (
						<button
							key={card.key}
							type="button"
							className="otv-empty-card"
							title={t(card.titleKey)}
							data-testid={`empty-card-${card.key}`}
							onClick={() => {
								if (card.kind) onAdd(card.kind);
								else onOpenAssets?.();
							}}
						>
							<span className="otv-empty-card-icon">
								<span className={`${card.iconClass} block size-5`} aria-hidden="true" />
							</span>
							<span className="otv-empty-card-title">{t(card.labelKey)}</span>
						</button>
					))}
				</div>
			</div>
		</section>
	);
}

export interface CanvasCreateMenuProps {
	left: number;
	top: number;
	onSelect: (kind: ContentNodeKind, nameOverride?: string) => void;
}

const CANVAS_CREATE_ENTRIES: readonly {
	key: string;
	kind: ContentNodeKind;
	labelKey: string;
	icon: { type: "node"; kind: ContentNodeKind } | { type: "lucide"; name: string };
	nameOverrideKey?: string;
	badgeKey?: string;
}[] = [
	{ key: "text", kind: "prompt", labelKey: "connectionMenu.item.text", icon: { type: "node", kind: "prompt" } },
	{ key: "image", kind: "image-generator", labelKey: "connectionMenu.item.image", icon: { type: "node", kind: "image-generator" } },
	{ key: "video", kind: "video-generator", labelKey: "connectionMenu.item.video", icon: { type: "node", kind: "video-generator" } },
	{ key: "editor", kind: "editor", labelKey: "connectionMenu.item.editor", icon: { type: "node", kind: "editor" }, nameOverrideKey: "studio.editor.nodeName" },
	{ key: "3d", kind: "stage3d", labelKey: "connectionMenu.item.studio3d", icon: { type: "node", kind: "stage3d" }, nameOverrideKey: "studio.d3d.nodeName", badgeKey: "connectionMenu.badge.new" },
	{ key: "audio", kind: "audio-generator", labelKey: "connectionMenu.item.audio", icon: { type: "node", kind: "audio-generator" } },
	{ key: "script", kind: "script", labelKey: "connectionMenu.item.script", icon: { type: "node", kind: "script" } },
	{ key: "director", kind: "director", labelKey: "connectionMenu.item.director", icon: { type: "node", kind: "director" }, nameOverrideKey: "connectionMenu.item.directorNode" },
];

function CanvasCreateEntryIcon({ icon }: { icon: (typeof CANVAS_CREATE_ENTRIES)[number]["icon"] }) {
	if (icon.type === "node") return <NodeKindIcon kind={icon.kind} className="size-4 shrink-0" />;
	if (icon.name === "scissors") return <span className="icon-[lucide--scissors] block size-4 shrink-0" aria-hidden="true" />;
	if (icon.name === "box") return <span className="icon-[lucide--box] block size-4 shrink-0" aria-hidden="true" />;
	if (icon.name === "scroll") return <span className="icon-[lucide--scroll-text] block size-4 shrink-0" aria-hidden="true" />;
	return <span className="icon-[lucide--clapperboard] block size-4 shrink-0" aria-hidden="true" />;
}

export function CanvasCreateMenu({ left, top, onSelect }: CanvasCreateMenuProps) {
	const { t } = useTranslation();
	return (
		<div
			className="otv-popover otv-canvas-create-menu nodrag nowheel"
			data-testid="canvas-create-menu"
			style={{ left, top }}
			onPointerDown={(event) => event.stopPropagation()}
		>
			<div className="otv-menu-label">{t("nodeLibrary.createTitle")}</div>
			<div className="otv-menu-node-list">
				{CANVAS_CREATE_ENTRIES.map((entry) => (
					<button
						key={entry.key}
						type="button"
						className="otv-menu-node-item"
						onClick={() => onSelect(entry.kind, entry.nameOverrideKey ? t(entry.nameOverrideKey) : undefined)}
					>
						<span className="otv-menu-node-icon">
							<CanvasCreateEntryIcon icon={entry.icon} />
						</span>
						<span className="otv-menu-node-label">{t(entry.labelKey)}</span>
						{entry.badgeKey ? (
							<span className="otv-badge otv-badge-accent">{t(entry.badgeKey)}</span>
						) : null}
					</button>
				))}
			</div>
		</div>
	);
}

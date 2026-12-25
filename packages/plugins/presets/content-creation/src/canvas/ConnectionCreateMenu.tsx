import { useTranslation } from "@astravia-org/plugin-sdk";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef } from "react";
import type { ContentNodeKind } from "../project/types";
import { NodeKindIcon } from "../node/NodeKindIcon";

interface ConnectionCreateMenuProps {
	left: number;
	top: number;
	kinds: readonly ContentNodeKind[];
	onSelect: (kind: ContentNodeKind, nameOverride?: string) => void;
	onOpenTool?: (tool: "timeline" | "interactive" | "remake") => void;
	onClose?: () => void;
}

type MenuIcon = { type: "node"; kind: ContentNodeKind } | { type: "lucide"; name: string };

type MenuEntry =
	| {
			key: string;
			kind: ContentNodeKind;
			labelKey: string;
			icon: MenuIcon;
			nameOverrideKey?: string;
			badgeKey?: string;
	  }
	| {
			key: string;
			tool: "timeline" | "remake";
			labelKey: string;
			icon: MenuIcon;
	  }
	| {
			key: string;
			labelKey: string;
			icon: MenuIcon;
			disabled: true;
			badgeKey?: string;
	  };

const MENU_ENTRIES: readonly MenuEntry[] = [
	{ key: "text", kind: "prompt", labelKey: "connectionMenu.item.text", icon: { type: "node", kind: "prompt" } },
	{ key: "image", kind: "image-generator", labelKey: "connectionMenu.item.image", icon: { type: "node", kind: "image-generator" } },
	{ key: "video", kind: "video-generator", labelKey: "connectionMenu.item.video", icon: { type: "node", kind: "video-generator" } },
	{
		key: "editor",
		kind: "editor",
		labelKey: "connectionMenu.item.editor",
		icon: { type: "node", kind: "editor" },
		nameOverrideKey: "studio.editor.nodeName",
	},
	{
		key: "3d",
		kind: "stage3d",
		labelKey: "connectionMenu.item.studio3d",
		icon: { type: "node", kind: "stage3d" },
		nameOverrideKey: "studio.d3d.nodeName",
		badgeKey: "connectionMenu.badge.new",
	},
	{ key: "audio", kind: "audio-generator", labelKey: "connectionMenu.item.audio", icon: { type: "node", kind: "audio-generator" } },
	{
		key: "script",
		kind: "script",
		labelKey: "connectionMenu.item.script",
		icon: { type: "node", kind: "script" },
		nameOverrideKey: "connectionMenu.item.script",
	},
	{
		key: "director",
		kind: "director",
		labelKey: "connectionMenu.item.director",
		icon: { type: "node", kind: "director" },
		nameOverrideKey: "connectionMenu.item.directorNode",
	},
];

function EntryIcon({ icon }: { icon: MenuIcon }) {
	if (icon.type === "node") return <NodeKindIcon kind={icon.kind} className="size-4 shrink-0" />;
	if (icon.name === "lucide--scissors") {
		return <span className="icon-[lucide--scissors] block size-4 shrink-0" aria-hidden="true" />;
	}
	if (icon.name === "lucide--box") {
		return <span className="icon-[lucide--box] block size-4 shrink-0" aria-hidden="true" />;
	}
	if (icon.name === "lucide--scroll-text") {
		return <span className="icon-[lucide--scroll-text] block size-4 shrink-0" aria-hidden="true" />;
	}
	return <span className="icon-[lucide--clapperboard] block size-4 shrink-0" aria-hidden="true" />;
}

export function ConnectionCreateMenu({ left, top, kinds, onSelect, onOpenTool, onClose }: ConnectionCreateMenuProps) {
	const { t } = useTranslation();
	const rootRef = useRef<HTMLDivElement>(null);

	const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (event.key === "Escape") {
			event.preventDefault();
			onClose?.();
			return;
		}
		const items = Array.from(
			event.currentTarget.querySelectorAll<HTMLButtonElement>('.otv-quick-connect-item:not([disabled])'),
		);
		if (items.length === 0) return;
		const current = items.indexOf(document.activeElement as HTMLButtonElement);
		let next = current;
		if (event.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
		else if (event.key === "ArrowUp") next = current <= 0 ? items.length - 1 : current - 1;
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = items.length - 1;
		else return;
		event.preventDefault();
		items[next]?.focus();
	};

	useEffect(() => {
		rootRef.current?.focus();
		if (!onClose) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onClose();
			}
		};
		const onPointerDown = (event: PointerEvent) => {
			if (event.target instanceof globalThis.Node && rootRef.current?.contains(event.target)) return;
			onClose();
		};
		// Defer outside-close so the mouseup/click that opened the menu does not immediately dismiss it.
		const timer = window.setTimeout(() => {
			document.addEventListener("pointerdown", onPointerDown, true);
			document.addEventListener("keydown", onKeyDown, true);
		}, 0);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("pointerdown", onPointerDown, true);
			document.removeEventListener("keydown", onKeyDown, true);
		};
	}, [onClose]);

	const runEntry = (entry: MenuEntry) => {
		if ("disabled" in entry) return;
		if ("tool" in entry) {
			if (!onOpenTool) return;
			onOpenTool(entry.tool);
			onClose?.();
			return;
		}
		if (!kinds.includes(entry.kind)) return;
		onSelect(entry.kind, entry.nameOverrideKey ? t(entry.nameOverrideKey) : undefined);
	};

	return (
		<div
			ref={rootRef}
			role="menu"
			tabIndex={-1}
			data-testid="connection-create-menu"
			className="otv-quick-connect-menu text-popover-foreground nodrag nowheel"
			style={{ left, top }}
			onKeyDown={onMenuKeyDown}
			onPointerDown={(event) => event.stopPropagation()}
		>
			<div className="otv-quick-connect-header">
				<span className="otv-quick-connect-title">
					<span className="icon-[lucide--arrow-right] block size-3.5 shrink-0" aria-hidden="true" />
					<span className="otv-quick-connect-title-text">{t("connectionMenu.title")}</span>
				</span>
			</div>
			<div className="otv-quick-connect-list">
				{MENU_ENTRIES.map((entry) => {
					const disabled = "disabled" in entry || ("kind" in entry && !kinds.includes(entry.kind)) || ("tool" in entry && !onOpenTool);
					return (
						<button
							key={entry.key}
							type="button"
							role="menuitem"
							disabled={disabled}
							data-disabled={disabled || undefined}
							className="otv-quick-connect-item"
							onClick={() => runEntry(entry)}
						>
							<span className="text-muted-foreground">
								<EntryIcon icon={entry.icon} />
							</span>
							<span className="otv-quick-connect-label min-w-0 flex-1">{t(entry.labelKey)}</span>
							{"badgeKey" in entry && entry.badgeKey ? (
								<span className="otv-badge otv-badge-accent otv-quick-connect-badge">
									{t(entry.badgeKey)}
								</span>
							) : null}
						</button>
					);
				})}
			</div>
		</div>
	);
}

import { useAtom, useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@astravia-org/ui";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { Popover, PopoverContent, PopoverTrigger } from "@astravia-org/ui/popover";
import { cn } from "@astravia-org/ui/utils";
import { chromeButtonGroupVariant, Kbd } from "@astravia-org/theme-ui/shared";
import { RunningPulseDot } from "@astravia-org/theme-ui/sidebar/RunningPulseDot";
import { WaitingPulseBadge } from "@astravia-org/theme-ui/sidebar/WaitingPulseBadge";
import { useShortcutBindings } from "@shared/hooks/useShortcuts";
import { getEffectiveShortcut } from "@shared/lib/shortcuts";
import { MAIN_SPACE, MAIN_SPACE_ICON, reorderSpace, SPACE_ICONS, spacesAtom } from "@shared/store/spaces";
import type { SpaceIcon } from "@shared/store/spaces";
import { spaceActivityAtom } from "@shared/workspace/space-activity-atom";
import { useSpaceNavigation } from "../../hooks/useSpaceNavigation";
import { WorkspaceEditorDialog } from "./WorkspaceEditorDialog";

const DRAG_TYPE = "application/x-astravia-space";

/** 一个工作空间在切换列表里的展示数据。 */
interface SpaceListItem {
	id: string;
	name: string;
	icon: SpaceIcon;
}

type SpaceStatus = "waiting" | "running" | "idle";

/** 有等待就是等待（画面上的问号优先），其次是运行；两者都没有就是空闲。 */
function statusOf(totals: { running: number; waiting: number } | undefined): SpaceStatus {
	if (!totals) return "idle";
	if (totals.waiting > 0) return "waiting";
	if (totals.running > 0) return "running";
	return "idle";
}

/** 把若干空间的状态收成一个：任何一个在等人就算等待，否则任何一个在跑就算运行。 */
function summarize(totals: readonly ({ running: number; waiting: number } | undefined)[]): {
	running: number;
	waiting: number;
} {
	let running = 0;
	let waiting = 0;
	for (const entry of totals) {
		running += entry?.running ?? 0;
		waiting += entry?.waiting ?? 0;
	}
	return { running, waiting };
}

/** 状态对应的悬停文案；空闲时没有文案。 */
function statusLabel(
	status: SpaceStatus,
	totals: { running: number; waiting: number } | undefined,
	countLabelOf: (status: "waiting" | "running", count: number) => string,
): string | undefined {
	if (status === "waiting") return countLabelOf("waiting", totals?.waiting ?? 0);
	if (status === "running") return countLabelOf("running", totals?.running ?? 0);
	return undefined;
}

/** 空间图标 + 右上角状态角标：问号优先，其次运行点；两者都用与项目行相同的呼吸样式。 */
function SpaceGlyphWithStatus({ spaceId, icon }: { spaceId: string; icon: SpaceIcon }): JSX.Element {
	const totals = useAtomValue(spaceActivityAtom).get(spaceId);
	const status = statusOf(totals);
	if (status === "idle") return <SpaceGlyph icon={icon} />;
	return (
		<span className="relative flex items-center justify-center">
			<SpaceGlyph icon={icon} />
			{status === "waiting" ? <WaitingPulseBadge /> : <RunningPulseDot />}
		</span>
	);
}

/** 图标本体：solar 图标类名，或一个 emoji 字符。 */
export function SpaceGlyph({ icon }: { icon: SpaceIcon }): JSX.Element {
	return icon.kind === "emoji" ? (
		<span aria-hidden="true">{icon.value}</span>
	) : (
		<span aria-hidden="true" className={cn(SPACE_ICONS[icon.value], "size-4 shrink-0")} />
	);
}

/** 「更多」按钮：被收纳的空间里有人在等 / 在跑时同样点灯。 */
function MoreDots({ hiddenStatus }: { hiddenStatus: SpaceStatus }): JSX.Element {
	if (hiddenStatus === "idle") {
		return <span aria-hidden="true" className="icon-[solar--menu-dots-linear] size-4" />;
	}
	return (
		<span className="relative flex items-center justify-center">
			<span aria-hidden="true" className="icon-[solar--menu-dots-linear] size-4" />
			{hiddenStatus === "waiting" ? <WaitingPulseBadge /> : <RunningPulseDot />}
		</span>
	);
}

/**
 * 侧栏底部的工作空间切换器。
 *
 * 与参照实现同形态：一排固定宽度的图标格，按可用宽度算出能摆几格，摆不下的收进末尾「更多」；
 * 末格在放得下时是「新建」，放不下时是「更多」——两者互斥，所以空格子不会既当新建又当更多。
 * 名称与状态（几个在跑 / 几个在等你）只出现在 aria-label / title；拖到另一格即换位，
 * 只改显示顺序，归属跟着空间 id 走。
 */
export function WorkspaceSwitcher(): JSX.Element {
	const { t } = useTranslation("project");
	const [state, setSpaces] = useAtom(spacesAtom);
	const switchSpace = useSpaceNavigation();
	const activity = useAtomValue(spaceActivityAtom);
	const bindings = useShortcutBindings();
	const navigate = useNavigate();
	const row = useRef<HTMLDivElement>(null);
	const [slots, setSlots] = useState(4);
	const [open, setOpen] = useState(false);
	const [editor, setEditor] = useState<{ id?: string } | null>(null);

	useEffect(() => {
		if (!row.current || typeof ResizeObserver === "undefined") return;
		// 每格 32px，按钮组左右各 2px 内边距。
		const observer = new ResizeObserver(([entry]) =>
			setSlots(Math.max(2, Math.floor(((entry?.contentRect.width ?? 0) - 4) / 32))),
		);
		observer.observe(row.current);
		return () => observer.disconnect();
	}, []);

	// 主空间永远占首格；溢出时尾格给「更多」，中间能摆多少摆多少。
	const room = Math.max(0, slots - 2);
	const overflow = state.spaces.length > room;
	const directCount = overflow ? Math.min(state.spaces.length, room) : state.spaces.length;
	const allSpaces: SpaceListItem[] = [
		{ id: MAIN_SPACE, name: t("workspace.main"), icon: MAIN_SPACE_ICON },
		...state.spaces.map(({ id, name, icon }) => ({ id, name, icon })),
	];
	const visible = allSpaces.slice(0, directCount + 1);
	const hidden = allSpaces.slice(directCount + 1);
	const hiddenSelected = hidden.some(({ id }) => id === state.selected);
	const createSpace = (): void => {
		setOpen(false);
		setEditor({});
	};

	const countLabelOf = (status: "waiting" | "running", count: number): string =>
		status === "waiting" ? t("workspace.activity.waiting", { count }) : t("workspace.activity.running", { count });

	/** 被收纳的空间里是否有人在等 / 在跑：只给「更多」按钮点灯，不额外造一格。 */
	const hiddenActivity = summarize(hidden.map(({ id }) => activity.get(id)));
	const hiddenStatus = statusOf(hiddenActivity);
	const hiddenStatusLabel = statusLabel(hiddenStatus, hiddenActivity, countLabelOf);
	/** 格子与列表行的提示：名称 + 状态 + 数量。 */
	function titledSpaceName(name: string, id: string): string {
		const totals = activity.get(id);
		const label = statusLabel(statusOf(totals), totals, countLabelOf);
		return label ? `${name} · ${label}` : name;
	}

	return (
		<div ref={row} className="flex min-w-0 flex-1 items-center" data-workspace-switcher>
			<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} aria-label={t("workspace.switcherLabel")}>
				{visible.map((space) => (
					<ButtonGroupItem
						key={space.id}
						active={state.selected === space.id}
						aria-pressed={state.selected === space.id}
						aria-label={titledSpaceName(space.name, space.id)}
						title={titledSpaceName(space.name, space.id)}
						data-workspace-id={space.id}
						icon={<SpaceGlyphWithStatus spaceId={space.id} icon={space.icon} />}
						draggable={space.id !== MAIN_SPACE}
						onDragStart={(event) => event.dataTransfer.setData(DRAG_TYPE, space.id)}
						onDragOver={(event) => event.preventDefault()}
						onDrop={(event) => {
							event.preventDefault();
							const source = event.dataTransfer.getData(DRAG_TYPE);
							if (!source) return;
							setSpaces((current) => reorderSpace(current, source, space.id));
						}}
						onClick={() => void switchSpace(space.id)}
						onDoubleClick={() => {
							if (space.id === MAIN_SPACE) return;
							setEditor({ id: space.id });
						}}
						onContextMenu={(event) => {
							if (space.id === MAIN_SPACE) return;
							event.preventDefault();
							setEditor({ id: space.id });
						}}
					/>
				))}
				{overflow ? (
					<Popover open={open} onOpenChange={setOpen}>
						<PopoverTrigger asChild>
							<ButtonGroupItem
								active={hiddenSelected}
								aria-pressed={hiddenSelected}
								aria-label={hiddenStatusLabel ? `${t("workspace.more")} · ${hiddenStatusLabel}` : t("workspace.more")}
								title={hiddenStatusLabel ? `${t("workspace.more")} · ${hiddenStatusLabel}` : t("workspace.more")}
								icon={<MoreDots hiddenStatus={hiddenStatus} />}
							/>
						</PopoverTrigger>
						<PopoverContent side="top" align="start" className="w-56 gap-1 p-1">
							<div className="flex flex-col">
								{/* 列表给全部工作空间（含主空间），并标出各自的直达快捷键：
								    溢出时用户看不到格子上的空间，列表就是唯一入口。 */}
								{allSpaces.map((space, index) => {
									// Ctrl+1..9 对应完整顺序里的前 9 个工作空间，更多的没有快捷键可用。
									const shortcut = index < 9 ? getEffectiveShortcut(`switch-space-${index + 1}`, bindings) : "";
									return (
										<Button
											key={space.id}
											type="button"
											variant={state.selected === space.id ? "secondary" : "ghost"}
											className="w-full justify-start"
											aria-label={titledSpaceName(space.name, space.id)}
											aria-keyshortcuts={shortcut || undefined}
											onClick={() => {
												setOpen(false);
												void switchSpace(space.id);
											}}
										>
											<SpaceGlyphWithStatus spaceId={space.id} icon={space.icon} />
											<span className="truncate">{space.name}</span>
											{shortcut && <Kbd keys={shortcut} size="xs" className="ml-auto" />}
										</Button>
									);
								})}
							</div>
							{/* 列表与底部操作之间靠留白分区，不画分隔线。 */}
							<div className="flex items-center gap-1">
								<SpaceSideAction icon="icon-[solar--add-linear]" label={t("workspace.new")} onClick={createSpace} />
								<SpaceSideAction
									icon="icon-[solar--settings-minimalistic-linear]"
									label={t("workspace.settingsTitle")}
									onClick={() => {
										setOpen(false);
										void navigate({ to: "/settings/$tab", params: { tab: "spaces" }, search: {} });
									}}
								/>
							</div>
						</PopoverContent>
					</Popover>
				) : (
					<ButtonGroupItem
						aria-label={t("workspace.new")}
						title={t("workspace.new")}
						icon={<span aria-hidden="true" className="icon-[solar--add-linear] size-4" />}
						onClick={createSpace}
					/>
				)}
			</ButtonGroup>
			{editor ? <WorkspaceEditorDialog target={editor} onClose={() => setEditor(null)} /> : null}
		</div>
	);
}

/** 切换列表底部的一枚图标操作：等宽、带底色的圆角长条，不写文字，靠 aria-label / title 说明。 */
function SpaceSideAction({
	icon,
	label,
	onClick,
}: {
	readonly icon: string;
	readonly label: string;
	readonly onClick: () => void;
}): JSX.Element {
	return (
		<Button
			type="button"
			variant="secondary"
			size="sm"
			className="min-w-0 flex-1 justify-center"
			aria-label={label}
			title={label}
			onClick={onClick}
		>
			<span aria-hidden="true" className={cn(icon, "size-4 shrink-0")} />
		</Button>
	);
}

import { useAtom, useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { Popover, PopoverContent, PopoverTrigger } from "@astravia-org/ui/popover";
import { cn } from "@astravia-org/ui/utils";
import { chromeButtonGroupVariant } from "@astravia-org/theme-ui/shared";
import { MAIN_SPACE, MAIN_SPACE_ICON, reorderSpace, SPACE_ICONS, selectSpace, spacesAtom } from "@shared/store/spaces";
import { spaceActivityAtom } from "@shared/workspace/space-activity-atom";
import { RunningPulseDot } from "@astravia-org/theme-ui/sidebar/RunningPulseDot";
import { WaitingPulseBadge } from "@astravia-org/theme-ui/sidebar/WaitingPulseBadge";
import type { SpaceIcon } from "@shared/store/spaces";
import { WorkspaceEditorDialog } from "./WorkspaceEditorDialog";

const DRAG_TYPE = "application/x-astravia-space";

/** 一个工作空间在切换列表里的展示数据。 */
interface SpaceListItem {
	id: string;
	name: string;
	icon: SpaceIcon;
}

/** 空间图标 + 右上角状态角标：等待优先（问号），其次运行（呼吸圆点）；两者都没有就是普通图标。 */
function SpaceGlyphWithStatus({
	spaceId,
	icon,
	activity,
}: {
	spaceId: string;
	icon: SpaceIcon;
	activity: ReadonlyMap<string, { running: number; waiting: number }>;
}): JSX.Element {
	const totals = activity.get(spaceId);
	if (!totals || (totals.running === 0 && totals.waiting === 0)) return <SpaceGlyph icon={icon} />;
	return (
		<span className="relative flex items-center justify-center">
			<SpaceGlyph icon={icon} />
			{totals.waiting > 0 ? <WaitingPulseBadge /> : <RunningPulseDot />}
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

/**
 * 侧栏底部的工作空间切换器。
 *
 * 与参照实现同形态：一排固定宽度的图标格，按可用宽度算出能摆几格，摆不下的收进末尾「更多」；
 * 末格在放得下时是「新建」，放不下时是「更多」——两者互斥，所以空格子不会既当新建又当更多。
 * 名称只出现在 aria-label / title；拖到另一格即换位，只改显示顺序，归属跟着空间 id 走。
 */
export function WorkspaceSwitcher(): JSX.Element {
	const { t } = useTranslation("project");
	const [state, setSpaces] = useAtom(spacesAtom);
	const row = useRef<HTMLDivElement>(null);
	const [slots, setSlots] = useState(4);
	const [open, setOpen] = useState(false);
	const [editor, setEditor] = useState<{ id?: string } | null>(null);
	const activity = useAtomValue(spaceActivityAtom);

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
	const visible: SpaceListItem[] = [
		{ id: MAIN_SPACE, name: t("workspace.main"), icon: MAIN_SPACE_ICON },
		...state.spaces.slice(0, directCount).map(({ id, name, icon }) => ({ id, name, icon })),
	];
	const hidden = state.spaces.slice(directCount);
	const hiddenSelected = hidden.some(({ id }) => id === state.selected);
	const createSpace = (): void => {
		setOpen(false);
		setEditor({});
	};

	return (
		<div ref={row} className="flex min-w-0 flex-1 items-center" data-workspace-switcher>
			<ButtonGroup blur={false} variant={chromeButtonGroupVariant()} aria-label={t("workspace.switcherLabel")}>
				{visible.map((space) => (
					<ButtonGroupItem
						key={space.id}
						active={state.selected === space.id}
						aria-pressed={state.selected === space.id}
						aria-label={space.name}
						title={space.name}
						data-workspace-id={space.id}
						icon={<SpaceGlyphWithStatus spaceId={space.id} icon={space.icon} activity={activity} />}
						draggable={space.id !== MAIN_SPACE}
						onDragStart={(event) => event.dataTransfer.setData(DRAG_TYPE, space.id)}
						onDragOver={(event) => event.preventDefault()}
						onDrop={(event) => {
							event.preventDefault();
							const source = event.dataTransfer.getData(DRAG_TYPE);
							if (!source) return;
							setSpaces((current) => reorderSpace(current, source, space.id));
						}}
						onClick={() => setSpaces((current) => selectSpace(current, space.id))}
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
								aria-label={t("workspace.more")}
								title={t("workspace.more")}
								icon={<span aria-hidden="true" className="icon-[solar--menu-dots-linear] size-4" />}
							/>
						</PopoverTrigger>
						<PopoverContent side="top" align="start" className="w-56 gap-1 p-1">
							<div className="flex flex-col">
								{hidden.map((space) => (
									<Button
										key={space.id}
										type="button"
										variant={state.selected === space.id ? "secondary" : "ghost"}
										className="w-full justify-start"
										aria-label={space.name}
										onClick={() => {
											setOpen(false);
											setSpaces((current) => selectSpace(current, space.id));
										}}
									>
										<SpaceGlyph icon={space.icon} />
										<span className="truncate">{space.name}</span>
									</Button>
								))}
							</div>
							{/* 列表与底部操作之间靠留白分区，不画分隔线。 */}
							<div className="flex items-center gap-1">
								<SpaceSideAction icon="icon-[solar--add-linear]" label={t("workspace.new")} onClick={createSpace} />
								<SpaceSideAction
									icon="icon-[solar--settings-minimalistic-linear]"
									label={t("workspace.settingsTitle")}
									onClick={() => {
										setOpen(false);
										setEditor({});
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

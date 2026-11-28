import { useSetAtom, useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import { Input } from "@astravia-org/ui/input";
import { cn } from "@astravia-org/ui/utils";
import {
	MAIN_SPACE,
	pickSpaceIcon,
	SPACE_ICONS,
	SPACE_ICON_VALUES,
	spaceShowsSiblingProjects,
	spacesAtom,
	type SpaceIcon,
	type SpaceIconValue,
} from "@shared/store/spaces";

export interface WorkspaceEditorTarget {
	/** 要编辑的空间 id；不传表示新建。 */
	readonly id?: string;
}

/**
 * 新建 / 编辑工作空间的弹窗，与参照实现同一套字段：名称、图标（solar 图标或一个 emoji）、
 * 删除（仅编辑时），以及「会话能否看见同空间的项目」开关（主空间不支持）。
 *
 * 为什么是弹窗而不是侧栏内联表单：点「新建」不会立刻凭空多出一个空间，用户能看见自己在建什么，
 * 建错了也能在同一个面板里删掉。
 */
export function WorkspaceEditorDialog({
	target,
	onClose,
}: {
	target: WorkspaceEditorTarget;
	onClose: () => void;
}): JSX.Element {
	const { t } = useTranslation("project");
	const state = useAtomValue(spacesAtom);
	const setSpaces = useSetAtom(spacesAtom);
	const editing = target.id ? state.spaces.find((space) => space.id === target.id) : undefined;
	const [name, setName] = useState(editing?.name ?? "");
	const [icon, setIcon] = useState<SpaceIcon>(
		editing?.icon ?? { kind: "solar", value: pickSpaceIcon(state.spaces.map((space) => space.icon)) },
	);
	const [siblings, setSiblings] = useState(editing ? spaceShowsSiblingProjects(editing) : true);
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		inputRef.current?.focus();
	}, []);

	// 一个 emoji 就是一个合法图标；更长的输入按名称处理，不当图标。
	const emojiIcon: SpaceIcon | undefined =
		icon.kind === "emoji" ? icon : undefined;

	const canSave = name.trim().length > 0;
	const save = (): void => {
		if (!canSave) return;
		const id = editing?.id ?? `space-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		setSpaces((current) => {
			const exists = current.spaces.some((space) => space.id === id);
			const next = {
				id,
				name: name.trim(),
				icon,
				...(siblings ? {} : { siblingProjects: false }),
			};
			return {
				...current,
				spaces: exists
					? current.spaces.map((space) => (space.id === id ? next : space))
					: [...current.spaces, next],
				selected: exists ? current.selected : id,
			};
		});
		onClose();
	};

	const remove = (): void => {
		if (!editing) return;
		setSpaces((current) => ({
			spaces: current.spaces.filter((space) => space.id !== editing.id),
			selected: current.selected === editing.id ? MAIN_SPACE : current.selected,
			projects: Object.fromEntries(Object.entries(current.projects).filter(([, owner]) => owner !== editing.id)),
			conversations: Object.fromEntries(
				Object.entries(current.conversations).filter(([, owner]) => owner !== editing.id),
			),
			locations: Object.fromEntries(Object.entries(current.locations).filter(([key]) => key !== editing.id)),
		}));
		onClose();
	};

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label={editing ? t("workspace.edit") : t("workspace.new")}
			className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			onKeyDown={(event) => {
				if (event.key === "Escape") onClose();
			}}
		>
			<form
				className="grid w-[min(460px,100%)] gap-4 rounded-2xl bg-popover p-5 shadow-2xl"
				onSubmit={(event) => {
					event.preventDefault();
					save();
				}}
			>
				<div className="grid gap-1">
					<h2 className="text-[15px] font-semibold text-foreground">
						{editing ? t("workspace.edit") : t("workspace.new")}
					</h2>
					<p className="text-[12px] leading-relaxed text-muted-foreground">{t("workspace.editorDescription")}</p>
				</div>
				<label className="grid gap-1.5">
					<span className="text-[12px] font-medium text-muted-foreground">{t("workspace.nameLabel")}</span>
					<Input
						ref={inputRef}
						value={name}
						onChange={(event) => {
							const value = event.target.value;
							// 只输入一个 emoji 时直接当图标：与参照实现一样，不要求用户先切到图标页。
							if ([...new Intl.Segmenter().segment(value)].length === 1 && /\p{Extended_Pictographic}/u.test(value)) {
								setIcon({ kind: "emoji", value });
								return;
							}
							setName(value);
						}}
						placeholder={t("workspace.defaultName")}
						aria-label={t("workspace.nameLabel")}
					/>
				</label>
				<div className="grid gap-1.5">
					<span className="text-[12px] font-medium text-muted-foreground">{t("workspace.icon")}</span>
					{emojiIcon && (
						<div className="flex items-center gap-2 rounded-lg border border-border/60 px-2 py-1">
							<span className="text-[15px]">{emojiIcon.value}</span>
							<span className="text-[11px] text-muted-foreground">{t("workspace.emojiIconHint")}</span>
						</div>
					)}
					<div className="grid grid-cols-10 gap-1" role="group" aria-label={t("workspace.icon")}>
						{SPACE_ICON_VALUES.map((key: SpaceIconValue) => {
							const active = icon.kind === "solar" && icon.value === key;
							return (
								<Button
									key={key}
									type="button"
									size="icon-sm"
									variant="ghost"
									aria-label={key}
									title={key}
									aria-pressed={active}
									className={cn(
										"text-muted-foreground",
										active && "border border-primary bg-primary/10 text-primary hover:bg-primary/15",
									)}
									onClick={() => setIcon({ kind: "solar", value: key })}
								>
									<span className={cn(SPACE_ICONS[key], "size-4")} aria-hidden="true" />
								</Button>
							);
						})}
					</div>
				</div>
				{editing && (
					<label className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
						<span className="grid gap-0.5">
							<span className="text-[12.5px] font-medium text-foreground">{t("workspace.siblingProjects")}</span>
							<span className="text-[11.5px] leading-relaxed text-muted-foreground">
								{t("workspace.siblingProjectsHint")}
							</span>
						</span>
						<input
							type="checkbox"
							checked={siblings}
							aria-label={t("workspace.siblingProjects")}
							onChange={(event) => setSiblings(event.target.checked)}
						/>
					</label>
				)}
				<div className="flex items-center gap-1">
					{editing ? (
						<Button
							type="button"
							variant="ghost"
							className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
							onClick={remove}
						>
							{t("workspace.remove")}
						</Button>
					) : null}
					<Button type="button" variant="ghost" onClick={onClose}>
						{t("workspace.cancel")}
					</Button>
					<Button type="submit" disabled={!canSave}>
						{t("workspace.save")}
					</Button>
				</div>
			</form>
		</div>
	);
}

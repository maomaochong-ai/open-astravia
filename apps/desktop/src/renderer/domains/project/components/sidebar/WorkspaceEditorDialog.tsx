import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@astravia-org/ui";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@astravia-org/ui/dialog";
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
 * 新建 / 编辑工作空间的弹窗，版式与参照实现一致：宽窗口左侧一张插画、右侧表单；窗口窄于 sm
 * 时只留表单，避免挤压输入区。表单是「名称 → 图标网格 → 同空间项目开关 → 取消/保存」。
 *
 * 插画用自绘渐变而不是位图：资产自持（ADR-0189），尺寸与遮挡关系与参照实现一致。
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

	const canSave = name.trim().length > 0;
	const emojiIcon: SpaceIcon | undefined = icon.kind === "emoji" ? icon : undefined;

	const save = (): void => {
		if (!canSave) return;
		const id = editing?.id ?? `space-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		setSpaces((current) => {
			const exists = current.spaces.some((space) => space.id === id);
			const next = { id, name: name.trim(), icon, ...(siblings ? {} : { siblingProjects: false }) };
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
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<DialogContent className="max-w-[min(460px,calc(100%-2rem))] gap-0 overflow-hidden p-0 sm:max-w-[min(700px,calc(100%-2rem))] sm:grid-cols-[240px_minmax(0,1fr)]">
				{/* 插画绝对定位铺满左列，高度只跟表单走，不让图片的原始比例撑高对话框。 */}
				<div aria-hidden className="relative hidden sm:block">
					<SpaceEditorIllustration />
				</div>
				<div className="grid gap-5 p-6">
					<DialogHeader>
						<DialogTitle>{editing ? t("workspace.edit") : t("workspace.new")}</DialogTitle>
						<DialogDescription>{t("workspace.editorDescription")}</DialogDescription>
					</DialogHeader>
					<form
						className="grid gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (canSave) save();
						}}
					>
						<div className="grid gap-1.5">
							<span className="text-[12px] font-medium text-muted-foreground">{t("workspace.nameLabel")}</span>
							<Input
								ref={inputRef}
								value={name}
								placeholder={t("workspace.defaultName")}
								aria-label={t("workspace.nameLabel")}
								onChange={(event) => {
									const value = event.target.value;
									// 只输入一个 emoji 时直接当图标：与参照实现一样，不要求先切到图标区。
									if (
										[...new Intl.Segmenter().segment(value)].length === 1 &&
										/\p{Extended_Pictographic}/u.test(value)
									) {
										setIcon({ kind: "emoji", value });
										return;
									}
									setName(value);
								}}
							/>
							{emojiIcon && (
								<span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
									<span className="text-[14px]">{emojiIcon.value}</span>
									{t("workspace.emojiIconHint")}
								</span>
							)}
						</div>
						<div className="grid gap-1.5">
							<span className="text-[12px] font-medium text-muted-foreground">{t("workspace.icon")}</span>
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
						{/* 主空间不支持这个开关：它代表「没有归属的那些」，没有兄弟项目可言。 */}
						{editing && (
							<div className="flex items-start justify-between gap-4 rounded-lg border border-border/60 px-3 py-2.5">
								<div className="grid gap-0.5">
									<span id="space-editor-sibling-projects" className="text-[13px] font-medium text-foreground">
										{t("workspace.siblingProjects")}
									</span>
									<span className="text-[12px] leading-relaxed text-muted-foreground">
										{t("workspace.siblingProjectsHint")}
									</span>
								</div>
								<input
									type="checkbox"
									className="mt-0.5 size-4 shrink-0"
									checked={siblings}
									aria-labelledby="space-editor-sibling-projects"
									onChange={(event) => setSiblings(event.target.checked)}
								/>
							</div>
						)}
						<DialogFooter className="gap-1">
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
						</DialogFooter>
					</form>
				</div>
			</DialogContent>
		</Dialog>
	);
}

/**
 * 左列插画：参照实现是一张像素画位图，这里用几团主色/青绿/琥珀的模糊色斑画等效图——同尺寸、
 * 同遮挡关系，深色下整体压一档，不让亮色透过玻璃发刺。
 */
function SpaceEditorIllustration(): JSX.Element {
	return (
		<div className="absolute inset-0 overflow-hidden bg-muted/40 dark:opacity-80">
			<span className="absolute -top-16 -left-10 h-56 w-56 rounded-full bg-primary/55 blur-2xl" />
			<span className="absolute top-16 -right-12 h-48 w-64 rounded-full bg-emerald-500/35 blur-2xl" />
			<span className="absolute -bottom-20 left-1/5 h-56 w-72 rounded-full bg-amber-500/35 blur-2xl" />
			<span className="absolute right-1/4 bottom-10 h-32 w-32 rounded-full bg-primary/35 blur-xl" />
		</div>
	);
}

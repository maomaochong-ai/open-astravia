import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@shared/components/ui/dropdown-menu";
import { Switch } from "@shared/components/ui/switch";
import { cn } from "@shared/lib/utils";
import { confirmDialogAtom, runningSessionPathsAtom } from "@shared/store/atoms";
import { isWorktreeRunCwd, sessionsMapAtom } from "@shared/store/project-atoms";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { useAtomValue, useSetAtom } from "jotai";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectWorktrees } from "@/shared/worktrees-ipc";
import { InputBarToolbarDivider } from "../../input-bar/InputBarToolbar";
import { useInputBarHasActiveChips } from "../../input-bar/toolbar-chips-context";
import { type NewWorktreeInput, NewWorktreeForm } from "./NewWorktreeForm";
import { PullRequestPicker } from "./PullRequestPicker";
import { PROJECT_DIRECTORY, type WorktreeChoice } from "./worktree-launch";
import { writeProjectWorktreePreference } from "./worktree-preference";
import {
	buildBranchList,
	describeBranchTrigger,
	isPendingCustomNewBranch,
	isWorktreeEnabled,
	resolveBranchSelection,
	resolveCreateBranchSubmit,
	resolveToggleWorktree,
} from "./worktree-selector-model";

interface NewSessionWorktreeSelectorProps {
	/** 本机 Git 项目的目录；不是时整枚 chip 不出现。 */
	readonly projectCwd: string;
	readonly choice: WorktreeChoice;
	readonly onChange: (choice: WorktreeChoice) => void;
	readonly disabled?: boolean;
	readonly className?: string;
	/**
	 * 摆放位置。`toolbar`：输入框工具栏里 command 按钮右侧，自带分隔线，底色同已激活胶囊；
	 * `row`：窄屏时挪到输入框下方、与项目 chip 并排，不画分隔线，底色同项目 chip，菜单向下展开。
	 */
	readonly placement?: "toolbar" | "row";
}

/**
 * 底色跟着各自位置上的邻居走，并排时读成同一类控件。
 * - `toolbar`：同 ActiveActionCapsules 的胶囊；半透明也无妨，底下是不透明的输入框卡片。
 * - `row`：与项目选择器的触发 chip（ProjectSelectorView）同一套实色底与 hover，压在页面背景图案上不透底；
 *   开启工作树只把图标和文字换成主题色，底色不变，两枚并排时完全一致。
 */
const ROW_SURFACE =
	"bg-muted hover:bg-accent data-[state=open]:bg-accent dark:bg-card dark:hover:bg-accent dark:data-[state=open]:bg-accent";
const TOOLBAR_NEUTRAL_BARE = "text-foreground";
const TOOLBAR_NEUTRAL_WITH_CHIPS =
	"bg-accent/60 text-foreground hover:bg-accent data-[state=open]:bg-accent";
const TOOLBAR_WORKTREE = "bg-primary/10 text-primary hover:bg-primary/15 data-[state=open]:bg-primary/15";

type SubDialogMode = "new" | "pr" | null;

const TRIGGER_ICON_CLASS = {
	branch: "icon-[mdi--source-branch]",
	fork: "icon-[mdi--source-fork]",
	pr: "icon-[mdi--source-pull]",
} as const;

/**
 * 新会话页的工作树与分支二合一菜单（ADR-0172 / Issue #186）：
 * 工具栏只保留一枚 chip，点击展开 Astravia DropdownMenu：
 * - 「新建工作树」开关（按项目记住上次选择，首次默认关闭）；
 * - 「分支」子菜单（可搜索本地分支、标注「已在工作树中」、底部「创建并检出分支…」）；
 * - 底部「从 PR 检出…」。
 * 只在本地 Git 仓库、单 Agent 目标时出现。
 */
export function NewSessionWorktreeSelector({
	projectCwd,
	choice,
	onChange,
	disabled = false,
	className,
	placement = "toolbar",
}: NewSessionWorktreeSelectorProps): JSX.Element | null {
	const { t } = useTranslation(["chat", "common"]);
	const hasActiveChips = useInputBarHasActiveChips();
	const [info, setInfo] = useState<ProjectWorktrees | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);
	const [branchSubOpen, setBranchSubOpen] = useState(false);
	const [subDialog, setSubDialog] = useState<SubDialogMode>(null);
	const [query, setQuery] = useState("");
	const [checkingOut, setCheckingOut] = useState(false);
	const loadSeqRef = useRef(0);
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const sessions = useAtomValue(sessionsMapAtom).get(projectCwd);
	const runningSessionPaths = useAtomValue(runningSessionPathsAtom);
	const setConfirm = useSetAtom(confirmDialogAtom);

	const load = useCallback(async () => {
		const seq = ++loadSeqRef.current;
		const next = await window.astravia.worktrees.describeProject(projectCwd).catch(() => null);
		if (loadSeqRef.current !== seq) return null;
		setInfo(next);
		if (next === null) onChangeRef.current(PROJECT_DIRECTORY);
		return next;
	}, [projectCwd]);

	useEffect(() => {
		setInfo(null);
		void load();
		const unsubscribe = window.astravia.worktrees.onChanged?.(() => {
			void load();
		});
		return () => {
			loadSeqRef.current += 1;
			unsubscribe?.();
		};
	}, [load]);

	const hasRunningProjectSession = useMemo(
		() =>
			(sessions ?? []).some(
				(session) => runningSessionPaths.has(session.path) && !isWorktreeRunCwd(session.cwd, projectCwd),
			),
		[projectCwd, runningSessionPaths, sessions],
	);

	const branches = useMemo(() => (info ? buildBranchList(info, choice, query) : []), [choice, info, query]);

	const handleMenuOpenChange = useCallback(
		(next: boolean) => {
			setMenuOpen(next);
			if (next) {
				void load();
			} else {
				setBranchSubOpen(false);
				setQuery("");
			}
		},
		[load],
	);

	const handleBranchSubOpenChange = useCallback((next: boolean) => {
		setBranchSubOpen(next);
		if (!next) setQuery("");
	}, []);

	const executeProjectCheckout = useCallback(
		async (input: { branch: string; create?: boolean; startPoint?: string }) => {
			setCheckingOut(true);
			try {
				await window.astravia.worktrees.checkoutBranch({
					projectCwd,
					branch: input.branch,
					...(input.create ? { create: true, startPoint: input.startPoint } : {}),
				});
				onChangeRef.current(PROJECT_DIRECTORY);
				await load();
			} catch (error) {
				setConfirm({
					title: t("chat:newSession.worktree.checkoutFailedTitle"),
					message: error instanceof Error ? error.message : String(error),
					confirmLabel: t("chat:newSession.worktree.close"),
					variant: "danger",
					onConfirm: () => {},
				});
			} finally {
				setCheckingOut(false);
			}
		},
		[load, projectCwd, setConfirm, t],
	);

	const requestProjectCheckout = useCallback(
		(input: { branch: string; create?: boolean; startPoint?: string }) => {
			if (hasRunningProjectSession) {
				setConfirm({
					title: t("chat:newSession.worktree.checkoutBlockedTitle"),
					message: t("chat:newSession.worktree.checkoutBlockedMessage", { branch: input.branch }),
					confirmLabel: t("chat:newSession.worktree.checkoutBlockedEnableWorktree"),
					cancelLabel: t("common:actions.cancel"),
					variant: "default",
					onConfirm: () => {
						writeProjectWorktreePreference(projectCwd, true);
						onChangeRef.current({
							kind: "new",
							branch: input.branch,
							startPoint: input.startPoint ?? input.branch,
						});
					},
				});
				return;
			}

			setConfirm({
				title: input.create
					? t("chat:newSession.worktree.checkoutNewConfirmTitle", { branch: input.branch })
					: t("chat:newSession.worktree.checkoutConfirmTitle", { branch: input.branch }),
				message: input.create
					? t("chat:newSession.worktree.checkoutNewConfirmMessage", {
							branch: input.branch,
							start: input.startPoint ?? "HEAD",
						})
					: t("chat:newSession.worktree.checkoutConfirmMessage", { branch: input.branch }),
				confirmLabel: input.create
					? t("chat:newSession.worktree.checkoutCreateConfirmAction")
					: t("chat:newSession.worktree.checkoutConfirmAction"),
				cancelLabel: t("common:actions.cancel"),
				variant: "default",
				onConfirm: () => {
					void executeProjectCheckout(input);
				},
			});
		},
		[executeProjectCheckout, hasRunningProjectSession, projectCwd, setConfirm, t],
	);

	if (!info) return null;

	const worktreeEnabled = isWorktreeEnabled(choice);
	const controlsDisabled = disabled || checkingOut;
	const detachedLabel = t("chat:newSession.worktree.detached");
	const trigger = describeBranchTrigger(info, choice, detachedLabel);
	const triggerBadge =
		trigger.badgeKind === "new"
			? t("chat:newSession.worktree.newBadge")
			: trigger.badgeKind === "auto"
				? t("chat:newSession.worktree.autoBranch")
				: null;
	const pendingCustomNew = isPendingCustomNewBranch(info, choice);
	const formInitial =
		choice.kind === "new" && pendingCustomNew
			? {
					branch: choice.branch,
					startPoint: choice.startPoint === "HEAD" ? (info.currentBranch ?? "HEAD") : choice.startPoint,
				}
			: undefined;

	const handleToggleWorktree = (enabled: boolean) => {
		writeProjectWorktreePreference(projectCwd, enabled);
		onChange(resolveToggleWorktree(info, enabled));
	};

	const handlePickBranch = (branch: string) => {
		setMenuOpen(false);
		setBranchSubOpen(false);
		setQuery("");
		const action = resolveBranchSelection(info, choice, branch);
		if (action.type === "set-choice") {
			onChange(action.choice);
			return;
		}
		requestProjectCheckout({ branch: action.branch });
	};

	const handleCreateSubmit = (input: NewWorktreeInput) => {
		setSubDialog(null);
		const action = resolveCreateBranchSubmit(info, worktreeEnabled, input);
		if (action.type === "noop") return;
		if (action.type === "set-choice") {
			onChange(action.choice);
			return;
		}
		if (action.type === "checkout-in-project") {
			requestProjectCheckout({ branch: action.branch });
			return;
		}
		// 用户已在「创建并检出分支」表单中明确点击确定：无并发会话时直接新建并检出，有并发会话时照旧拦截。
		if (hasRunningProjectSession) {
			requestProjectCheckout({ branch: action.branch, create: true, startPoint: action.startPoint });
			return;
		}
		void executeProjectCheckout({ branch: action.branch, create: true, startPoint: action.startPoint });
	};

	const openSubDialog = (mode: Exclude<SubDialogMode, null>) => {
		setMenuOpen(false);
		setBranchSubOpen(false);
		setQuery("");
		setSubDialog(mode);
	};

	const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		// 阻止 Radix DropdownMenu 的 typeahead 抢走输入焦点，保留 Escape 关闭菜单。
		if (event.key === "Escape") return;
		event.stopPropagation();
		if (event.key === "Enter" && branches.length > 0) {
			event.preventDefault();
			handlePickBranch(branches[0].name);
		}
	};

	const branchTriggerLabel = t("chat:newSession.worktree.branchTriggerTitle");

	return (
		<>
			{/* 分隔线跟分支 chip 同生共死：非 Git 仓库时整块返回 null，command 按钮旁不会留下空线。 */}
			{placement === "toolbar" ? <InputBarToolbarDivider /> : null}
			<DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
				<DropdownMenuTrigger asChild disabled={controlsDisabled}>
					<button
						type="button"
						aria-label={branchTriggerLabel}
						title={branchTriggerLabel}
						// 不加 min-w-0：最窄只收到「图标 + 箭头」，再窄也不会让内容溢出底色、压到旁边的胶囊。
						className={cn(
							"no-drag flex h-7 max-w-[11rem] shrink items-center gap-1.5 rounded-lg text-[12px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-60",
							// 内边距同样跟邻居：胶囊 px-2，项目 chip px-2.5。
							placement === "row" ? "px-2.5" : "px-2",
							placement === "row"
								? `${ROW_SURFACE} ${worktreeEnabled ? "text-primary" : "text-foreground"}`
								: worktreeEnabled
									? TOOLBAR_WORKTREE
									: hasActiveChips
										? TOOLBAR_NEUTRAL_WITH_CHIPS
										: TOOLBAR_NEUTRAL_BARE,
							className,
						)}
					>
						<span className={cn(TRIGGER_ICON_CLASS[trigger.icon], "h-3.5 w-3.5 shrink-0")} aria-hidden />
						{/* minmax(0,auto) 让文字不计入按钮的最小宽度；分支名与徽标同属一段截断，挤压时徽标先被截掉。 */}
						<span className="grid grid-cols-[minmax(0,auto)]">
							<span className="truncate">
								{trigger.text}
								{triggerBadge ? <span className="ml-1.5 text-[11px] opacity-75">{triggerBadge}</span> : null}
							</span>
						</span>
						<span className="icon-[solar--alt-arrow-down-linear] h-3 w-3 shrink-0 opacity-60" aria-hidden />
					</button>
				</DropdownMenuTrigger>

				<DropdownMenuContent
					align="start"
					side={placement === "row" ? "bottom" : "top"}
					sideOffset={6}
					className="w-56"
				>
					<DropdownMenuLabel>{t("chat:newSession.worktree.menuLabel")}</DropdownMenuLabel>

					<label
						title={t("chat:newSession.worktree.switchTitle")}
						className={cn(
							"relative flex min-h-7 cursor-pointer select-none items-center gap-2 rounded-lg px-2 py-1 text-[13px] transition-colors hover:bg-foreground/[0.06] dark:hover:bg-foreground/10",
							controlsDisabled && "pointer-events-none opacity-50",
						)}
					>
						<span className="icon-[mdi--source-fork] h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
						<span className="min-w-0 flex-1 truncate">{t("chat:newSession.worktree.switchLabel")}</span>
						<Switch
							size="sm"
							checked={worktreeEnabled}
							disabled={controlsDisabled}
							aria-label={t("chat:newSession.worktree.switchLabel")}
							onCheckedChange={handleToggleWorktree}
						/>
					</label>

					<DropdownMenuSub open={branchSubOpen} onOpenChange={handleBranchSubOpenChange}>
						<DropdownMenuSubTrigger>
							<span className="icon-[mdi--source-branch] h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
							<span className="min-w-0 flex-1 truncate">{t("chat:newSession.worktree.branchMenuLabel")}</span>
							<span className="max-w-[7.5rem] shrink-0 truncate text-[12px] text-muted-foreground">
								{trigger.text}
							</span>
						</DropdownMenuSubTrigger>

						<DropdownMenuSubContent className="w-72 p-1">
							<div
								className="flex items-center gap-2 px-2 py-1.5"
								onPointerMove={(event) => event.stopPropagation()}
							>
								<span
									className="icon-[solar--magnifer-linear] h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
									aria-hidden
								/>
								<input
									type="search"
									value={query}
									onChange={(event) => setQuery(event.target.value)}
									onKeyDown={handleSearchKeyDown}
									placeholder={t("chat:newSession.worktree.branchSearchPlaceholder")}
									aria-label={t("chat:newSession.worktree.branchSearchPlaceholder")}
									className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground outline-none placeholder:text-muted-foreground/60"
								/>
							</div>

							<DropdownMenuSeparator />
							<DropdownMenuLabel>{t("chat:newSession.worktree.branchMenuLabel")}</DropdownMenuLabel>

							<div className="max-h-56 overflow-y-auto">
								{branches.length === 0 ? (
									<p className="px-2 py-3 text-center text-[12px] text-muted-foreground/70">
										{t("chat:newSession.worktree.branchEmpty")}
									</p>
								) : (
									branches.map((item) => (
										<DropdownMenuItem
											key={item.name}
											aria-checked={item.selected}
											onSelect={() => handlePickBranch(item.name)}
										>
											<span
												className={cn(
													item.worktree ? "icon-[mdi--source-fork]" : "icon-[mdi--source-branch]",
													"h-3.5 w-3.5 shrink-0 opacity-75",
												)}
												aria-hidden
											/>
											<span className="min-w-0 flex-1 truncate">{item.name}</span>
											{item.worktree ? (
												<span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
													{t("chat:newSession.worktree.inWorktreeBadge")}
												</span>
											) : null}
											<span
												className={cn(
													"icon-[mdi--check] h-3.5 w-3.5 shrink-0 text-primary",
													item.selected ? "opacity-100" : "opacity-0",
												)}
												aria-hidden
											/>
										</DropdownMenuItem>
									))
								)}
							</div>

							<DropdownMenuSeparator />

							<DropdownMenuItem onSelect={() => openSubDialog("new")}>
								<span className="icon-[solar--add-circle-linear] h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
								<span className="min-w-0 flex-1 truncate">
									{t("chat:newSession.worktree.createAndCheckoutBranch")}
								</span>
								{pendingCustomNew ? (
									<span className="icon-[mdi--check] h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
								) : null}
							</DropdownMenuItem>
						</DropdownMenuSubContent>
					</DropdownMenuSub>

					<DropdownMenuSeparator />

					<DropdownMenuItem onSelect={() => openSubDialog("pr")}>
						<span className="icon-[mdi--source-pull] h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden />
						<span className="min-w-0 flex-1 truncate">
							{t("chat:newSession.worktree.checkoutFromPullRequest")}
						</span>
						{choice.kind === "pr" ? (
							<span className="shrink-0 text-[11px] font-medium text-primary">#{choice.number}</span>
						) : null}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>

			<DialogPrimitive.Root
				open={subDialog !== null}
				onOpenChange={(next) => {
					if (!next) setSubDialog(null);
				}}
			>
				<StageDialogContent
					closeLabel={t("chat:newSession.worktree.close")}
					artwork={
						<>
							<DialogPrimitive.Title className="sr-only">
								{subDialog === "pr"
									? t("chat:newSession.worktree.prTitle")
									: t("chat:newSession.worktree.createBranchTitle")}
							</DialogPrimitive.Title>
							<DialogPrimitive.Description className="sr-only">
								{t("chat:newSession.worktree.description")}
							</DialogPrimitive.Description>
							{subDialog === "new" ? (
								<NewWorktreeForm
									info={info}
									autoName={worktreeEnabled}
									requireBranchName={!worktreeEnabled}
									title={t("chat:newSession.worktree.createBranchTitle")}
									description={
										worktreeEnabled
											? t("chat:newSession.worktree.newDescription")
											: t("chat:newSession.worktree.createBranchProjectDescription")
									}
									branchPlaceholder={
										worktreeEnabled ? undefined : t("chat:newSession.worktree.branchNamePlaceholder")
									}
									initial={formInitial}
									onBack={() => {
										setSubDialog(null);
										setMenuOpen(true);
										setBranchSubOpen(true);
									}}
									onConfirm={handleCreateSubmit}
								/>
							) : subDialog === "pr" ? (
								<PullRequestPicker
									projectCwd={projectCwd}
									onBack={() => {
										setSubDialog(null);
										setMenuOpen(true);
									}}
									onPick={(pr) => {
										onChange({ kind: "pr", ...pr });
										setSubDialog(null);
									}}
								/>
							) : null}
						</>
					}
				/>
			</DialogPrimitive.Root>
		</>
	);
}

import { useProjectActions } from "@domains/project/hooks/useProjects";
import { AddProjectNameStep } from "@domains/project/components/sidebar/add-project/AddProjectNameStep";
import { isDuplicateProjectName } from "@shared/lib/project-name";
import { ProjectSelectorView } from "@astravia-org/theme-ui/chat/ProjectSelectorView";
import { SplashPanel } from "@astravia-org/theme-ui/overlays/SplashPanel";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	filterProjects,
	matchesProjectName,
	moveHighlight,
	type ProjectOption,
	type ProjectSelection,
	shouldShowSearch,
} from "./project-selection";

interface NewSessionProjectSelectorProps {
	readonly selection: ProjectSelection;
	readonly options: readonly ProjectOption[];
	readonly takenNames: readonly string[];
	/** 发送流程正在创建待建项目：trigger 换成「正在创建」并停止交互。 */
	readonly creating: boolean;
	readonly onSelectProject: (cwd: string | null) => void;
	readonly onSelectPendingProject: (name: string) => void;
	readonly className?: string;
}

/** Desktop adapter：状态、i18n 与项目动作在这里，纯展示交给 theme-ui。 */
export function NewSessionProjectSelector({
	selection,
	options,
	takenNames,
	creating,
	onSelectProject,
	onSelectPendingProject,
	className,
}: NewSessionProjectSelectorProps): JSX.Element {
	const { t } = useTranslation("chat");
	const { t: tProject } = useTranslation("project");
	const { openProject } = useProjectActions();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [highlightIndex, setHighlightIndex] = useState(-1);
	const [showNewProject, setShowNewProject] = useState(false);

	const searchVisible = shouldShowSearch(options.length);
	const visibleOptions = useMemo(
		() => (searchVisible ? filterProjects(options, query) : options),
		[options, query, searchVisible],
	);
	// 「不指定项目」和项目排在同一个列表里：平时排第一；搜索时让位给搜到的项目，免得按 ↓ 回车误选。
	const noProject = { cwd: null, name: t("newSession.projectSelector.clear") };
	const searching = searchVisible && query.trim() !== "";
	const rows: readonly { readonly cwd: string | null; readonly name: string }[] = !searching
		? [noProject, ...visibleOptions]
		: matchesProjectName(noProject.name, query)
			? [...visibleOptions, noProject]
			: visibleOptions;

	const handleOpenChange = useCallback((next: boolean) => {
		setOpen(next);
		if (!next) {
			setQuery("");
			setHighlightIndex(-1);
		}
	}, []);

	const handleSelect = useCallback(
		(cwd: string | null) => {
			onSelectProject(cwd);
			handleOpenChange(false);
		},
		[onSelectProject, handleOpenChange],
	);

	function handleCommitHighlight(): void {
		const target = rows[highlightIndex] ?? (rows.length === 1 ? rows[0] : undefined);
		if (target) handleSelect(target.cwd);
	}

	const handleOpenProject = useCallback(() => {
		handleOpenChange(false);
		void openProject().then((cwd) => {
			if (cwd) onSelectProject(cwd);
		});
	}, [handleOpenChange, openProject, onSelectProject]);

	const selectedName = selection?.name ?? null;

	return (
		<>
			<ProjectSelectorView
				className={className}
				open={open}
				options={rows.map((row) =>
					row.cwd === null
						? {
								...row,
								description: t("newSession.projectSelector.clearDescription"),
								selected: selection === null,
							}
						: { ...row, selected: selection?.kind === "project" && selection.cwd === row.cwd },
				)}
				labels={{
					placeholder: t("newSession.projectSelector.placeholder"),
					searchPlaceholder: t("newSession.projectSelector.searchPlaceholder"),
					empty: t("newSession.projectSelector.empty"),
					newProject: t("newSession.projectSelector.newProject"),
					openProject: t("newSession.projectSelector.openProject"),
					pendingHint: t("newSession.projectSelector.pendingHint"),
					creating: t("newSession.projectSelector.creating"),
					triggerTitle: t("newSession.projectSelector.triggerTitle"),
					close: t("newSession.projectSelector.close"),
					description: t("newSession.projectSelector.description"),
				}}
				selectedName={selectedName}
				pendingCreate={selection?.kind === "pending-create"}
				creating={creating}
				searchVisible={searchVisible}
				query={query}
				highlightIndex={highlightIndex}
				onOpenChange={handleOpenChange}
				onQueryChange={(next) => {
					setQuery(next);
					setHighlightIndex(-1);
				}}
				onHighlightMove={(delta) =>
					setHighlightIndex((current) => moveHighlight(current, delta, rows.length))
				}
				onSelect={handleSelect}
				onCommitHighlight={handleCommitHighlight}
				onCreateProject={() => {
					handleOpenChange(false);
					setShowNewProject(true);
				}}
				onOpenProject={handleOpenProject}
			/>
			{/* 与侧边栏「添加项目」里的新建同一块命名面板，校验规则也一致；这里只登记意向，
			    目录与 config 要等用户真的发出第一条消息时才落盘。 */}
			<SplashPanel
				open={showNewProject}
				onClose={() => setShowNewProject(false)}
				label={tProject("newProjectDialog.title")}
				width="520px"
			>
				<AddProjectNameStep
					onConfirm={(name) => {
						setShowNewProject(false);
						onSelectPendingProject(name);
					}}
					onBack={() => setShowNewProject(false)}
					isNameTaken={(name) => isDuplicateProjectName(name, takenNames)}
				/>
			</SplashPanel>
		</>
	);
}

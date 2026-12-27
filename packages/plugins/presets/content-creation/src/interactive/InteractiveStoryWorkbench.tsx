import { useActivityTab, useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import { interactiveApi, setInteractiveApi } from "./api-bridge";
import { InteractiveHubView } from "./InteractiveHubView";
import { InteractiveStudioView } from "./InteractiveStudioView";
import { createLocalInteractiveApi } from "./local-api";

type ViewState =
	| { page: "hub" }
	| { page: "studio"; storyId?: string; mode?: "edit" | "split" | "play" };

const UUID_FOLDER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type StoredLastStory = { storyId: string; mode: "edit" | "split" | "play" };

function lastStoryKey(cwd: string | null | undefined): string {
	return `astravia.content.interactiveLast.${cwd ?? "global"}`;
}

function readLastStory(cwd: string | null | undefined): StoredLastStory | null {
	try {
		const raw = localStorage.getItem(lastStoryKey(cwd));
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<StoredLastStory> | null;
		if (!parsed || typeof parsed.storyId !== "string" || !parsed.storyId) return null;
		const mode = parsed.mode === "split" || parsed.mode === "play" ? parsed.mode : "edit";
		return { storyId: parsed.storyId, mode };
	} catch {
		return null;
	}
}

export function rememberLastStory(cwd: string | null | undefined, storyId: string, mode: "edit" | "split" | "play"): void {
	try {
		localStorage.setItem(lastStoryKey(cwd), JSON.stringify({ storyId, mode } satisfies StoredLastStory));
		restoreClosedStoryTab(cwd, storyId);
	} catch {
		// Ignore storage failures.
	}
}

function closedStoryTabsKey(cwd: string | null | undefined): string {
	return `astravia.content.interactiveClosedTabs.${cwd ?? "global"}`;
}

function readClosedStoryTabs(cwd: string | null | undefined): string[] {
	try {
		const raw = localStorage.getItem(closedStoryTabsKey(cwd));
		if (!raw) return [];
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
	} catch {
		return [];
	}
}

/** Story ids the user closed in the canvas tab bar; the story itself stays in the interactive hub. */
export function isStoryTabClosed(cwd: string | null | undefined, storyId: string): boolean {
	return readClosedStoryTabs(cwd).includes(storyId);
}

export function closeStoryTab(cwd: string | null | undefined, storyId: string): void {
	try {
		const current = readClosedStoryTabs(cwd);
		if (current.includes(storyId)) return;
		localStorage.setItem(closedStoryTabsKey(cwd), JSON.stringify([...current, storyId]));
	} catch {
		// Ignore storage failures.
	}
}

export function restoreClosedStoryTab(cwd: string | null | undefined, storyId: string): void {
	try {
		const current = readClosedStoryTabs(cwd);
		if (!current.includes(storyId)) return;
		localStorage.setItem(closedStoryTabsKey(cwd), JSON.stringify(current.filter((id) => id !== storyId)));
	} catch {
		// Ignore storage failures.
	}
}

export interface InteractiveStoryWorkbenchProps {
	runtime: ContentCreationPluginRuntime;
	cwd?: string | null;
	onBackToCanvas?: () => void;
	restoreLast?: boolean;
}

export function InteractiveStoryWorkbench({
	runtime,
	cwd: cwdProp,
	onBackToCanvas,
	restoreLast = false,
}: InteractiveStoryWorkbenchProps) {
	const tab = useActivityTab();
	const cwd = cwdProp ?? tab.cwd;
	const { locale, t } = useTranslation();
	const zh = locale.toLowerCase().startsWith("zh");
	const fallbackName = t("interactive.studio.localProjectName");
	const folderName = useMemo(() => {
		const folder = cwd ? cwd.replace(/\\/g, "/").split("/").filter(Boolean).pop() : undefined;
		return folder && !UUID_FOLDER.test(folder) ? folder : undefined;
	}, [cwd]);
	const [projectName, setProjectName] = useState(folderName ?? fallbackName);
	useEffect(() => {
		let active = true;
		setProjectName(folderName ?? fallbackName);
		if (!cwd) return () => {
			active = false;
		};
		void runtime.workspace
			.load(cwd)
			.then((project) => {
				const title = project.workflow.title?.trim();
				if (active && title) setProjectName(title);
			})
			.catch(() => undefined);
		return () => {
			active = false;
		};
	}, [cwd, runtime, folderName, fallbackName]);

	useMemo(() => {
		const api = createLocalInteractiveApi(runtime, cwd, {
			translate: (key, params) => t(key, params as Record<string, string | number> | undefined),
			locale: zh ? "zh-CN" : "en-US",
		});
		setInteractiveApi(api);
		return api;
	}, [runtime, cwd, zh, t]);

	const [view, setView] = useState<ViewState>({ page: "hub" });
	const restoredRef = useRef(false);

	useEffect(() => {
		if (!restoreLast) return;
		if (restoredRef.current) return;
		let active = true;
		void interactiveApi
			.listProjectStories("local")
			.then((result) => {
				if (!active || restoredRef.current || result.stories.length === 0) return;
				const stored = readLastStory(cwd);
				const preferred =
					stored && result.stories.some((story) => story.id === stored.storyId)
						? stored
						: { storyId: result.stories[0]?.id ?? "", mode: "edit" as const };
				if (!preferred.storyId) return;
				// Mark restored only once the async result is actually applied; StrictMode runs the
				// first effect's cleanup before the retry, so marking early would skip the retry.
				restoredRef.current = true;
				setView({ page: "studio", storyId: preferred.storyId, mode: preferred.mode });
			})
			.catch(() => undefined);
		return () => {
			active = false;
		};
	}, [cwd, restoreLast, runtime]);

	if (view.page === "hub") {
		return (
			<div className="min-h-0 flex-1 overflow-y-auto" data-testid="interactive-hub-scroll">
				<InteractiveHubView
					runtime={runtime}
					cwd={cwd}
					projectName={projectName}
					zh={zh}
					onOpenStory={(storyId, play) => {
						const mode = play ? "play" : "edit";
						rememberLastStory(cwd, storyId, mode);
						setView({ page: "studio", storyId, mode });
					}}
				/>
			</div>
		);
	}

	return (
		<InteractiveStudioView
			runtime={runtime}
			cwd={cwd}
			projectName={projectName}
			zh={zh}
			initialStoryId={view.storyId}
			initialMode={view.mode}
			onOpenStory={(storyId) => {
				rememberLastStory(cwd, storyId, "edit");
				setView((previous) => (previous.page === "studio" ? { ...previous, storyId } : previous));
			}}
			onOpenHub={() => setView({ page: "hub" })}
			onBackToCanvas={onBackToCanvas}
		/>
	);
}

import { useActivityTab, useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useRef, useState } from "react";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import {
	directRemakeContinuity,
	validateRemakePlan,
	type RemakeCharacter,
	type RemakeLine,
	type RemakePlan,
	type RemakeScene,
	type RemakeShot,
} from "./remake-plan";
import type { StoredRemakePlan, StoredRemakeRun, StoredRemakeWorkflow } from "./remake-plan-store";
import type { RemakeProjectNodeMap } from "./remake-project";
import { existingAppliedNodeIds } from "./remake-applied-nodes";
import { settingsToModels } from "./remake-settings";
import { RemakeProductionStage } from "./RemakeProductionStage";
import { RemakeShotFilmstrip } from "./RemakeShotFilmstrip";

const ASPECT_RATIOS = ["9:16", "16:9", "1:1", "4:3", "3:4"] as const;
const HANDOFFS = ["continue", "reverse", "reset"] as const;

function newId(prefix: string): string {
	const token = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
	return `${prefix}-${token.slice(0, 8)}`;
}

function deriveNodeMapFromNodeIds(plan: RemakePlan, nodeIds: readonly string[]): RemakeProjectNodeMap {
	const findSuffix = (suffix: string) => nodeIds.find((id) => id.endsWith(suffix)) ?? "";
	const characters: Record<string, string> = {};
	plan.characters.forEach((character, index) => {
		const matched = findSuffix(`-character-${character.id}`) || findSuffix(`-character-${index + 1}`);
		if (matched) characters[character.id] = matched;
	});
	const scenes: Record<string, string> = {};
	plan.scenes.forEach((scene, index) => {
		const matched = findSuffix(`-scene-${scene.id}`) || findSuffix(`-scene-${index + 1}`);
		if (matched) scenes[scene.id] = matched;
	});
	const shotPrompts = plan.shots.map((_, index) => findSuffix(`-shot-${index + 1}-prompt`));
	const shotVideos = plan.shots.map((_, index) => findSuffix(`-shot-${index + 1}-video`));
	const outputNodeId = findSuffix("-output");
	return {
		characters,
		scenes,
		shotPrompts,
		shotVideos,
		...(outputNodeId ? { outputNodeId } : {}),
	};
}

function blankPlan(adaptedTitle: string, shotTitle: string): RemakePlan {
	return {
		adaptedTitle,
		logline: "",
		aspectRatio: "9:16",
		characters: [],
		scenes: [],
		shots: [
			{
				index: 1,
				title: shotTitle,
				sceneId: "",
				characterIds: [],
				durationSec: 5,
				camera: "",
				visualPrompt: "",
				motionPrompt: "",
				lines: [],
			},
		],
	};
}

function emptyLine(): RemakeLine {
	return { speakerName: "", text: "", startSec: 0, endSec: 1 };
}

function remakePlanFromStory(story: StoredRemakePlan): RemakePlan {
	return story.plan;
}

function legacyRunFromStory(story: StoredRemakePlan): StoredRemakeRun[] {
	return [
		{
			runId: story.id,
			adaptedTitle: story.plan.adaptedTitle,
			logline: story.plan.logline,
			createdAt: story.updatedAt,
			plan: story.plan,
			status: story.workflow ? "ready" : "draft",
			...(story.workflow ? { workflow: story.workflow } : {}),
		},
	];
}

/** Record an applied workflow on the stored plan (and its active run) so the remake page
 * and a reopened workbench see that this plan has already been applied to the canvas. */
function withAppliedWorkflow(story: StoredRemakePlan, workflow: StoredRemakeWorkflow): StoredRemakePlan {
	const runs = story.runs && story.runs.length > 0 ? story.runs : legacyRunFromStory(story);
	const activeRunId = story.activeRunId ?? runs[0]?.runId ?? story.id;
	return {
		...story,
		updatedAt: workflow.appliedAt,
		activeRunId,
		workflow,
		runs: runs.map((run) =>
			run.runId === activeRunId
				? {
						...run,
						plan: story.plan,
						adaptedTitle: story.plan.adaptedTitle,
						logline: story.plan.logline,
						status: "ready",
						workflow,
					}
				: run,
		),
	};
}

function appliedWorkflowForStory(story: StoredRemakePlan): StoredRemakeWorkflow | undefined {
	const runs = story.runs ?? [];
	const activeRun = runs.find((run) => run.runId === story.activeRunId) ?? runs[0];
	return activeRun?.workflow ?? story.workflow;
}

export function RemakeWorkbench({ runtime }: { runtime: ContentCreationPluginRuntime }) {
	const { cwd } = useActivityTab();
	const { t } = useTranslation();
	const storageKey = cwd ?? "global";
	const [stories, setStories] = useState<StoredRemakePlan[] | null>(null);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);
	const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
	const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
	const [exportMessage, setExportMessage] = useState<string | null>(null);
	const [appliedByPlan, setAppliedByPlan] = useState<
		Record<string, { nodeIds: readonly string[]; nodeMap: RemakeProjectNodeMap | null }>
	>({});
	const dirtyRef = useRef(false);
	const saveErrorRef = useRef(false);

	useEffect(() => {
		let active = true;
		setStories(null);
		setSelectedId(null);
		setExportMessage(null);
		void runtime.remakePlans
			.load(storageKey)
			.then((loaded) => {
				if (!active) return;
				setStories(loaded);
				const first = loaded[0];
				setSelectedId(first?.id ?? null);
				resetSelections(first?.plan ?? null);
				setAppliedByPlan(() => {
					const restored: Record<string, { nodeIds: readonly string[]; nodeMap: RemakeProjectNodeMap | null }> = {};
					for (const story of loaded) {
						const workflow = appliedWorkflowForStory(story);
						if (!workflow) continue;
						restored[story.id] = { nodeIds: workflow.nodeIds ?? [], nodeMap: workflow.nodeMap ?? null };
					}
					return restored;
				});
			})
			.catch((error: unknown) => {
				if (!active) return;
				setStories([]);
				runtime.notifyError(t("remake.error.load"), error);
			});
		return () => {
			active = false;
		};
	}, [runtime, storageKey]);

	useEffect(() => {
		if (!stories || !dirtyRef.current) return;
		const timer = setTimeout(() => {
			dirtyRef.current = false;
			saveErrorRef.current = false;
			void runtime.remakePlans.save(storageKey, stories).catch((error: unknown) => {
				if (saveErrorRef.current) return;
				saveErrorRef.current = true;
				runtime.notifyError(t("remake.error.save"), error);
			});
		}, 300);
		return () => clearTimeout(timer);
	}, [runtime, storageKey, stories]);

	const selected = stories?.find((story) => story.id === selectedId) ?? null;
	const plan = selected ? remakePlanFromStory(selected) : null;
	const appliedEntry = selectedId ? appliedByPlan[selectedId] : undefined;
	const appliedNodeIds = appliedEntry?.nodeIds ?? [];
	const nodeMap = appliedEntry?.nodeMap ?? null;
	const selectedCharacter = plan?.characters.find((item) => item.id === selectedCharacterId) ?? plan?.characters[0] ?? null;
	const selectedScene = plan?.scenes.find((item) => item.id === selectedSceneId) ?? plan?.scenes[0] ?? null;
	const selectedShot = plan?.shots.find((item, index) => index === selectedShotIndex(plan, selectedShotId)) ?? plan?.shots[0] ?? null;
	const allowedDurations = collectVideoDurations(runtime);
	const validation = plan ? validateRemakePlan(plan, allowedDurations) : null;

	const resetSelections = (nextPlan: RemakePlan | null) => {
		setSelectedCharacterId(nextPlan?.characters[0]?.id ?? null);
		setSelectedSceneId(nextPlan?.scenes[0]?.id ?? null);
		setSelectedShotId(nextPlan?.shots[0] ? String(0) : null);
	};

	const commitStories = (updater: (current: StoredRemakePlan[]) => StoredRemakePlan[]) => {
		dirtyRef.current = true;
		setStories((current) => updater(current ?? []));
	};

	const updatePlan = (updater: (current: RemakePlan) => RemakePlan) => {
		if (!selected) return;
		commitStories((current) =>
			current.map((story) => {
				if (story.id !== selected.id) return story;
				const nextPlan = updater(story.plan);
				// Keep the active run in step with the edited plan: the remake workspace reads the run's
				// plan when a run is selected, so leaving it behind would silently revert these edits.
				const runs = story.runs && story.runs.length > 0 ? story.runs : legacyRunFromStory(story);
				const activeRunId = story.activeRunId ?? runs[0]?.runId ?? story.id;
				return {
					...story,
					plan: nextPlan,
					updatedAt: new Date().toISOString(),
					activeRunId,
					runs: runs.map((run) =>
						run.runId === activeRunId
							? { ...run, plan: nextPlan, adaptedTitle: nextPlan.adaptedTitle, logline: nextPlan.logline }
							: run,
					),
				};
			}),
		);
	};

	const createPlan = () => {
		const id = newId("remake");
		const story: StoredRemakePlan = {
			id,
			name: t("remake.defaultName"),
			plan: blankPlan(t("remake.defaultName"), t("remake.defaultShotTitle")),
			updatedAt: new Date().toISOString(),
		};
		commitStories((current) => [story, ...current]);
		setSelectedId(id);
		resetSelections(story.plan);
		setExportMessage(null);
	};

	const deletePlan = () => {
		if (!selected) return;
		const next = (stories ?? []).filter((story) => story.id !== selected.id);
		commitStories(() => next);
		setSelectedId(next[0]?.id ?? null);
		resetSelections(next[0]?.plan ?? null);
		setExportMessage(null);
		setAppliedByPlan((current) => {
			const next = { ...current };
			delete next[selected.id];
			return next;
		});
	};

	const selectStory = (story: StoredRemakePlan) => {
		setSelectedId(story.id);
		resetSelections(story.plan);
		setExportMessage(null);
	};

	const addCharacter = () => {
		if (!plan) return;
		const character: RemakeCharacter = {
			id: newId("character"),
			name: t("remake.newCharacter"),
			visualPrompt: "",
		};
		updatePlan((current) => ({ ...current, characters: [...current.characters, character] }));
		setSelectedCharacterId(character.id);
	};
	const updateCharacter = (id: string, patch: Partial<RemakeCharacter>) => {
		updatePlan((current) => ({
			...current,
			characters: current.characters.map((item) => (item.id === id ? { ...item, ...patch } : item)),
		}));
	};
	const removeCharacter = (id: string) => {
		updatePlan((current) => ({
			...current,
			characters: current.characters.filter((item) => item.id !== id),
			shots: current.shots.map((shot) => ({
				...shot,
				characterIds: shot.characterIds.filter((characterId) => characterId !== id),
			})),
		}));
		if (selectedCharacterId === id) setSelectedCharacterId(null);
	};

	const addScene = () => {
		if (!plan) return;
		const scene: RemakeScene = { id: newId("scene"), name: t("remake.newScene"), visualPrompt: "" };
		updatePlan((current) => ({ ...current, scenes: [...current.scenes, scene] }));
		setSelectedSceneId(scene.id);
	};
	const updateScene = (id: string, patch: Partial<RemakeScene>) => {
		updatePlan((current) => ({
			...current,
			scenes: current.scenes.map((item) => (item.id === id ? { ...item, ...patch } : item)),
		}));
	};
	const removeScene = (id: string) => {
		updatePlan((current) => ({
			...current,
			scenes: current.scenes.filter((item) => item.id !== id),
			shots: current.shots.map((shot) => (shot.sceneId === id ? { ...shot, sceneId: "" } : shot)),
		}));
		if (selectedSceneId === id) setSelectedSceneId(null);
	};

	const reindexShots = (shots: RemakeShot[]): RemakeShot[] =>
		shots.map((shot, index) => ({ ...shot, index: index + 1 }));
	const addShot = () => {
		if (!plan) return;
		const index = plan.shots.length + 1;
		const shot: RemakeShot = {
			index,
			title: `${t("remake.defaultShotTitle")} ${index}`,
			sceneId: plan.scenes[0]?.id ?? "",
			characterIds: [],
			durationSec: 5,
			camera: "",
			visualPrompt: "",
			motionPrompt: "",
			lines: [],
		};
		updatePlan((current) => ({ ...current, shots: reindexShots([...current.shots, shot]) }));
		setSelectedShotId(String(plan.shots.length));
	};
	const updateShot = (index: number, updater: (shot: RemakeShot) => RemakeShot) => {
		updatePlan((current) => ({
			...current,
			shots: current.shots.map((shot, shotIndex) => (shotIndex === index ? updater(shot) : shot)),
		}));
	};
	const removeShot = (index: number) => {
		if (!plan || plan.shots.length <= 1) return;
		updatePlan((current) => ({
			...current,
			shots: reindexShots(current.shots.filter((_, shotIndex) => shotIndex !== index)),
		}));
		const nextLength = plan.shots.length - 1;
		setSelectedShotId(String(Math.max(0, Math.min(index, nextLength - 1))));
	};
	const moveShot = (index: number, delta: -1 | 1) => {
		if (!plan) return;
		const target = index + delta;
		if (target < 0 || target >= plan.shots.length) return;
		updatePlan((current) => {
			const next = [...current.shots];
			const [moved] = next.splice(index, 1);
			if (!moved) return current;
			next.splice(target, 0, moved);
			return { ...current, shots: reindexShots(next) };
		});
		setSelectedShotId(String(target));
	};
	const duplicateShot = (index: number) => {
		if (!plan) return;
		const source = plan.shots[index];
		if (!source) return;
		const copy: RemakeShot = {
			...source,
			title: `${source.title || t("remake.defaultShotTitle")} ${t("remake.shot.copySuffix")}`,
			lines: source.lines.map((line) => ({ ...line })),
		};
		updatePlan((current) => {
			const next = [...current.shots];
			next.splice(index + 1, 0, copy);
			return { ...current, shots: reindexShots(next) };
		});
		setSelectedShotId(String(index + 1));
	};

	const applyContinuity = () => {
		updatePlan((current) => ({ ...current, shots: directRemakeContinuity(current.shots) }));
	};

	const applyToProject = async () => {
		if (!selected || !plan) return;
		if (!cwd) {
			setExportMessage(t("remake.error.projectRequired"));
			return;
		}
		const issues = validateRemakePlan(plan, allowedDurations).issues;
		if (issues.length > 0) {
			setExportMessage(t("remake.apply.blocked"));
			return;
		}
		try {
			const directed: RemakePlan = { ...plan, shots: directRemakeContinuity(plan.shots) };
			// A plan can be applied again after edits; a fresh suffix keeps the node ids unique
			// because `node.add` rejects ids that already exist in the canvas.
			const applyToken =
				globalThis.crypto?.randomUUID?.().slice(0, 4) ?? Math.random().toString(36).slice(2, 6);
			const models = settingsToModels(selected.settings);
			const shotSource = selected.settings?.shotSource;
			const result = await runtime.applyRemakePlan(cwd, directed, {
				idPrefix: `remake-${selected.id.slice(-8)}-${applyToken}`,
				characterLabel: t("remake.node.character"),
				sceneLabel: t("remake.node.scene"),
				shotLabel: t("remake.node.shot"),
				outputLabel: t("remake.node.output"),
				...(models ? { models } : {}),
				...(shotSource ? { shotSource } : {}),
			});
			const nodeIds = Array.isArray(result.nodeIds) ? result.nodeIds : [];
			const resolvedNodeMap =
				(result as { nodeMap?: RemakeProjectNodeMap }).nodeMap ?? deriveNodeMapFromNodeIds(directed, nodeIds);
			const workflow: StoredRemakeWorkflow = {
				...(result.projectId ? { projectId: result.projectId } : {}),
				nodeCount: result.nodeCount,
				appliedAt: new Date().toISOString(),
				nodeIds,
				nodeMap: resolvedNodeMap,
			};
			commitStories((current) =>
				current.map((story) => (story.id === selected.id ? withAppliedWorkflow(story, workflow) : story)),
			);
			setAppliedByPlan((current) => ({
				...current,
				[selected.id]: { nodeIds, nodeMap: resolvedNodeMap },
			}));
			setExportMessage(t("remake.apply.done", { nodes: result.nodeCount, edges: result.edgeCount }));
		} catch (error) {
			runtime.notifyError(t("remake.error.apply"), error);
			setExportMessage(t("remake.error.apply"));
		}
	};

	const prepareGeneration = async () => {
		if (!cwd || appliedNodeIds.length === 0) return;
		// A stored workflow can outlive its nodes (canvas switched or nodes deleted); preparing
		// with stale ids fails with "node not found", so only live nodes are handed to the run.
		const { nodeIds: existing, missing } = await existingAppliedNodeIds(runtime, cwd, appliedNodeIds);
		if (existing.length === 0) {
			runtime.notify(t("remake.error.staleWorkflow"));
			setExportMessage(t("remake.error.staleWorkflow"));
			return;
		}
		if (missing.length > 0) runtime.notify(t("remake.error.skippedNodes", { count: missing.length }));
		try {
			await runtime.prepareRemakeGenerationRun(cwd, existing);
			setExportMessage(t("remake.generate.ready", { count: existing.length }));
		} catch (error) {
			runtime.notifyError(t("remake.error.generate"), error);
			setExportMessage(t("remake.error.generate"));
		}
	};

	if (!stories) {
		return (
			<div className="flex h-full items-center justify-center bg-background text-[13px] text-muted-foreground">
				{t("state.loading")}
			</div>
		);
	}

	return (
		<div className="rmk-workbench flex h-full min-h-0 flex-col bg-background font-[family-name:var(--font-sans)] text-foreground">
			<header className="rmk-workbench-header flex shrink-0 flex-wrap items-center gap-2">
				<div className="mr-auto min-w-0">
					<h1 className="truncate text-sm font-semibold">{t("remake.title")}</h1>
					<p className="rmk-workbench-subtitle">
						{t("remake.summary", {
							shots: plan?.shots.length ?? 0,
							duration: plan?.shots.reduce((sum, shot) => sum + shot.durationSec, 0) ?? 0,
						})}
					</p>
				</div>
				<button type="button" className="rmk-header-btn rmk-header-btn-primary" onClick={createPlan}>
					{t("remake.new")}
				</button>
				<button
					type="button"
					className="rmk-header-btn"
					disabled={!selected}
					onClick={applyContinuity}
				>
					{t("remake.continuity.apply")}
				</button>
				<button
					type="button"
					className="rmk-header-btn"
					disabled={!selected}
					onClick={() => void applyToProject()}
				>
					{t("remake.apply")}
				</button>
				<button
					type="button"
					className="rmk-header-btn"
					disabled={!cwd || appliedNodeIds.length === 0}
					onClick={() => void prepareGeneration()}
				>
					{t("remake.generate")}
				</button>
				<button
					type="button"
					className="rmk-header-btn rmk-header-btn-danger"
					disabled={!selected}
					onClick={deletePlan}
				>
					{t("remake.delete")}
				</button>
			</header>
			{exportMessage ? (
				<div className="shrink-0 border-b border-border/60 bg-muted/30 px-4 py-1.5 text-xs text-muted-foreground">
					{exportMessage}
				</div>
			) : null}
			<main className="rmk-workbench-main min-h-0 flex-1">
				<aside className="rmk-workbench-plans">
					<h2 className="rmk-workbench-panel-title">{t("remake.plans")}</h2>
					{stories.length === 0 ? (
						<p className="rmk-workbench-note">{t("remake.empty")}</p>
					) : (
						<ul className="rmk-plan-list">
							{stories.map((story) => (
								<li key={story.id}>
									<button
										type="button"
										className="rmk-plan-item"
										data-active={story.id === selectedId ? "true" : "false"}
										aria-pressed={story.id === selectedId}
										onClick={() => selectStory(story)}
									>
										<span className="rmk-plan-item-name">{story.name}</span>
										<span className="rmk-plan-item-sub">
											{story.plan.adaptedTitle || t("remake.defaultName")}
										</span>
									</button>
								</li>
							))}
						</ul>
					)}
				</aside>

				{plan && selected ? (
					<section className="rmk-workbench-editor min-h-0 min-w-0">
						<RemakeShotFilmstrip
							shots={plan.shots}
							characters={plan.characters}
							scenes={plan.scenes}
							selectedIndex={Math.max(0, selectedShotIndex(plan, selectedShotId))}
							aspectRatio={plan.aspectRatio}
							onSelect={(index) => setSelectedShotId(String(index))}
							onMove={moveShot}
							onDuplicate={duplicateShot}
							onDelete={removeShot}
							onAdd={addShot}
						/>
						<section className="rmk-workbench-panel">
						<div className="rmk-workbench-panel-head">
							<h2 className="rmk-workbench-panel-title">{t("remake.metaTitle")}</h2>
						</div>
						<div className="adp-field-grid">

							<label className="adp-field text-xs">
								<span className="text-muted-foreground">{t("remake.planName")}</span>
								<input
									className="otv-input adp-input"
									value={selected.name}
									onChange={(event) => {
										const name = event.target.value;
										commitStories((current) =>
											current.map((story) =>
												story.id === selected.id ? { ...story, name, updatedAt: new Date().toISOString() } : story,
											),
										);
									}}
								/>
							</label>
							<label className="adp-field text-xs">
								<span className="text-muted-foreground">{t("remake.aspectRatio")}</span>
								<select
									className="otv-input adp-input"
									value={plan.aspectRatio}
									onChange={(event) => updatePlan((current) => ({ ...current, aspectRatio: event.target.value }))}
								>
									{ASPECT_RATIOS.map((ratio) => (
										<option key={ratio} value={ratio}>
											{ratio}
										</option>
									))}
								</select>
							</label>
							<label className="adp-field text-xs adp-span-2">
								<span className="text-muted-foreground">{t("remake.adaptedTitle")}</span>
								<input
									className="otv-input adp-input"
									value={plan.adaptedTitle}
									onChange={(event) => updatePlan((current) => ({ ...current, adaptedTitle: event.target.value }))}
								/>
							</label>
							<label className="adp-field text-xs adp-span-2">
								<span className="text-muted-foreground">{t("remake.logline")}</span>
								<textarea
									className="otv-input otv-textarea adp-input min-h-14"
									value={plan.logline}
									onChange={(event) => updatePlan((current) => ({ ...current, logline: event.target.value }))}
								/>
							</label>
						</div>
					</section>

						<section className="rmk-workbench-panel">
							<div className="rmk-workbench-panel-head">
								<h2 className="rmk-workbench-panel-title">{t("remake.characters")}</h2>
								<button type="button" className="rmk-header-btn" onClick={addCharacter}>
									{t("remake.character.add")}
								</button>
							</div>
							<div className="adp-cast-grid">
								{plan.characters.map((character) => (
									<div
										key={character.id}
										className="adp-cast"
										data-active={selectedCharacter?.id === character.id ? "true" : "false"}
										data-testid={`remake-cast-${character.id}`}
									>
										<button
											type="button"
											className="adp-cast-card-main"
											onClick={() => setSelectedCharacterId(character.id)}
										>
										<span className="adp-cast-photo" data-empty={character.photoUrl ? undefined : "true"}>
											{character.photoUrl ? (
												<img src={character.photoUrl} alt={t("studio.remake.ws.castAlt", { name: character.name })} />
											) : (
												<span aria-hidden="true">
													{(character.name.trim() || character.id).slice(0, 1).toUpperCase()}
												</span>
											)}
										</span>
											<span className="adp-cast-body">
												<strong className="adp-cast-name">{character.name || character.id}</strong>
												{character.role ? <span className="adp-cast-meta">{character.role}</span> : null}
												{character.voiceStyle ? (
													<span className="adp-cast-meta">{character.voiceStyle}</span>
												) : null}
											</span>
										</button>
										<button
											type="button"
											className="adp-cast-remove"
											aria-label={t("remake.character.remove")}
											onClick={() => removeCharacter(character.id)}
										>
											×
										</button>
									</div>
								))}
							</div>
							{selectedCharacter ? (
								<div className="adp-field-grid">
									<label className="adp-field text-xs">
										<span className="text-muted-foreground">{t("remake.character.name")}</span>
										<input
											className="otv-input adp-input"
											value={selectedCharacter.name}
											onChange={(event) => updateCharacter(selectedCharacter.id, { name: event.target.value })}
										/>
									</label>
									<label className="adp-field text-xs">
										<span className="text-muted-foreground">{t("remake.character.role")}</span>
										<input
											className="otv-input adp-input"
											value={selectedCharacter.role ?? ""}
											onChange={(event) => updateCharacter(selectedCharacter.id, { role: event.target.value })}
										/>
									</label>
									<label className="adp-field text-xs adp-span-2">
										<span className="text-muted-foreground">{t("remake.character.description")}</span>
										<textarea
											className="otv-input otv-textarea adp-input min-h-14"
											value={selectedCharacter.description ?? ""}
											onChange={(event) => updateCharacter(selectedCharacter.id, { description: event.target.value })}
										/>
									</label>
									<label className="adp-field text-xs adp-span-2">
										<span className="text-muted-foreground">{t("remake.character.visualPrompt")}</span>
										<textarea
											className="otv-input otv-textarea adp-input min-h-14"
											value={selectedCharacter.visualPrompt}
											onChange={(event) => updateCharacter(selectedCharacter.id, { visualPrompt: event.target.value })}
										/>
									</label>
									<label className="adp-field text-xs">
										<span className="text-muted-foreground">{t("remake.character.voiceStyle")}</span>
										<input
											className="otv-input adp-input"
											value={selectedCharacter.voiceStyle ?? ""}
											onChange={(event) => updateCharacter(selectedCharacter.id, { voiceStyle: event.target.value })}
										/>
									</label>
									<div className="flex items-end">
										<button
											type="button"
											className="rmk-header-btn rmk-header-btn-danger"
											onClick={() => removeCharacter(selectedCharacter.id)}
										>
											{t("remake.character.remove")}
										</button>
									</div>
								</div>
							) : null}
						</section>

						<section className="rmk-workbench-panel">
							<div className="rmk-workbench-panel-head">
								<h2 className="rmk-workbench-panel-title">{t("remake.scenes")}</h2>
								<button type="button" className="rmk-header-btn" onClick={addScene}>
									{t("remake.scene.add")}
								</button>
							</div>
							<div className="adp-cast-grid">
								{plan.scenes.map((scene) => (
									<button
										key={scene.id}
										type="button"
										data-active={selectedScene?.id === scene.id ? "true" : "false"}
										aria-pressed={selectedScene?.id === scene.id}
										className="adp-select-chip"
										onClick={() => setSelectedSceneId(scene.id)}
									>
										{scene.name || scene.id}
									</button>
								))}
							</div>
							{selectedScene ? (
								<div className="adp-field-grid">
									<label className="adp-field text-xs">
										<span className="text-muted-foreground">{t("remake.scene.name")}</span>
										<input
											className="otv-input adp-input"
											value={selectedScene.name}
											onChange={(event) => updateScene(selectedScene.id, { name: event.target.value })}
										/>
									</label>
									<label className="adp-field text-xs">
										<span className="text-muted-foreground">{t("remake.scene.description")}</span>
										<input
											className="otv-input adp-input"
											value={selectedScene.description ?? ""}
											onChange={(event) => updateScene(selectedScene.id, { description: event.target.value })}
										/>
									</label>
									<label className="adp-field text-xs adp-span-2">
										<span className="text-muted-foreground">{t("remake.scene.visualPrompt")}</span>
										<textarea
											className="otv-input otv-textarea adp-input min-h-14"
											value={selectedScene.visualPrompt}
											onChange={(event) => updateScene(selectedScene.id, { visualPrompt: event.target.value })}
										/>
									</label>
									<div>
										<button
											type="button"
											className="rmk-header-btn rmk-header-btn-danger"
											onClick={() => removeScene(selectedScene.id)}
										>
											{t("remake.scene.remove")}
										</button>
									</div>
								</div>
							) : null}
						</section>

						<section className="rmk-workbench-panel">
							<div className="rmk-workbench-panel-head">
								<h2 className="rmk-workbench-panel-title">{t("remake.shots")}</h2>
								<button type="button" className="rmk-header-btn" onClick={addShot}>
									{t("remake.shot.add")}
								</button>
							</div>
							<div className="adp-shot-grid">
								{plan.shots.map((shot, index) => (
									<button
										key={`${index}-${shot.title}`}
										type="button"
										data-active={selectedShotIndex(plan, selectedShotId) === index ? "true" : "false"}
										aria-pressed={selectedShotIndex(plan, selectedShotId) === index}
										className="adp-select-chip"
										onClick={() => setSelectedShotId(String(index))}
									>
										{index + 1}. {shot.title || t("remake.defaultShotTitle")}
									</button>
								))}
							</div>
							{selectedShot ? (
								<ShotEditor
									shot={selectedShot}
									index={selectedShotIndex(plan, selectedShotId)}
									plan={plan}
									canRemove={plan.shots.length > 1}
									onChange={(updater) => updateShot(selectedShotIndex(plan, selectedShotId), updater)}
									onRemove={() => removeShot(selectedShotIndex(plan, selectedShotId))}
								/>
							) : null}
						</section>
					</section>
				) : (
					<section className="flex items-center justify-center rounded-xl border border-dashed border-border/70 p-8 text-xs text-muted-foreground">
						{t("remake.empty")}
					</section>
				)}

				<aside className="rmk-workbench-side min-h-0">
					{plan ? (
						<section className="rmk-workbench-panel" data-testid="remake-workbench-stage">
							<RemakeProductionStage
								runtime={runtime}
								cwd={cwd}
								appliedNodeIds={appliedNodeIds}
								nodeMap={nodeMap}
								plan={plan}
								onApply={applyToProject}
								onPrepare={prepareGeneration}
								onUpdatePlan={(nextPlan) => updatePlan(() => nextPlan)}
							/>
						</section>
					) : null}
					<section className="rmk-workbench-panel">
						<div className="rmk-workbench-panel-head">
							<h2 className="rmk-workbench-panel-title">{t("remake.validation")}</h2>
						</div>
						{validation ? (
							<>
								<p className="rmk-workbench-note">
									{validation.ok
										? t("remake.validation.ok")
										: t("remake.validation.count", { count: validation.issues.length })}
								</p>
								{validation.issues.length > 0 ? (
									<ul className="rmk-workbench-issues">
										{validation.issues.map((issue) => (
											<li key={`${issue.code}:${issue.path}`}>
												{issue.path} · {issue.message}
											</li>
										))}
									</ul>
								) : null}
							</>
						) : null}
					</section>
					{validation ? (
						<section className="rmk-workbench-panel">
							<div className="rmk-workbench-panel-head">
								<h2 className="rmk-workbench-panel-title">{t("remake.takes")}</h2>
							</div>
							{validation.takes.length === 0 ? (
								<p className="rmk-workbench-note">{t("remake.takes.empty")}</p>
							) : (
								<ul className="rmk-take-list">
									{validation.takes.map((take) => (
										<li key={take.takeId} className="rmk-take-row">
											<span className="rmk-take-row-id">{take.takeId}</span>
											<span className="rmk-take-row-meta">
												{take.durationSec}s · {take.sceneId || "—"}
											</span>
										</li>
									))}
								</ul>
							)}
						</section>
					) : null}
				</aside>
			</main>
		</div>
	);
}

function selectedShotIndex(plan: RemakePlan, selectedShotId: string | null): number {
	if (selectedShotId === null) return plan.shots.length > 0 ? 0 : -1;
	const parsed = Number(selectedShotId);
	if (Number.isInteger(parsed) && parsed >= 0 && parsed < plan.shots.length) return parsed;
	return plan.shots.length > 0 ? 0 : -1;
}

function collectVideoDurations(runtime: ContentCreationPluginRuntime): number[] {
	try {
		const durations = new Set<number>();
		for (const model of runtime.generation.listModels()) {
			if (model.outputKind !== "video" || !model.durations) continue;
			for (const duration of model.durations) durations.add(duration);
		}
		return [...durations].sort((left, right) => left - right);
	} catch {
		return [];
	}
}

export function ShotEditor({
	shot,
	index,
	plan,
	onChange,
	onRemove,
	canRemove = true,
}: {
	shot: RemakeShot;
	index: number;
	plan: RemakePlan;
	onChange: (updater: (shot: RemakeShot) => RemakeShot) => void;
	onRemove: () => void;
	/** The host owns the minimum shot count; hide the remove action when it would be a no-op. */
	canRemove?: boolean;
}) {
	const { t } = useTranslation();
	if (index < 0) return null;

	const updateLine = (lineIndex: number, patch: Partial<RemakeLine>) => {
		onChange((current) => ({
			...current,
			lines: current.lines.map((line, candidateIndex) =>
				candidateIndex === lineIndex ? { ...line, ...patch } : line,
			),
		}));
	};
	const addLine = () => {
		onChange((current) => ({
			...current,
			lines: [
				...current.lines,
				{ ...emptyLine(), startSec: Math.min(current.durationSec, current.lines.length), endSec: Math.min(current.durationSec, current.lines.length + 1) },
			],
		}));
	};
	const removeLine = (lineIndex: number) => {
		onChange((current) => ({ ...current, lines: current.lines.filter((_, candidateIndex) => candidateIndex !== lineIndex) }));
	};

	return (
		<div className="adp-shot">
			<div className="adp-shot-meta-row">
				<label className="adp-field text-xs">
					<span className="text-muted-foreground">{t("remake.shot.title")}</span>
					<input
						className="otv-input adp-input"
						value={shot.title}
						onChange={(event) => onChange((current) => ({ ...current, title: event.target.value }))}
					/>
				</label>
				<label className="adp-field text-xs">
					<span className="text-muted-foreground">{t("remake.shot.duration")}</span>
					<input
						type="number"
						min={1}
						step={1}
						className="otv-input adp-input"
						value={shot.durationSec}
						onChange={(event) =>
							onChange((current) => ({ ...current, durationSec: Math.max(1, Number(event.target.value) || 1) }))
						}
					/>
				</label>
				<label className="adp-field text-xs">
					<span className="text-muted-foreground">{t("remake.shot.takeId")}</span>
					<input
						className="otv-input adp-input"
						value={shot.takeId ?? ""}
						onChange={(event) => onChange((current) => ({ ...current, takeId: event.target.value || undefined }))}
					/>
				</label>
			</div>
			<div className="adp-shot-fields">
				<label className="adp-field text-xs">
					<span className="text-muted-foreground">{t("remake.shot.scene")}</span>
					<select
						className="otv-input adp-input"
						value={shot.sceneId}
						onChange={(event) => onChange((current) => ({ ...current, sceneId: event.target.value }))}
					>
						<option value="">{t("remake.next.none")}</option>
						{plan.scenes.map((scene) => (
							<option key={scene.id} value={scene.id}>
								{scene.name || scene.id}
							</option>
						))}
					</select>
				</label>
				<label className="adp-field text-xs">
					<span className="text-muted-foreground">{t("remake.shot.handoff")}</span>
					<select
						className="otv-input adp-input"
						value={shot.handoff ?? ""}
						onChange={(event) =>
							onChange((current) => ({
								...current,
								handoff: HANDOFFS.includes(event.target.value as (typeof HANDOFFS)[number])
									? (event.target.value as RemakeShot["handoff"])
									: undefined,
							}))
						}
					>
						<option value="">{t("remake.next.none")}</option>
						{HANDOFFS.map((handoff) => (
							<option key={handoff} value={handoff}>
								{t(`remake.handoff.${handoff}`)}
							</option>
						))}
					</select>
				</label>
				<label className="adp-field text-xs adp-span-2">
					<span className="text-muted-foreground">{t("remake.shot.characters")}</span>
					<div className="adp-check-group">
						{plan.characters.length === 0 ? (
							<span className="text-xs text-muted-foreground">{t("remake.character.empty")}</span>
						) : (
							plan.characters.map((character) => {
								const checked = shot.characterIds.includes(character.id);
								return (
									<label key={character.id} className="flex items-center gap-1 text-xs">
										<input
											type="checkbox"
											checked={checked}
											onChange={(event) =>
												onChange((current) => ({
													...current,
													characterIds: event.target.checked
														? [...current.characterIds, character.id]
														: current.characterIds.filter((id) => id !== character.id),
												}))
											}
										/>
										{character.name || character.id}
									</label>
								);
							})
						)}
					</div>
				</label>
				<label className="adp-field text-xs">
					<span className="text-muted-foreground">{t("remake.shot.camera")}</span>
					<input
						className="otv-input adp-input"
						value={shot.camera}
						onChange={(event) => onChange((current) => ({ ...current, camera: event.target.value }))}
					/>
				</label>
				<label className="adp-field text-xs">
					<span className="text-muted-foreground">{t("remake.shot.timeJump")}</span>
					<span className="adp-check-pill">
						<input
							type="checkbox"
							checked={shot.timeJump ?? false}
							onChange={(event) => onChange((current) => ({ ...current, timeJump: event.target.checked }))}
						/>
						{t("remake.shot.timeJumpHint")}
					</span>
				</label>
				<label className="adp-field text-xs adp-span-2">
					<span className="text-muted-foreground">{t("remake.shot.visualPrompt")}</span>
					<textarea
						className="otv-input otv-textarea adp-input min-h-14"
						value={shot.visualPrompt}
						onChange={(event) => onChange((current) => ({ ...current, visualPrompt: event.target.value }))}
					/>
				</label>
				<label className="adp-field text-xs adp-span-2">
					<span className="text-muted-foreground">{t("remake.shot.motionPrompt")}</span>
					<textarea
						className="otv-input otv-textarea adp-input min-h-14"
						value={shot.motionPrompt}
						onChange={(event) => onChange((current) => ({ ...current, motionPrompt: event.target.value }))}
					/>
				</label>
			</div>

			<div className="space-y-2">
				<div className="flex items-center justify-between">
					<h3 className="text-xs font-medium text-muted-foreground">{t("remake.lines")}</h3>
					<button type="button" className="rmk-header-btn" onClick={addLine}>
						{t("remake.line.add")}
					</button>
				</div>
				{shot.lines.length === 0 ? (
					<p className="text-[11px] text-muted-foreground">{t("remake.line.empty")}</p>
				) : (
					<ul className="space-y-2">
						{shot.lines.map((line, lineIndex) => (
							<li key={lineIndex} className="adp-line-row">
								<input
									aria-label={t("remake.line.speaker")}
									placeholder={t("remake.line.speaker")}
									className="otv-input adp-input adp-line-speaker"
									value={line.speakerName}
									onChange={(event) => updateLine(lineIndex, { speakerName: event.target.value })}
								/>
								<input
									aria-label={t("remake.line.text")}
									placeholder={t("remake.line.text")}
									className="otv-input adp-input adp-line-text"
									value={line.text}
									onChange={(event) => updateLine(lineIndex, { text: event.target.value })}
								/>
								<input
									aria-label={t("remake.line.start")}
									type="number"
									step={0.05}
									className="otv-input adp-input adp-line-sec"
									value={line.startSec}
									onChange={(event) => updateLine(lineIndex, { startSec: Number(event.target.value) || 0 })}
								/>
								<input
									aria-label={t("remake.line.end")}
									type="number"
									step={0.05}
									className="otv-input adp-input adp-line-sec"
									value={line.endSec}
									onChange={(event) => updateLine(lineIndex, { endSec: Number(event.target.value) || 0 })}
								/>
								<button
									type="button"
									className="rmk-header-btn rmk-header-btn-danger adp-line-remove"
									onClick={() => removeLine(lineIndex)}
								>
									{t("remake.line.remove")}
								</button>
							</li>
						))}
					</ul>
				)}
			</div>
			{canRemove ? (
				<div>
					<button
						type="button"
						className="rmk-header-btn rmk-header-btn-danger"
						data-testid="remake-shot-editor-remove"
						onClick={onRemove}
					>
						{t("remake.shot.remove")}
					</button>
				</div>
			) : null}
		</div>
	);
}

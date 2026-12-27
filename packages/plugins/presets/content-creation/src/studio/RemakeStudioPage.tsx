import { useTranslation } from "@astravia-org/plugin-sdk";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import type { RemakePlan } from "../remake/remake-plan";
import type { RemakeProjectMedia, RemakeProjectModels, RemakeProjectNodeMap } from "../remake/remake-project";
import type { StoredRemakePlan, StoredRemakeRun, StoredRemakeSettings, StoredRemakeSource } from "../remake/remake-plan-store";
import { Button } from "../interactive/ig-ui";
import { RiCheckLine, RiFileTextLine, RiFilmLine, RiLink, RiUploadLine } from "../interactive/ig-icons";
import { ConfirmDialog } from "../canvas/ConfirmDialog";
import { getTemplateStill } from "../assets/preview-assets";
import { settingsToModels } from "../remake/remake-settings";
import { extractFirstVideoUrl } from "./remake-examples";
import { FeaturedTemplateCard } from "./FeaturedTemplateCard";
import { STUDIO_SAMPLES, type StudioSample } from "./sample-workflows";
import { Dropzone, probeVideo } from "./Dropzone";
import { importSampleWorkflowMedia } from "./sample-media";
import { existingAppliedNodeIds } from "../remake/remake-applied-nodes";
import { RemakeRecentTrack, type RemakeRecentItemView } from "./RemakeRecentTrack";
import { RemakeWorkspace } from "./RemakeWorkspace";

type SourceTab = "link" | "story" | "sample" | "local";

interface PickedVideo {
	file: File;
	previewUrl: string;
	durationSec: number | null;
	ratio: number | null;
	poster?: string;
	previewable: boolean;
}

const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v,.mkv";
const VIDEO_EXTENSION = /\.(mp4|mov|webm|m4v|mkv)$/i;
const MAX_LOCAL_VIDEO_BYTES = 500 * 1024 * 1024;
const OUTPUT_DURATION_SEC = 60;
const STORY_MIN_CHARS = 20;
const STORY_MAX_CHARS = 15_000;
// Keep the subject of each widescreen still in frame when cropping to a portrait poster.
const POSTER_STILLS = [
	{ name: "xianxia-sword", focus: "9%" },
	{ name: "twist-revenge", focus: "70%" },
	{ name: "cyber-changan", focus: "29%" },
	{ name: "ab-compare", focus: "56%" },
	{ name: "neon-rain", focus: "64%" },
	{ name: "midnight-call", focus: "87%" },
	{ name: "mecha-wasteland", focus: "50%" },
] as const;

function fileToBase64(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			const result = typeof reader.result === "string" ? reader.result : "";
			resolve(result.includes(",") ? result.slice(result.indexOf(",") + 1) : result);
		};
		reader.onerror = () => reject(reader.error ?? new Error("Unable to read the selected video"));
		reader.readAsDataURL(file);
	});
}

export function RemakeStudioPage({
	runtime,
	cwd,
	onOpenCanvas,
	onOpenRemakeEditor,
}: {
	runtime: ContentCreationPluginRuntime;
	cwd: string | null;
	onOpenCanvas: () => void;
	onOpenRemakeEditor: () => void;
}) {
	const { t, locale } = useTranslation();
	const zh = locale.toLowerCase().startsWith("zh");

	const [sourceTab, setSourceTab] = useState<SourceTab>("sample");
	const [sampleId, setSampleId] = useState<string | null>(null);
	const [link, setLink] = useState("");
	const [storyTitle, setStoryTitle] = useState("");
	const [storyText, setStoryText] = useState("");
	const [video, setVideo] = useState<PickedVideo | null>(null);
	const [videoError, setVideoError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [applying, setApplying] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [confirmApply, setConfirmApply] = useState(false);
	const [pendingPlan, setPendingPlan] = useState<{
		plan: RemakePlan;
		sourceLabel: string;
		existingNodes: number;
		media?: RemakeProjectMedia;
		coverUrl?: string;
		source?: StoredRemakeSource;
		existingId?: string;
		models?: RemakeProjectModels;
		shotSource?: "image-to-video" | "text-to-video";
	} | null>(null);
	const [recent, setRecent] = useState<StoredRemakePlan[]>([]);
	const [view, setView] = useState<"hub" | "workspace">("hub");
	const [activeRecord, setActiveRecord] = useState<StoredRemakePlan | null>(null);
	const [loadingRecentId, setLoadingRecentId] = useState<string | null>(null);

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const videoUrlRef = useRef<string | null>(null);
	const recentRequestRef = useRef(0);
	// Session saves run one at a time: each save reloads the list before writing, so two
	// overlapping saves (e.g. one per keystroke) could otherwise overwrite each other.
	const persistChainRef = useRef<Promise<void>>(Promise.resolve());
	const enqueuePersist = <T,>(task: () => Promise<T>): Promise<T> => {
		const run = persistChainRef.current.then(task, task);
		persistChainRef.current = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	};

	const refreshRecent = async (): Promise<void> => {
		if (!cwd) return;
		try {
			const plans = await runtime.remakePlans.load(cwd);
			setRecent(plans);
		} catch {
			// Recent history is best-effort.
		}
	};

	useEffect(() => {
		let cancelled = false;
		if (cwd) {
			runtime.remakePlans
				.load(cwd)
				.then((plans) => {
					if (!cancelled) setRecent(plans);
				})
				.catch(() => undefined);
		}
		return () => {
			cancelled = true;
		};
	}, [cwd, runtime]);

	const selectedSample = STUDIO_SAMPLES.find((sample) => sample.id === sampleId) ?? null;
	const linkValue = useMemo(() => extractFirstVideoUrl(link), [link]);
	const linkInvalid = sourceTab === "link" && link.trim().length > 0 && !linkValue;
	const storyLength = storyText.trim().length;
	const storyTooLong = storyLength > STORY_MAX_CHARS;
	const storyHint =
		storyLength === 0
			? t("studio.remake.story.minLength", { min: STORY_MIN_CHARS })
			: storyLength < STORY_MIN_CHARS
				? t("studio.remake.story.remaining", { count: storyLength, remaining: STORY_MIN_CHARS - storyLength })
				: storyTooLong
					? t("studio.remake.story.over", { count: storyLength - STORY_MAX_CHARS, max: STORY_MAX_CHARS })
					: t("studio.remake.story.count", { count: storyLength, max: STORY_MAX_CHARS });

	const canStart =
		!busy &&
		(sourceTab === "sample"
			? Boolean(selectedSample)
			: sourceTab === "link"
				? Boolean(linkValue)
				: sourceTab === "story"
					? storyLength >= STORY_MIN_CHARS && !storyTooLong
					: Boolean(video) && !videoError);

	const replaceVideo = (next: PickedVideo | null) => {
		if (videoUrlRef.current && videoUrlRef.current !== next?.previewUrl) URL.revokeObjectURL(videoUrlRef.current);
		videoUrlRef.current = next?.previewUrl ?? null;
		setVideo(next);
	};

	const pickVideo = (file: File) => {
		if (!VIDEO_EXTENSION.test(file.name)) {
			setVideoError(t("studio.remake.local.invalid"));
			return;
		}
		if (file.size > MAX_LOCAL_VIDEO_BYTES) {
			setVideoError(t("studio.remake.local.tooLarge"));
			return;
		}
		setVideoError(null);
		const previewUrl = URL.createObjectURL(file);
		replaceVideo({ file, previewUrl, durationSec: null, ratio: null, previewable: true });
		void probeVideo(previewUrl).then((meta) => {
			setVideo((current) =>
				current && current.previewUrl === previewUrl
					? {
							...current,
							durationSec: meta?.durationSec ?? null,
							ratio: meta?.ratio ?? null,
							poster: meta?.poster,
							previewable: Boolean(meta?.poster),
						}
					: current,
			);
		});
	};

	const saveGeneratedPlan = async (
		plan: RemakePlan,
		sourceLabel: string,
		extra?: { coverUrl?: string; source?: StoredRemakeSource },
	): Promise<StoredRemakePlan> => {
		const now = new Date().toISOString();
		const id = `remake-${crypto.randomUUID().slice(0, 8)}`;
		const stored: StoredRemakePlan = {
			id,
			name: plan.adaptedTitle || sourceLabel,
			plan,
			updatedAt: now,
			...(extra?.coverUrl ? { coverUrl: extra.coverUrl } : {}),
			...(extra?.source ? { source: extra.source } : {}),
			runs: [
				{
					runId: id,
					adaptedTitle: plan.adaptedTitle,
					logline: plan.logline,
					createdAt: now,
					plan,
					status: "draft",
				},
			],
			activeRunId: id,
		};
		if (cwd) {
			try {
				const existing = await runtime.remakePlans.load(cwd).catch(() => []);
				await runtime.remakePlans.save(cwd, [stored, ...existing]);
				setRecent([stored, ...existing]);
			} catch {
				// Recent history is best-effort.
			}
		}
		return stored;
	};

	const runsFor = (record: StoredRemakePlan): StoredRemakeRun[] => {
		if (record.runs && record.runs.length > 0) return [...record.runs];
		return [
			{
				runId: record.id,
				adaptedTitle: record.plan.adaptedTitle,
				logline: record.plan.logline,
				createdAt: record.updatedAt,
				plan: record.plan,
				status: record.workflow ? "ready" : "draft",
				...(record.workflow ? { workflow: record.workflow } : {}),
			},
		];
	};

	const markWorkflowApplied = async (
		recordId: string,
		result: {
			projectId: string;
			nodeCount: number;
			nodeIds: readonly string[];
			nodeMap?: RemakeProjectNodeMap;
		},
	): Promise<void> => {
		const appliedAt = new Date().toISOString();
		const workflow = {
			projectId: result.projectId,
			nodeCount: result.nodeCount,
			appliedAt,
			nodeIds: result.nodeIds,
			...(result.nodeMap ? { nodeMap: result.nodeMap } : {}),
		};
		const apply = (item: StoredRemakePlan): StoredRemakePlan => {
			if (item.id !== recordId) return item;
			const runs = runsFor(item);
			const activeRunId = item.activeRunId ?? runs[0]?.runId ?? item.id;
			return {
				...item,
				updatedAt: appliedAt,
				activeRunId,
				workflow,
				runs: runs.map((run) =>
					run.runId === activeRunId
						? { ...run, plan: run.plan ?? item.plan, status: "ready", workflow }
						: run,
				),
			};
		};
		if (cwd) {
			const root = cwd;
			try {
				const saved = await enqueuePersist(async () => {
					const existing = await runtime.remakePlans.load(root).catch(() => []);
					if (!existing.some((item) => item.id === recordId)) return null;
					const next = existing.map(apply);
					await runtime.remakePlans.save(root, next);
					return next;
				});
				setRecent(saved ?? ((previous) => previous.map(apply)));
			} catch {
				setRecent((previous) => previous.map(apply));
			}
		} else {
			setRecent((previous) => previous.map(apply));
		}
		setActiveRecord((current) => (current && current.id === recordId ? apply(current) : current));
	};

	const persistRecord = (next: StoredRemakePlan): Promise<void> => {
		setRecent((previous) => previous.map((item) => (item.id === next.id ? next : item)));
		setActiveRecord((current) => (current && current.id === next.id ? next : current));
		if (!cwd) return Promise.resolve();
		const root = cwd;
		return enqueuePersist(async () => {
			try {
				const existing = await runtime.remakePlans.load(root).catch(() => []);
				if (existing.some((item) => item.id === next.id)) {
					await runtime.remakePlans.save(
						root,
						existing.map((item) => (item.id === next.id ? next : item)),
					);
				} else {
					await runtime.remakePlans.save(root, [next, ...existing]);
				}
			} catch {
				// Saving the session is best-effort; in-memory state already reflects the change.
			}
		});
	};

	const updateActivePlan = (nextPlan: RemakePlan): void => {
		const current = activeRecord;
		if (!current) return;
		const now = new Date().toISOString();
		const runs = runsFor(current);
		const activeRunId = current.activeRunId ?? runs[0]?.runId ?? current.id;
		const next: StoredRemakePlan = {
			...current,
			plan: nextPlan,
			updatedAt: now,
			activeRunId,
			runs: runs.map((run) =>
				run.runId === activeRunId
					? { ...run, plan: nextPlan, adaptedTitle: nextPlan.adaptedTitle, logline: nextPlan.logline }
					: run,
			),
		};
		void persistRecord(next);
	};

	const selectRun = (runId: string): void => {
		const current = activeRecord;
		if (!current) return;
		const runs = runsFor(current);
		const run = runs.find((item) => item.runId === runId);
		if (!run) return;
		const next: StoredRemakePlan = {
			...current,
			activeRunId: run.runId,
			plan: run.plan ?? current.plan,
			...(run.workflow ? { workflow: run.workflow } : { workflow: undefined }),
			runs,
		};
		void persistRecord(next);
	};

	const adaptAgain = (): void => {
		const current = activeRecord;
		if (!current) return;
		const now = new Date().toISOString();
		const runs = runsFor(current);
		const activeRunId = current.activeRunId ?? runs[0]?.runId ?? current.id;
		const sourcePlan = runs.find((run) => run.runId === activeRunId)?.plan ?? current.plan;
		const cloned: RemakePlan = JSON.parse(JSON.stringify(sourcePlan)) as RemakePlan;
		const runId = `run-${crypto.randomUUID().slice(0, 8)}`;
		const next: StoredRemakePlan = {
			...current,
			updatedAt: now,
			plan: cloned,
			activeRunId: runId,
			workflow: undefined,
			runs: [
				...runs.map((run) => (run.runId === activeRunId ? { ...run, plan: run.plan ?? sourcePlan } : run)),
				{
					runId,
					adaptedTitle: cloned.adaptedTitle,
					logline: cloned.logline,
					createdAt: now,
					plan: cloned,
					status: "draft",
				},
			],
		};
		void persistRecord(next);
	};

	const generateRun = (plan: RemakePlan): void => {
		const current = activeRecord;
		if (!current) return;
		const now = new Date().toISOString();
		const runs = runsFor(current);
		const runId = `run-${crypto.randomUUID().slice(0, 8)}`;
		const next: StoredRemakePlan = {
			...current,
			name: plan.adaptedTitle || current.name,
			plan,
			updatedAt: now,
			activeRunId: runId,
			workflow: undefined,
			runs: [
				...runs,
				{
					runId,
					adaptedTitle: plan.adaptedTitle,
					logline: plan.logline,
					createdAt: now,
					plan,
					status: "draft",
				},
			],
		};
		void persistRecord(next);
	};

	const updateActiveSettings = (settings: StoredRemakeSettings): void => {
		const current = activeRecord;
		if (!current) return;
		const next: StoredRemakePlan = { ...current, settings, updatedAt: new Date().toISOString() };
		void persistRecord(next);
	};

	const prepareActiveRun = async (): Promise<void> => {
		const nodeIds = activeRecord?.workflow?.nodeIds ?? [];
		if (!cwd || nodeIds.length === 0) return;
		// A stored workflow can outlive its nodes (canvas switched or nodes deleted); preparing
		// with stale ids fails with "node not found", so only live nodes are handed to the run.
		const { nodeIds: existing, missing } = await existingAppliedNodeIds(runtime, cwd, nodeIds);
		if (existing.length === 0) {
			runtime.notify(t("remake.error.staleWorkflow"));
			return;
		}
		if (missing.length > 0) runtime.notify(t("remake.error.skippedNodes", { count: missing.length }));
		try {
			await runtime.prepareRemakeGenerationRun(cwd, existing);
		} catch (error) {
			runtime.notifyError(t("remake.error.generate"), error);
		}
	};

	const applyPlan = async (
		plan: RemakePlan,
		sourceLabel: string,
		extra?: {
			media?: RemakeProjectMedia;
			coverUrl?: string;
			source?: StoredRemakeSource;
			existingId?: string;
			navigate?: boolean;
			models?: RemakeProjectModels;
			shotSource?: "image-to-video" | "text-to-video";
		},
	) => {
		if (!cwd) {
			setError(t("studio.remake.workspaceRequired"));
			return;
		}
		setApplying(true);
		setError(null);
		try {
			const stored = extra?.existingId
				? null
				: await saveGeneratedPlan(plan, sourceLabel, {
						coverUrl: extra?.coverUrl,
						source: extra?.source,
					});
			const recordId = extra?.existingId ?? stored?.id;
			// Sample media is imported only now, after the overwrite confirmation, so cancelling
			// the dialog never leaves orphan assets in the project. Re-applying a saved sample
			// remake restores the same covers instead of creating bare nodes.
			let media = extra?.media;
			if (!media && (!extra?.source || extra.source.kind === "sample")) {
				const sample =
					STUDIO_SAMPLES.find((item) => item.id === extra?.source?.sampleId) ??
					STUDIO_SAMPLES.find((item) => item.plan.adaptedTitle === plan.adaptedTitle);
				if (sample) media = await importSampleWorkflowMedia(runtime, cwd, sample);
			}
			const result = await runtime.applyRemakePlan(cwd, plan, {
				idPrefix: `remake-${crypto.randomUUID().slice(0, 6)}`,
				characterLabel: t("remake.node.character"),
				sceneLabel: t("remake.node.scene"),
				shotLabel: t("remake.node.shot"),
				outputLabel: t("remake.node.output"),
				...(media ? { media } : {}),
				...(extra?.models ? { models: extra.models } : {}),
				...(extra?.shotSource ? { shotSource: extra.shotSource } : {}),
			});
			if (recordId)
				await markWorkflowApplied(recordId, {
					projectId: result.projectId,
					nodeCount: result.nodeCount,
					nodeIds: result.nodeIds,
					nodeMap: result.nodeMap,
				});
			setConfirmApply(false);
			setPendingPlan(null);
			setMessage(t("remake.apply.done", { nodes: result.nodeCount, edges: result.edgeCount }));
			if (extra?.navigate !== false) onOpenCanvas();
		} catch (applyError) {
			setError(applyError instanceof Error ? applyError.message : String(applyError));
		} finally {
			setApplying(false);
		}
	};

	const handleStart = async () => {
		if (!canStart) return;
		if (!cwd) {
			setError(t("studio.remake.workspaceRequired"));
			return;
		}
		setBusy(true);
		setError(null);
		try {
			let plan: RemakePlan;
			let sourceLabel: string;
			let applyExtra:
				| { media?: RemakeProjectMedia; coverUrl?: string; source?: StoredRemakeSource }
				| undefined;

			if (sourceTab === "sample") {
				const sample = selectedSample ?? STUDIO_SAMPLES[0];
				if (!sample) {
					setError(t("studio.remake.sampleRequired"));
					return;
				}
				setMessage(t("studio.remake.breakingDown"));
				applyExtra = {
					...(sample.coverUrl ? { coverUrl: sample.coverUrl } : {}),
					source: {
						kind: "sample",
						title: sample.title,
						summary: sample.sourceSummary,
						aspectRatio: sample.aspectRatio,
						durationSec: 10,
						...(sample.coverUrl ? { coverUrl: sample.coverUrl } : {}),
						sampleId: sample.id,
					},
				};
				plan = sample.plan;
				sourceLabel = sample.title;
			} else if (sourceTab === "story") {
				const text = storyText.trim();
				if (text.length < STORY_MIN_CHARS || text.length > STORY_MAX_CHARS) {
					setError(t("studio.remake.story.required"));
					return;
				}
				const title = storyTitle.trim();
				setMessage(t("studio.remake.story.analyzing"));
				const result = await runtime.adaptRemakePlan({
					sourceText: title ? `${title}\n${text}` : text,
					targetDurationSec: OUTPUT_DURATION_SEC,
				});
				if (!result.validation.ok) {
					setError(t("studio.remake.validationFailed", { count: result.validation.issues.length }));
					return;
				}
				plan = result.plan;
				sourceLabel = title || text.slice(0, 24);
				applyExtra = {
					source: {
						kind: "story",
						title: sourceLabel,
						summary: text.slice(0, 120),
						aspectRatio: plan.aspectRatio,
					},
				};
			} else if (sourceTab === "link") {
				if (!linkValue) {
					setError(t("studio.remake.linkRequired"));
					return;
				}
				setMessage(t("studio.remake.downloading"));
				const path = await runtime.downloadRemakeVideo(cwd, linkValue);
				setMessage(t("studio.remake.breakingDown"));
				const breakdown = await runtime.breakdownRemakeReference(cwd, { videoPath: path });
				const result = await runtime.adaptRemakePlan({
					sourceText: `根据原片拆解改编一部短剧，保留镜头节奏与人物关系。原片时长 ${breakdown.durationSec} 秒，共 ${breakdown.shots.length} 个镜头。`,
					breakdown,
					targetDurationSec: OUTPUT_DURATION_SEC,
				});
				if (!result.validation.ok) {
					setError(t("studio.remake.validationFailed", { count: result.validation.issues.length }));
					return;
				}
				plan = result.plan;
				sourceLabel = linkValue;
				applyExtra = {
					source: { kind: "link", title: linkValue, aspectRatio: plan.aspectRatio },
				};
			} else {
				const sourceFile = video?.file ?? null;
				const fileName = video?.file.name ?? "";
				if (!sourceFile) {
					fileInputRef.current?.click();
					return;
				}
				setMessage(t("studio.remake.uploading"));
				const base64 = await fileToBase64(sourceFile);
				const path = await runtime.saveLocalRemakeVideo(cwd, fileName, base64);
				setMessage(t("studio.remake.breakingDown"));
				const breakdown = await runtime.breakdownRemakeReference(cwd, { videoPath: path });
				const result = await runtime.adaptRemakePlan({
					sourceText: `根据原片拆解改编一部短剧，保留镜头节奏与人物关系。原片时长 ${breakdown.durationSec} 秒，共 ${breakdown.shots.length} 个镜头。`,
					breakdown,
					targetDurationSec: OUTPUT_DURATION_SEC,
				});
				if (!result.validation.ok) {
					setError(t("studio.remake.validationFailed", { count: result.validation.issues.length }));
					return;
				}
				plan = result.plan;
				sourceLabel = fileName;
				applyExtra = {
					source: { kind: "upload", title: fileName, aspectRatio: plan.aspectRatio },
				};
			}

			const current = await runtime.workspace.load(cwd).catch(() => null);
			const nodeCount = current?.graph?.nodes?.length ?? 0;
			if (nodeCount > 0) {
				setPendingPlan({ plan, sourceLabel, existingNodes: nodeCount, ...applyExtra });
				setMessage(t("studio.remake.applyConfirm", { count: nodeCount }));
				setConfirmApply(true);
				return;
			}
			await applyPlan(plan, sourceLabel, applyExtra);
		} catch (startError) {
			setError(startError instanceof Error ? startError.message : String(startError));
		} finally {
			setBusy(false);
		}
	};

	const tabs: readonly { id: SourceTab; labelKey: string; icon: typeof RiLink }[] = [
		{ id: "link", labelKey: "studio.remake.tab.link", icon: RiLink },
		{ id: "story", labelKey: "studio.remake.tab.story", icon: RiFileTextLine },
		{ id: "sample", labelKey: "studio.remake.tab.sample", icon: RiFilmLine },
		{ id: "local", labelKey: "studio.remake.tab.local", icon: RiUploadLine },
	];

	const sampleTitle = (sample: StudioSample) => (zh ? sample.title : sample.title);
	const sampleSubtitle = (sample: StudioSample) => (zh ? sample.subtitle : sample.subtitle);
	const selectSample = (id: string) => {
		setSourceTab("sample");
		setSampleId(id);
		setError(null);
	};
	const recentCover = (item: StoredRemakePlan) =>
		item.coverUrl ??
		item.source?.coverUrl ??
		STUDIO_SAMPLES.find((sample) => sample.id === item.source?.sampleId)?.coverUrl ??
		STUDIO_SAMPLES.find((sample) => sample.plan.adaptedTitle === item.plan.adaptedTitle)?.coverUrl;

	const sourceKindLabel = (item: StoredRemakePlan): string => {
		const kind = item.source?.kind ?? "sample";
		const tabKey = kind === "upload" ? "local" : kind;
		return t(`studio.remake.tab.${tabKey}`);
	};

	const recentItems: RemakeRecentItemView[] = recent.slice(0, 12).map((item) => {
		const runCount = item.runs?.length ?? 1;
		const details = [
			sourceKindLabel(item),
			item.plan.aspectRatio,
			t("studio.remake.ws.versions", { count: runCount }),
			item.workflow ? t("studio.remake.ws.status.ready") : t("studio.remake.ws.status.draft"),
		].join(" · ");
		return {
			id: item.id,
			name: item.name,
			updatedAt: item.updatedAt,
			coverUrl: recentCover(item),
			details,
			loading: loadingRecentId === item.id,
			disabled: busy || applying || (loadingRecentId !== null && loadingRecentId !== item.id),
		};
	});

	const openRecent = async (id: string) => {
		if (busy || applying || loadingRecentId) return;
		const request = ++recentRequestRef.current;
		setLoadingRecentId(id);
		setError(null);
		try {
			const plans = cwd ? await runtime.remakePlans.load(cwd) : recent;
			if (request !== recentRequestRef.current) return;
			const record = plans.find((item) => item.id === id) ?? null;
			if (!record) throw new Error(t("studio.remake.openFailed"));
			setRecent(plans);
			setActiveRecord(record);
			setView("workspace");
		} catch (openError) {
			if (request !== recentRequestRef.current) return;
			runtime.notifyError(t("studio.remake.openFailed"), openError);
		} finally {
			if (request === recentRequestRef.current) setLoadingRecentId(null);
		}
	};

	const backToHub = () => {
		recentRequestRef.current += 1;
		setLoadingRecentId(null);
		setView("hub");
		setActiveRecord(null);
		void refreshRecent();
	};

	const applyActiveRecord = async () => {
		if (!activeRecord || !cwd || applying) return;
		const current = await runtime.workspace.load(cwd).catch(() => null);
		const nodeCount = current?.graph?.nodes?.length ?? 0;
		if (nodeCount > 0) {
			setPendingPlan({
				plan: activeRecord.plan,
				sourceLabel: activeRecord.name,
				existingNodes: nodeCount,
				coverUrl: activeRecord.coverUrl,
				source: activeRecord.source,
				existingId: activeRecord.id,
				models: settingsToModels(activeRecord.settings),
				shotSource: activeRecord.settings?.shotSource,
			});
			setConfirmApply(true);
			return;
		}
		await applyPlan(activeRecord.plan, activeRecord.name, {
			coverUrl: activeRecord.coverUrl,
			source: activeRecord.source,
			existingId: activeRecord.id,
			navigate: false,
			models: settingsToModels(activeRecord.settings),
			shotSource: activeRecord.settings?.shotSource,
		});
	};

	if (view === "workspace" && activeRecord) {
		return (
			<div className="rmk-page" data-testid="remake-workspace-page">
				<div className="rmk-content rmk-ws-content">
					<RemakeWorkspace
						key={activeRecord.id}
						runtime={runtime}
						cwd={cwd}
						record={activeRecord}
						settings={activeRecord.settings}
						applying={applying}
						onBack={backToHub}
						onOpenWorkbench={onOpenRemakeEditor}
						onOpenCanvas={onOpenCanvas}
						onOpenStoryboard={() => {
							runtime.requestCanvasViewMode("storyboard");
							onOpenCanvas();
						}}
						onApply={() => void applyActiveRecord()}
						onUpdatePlan={updateActivePlan}
						onSelectRun={selectRun}
						onAdaptAgain={adaptAgain}
						onGenerateRun={generateRun}
						onUpdateSettings={updateActiveSettings}
						onPrepare={() => void prepareActiveRun()}
					/>
				</div>
			</div>
		);
	}

	return (
		<div className="rmk-page" data-testid="remake-launchpad">
			<div className="rmk-poster-strip" aria-hidden="true">
				<div className="rmk-poster-track" style={{ "--poster-count": POSTER_STILLS.length } as CSSProperties}>
					{[0, 1].map((copy) => (
						<div className="rmk-poster-set" key={copy}>
							{POSTER_STILLS.map(({ name, focus }) => (
								<img key={name} src={getTemplateStill(name)} style={{ objectPosition: focus }} alt="" decoding="async" />
							))}
						</div>
					))}
				</div>
			</div>
			<div className="rmk-content">
				<header className="rmk-hero">
					<h1 className="rmk-hero-title">{t("studio.remake.title")}</h1>
					<p className="rmk-hero-sub">{t("studio.remake.subtitle")}</p>
				</header>

				<div className="rmk-tabs" role="tablist" aria-label={t("studio.remake.tabsLabel")}>
					{tabs.map((item) => (
						<Button
							key={item.id}
							type="button"
							variant="plain"
							role="tab"
							aria-selected={sourceTab === item.id}
							disabled={busy}
							className="rmk-tab"
							data-testid={`remake-source-${item.id}`}
							onClick={() => {
								setSourceTab(item.id);
								setError(null);
							}}
						>
							<item.icon size={14} />
							{t(item.labelKey)}
						</Button>
					))}
				</div>

				<div className="rmk-composer">
					{sourceTab === "story" ? (
						<label className="rmk-story-title-card">
							<input
								className="rmk-story-title"
								type="text"
								value={storyTitle}
								maxLength={256}
								placeholder={t("studio.remake.story.titlePlaceholder")}
								aria-label={t("studio.remake.story.titleLabel")}
								disabled={busy}
								onChange={(event) => setStoryTitle(event.target.value)}
								data-testid="remake-story-title"
							/>
						</label>
					) : null}

					<div className="rmk-main">
						{sourceTab === "sample" ? (
							<div className="rmk-pick-list" data-testid="remake-sample-list">
								{STUDIO_SAMPLES.map((sample) => {
									const selected = sample.id === sampleId;
									return (
										<Button
											key={sample.id}
											type="button"
											variant="plain"
											className="rmk-pick-item"
											aria-pressed={selected}
											disabled={busy}
											onClick={() => selectSample(sample.id)}
											data-testid={`remake-sample-option-${sample.id}`}
										>
											<img className="rmk-pick-thumb" src={sample.coverUrl} alt="" loading="lazy" decoding="async" />
											<span className="rmk-pick-info">
												<span className="rmk-pick-name">{sampleTitle(sample)}</span>
												<span className="rmk-pick-meta">
													{sample.aspectRatio} · {sample.durationLabel} · {sampleSubtitle(sample)}
												</span>
											</span>
											<RiCheckLine size={14} className="rmk-pick-check" />
										</Button>
									);
								})}
							</div>
						) : null}
						{sourceTab === "story" ? (
							<textarea
								className="rmk-story-text"
								value={storyText}
								disabled={busy}
								placeholder={t("studio.remake.story.placeholder")}
								aria-label={t("studio.remake.story.bodyLabel")}
								aria-invalid={storyTooLong}
								onChange={(event) => setStoryText(event.target.value)}
								data-testid="remake-story-input"
							/>
						) : null}
						{sourceTab === "link" ? (
							<label className="rmk-field" data-invalid={linkInvalid}>
								<RiLink size={16} />
								<input
									type="url"
									inputMode="url"
									value={link}
									placeholder={t("studio.remake.link.placeholder")}
									aria-label={t("studio.remake.link.label")}
									disabled={busy}
									autoComplete="off"
									spellCheck={false}
									onChange={(event) => setLink(event.target.value)}
									data-testid="remake-link-input"
								/>
							</label>
						) : null}
						{sourceTab === "local" ? (
							<>
								<input
									ref={fileInputRef}
									type="file"
									hidden
									accept={VIDEO_ACCEPT}
									data-testid="remake-video-input"
									onChange={(event) => {
										const file = event.target.files?.[0];
										event.currentTarget.value = "";
										if (file) pickVideo(file);
									}}
								/>
								{video ? (
									<div className="rmk-file" data-testid="remake-video-file">
										<div className="rmk-file-thumb" style={video.ratio ? ({ "--rmk-ratio": String(video.ratio) } as CSSProperties) : undefined}>
											{video.poster ? <img src={video.poster} alt="" decoding="async" /> : <span className="rmk-file-thumb-fallback"><RiFilmLine size={22} /></span>}
										</div>
										<div className="rmk-file-meta">
											<span className="rmk-file-name" title={video.file.name}>{video.file.name}</span>
											<span className="rmk-file-sub">
												{video.durationSec != null ? `${Math.round(video.durationSec)}s` : ""}
											</span>
											<div className="rmk-file-actions">
												<Button type="button" variant="secondary" size="md" disabled={busy} onClick={() => fileInputRef.current?.click()}>
													{t("studio.remake.uploadReplace")}
												</Button>
												<Button type="button" variant="ghost" size="md" disabled={busy} onClick={() => { replaceVideo(null); setVideoError(null); }}>
													{t("studio.remake.uploadRemove")}
												</Button>
											</div>
										</div>
									</div>
								) : (
									<Dropzone
										icon={<RiUploadLine size={20} />}
										title={t("studio.remake.uploadTitle")}
										dropTitle={t("studio.remake.uploadDropNow")}
										hint={t("studio.remake.uploadHint", { maxMb: 500 })}
										disabled={busy}
										testId="remake-video-drop"
										onOpen={() => fileInputRef.current?.click()}
										onFile={pickVideo}
									/>
								)}
								{videoError ? <p className="rmk-note" data-tone="danger" role="alert">{videoError}</p> : null}
							</>
						) : null}

						<div className="rmk-main-action">
							<p className="rmk-main-action-note" data-error={(sourceTab === "story" && storyTooLong) || linkInvalid}>
								{sourceTab === "story"
									? storyHint
									: linkInvalid
										? t("studio.remake.link.invalid")
										: t("studio.remake.outputLength", { sec: OUTPUT_DURATION_SEC })}
							</p>
							<Button
								type="button"
								variant="primary"
								size="lg"
								loading={busy || applying}
								disabled={!canStart}
								onClick={() => void handleStart()}
								data-testid="remake-launch-cta"
							>
								{busy ? t("studio.remake.busy") : t("studio.remake.start")}
							</Button>
						</div>
						{error ? (
							<p className="rmk-note" data-tone="danger" role="alert" data-testid="remake-launch-error">{error}</p>
						) : message ? (
							<p className="rmk-note">{message}</p>
						) : null}
					</div>
				</div>

				{recent.length > 0 ? (
					<section className="rmk-recent" aria-label={t("studio.remake.recent.title")}>
						<h2 className="rmk-section-title">{t("studio.remake.recent.title")}</h2>
						<RemakeRecentTrack items={recentItems} onOpen={(id) => void openRecent(id)} />
					</section>
				) : null}

				<section className="rmk-from-samples">
					<h2 className="rmk-section-title">{t("studio.remake.fromSamples")}</h2>
					<div className="cc-featured-grid">
						{STUDIO_SAMPLES.map((sample) => (
							<FeaturedTemplateCard
								key={sample.id}
								mode="agent-remix"
								title={sampleTitle(sample)}
								subtitle={sampleSubtitle(sample)}
								metaLine={`AI ${sample.kind} · ${sample.aspectRatio} · ${sample.durationLabel}`}
								coverImage={sample.coverUrl}
								hasSample
								actionLabel={`${t("studio.remake.selectSample")} · ${sampleTitle(sample)}`}
								disabled={busy}
								onUse={() => selectSample(sample.id)}
								cardTestId={`remake-sample-${sample.id}`}
								actionTestId={`remake-sample-use-${sample.id}`}
							/>
						))}
					</div>
				</section>
			</div>

			{confirmApply && pendingPlan ? (
				<ConfirmDialog
					title={t("studio.remake.applyToCanvas")}
					description={t("studio.remake.applyConfirm", { count: pendingPlan.existingNodes })}
					confirmLabel={t("studio.remake.applyToCanvas")}
					cancelLabel={t("subbar.action.cancel")}
					testId="remake-apply-dialog"
					onConfirm={() =>
						void applyPlan(pendingPlan.plan, pendingPlan.sourceLabel, {
							media: pendingPlan.media,
							coverUrl: pendingPlan.coverUrl,
							source: pendingPlan.source,
							existingId: pendingPlan.existingId,
							navigate: !pendingPlan.existingId,
							models: pendingPlan.models,
							shotSource: pendingPlan.shotSource,
						})
					}
					onCancel={() => {
						setConfirmApply(false);
						setPendingPlan(null);
					}}
				/>
			) : null}
		</div>
	);
}

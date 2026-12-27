import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@astravia-org/plugin-sdk";
import type { PluginAiModel } from "@astravia-org/plugin-sdk";
import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import {
	MAX_REMAKE_EPISODE_SEC,
	editRemakeDialogue,
	remakeDialogueProblem,
	remakeDialogueText,
	speechUnits,
	type RemakeCharacter,
	type RemakePlan,
	type RemakeShot,
} from "../remake/remake-plan";
import type {
	StoredRemakePlan,
	StoredRemakeRun,
	StoredRemakeSettings,
	StoredRemakeSource,
} from "../remake/remake-plan-store";
import type { ContentModelDescriptor } from "../generation/types";
import type { ContentNodeData } from "../project/types";
import { RemakeProductionStage } from "../remake/RemakeProductionStage";
import { RemakeModal } from "../remake/RemakeModal";
import { ShotEditor } from "../remake/RemakeWorkbench";
import { Button, IconButton, SelectDropdown } from "../interactive/ig-ui";
import {
	RiAddLine,
	RiArrowLeftLine,
	RiArrowRightLine,
	RiCheckLine,
	RiClapperboardLine,
	RiDeleteBinLine,
	RiFileCopyLine,
	RiFilmLine,
	RiImageLine,
	RiRefreshLine,
	RiSettingsLine,
	RiSparklingLine,
	RiUploadLine,
} from "../interactive/ig-icons";
import { STUDIO_SAMPLES, type StudioSample } from "./sample-workflows";
import { RemakeRelationGraph, type RemakeRelation } from "./RemakeRelationGraph";
import { RemakeTensionCurve, stageKeyFor } from "./RemakeTensionCurve";
import {
	addRemakeLibraryItem,
	loadRemakeLibrary,
	type RemakeLibraryItem,
} from "../remake/remake-library";

type WorkspaceStep = 1 | 2 | 3;
type ShotCountOption = "auto" | 6 | 8 | 10;
type StyleMode = "live" | "suggested";

const STEP_KEYS = [
	"studio.remake.ws.step.breakdown",
	"studio.remake.ws.step.cast",
	"studio.remake.ws.step.shoot",
] as const;
const SHOT_COUNT_OPTIONS: readonly ShotCountOption[] = ["auto", 6, 8, 10];
const DIRECTION_KEYS = ["conflict", "emotion", "mystery", "revenge", "growth", "romance"] as const;
type DirectionKey = (typeof DIRECTION_KEYS)[number];

type CastFailure = {
	message: string;
	model?: string;
	modelKey?: string;
	remaining?: number;
};

function formatClock(seconds: number): string {
	const safe = Math.max(0, Math.round(seconds));
	const minutes = Math.floor(safe / 60);
	const rest = safe % 60;
	return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

function parseDurationLabel(label: string): number | undefined {
	const match = /(\d+):(\d+)/.exec(label);
	const value = match ? Number(match[1]) * 60 + Number(match[2]) : Number(label.replace(/[^\d.]/g, ""));
	return Number.isFinite(value) && value > 0 ? value : undefined;
}

function matchSample(record: StoredRemakePlan, source: StoredRemakeSource): StudioSample | undefined {
	return (
		(source.sampleId ? STUDIO_SAMPLES.find((sample) => sample.id === source.sampleId) : undefined) ??
		(source.kind === "sample" ? STUDIO_SAMPLES.find((sample) => sample.id === record.id) : undefined) ??
		STUDIO_SAMPLES.find((sample) => sample.plan.adaptedTitle === record.plan.adaptedTitle) ??
		STUDIO_SAMPLES.find((sample) => sample.title === source.title)
	);
}

export function resolveRemakeSource(record: StoredRemakePlan): {
	source: StoredRemakeSource;
	sample?: StudioSample;
} {
	const fallbackSource: StoredRemakeSource = {
		kind: "sample",
		title: record.name,
		summary: record.plan.logline,
		aspectRatio: record.plan.aspectRatio,
		...(record.coverUrl ? { coverUrl: record.coverUrl } : {}),
	};
	const source = record.source ?? fallbackSource;
	const sample = matchSample(record, source);
	const resolved: StoredRemakeSource = {
		...source,
		...(source.summary ? {} : { summary: sample?.sourceSummary ?? record.plan.logline }),
		...(source.aspectRatio ? {} : { aspectRatio: record.plan.aspectRatio }),
		...(source.coverUrl || !(sample?.coverUrl ?? record.coverUrl)
			? {}
			: { coverUrl: sample?.coverUrl ?? record.coverUrl }),
		...(source.sampleId || !sample ? {} : { sampleId: sample.id }),
		...(source.durationSec || !sample ? {} : { durationSec: parseDurationLabel(sample.durationLabel) }),
	};
	return { source: resolved, sample };
}

export function initialRemakeWorkspaceStep(record: StoredRemakePlan): WorkspaceStep {
	const runCount = record.runs?.length ?? 1;
	if (runCount >= 2) return 1;
	if (record.workflow) return 3;
	return 2;
}

function legacyRun(record: StoredRemakePlan): StoredRemakeRun {
	return {
		runId: record.id,
		adaptedTitle: record.plan.adaptedTitle,
		logline: record.plan.logline,
		createdAt: record.updatedAt,
		plan: record.plan,
		status: record.workflow ? "ready" : "draft",
		...(record.workflow ? { workflow: record.workflow } : {}),
	};
}

interface DirectionSuggestion {
	readonly id: string;
	readonly kicker: string;
	readonly title: string;
	readonly hookPitch: string;
	readonly shifts: readonly string[];
	readonly visualStyle: string;
}

/** Deterministic local direction suggestions (no server analysis is involved). */
function deriveDirections(
	plan: RemakePlan,
	variant: number,
	preferenceHint: string,
	t: (key: string, params?: Record<string, string | number>) => string,
): DirectionSuggestion[] {
	const lead = plan.characters[0]?.name ?? plan.adaptedTitle;
	const hook = plan.shots[0]?.title ?? plan.logline;
	const start = variant % DIRECTION_KEYS.length;
	const picks: DirectionKey[] = [0, 1, 2].map(
		(offset) => DIRECTION_KEYS[(start + offset) % DIRECTION_KEYS.length]!,
	);
	return picks.map((key, index) => {
		const preference = preferenceHint.trim();
		const kicker = preference ? `${preference} · ${t(`studio.remake.ws.dir.${key}`)}` : t(`studio.remake.ws.dir.${key}`);
		const pitch = t(`studio.remake.ws.dir.${key}Pitch`, { lead, hook });
		return {
			id: `${variant}-${index}-${key}`,
			kicker,
			title: `${plan.adaptedTitle}${t(`studio.remake.ws.dir.${key}Suffix`)}`,
			hookPitch: pitch,
			shifts: [
				t("studio.remake.ws.dir.shiftLead", { lead }),
				...(plan.characters[1]
					? [t("studio.remake.ws.dir.shiftSupport", { name: plan.characters[1].name })]
					: []),
			],
			visualStyle: t(`studio.remake.ws.dir.style.${key === "conflict" || key === "revenge" ? "live" : "suggested"}`),
		};
	});
}

function readFileAsDataUrl(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
		reader.onerror = () => reject(reader.error ?? new Error("read failed"));
		reader.readAsDataURL(file);
	});
}

async function resizeImageToDataUrl(file: File, maxWidth: number): Promise<string> {
	const raw = await readFileAsDataUrl(file);
	try {
		const img = new Image();
		await new Promise<void>((resolve, reject) => {
			const timer = window.setTimeout(() => resolve(), 500);
			img.onload = () => {
				window.clearTimeout(timer);
				resolve();
			};
			img.onerror = () => {
				window.clearTimeout(timer);
				reject(new Error("image"));
			};
			img.src = raw;
		});
		if (!img.width || img.width <= maxWidth || typeof document === "undefined") return raw;
		const canvas = document.createElement("canvas");
		const scale = maxWidth / img.width;
		canvas.width = maxWidth;
		canvas.height = Math.round(img.height * scale);
		const ctx = canvas.getContext("2d");
		if (!ctx) return raw;
		ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
		return canvas.toDataURL("image/jpeg", 0.9);
	} catch {
		return raw;
	}
}

function SegmentTabs<T extends string>({
	value,
	options,
	onChange,
	ariaLabel,
	disabled,
	testIdPrefix,
}: {
	value: T;
	options: readonly { value: T; label: string }[];
	onChange: (next: T) => void;
	ariaLabel: string;
	disabled?: boolean;
	testIdPrefix: string;
}) {
	const listRef = useRef<HTMLDivElement>(null);
	const [indicator, setIndicator] = useState({ left: 0, width: 0 });
	useEffect(() => {
		const container = listRef.current;
		if (!container) return;
		const update = () => {
			const active = container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
			if (!active) return;
			const next = { left: active.offsetLeft, width: active.offsetWidth };
			setIndicator((previous) =>
				previous.left === next.left && previous.width === next.width ? previous : next,
			);
		};
		update();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
		observer?.observe(container);
		return () => observer?.disconnect();
	}, [value, options.length]);

	const focusOption = (target: T) => {
		listRef.current?.querySelector<HTMLElement>(`[data-segment-value="${target}"]`)?.focus();
	};
	const selectRelative = (delta: number) => {
		if (disabled) return;
		const index = options.findIndex((option) => option.value === value);
		if (index < 0) return;
		const next = options[(index + delta + options.length) % options.length];
		if (!next) return;
		onChange(next.value);
		focusOption(next.value);
	};
	const selectEdge = (edge: "first" | "last") => {
		if (disabled) return;
		const next = edge === "first" ? options[0] : options[options.length - 1];
		if (!next) return;
		onChange(next.value);
		focusOption(next.value);
	};

	return (
		<div ref={listRef} className="rmk-tabs rmk-ws-segment" role="tablist" aria-label={ariaLabel}>
			{indicator.width > 0 ? (
				<span
					className="rmk-tabs-indicator"
					aria-hidden="true"
					style={{ transform: `translateX(${indicator.left}px)`, width: `${indicator.width}px` }}
				/>
			) : null}
			{options.map((option) => (
				<Button
					key={option.value}
					type="button"
					variant="plain"
					role="tab"
					aria-selected={value === option.value}
					tabIndex={value === option.value ? 0 : -1}
					disabled={disabled}
					className="rmk-tab"
					data-testid={`${testIdPrefix}-${option.value}`}
					data-segment-value={option.value}
					onClick={() => onChange(option.value)}
					onKeyDown={(event) => {
						if (event.key === "ArrowRight") {
							event.preventDefault();
							selectRelative(1);
						} else if (event.key === "ArrowLeft") {
							event.preventDefault();
							selectRelative(-1);
						} else if (event.key === "Home") {
							event.preventDefault();
							selectEdge("first");
						} else if (event.key === "End") {
							event.preventDefault();
							selectEdge("last");
						}
					}}
				>
					{option.label}
				</Button>
			))}
		</div>
	);
}

export function RemakeWorkspace({
	runtime,
	cwd,
	record,
	applying,
	onBack,
	onOpenWorkbench,
	onOpenCanvas,
	onApply,
	onUpdatePlan,
	onSelectRun,
	onAdaptAgain,
	onGenerateRun,
	onUpdateSettings,
	settings,
	onOpenStoryboard,
	onPrepare,
}: {
	runtime: ContentCreationPluginRuntime;
	cwd: string | null;
	record: StoredRemakePlan;
	settings?: StoredRemakeSettings;
	applying: boolean;
	onBack: () => void;
	onOpenWorkbench: () => void;
	onOpenCanvas: () => void;
	onApply: () => void;
	onUpdatePlan: (plan: RemakePlan) => void;
	onSelectRun: (runId: string) => void;
	onAdaptAgain: () => void;
	onGenerateRun: (plan: RemakePlan) => void;
	onUpdateSettings?: (settings: StoredRemakeSettings) => void;
	onOpenStoryboard?: () => void;
	onPrepare: () => void;
}) {
	const { t, locale } = useTranslation();
	const zh = locale.toLowerCase().startsWith("zh");
	const rootRef = useRef<HTMLDivElement>(null);

	const runs = useMemo<readonly StoredRemakeRun[]>(
		() => (record.runs && record.runs.length > 0 ? record.runs : [legacyRun(record)]),
		[record],
	);
	const activeRun = runs.find((run) => run.runId === record.activeRunId) ?? runs[0];
	const activeRunId = activeRun?.runId ?? record.id;
	const workflow = activeRun?.workflow ?? record.workflow;
	const hasWorkflow = Boolean(workflow);
	const maxUnlockedStep: WorkspaceStep = hasWorkflow ? 3 : 2;
	const [activeStep, setActiveStep] = useState<WorkspaceStep>(() => initialRemakeWorkspaceStep(record));
	const goToStep = (next: WorkspaceStep): void => {
		setActiveStep(next);
	};
	const step = (activeStep <= maxUnlockedStep ? activeStep : maxUnlockedStep) as WorkspaceStep;

	const [draft, setDraft] = useState<RemakePlan>(() => activeRun?.plan ?? record.plan);
	const draftRef = useRef(draft);
	draftRef.current = draft;
	const updatePlanRef = useRef(onUpdatePlan);
	updatePlanRef.current = onUpdatePlan;

	// Run-scoped state: cleared whenever the active run changes so drafts from run A never
	// leak into run B (the workspace stays mounted per record, not per run).
	const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
	const [activeShotIdx, setActiveShotIdx] = useState<number | null>(null);
	const [dialogueDrafts, setDialogueDrafts] = useState<Record<number, string>>({});
	const [dialogueErrors, setDialogueErrors] = useState<Record<number, string>>({});
	const [shotSettingsIndex, setShotSettingsIndex] = useState<number | null>(null);

	const runKey = `${record.id}:${activeRunId}`;
	const runKeyRef = useRef(runKey);
	runKeyRef.current = runKey;


	useEffect(() => {
		rootRef.current?.scrollIntoView?.({ block: "start" });
		setSelectedCharId(null);
	}, [step]);

	// Applying from step 2 always lands on step 3 (the workspace sets step 3 right after building the
	// workflow). Only react to a changed appliedAt so the initial mount keeps the landing rule
	// (multi-version records open on step 1 even when a workflow exists).
	const appliedAtRef = useRef<string | undefined>(workflow?.appliedAt);
	useEffect(() => {
		const nextAppliedAt = workflow?.appliedAt;
		if (appliedAtRef.current === nextAppliedAt) return;
		appliedAtRef.current = nextAppliedAt;
		if (nextAppliedAt) setActiveStep(3);
	}, [workflow?.appliedAt]);

	// --- Step pill sliding indicator ---
	const stepListRef = useRef<HTMLDivElement>(null);
	const [indicator, setIndicator] = useState<{ left: number; width: number }>({ left: 0, width: 0 });
	useEffect(() => {
		const container = stepListRef.current;
		if (!container) return;
		const update = () => {
			const active = container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
			if (!active) return;
			const next = { left: active.offsetLeft, width: active.offsetWidth };
			setIndicator((previous) =>
				previous.left === next.left && previous.width === next.width ? previous : next,
			);
			// Keep the active step visible when the strip scrolls horizontally on narrow panels.
			if (container.scrollWidth > container.clientWidth) {
				if (next.left < container.scrollLeft) container.scrollLeft = next.left;
				else if (next.left + next.width > container.scrollLeft + container.clientWidth) {
					container.scrollLeft = next.left + next.width - container.clientWidth;
				}
			}
		};
		update();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
		observer?.observe(container);
		return () => observer?.disconnect();
	}, [step]);
	const enabledSteps = STEP_KEYS.map((_, index) => (index + 1) as WorkspaceStep).filter(
		(id) => id <= maxUnlockedStep,
	);
	const focusStep = (id: WorkspaceStep) => {
		stepListRef.current?.querySelector<HTMLElement>(`[data-testid="remake-ws-step-${id}"]`)?.focus();
	};
	const selectStepRelative = (delta: number) => {
		if (enabledSteps.length === 0) return;
		const currentIndex = Math.max(0, enabledSteps.indexOf(step));
		const next = enabledSteps[(currentIndex + delta + enabledSteps.length) % enabledSteps.length];
		if (!next) return;
		goToStep(next);
		focusStep(next);
	};
	const selectStepEdge = (edge: "first" | "last") => {
		const next = edge === "first" ? enabledSteps[0] : enabledSteps[enabledSteps.length - 1];
		if (!next) return;
		goToStep(next);
		focusStep(next);
	};

	const { source, sample } = useMemo(() => resolveRemakeSource(record), [record]);
	const dateFormatter = useMemo(
		() =>
			new Intl.DateTimeFormat(zh ? "zh-CN" : locale, {
				month: "short",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
				hour12: false,
			}),
		[locale, zh],
	);
	const relativeFormatter = useMemo(
		() => new Intl.RelativeTimeFormat(zh ? "zh-CN" : locale, { numeric: "auto" }),
		[locale, zh],
	);
	const kindKey = source.kind === "upload" ? "local" : source.kind;
	const kindLabel = t(`studio.remake.tab.${kindKey}`);
	const title = step === 1 ? source.title : draft.adaptedTitle || record.name;
	const totalSec = draft.shots.reduce((sum, shot) => sum + shot.durationSec, 0);
	const sourceDuration = source.durationSec ?? totalSec;

	const formatDate = (value: string) => {
		const parsed = Date.parse(value);
		return Number.isFinite(parsed) ? dateFormatter.format(parsed) : "";
	};
	const formatRelative = (value: string) => {
		const parsed = Date.parse(value);
		if (!Number.isFinite(parsed)) return "";
		const diffMin = Math.round((parsed - Date.now()) / 60000);
		if (Math.abs(diffMin) < 60) return relativeFormatter.format(diffMin, "minute");
		const diffHour = Math.round(diffMin / 60);
		if (Math.abs(diffHour) < 24) return relativeFormatter.format(diffHour, "hour");
		return relativeFormatter.format(Math.round(diffHour / 24), "day");
	};

	const beats = useMemo(() => {
		let cursor = 0;
		return draft.shots.map((shot, index) => {
			const start = cursor;
			cursor += shot.durationSec;
			const frameUrl = sample?.shotUrls?.[index] ?? (index === 0 ? (sample?.coverUrl ?? source.coverUrl) : undefined);
			return {
				index: index + 1,
				timeRange: `${formatClock(start)}–${formatClock(cursor)}`,
				stage: stageKeyFor(index, draft.shots.length),
				summary: shot.visualPrompt || shot.motionPrompt || shot.title,
				frameUrl,
			};
		});
	}, [draft.shots, sample, source.coverUrl]);

	const relations = useMemo<RemakeRelation[]>(() => {
		const pairs = new Map<string, { count: number; lines: string[] }>();
		for (const shot of draft.shots) {
			const ids = [...new Set(shot.characterIds)].filter((id) => draft.characters.some((c) => c.id === id));
			for (let i = 0; i < ids.length; i += 1) {
				for (let j = i + 1; j < ids.length; j += 1) {
					const key = [ids[i]!, ids[j]!].sort().join("|");
					const entry = pairs.get(key) ?? { count: 0, lines: [] };
					entry.count += 1;
					for (const line of shot.lines) {
						if (entry.lines.length < 4) entry.lines.push(`${line.speakerName}：${line.text}`);
					}
					pairs.set(key, entry);
				}
			}
		}
		return [...pairs.entries()].map(([key, value]) => {
			const [a = "", b = ""] = key.split("|");
			return { a, b, count: value.count, lines: value.lines };
		});
	}, [draft.characters, draft.shots]);

	const formula = useMemo(
		() => [
			{ key: "hook", label: t("studio.remake.ws.formula.hook"), value: draft.shots[0]?.title || source.title },
			{
				key: "conflict",
				label: t("studio.remake.ws.formula.conflict"),
				value: draft.logline || source.summary || draft.adaptedTitle,
			},
			{ key: "twist", label: t("studio.remake.ws.formula.twist"), value: draft.shots[draft.shots.length - 1]?.title || draft.adaptedTitle },
			{
				key: "pace",
				label: t("studio.remake.ws.formula.pace"),
				value: t("studio.remake.ws.formula.paceValue", { shots: draft.shots.length, seconds: totalSec }),
			},
		],
		[draft, source.summary, source.title, t, totalSec],
	);

	const runStatus = (run: StoredRemakeRun): "draft" | "ready" =>
		run.status ?? (run.workflow || (run.runId === activeRunId && record.workflow) ? "ready" : "draft");

	const updateDraft = (updater: (current: RemakePlan) => RemakePlan) => {
		const next = updater(draftRef.current);
		draftRef.current = next;
		setDraft(next);
		updatePlanRef.current(next);
	};

	const updateCharacter = (id: string, patch: Partial<RemakeCharacter>) =>
		updateDraft((current) => ({
			...current,
			characters: current.characters.map((character) =>
				character.id === id ? { ...character, ...patch } : character,
			),
		}));

	const updateShot = (index: number, updater: (shot: RemakeShot) => RemakeShot) =>
		updateDraft((current) => ({
			...current,
			shots: current.shots.map((shot, candidateIndex) => (candidateIndex === index ? updater(shot) : shot)),
		}));

	const removeShot = (index: number) => {
		if (draft.shots.length <= 2) return;
		updateDraft((current) => ({
			...current,
			shots: current.shots.filter((_, candidateIndex) => candidateIndex !== index),
		}));
	};

	const addShot = () => {
		const sceneId = draft.scenes[0]?.id ?? "";
		updateDraft((current) => ({
			...current,
			shots: [
				...current.shots,
				{
					index: current.shots.length + 1,
					title: t("remake.defaultShotTitle"),
					sceneId,
					characterIds: [],
					durationSec: 5,
					camera: "",
					visualPrompt: "",
					motionPrompt: "",
					lines: [],
				},
			],
		}));
	};

	const addCharacter = () => {
		const id = `character-${crypto.randomUUID().slice(0, 6)}`;
		updateDraft((current) => ({
			...current,
			characters: [
				...current.characters,
				{ id, name: t("studio.remake.ws.newCharacter"), role: "", description: "", visualPrompt: "", voiceStyle: "" },
			],
		}));
	};

	const removeCharacter = (id: string) => {
		updateDraft((current) => {
			if (current.characters.length <= 1) return current;
			return {
				...current,
				characters: current.characters.filter((character) => character.id !== id),
				shots: current.shots.map((shot) => ({
					...shot,
					characterIds: shot.characterIds.filter((cid) => cid !== id),
				})),
			};
		});
	};

	// ------------------------- Step 1 · direction + generation -------------------------
	const [models, setModels] = useState<readonly PluginAiModel[]>([]);
	const [scriptModelId, setScriptModelId] = useState("");
	const [styleMode, setStyleMode] = useState<StyleMode>("suggested");
	const [shotCount, setShotCount] = useState<ShotCountOption>("auto");
	const [aspectRatio, setAspectRatio] = useState<"9:16" | "16:9">(
		draft.aspectRatio === "16:9" ? "16:9" : "9:16",
	);
	const [suggestVariant, setSuggestVariant] = useState(0);
	const [preferenceHint, setPreferenceHint] = useState("");
	const [selectedSuggestionId, setSelectedSuggestionId] = useState<string | null>(null);
	const [useCustomOnly, setUseCustomOnly] = useState(false);
	const [customDirection, setCustomDirection] = useState("");
	const [drafting, setDrafting] = useState(false);
	const [draftError, setDraftError] = useState<string | null>(null);
	const [elapsed, setElapsed] = useState(0);
	const [loadingRunId, setLoadingRunId] = useState<string | null>(null);

	useEffect(() => {
		const getModels = runtime.getModels;
		if (typeof getModels !== "function") return;
		let cancelled = false;
		void getModels
			.call(runtime)
			.then((result) => {
				if (cancelled || !result) return;
				setModels(result.models ?? []);
				setScriptModelId((prev) => prev || result.defaultModel || result.models?.[0]?.modelKey || "");
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [runtime]);

	useEffect(() => {
		if (!drafting) {
			setElapsed(0);
			return;
		}
		const start = Date.now();
		const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
		return () => window.clearInterval(timer);
	}, [drafting]);

	const suggestions = useMemo(
		() => deriveDirections(draft, suggestVariant, preferenceHint, t),
		[draft, preferenceHint, suggestVariant, t],
	);
	const activeSuggestion =
		suggestions.find((item) => item.id === selectedSuggestionId) ?? suggestions[0] ?? null;

	const regenerateSuggestions = () => {
		setSuggestVariant((value) => value + 1);
		setSelectedSuggestionId(null);
	};

	const handleDraftScript = async () => {
		if (drafting) return;
		if (useCustomOnly && !customDirection.trim()) return;
		const styleLabel =
			styleMode === "live"
				? t("studio.remake.ws.style.live")
				: useCustomOnly
					? t("studio.remake.ws.style.described")
					: (activeSuggestion?.visualStyle ?? t("studio.remake.ws.style.suggested"));
		const sourceText = [
			source.summary || draft.logline || source.title,
			!useCustomOnly && activeSuggestion
				? t("studio.remake.ws.directionLine", { title: activeSuggestion.title, pitch: activeSuggestion.hookPitch })
				: undefined,
			useCustomOnly ? t("studio.remake.ws.customDirectionLine", { text: customDirection.trim() }) : undefined,
			!useCustomOnly && customDirection.trim()
				? t("studio.remake.ws.extraDirectionLine", { text: customDirection.trim() })
				: undefined,
			t("studio.remake.ws.styleLine", { style: styleLabel }),
			shotCount === "auto"
				? t("studio.remake.ws.shotLineAuto")
				: t("studio.remake.ws.shotLine", { count: shotCount }),
			t("studio.remake.ws.ratioLine", { ratio: aspectRatio }),
			preferenceHint.trim() ? t("studio.remake.ws.preferenceLine", { text: preferenceHint.trim() }) : undefined,
		]
			.filter(Boolean)
			.join("\n");
		// 「分镜」选项决定目标时长：自动沿用 60 秒，指定镜数按每镜 5 秒推算并封顶在单集上限内。
		const targetDurationSec = shotCount === "auto" ? 60 : Math.min(MAX_REMAKE_EPISODE_SEC, shotCount * 5);
		setDrafting(true);
		setDraftError(null);
		try {
			const result = await runtime.adaptRemakePlan({
				sourceText,
				title: source.title,
				aspectRatio,
				targetDurationSec,
				...(scriptModelId ? { modelKey: scriptModelId } : {}),
			});
			if (!result.validation.ok) {
				setDraftError(t("studio.remake.ws.validationFailed", { count: result.validation.issues.length }));
				return;
			}
			const nextPlan: RemakePlan = {
				...result.plan,
				...(activeSuggestion && !useCustomOnly
					? { genreTag: activeSuggestion.kicker }
					: preferenceHint.trim()
						? { genreTag: preferenceHint.trim() }
						: {}),
			};
			onGenerateRun(nextPlan);
			// 生成完成后自动进入步骤 2，不算用户手动接管步骤，开拍后仍可自动落到步骤 3。
			setActiveStep(2);
		} catch (error) {
			setDraftError(error instanceof Error ? error.message : String(error));
			if (typeof runtime.notifyError === "function") {
				runtime.notifyError(t("studio.remake.ws.generateFailed"), error);
			}
		} finally {
			setDrafting(false);
		}
	};

	const chooseRun = (run: StoredRemakeRun) => {
		if (loadingRunId !== null) return;
		setLoadingRunId(run.runId);
		window.setTimeout(() => {
			onSelectRun(run.runId);
			const nextHasWorkflow = Boolean(run.workflow ?? (run.runId === activeRunId ? record.workflow : undefined));
			setActiveStep(nextHasWorkflow ? 3 : 2);
			setLoadingRunId(null);
		}, 0);
	};

	// ------------------------- Step 2 · cast + script -------------------------
	const [castBusy, setCastBusy] = useState<Record<string, "gen" | "up">>({});
	const [castErrors, setCastErrors] = useState<Record<string, CastFailure>>({});
	const [portraitProgress, setPortraitProgress] = useState<{ done: number; total: number } | null>(null);
	const [imageModels, setImageModels] = useState<readonly ContentModelDescriptor[]>([]);
	const [videoModels, setVideoModels] = useState<readonly ContentModelDescriptor[]>([]);
	const [library, setLibrary] = useState<readonly RemakeLibraryItem[]>([]);
	const [libraryStatus, setLibraryStatus] = useState<"loading" | "ready" | "error">("loading");
	const [libraryFor, setLibraryFor] = useState<string | null>(null);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const libraryRef = useRef<readonly RemakeLibraryItem[]>([]);
	const castFileRef = useRef<HTMLInputElement | null>(null);

	// Run-scoped state resets. The workspace stays mounted per record (not per run), so every
	// piece of transient state owned by a run has to be cleared when the active run changes;
	// otherwise drafts and progress from run A leak into run B.
	const lastRunKeyRef = useRef(runKey);
	useEffect(() => {
		if (lastRunKeyRef.current === runKey) return;
		lastRunKeyRef.current = runKey;
		const nextPlan = activeRun?.plan ?? record.plan;
		draftRef.current = nextPlan;
		setDraft(nextPlan);
		setActiveStep(hasWorkflow ? 3 : 2);
		setSelectedCharId(null);
		setActiveShotIdx(null);
		setDialogueDrafts({});
		setDialogueErrors({});
		setShotSettingsIndex(null);
		setStyleMode("suggested");
		setShotCount("auto");
		setAspectRatio(nextPlan.aspectRatio === "16:9" ? "16:9" : "9:16");
		setSuggestVariant(0);
		setPreferenceHint("");
		setSelectedSuggestionId(null);
		setUseCustomOnly(false);
		setCustomDirection("");
		setDraftError(null);
		setCastBusy({});
		setCastErrors({});
		setPortraitProgress(null);
		setLibraryFor(null);
	}, [activeRun, hasWorkflow, record.plan, runKey]);

	// Load the local character library from plugin storage.
	useEffect(() => {
		let cancelled = false;
		loadRemakeLibrary(runtime)
			.then((items) => {
				if (cancelled) return;
				libraryRef.current = items;
				setLibrary(items);
				setLibraryStatus("ready");
			})
			.catch(() => {
				if (cancelled) return;
				setLibraryStatus("error");
			});
		return () => {
			cancelled = true;
		};
	}, [runtime]);

	// Load the local generation model catalog (try/catch: runtime.generation can throw before init).
	useEffect(() => {
		let generation:
			| { listModels?: (kind: "image" | "video") => readonly ContentModelDescriptor[] }
			| undefined;
		try {
			generation = runtime.generation as unknown as {
				listModels?: (kind: "image" | "video") => readonly ContentModelDescriptor[];
			};
		} catch {
			generation = undefined;
		}
		const list = generation?.listModels;
		if (typeof list !== "function") return;
		try {
			setImageModels(list.call(generation, "image") ?? []);
			setVideoModels(list.call(generation, "video") ?? []);
		} catch {
			setImageModels([]);
			setVideoModels([]);
		}
	}, [runtime]);

	const effectiveSettings: StoredRemakeSettings = settings ?? record.settings ?? {};
	const modelValue = (ref: { providerId: string; modelId: string } | undefined): string =>
		ref ? `${ref.providerId}::${ref.modelId}` : "";
	const imageModelValue = modelValue(effectiveSettings.imageModel);
	const videoModelValue = modelValue(effectiveSettings.videoModel);
	const shotSourceValue = effectiveSettings.shotSource ?? "image-to-video";
	const patchSettings = (
		patch: Partial<{
			imageModel: { providerId: string; modelId: string } | undefined;
			videoModel: { providerId: string; modelId: string } | undefined;
			shotSource: "image-to-video" | "text-to-video";
		}>,
	): void => {
		if (!onUpdateSettings) return;
		const merged: {
			imageModel?: { providerId: string; modelId: string };
			videoModel?: { providerId: string; modelId: string };
			shotSource?: "image-to-video" | "text-to-video";
		} = {
			...(effectiveSettings.imageModel ? { imageModel: effectiveSettings.imageModel } : {}),
			...(effectiveSettings.videoModel ? { videoModel: effectiveSettings.videoModel } : {}),
			...(effectiveSettings.shotSource ? { shotSource: effectiveSettings.shotSource } : {}),
		};
		if ("imageModel" in patch) {
			if (patch.imageModel) merged.imageModel = patch.imageModel;
			else delete merged.imageModel;
		}
		if ("videoModel" in patch) {
			if (patch.videoModel) merged.videoModel = patch.videoModel;
			else delete merged.videoModel;
		}
		if (patch.shotSource) merged.shotSource = patch.shotSource;
		onUpdateSettings(merged);
	};
	const parseModelValue = (value: string): { providerId: string; modelId: string } | undefined => {
		const [providerId = "", modelId = ""] = value.split("::");
		return value && providerId && modelId ? { providerId, modelId } : undefined;
	};
	const updateModelChoice = (kind: "imageModel" | "videoModel", value: string): void => {
		patchSettings({ [kind]: parseModelValue(value) });
	};
	const updateShotSource = (value: string): void => {
		patchSettings({ shotSource: value === "text-to-video" ? "text-to-video" : "image-to-video" });
	};
	const modelOptions = (catalog: readonly ContentModelDescriptor[]) => [
		{ value: "", label: t("studio.remake.ws.modelDefault") },
		...catalog.map((model) => ({
			value: `${model.providerId}::${model.modelId}`,
			label: model.displayName,
		})),
	];
	const castUploadTargetRef = useRef<string | null>(null);
	const shotRefs = useRef<Map<number, HTMLElement>>(new Map());

	const rememberPortrait = async (name: string, imageUrl: string, source: "ai" | "upload"): Promise<void> => {
		try {
			const item: RemakeLibraryItem = {
				id: `lib-${crypto.randomUUID().slice(0, 8)}`,
				name: name.trim() || t("studio.remake.ws.newCharacter"),
				imageUrl,
				source,
				createdAt: new Date().toISOString(),
			};
			const next = await addRemakeLibraryItem(runtime, libraryRef.current, item);
			libraryRef.current = next;
			setLibrary(next);
			setLibraryStatus("ready");
		} catch {
			// Local library persistence is best-effort; the portrait itself is already applied.
		}
	};


	const bindLibraryItem = (charId: string, item: RemakeLibraryItem): void => {
		updateCharacter(charId, { photoUrl: item.imageUrl, libraryItemId: item.id });
		setLibraryFor(null);
	};

	const nodeUpdateCommand = (nodeId: string, data: Record<string, unknown>) => ({
		type: "node.update" as const,
		nodeId,
		data: data as unknown as ContentNodeData,
	});
	const updateNodeData = async (nodeId: string, data: Record<string, unknown>): Promise<void> => {
		if (!cwd) return;
		await runtime.workspace.dispatch(cwd, [nodeUpdateCommand(nodeId, data)]);
	};

	const overEpisodeLimit = totalSec > MAX_REMAKE_EPISODE_SEC;
	const nodeIdForChar = (charId: string): string | null => workflow?.nodeMap?.characters?.[charId] ?? null;

	const resolvePreviewFromProject = async (nodeId: string): Promise<string | null> => {
		if (!cwd) return null;
		const project = await runtime.workspace.load(cwd).catch(() => null);
		if (!project) return null;
		const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
		if (!node) return null;
		const data = node.data as unknown as Record<string, unknown>;
		if (typeof data.previewUrl === "string" && data.previewUrl) return data.previewUrl;
		const assetId =
			(typeof data.outputAssetId === "string" ? data.outputAssetId : undefined) ??
			(typeof data.assetId === "string" ? data.assetId : undefined);
		const asset = assetId ? project.assets.find((entry) => entry.id === assetId) : undefined;
		if (asset?.previewUrl) return asset.previewUrl;
		const resolver = runtime.assetPreviewResolver;
		if (resolver && typeof resolver.resolveAll === "function" && project.assets.length > 0) {
			const map = await resolver.resolveAll(cwd, project.assets).catch(() => null);
			const key = asset?.id ?? assetId;
			if (key && map?.get(key)) return map.get(key) ?? null;
		}
		return asset?.filePath ?? null;
	};

	const runNodeSafely = (nodeId: string) => {
		let runNode: ((cwdArg: string, id: string) => Promise<unknown>) | undefined;
		try {
			runNode = runtime.generation?.runNode;
		} catch {
			runNode = undefined;
		}
		if (typeof runNode !== "function") return Promise.reject(new Error(t("remake.stage.runUnavailable")));
		return runNode.call(runtime.generation, cwd ?? "", nodeId);
	};

	const generatePortrait = async (character: RemakeCharacter): Promise<boolean> => {
		if (!cwd) return false;
		const startRunKey = runKeyRef.current;
		const nodeId = nodeIdForChar(character.id);
		if (!workflow || !nodeId) {
			setCastErrors((prev) => ({
				...prev,
				[character.id]: { message: t("studio.remake.ws.castNeedsWorkflow") },
			}));
			return false;
		}
		setCastBusy((prev) => ({ ...prev, [character.id]: "gen" }));
		setCastErrors((prev) => {
			const next = { ...prev };
			delete next[character.id];
			return next;
		});
		const portraitModel = effectiveSettings.imageModel ?? character.imageModel;
		const portraitModelKey = modelValue(portraitModel);
		const portraitModelName = portraitModel
			? (imageModels.find(
					(model) => model.providerId === portraitModel.providerId && model.modelId === portraitModel.modelId,
				)?.displayName ?? portraitModel.modelId)
			: undefined;
		try {
			if (portraitModel) {
				await updateNodeData(nodeId, {
					providerId: portraitModel.providerId,
					modelId: portraitModel.modelId,
				});
			}
			await runNodeSafely(nodeId);
			const url = await resolvePreviewFromProject(nodeId);
			if (!url) throw new Error(t("studio.remake.ws.castNoImage"));
			// The run may have been switched while the node was running; never write the old
			// run's portrait into the new run's plan.
			if (runKeyRef.current !== startRunKey) return false;
			updateCharacter(character.id, { photoUrl: url, libraryItemId: undefined });
			void rememberPortrait(character.name, url, "ai");
			return true;
		} catch (error) {
			if (runKeyRef.current === startRunKey) {
				setCastErrors((prev) => ({
					...prev,
					[character.id]: {
						message: error instanceof Error ? error.message : String(error),
						...(portraitModelName ? { model: portraitModelName } : {}),
						...(portraitModelKey ? { modelKey: portraitModelKey } : {}),
					},
				}));
			}
			if (typeof runtime.notifyError === "function") {
				runtime.notifyError(t("studio.remake.ws.castFailed"), error);
			}
			return false;
		} finally {
			setCastBusy((prev) => {
				const next = { ...prev };
				delete next[character.id];
				return next;
			});
		}
	};

	const uploadPortrait = async (charId: string, file: File) => {
		const ok = /^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);
		if (!ok) {
			setCastErrors((prev) => ({ ...prev, [charId]: { message: t("studio.remake.ws.castBadType") } }));
			return;
		}
		const startRunKey = runKeyRef.current;
		setCastBusy((prev) => ({ ...prev, [charId]: "up" }));
		setCastErrors((prev) => {
			const next = { ...prev };
			delete next[charId];
			return next;
		});
		try {
			const dataUrl = await resizeImageToDataUrl(file, 512);
			if (!dataUrl) throw new Error(t("studio.remake.ws.castUploadFailed"));
			if (runKeyRef.current !== startRunKey) return;
			updateCharacter(charId, { photoUrl: dataUrl, libraryItemId: undefined });
			const owner = draftRef.current.characters.find((character) => character.id === charId);
			void rememberPortrait(owner?.name ?? charId, dataUrl, "upload");
		} catch (error) {
			if (runKeyRef.current === startRunKey) {
				setCastErrors((prev) => ({
					...prev,
					[charId]: { message: error instanceof Error ? error.message : String(error) },
				}));
			}
		} finally {
			setCastBusy((prev) => {
				const next = { ...prev };
				delete next[charId];
				return next;
			});
		}
	};

	const generateAllPortraits = async () => {
		if (portraitProgress) return;
		const startRunKey = runKeyRef.current;
		const pending = draft.characters.filter((character) => !character.photoUrl && nodeIdForChar(character.id));
		if (pending.length === 0) return;
		setPortraitProgress({ done: 0, total: pending.length });
		for (let index = 0; index < pending.length; index += 1) {
			const ok = await generatePortrait(pending[index]!);
			if (runKeyRef.current !== startRunKey) return;
			setPortraitProgress({ done: index + 1, total: pending.length });
			if (!ok) {
				const remaining = pending.length - index - 1;
				if (remaining > 0) {
					const failedId = pending[index]!.id;
					setCastErrors((prev) => {
						const current = prev[failedId] ?? { message: "" };
						return { ...prev, [failedId]: { ...current, remaining } };
					});
				}
				break;
			}
		}
		setPortraitProgress(null);
	};

	const lockedCastCount = draft.characters.filter((character) => Boolean(character.photoUrl)).length;
	const castBusyAny = Object.keys(castBusy).length > 0 || portraitProgress !== null;

	const onDialogueChange = (index: number, shot: RemakeShot, text: string) => {
		setDialogueDrafts((prev) => ({ ...prev, [index]: text }));
		try {
			const nextLines = editRemakeDialogue(text, shot.lines, shot.durationSec);
			updateShot(index, (current) => ({ ...current, lines: nextLines }));
			setDialogueErrors((prev) => {
				const next = { ...prev };
				delete next[index];
				return next;
			});
		} catch (error) {
			setDialogueErrors((prev) => ({
				...prev,
				[index]: error instanceof Error ? error.message : String(error),
			}));
		}
	};

	const focusShot = (index: number) => {
		setActiveShotIdx(index);
		shotRefs.current.get(index)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
	};

	const dialogueValue = (index: number, shot: RemakeShot): string =>
		dialogueDrafts[index] ?? remakeDialogueText(shot.lines);

	const timingNoteFor = (shot: RemakeShot): string | undefined => {
		if (shot.lines.length === 0) return t("studio.remake.ws.noDialogue");
		const problem = remakeDialogueProblem(shot.lines, shot.durationSec);
		if (problem) return problem;
		const units = shot.lines.reduce((sum, line) => sum + speechUnits(line.text), 0);
		return t("studio.remake.ws.timingOk", { lines: shot.lines.length, units: Math.round(units) });
	};

	const shotSettingsShot =
		shotSettingsIndex !== null && shotSettingsIndex >= 0 && shotSettingsIndex < draft.shots.length
			? draft.shots[shotSettingsIndex]
			: undefined;

	const libraryCharacter =
		libraryFor !== null ? draft.characters.find((character) => character.id === libraryFor) : undefined;

	return (
		<div
			ref={rootRef}
			className="rmk-workspace"
			data-testid="remake-workspace"
			data-step={step}
		>
			<header className="rmk-ws-bar">
				<div className="rmk-ws-bar-left">
					<Button
						type="button"
						variant="ghost"
						size="md"
						icon={<RiArrowLeftLine size={14} />}
						onClick={onBack}
						data-testid="remake-ws-back"
					>
						{t("studio.remake.ws.back")}
					</Button>
					<span className="rmk-ws-bar-rule" aria-hidden="true" />
					<span className="rmk-ws-bar-title" title={title}>
						《{title}》
					</span>
				</div>
				<div className="rmk-tabs rmk-ws-steps" role="tablist" aria-label={t("studio.remake.ws.steps")} ref={stepListRef}>
					{indicator.width > 0 ? (
						<span
							className="rmk-tabs-indicator"
							aria-hidden="true"
							style={{ transform: `translateX(${indicator.left}px)`, width: `${indicator.width}px` }}
						/>
					) : null}
					{STEP_KEYS.map((labelKey, index) => {
						const id = (index + 1) as WorkspaceStep;
						const done = id < maxUnlockedStep && id !== step;
						return (
							<Button
								key={labelKey}
								type="button"
								variant="plain"
								role="tab"
								aria-selected={step === id}
								tabIndex={step === id ? 0 : -1}
								disabled={id > maxUnlockedStep}
								className="rmk-tab"
								data-testid={`remake-ws-step-${id}`}
								onClick={() => goToStep(id)}
								onKeyDown={(event) => {
									if (event.key === "ArrowRight") {
										event.preventDefault();
										selectStepRelative(1);
									} else if (event.key === "ArrowLeft") {
										event.preventDefault();
										selectStepRelative(-1);
									} else if (event.key === "Home") {
										event.preventDefault();
										selectStepEdge("first");
									} else if (event.key === "End") {
										event.preventDefault();
										selectStepEdge("last");
									}
								}}
							>
								<span className="rmk-ws-step-num" data-done={done}>
									{done ? <RiCheckLine size={10} /> : id}
								</span>
								<span>{t(labelKey)}</span>
							</Button>
						);
					})}
				</div>
				<div className="rmk-ws-bar-right">
					<Button
						type="button"
						variant="secondary"
						size="md"
						icon={<RiAddLine size={14} />}
						onClick={onBack}
						data-testid="remake-ws-new-source"
					>
						{t("studio.remake.ws.newSource")}
					</Button>
				</div>
			</header>

			<div className="rmk-ws-body">
				{step === 1 ? (
					<>
					<div className="rmk-ws-breakdown" data-testid="remake-ws-breakdown-panel">
						<div className="rmk-ws-breakdown-stage">
							<section className="rmk-ws-block" data-testid="remake-ws-breakdown">
								<div className="rmk-ws-lead">
									<span className="rmk-ws-kicker">
										{t("studio.remake.ws.kicker", { kind: kindLabel, ratio: draft.aspectRatio })}
									</span>
									<h1 className="rmk-ws-lead-title">{source.title}</h1>
									<p className="rmk-ws-lead-text">{source.summary || draft.logline}</p>
									<div className="rmk-ws-evidence" data-testid="remake-ws-evidence">
										<p className="rmk-ws-evidence-line">
											{t("studio.remake.ws.evidence", {
												duration: formatClock(sourceDuration),
												shots: draft.shots.length,
												ratio: draft.aspectRatio,
												kind: kindLabel,
											})}
										</p>
										<p className="rmk-ws-evidence-line">{t("studio.remake.ws.evidenceFull")}</p>
									</div>
								</div>

								<dl className="rmk-ws-formula">
									{formula.map((item, index) => (
										<div key={item.key} className="rmk-ws-formula-item" data-testid={`remake-ws-formula-${item.key}`}>
											<dt>
												<span className="rmk-ws-formula-num">{String(index + 1).padStart(2, "0")}</span>
												<span className="rmk-ws-formula-label">{item.label}</span>
											</dt>
											<dd className="rmk-ws-formula-value" title={item.value}>
												{item.value}
											</dd>
										</div>
									))}
								</dl>
							</section>

							{draft.characters.length > 0 ? (
								<section className="rmk-ws-block">
									<div className="rmk-ws-block-head">
										<div className="rmk-ws-heading">
											<h2 className="rmk-ws-section-title">{t("studio.remake.ws.characters")}</h2>
											<span className="rmk-ws-note">
												{t("studio.remake.ws.relationsCount", {
													chars: draft.characters.length,
													rels: relations.length,
												})}
											</span>
										</div>
									</div>
									<RemakeRelationGraph
										characters={draft.characters}
										relations={relations}
										selectedCharId={selectedCharId}
										onSelectChar={setSelectedCharId}
									/>
								</section>
							) : null}

							{beats.length > 0 ? (
								<section className="rmk-ws-block">
									<div className="rmk-ws-block-head">
										<div className="rmk-ws-heading">
											<h2 className="rmk-ws-section-title">{t("studio.remake.ws.beats", { count: beats.length })}</h2>
											<span className="rmk-ws-note">{t("studio.remake.ws.beatsNote", { count: beats.length })}</span>
										</div>
									</div>
									<div className="rmk-ws-beats">
										{beats.map((beat) => (
											<article key={beat.index} className="rmk-ws-beat" data-frameless={!beat.frameUrl}>
												{beat.frameUrl ? (
													<img className="rmk-ws-beat-frame" src={beat.frameUrl} alt="" loading="lazy" decoding="async" />
												) : null}
												<div className="rmk-ws-beat-head">
													<span className="rmk-ws-beat-index">{String(beat.index).padStart(2, "0")}</span>
													<span>{beat.timeRange}</span>
													<span className="rmk-ws-beat-stage">{t(`studio.remake.ws.stage.${beat.stage}`)}</span>
												</div>
												<p className="rmk-ws-beat-summary" title={beat.summary}>
													{beat.summary}
												</p>
											</article>
										))}
									</div>
								</section>
							) : null}

							<section className="rmk-ws-block" data-testid="remake-ws-runs">
								<div className="rmk-ws-block-head">
									<div className="rmk-ws-heading">
										<h2 className="rmk-ws-section-title">{t("studio.remake.ws.runsTitle", { count: runs.length })}</h2>
										<span className="rmk-ws-note">{t("studio.remake.ws.runsHint")}</span>
									</div>
								</div>
								<div className="rmk-ws-runs">
									{runs.map((run) => {
										const selected = run.runId === activeRunId;
										const status = runStatus(run);
										const opening = loadingRunId === run.runId;
										const meta = [
											run.plan?.genreTag,
											t("studio.remake.ws.shotCount", { count: run.plan?.shots.length ?? draft.shots.length }),
											formatRelative(run.createdAt || record.updatedAt),
										]
											.filter(Boolean)
											.join(" · ");
										return (
											<Button
												key={run.runId}
												type="button"
												variant="plain"
												className="rmk-ws-run"
												data-selected={selected}
												data-loading={opening}
												aria-pressed={selected}
												disabled={loadingRunId !== null}
												data-testid={`remake-ws-run-${run.runId}`}
												onClick={() => chooseRun(run)}
											>
												<span className="rmk-ws-run-head">
													<span className="rmk-ws-run-title">{run.adaptedTitle || record.name}</span>
													<span className="rmk-ws-run-stage" data-stage={status}>
														{opening ? <span className="rmk-spin" aria-hidden="true" /> : null}
														{status === "ready"
															? t("studio.remake.ws.status.ready")
															: t("studio.remake.ws.status.draft")}
													</span>
												</span>
												<span className="rmk-ws-run-meta">{meta}</span>
											</Button>
										);
									})}
								</div>
							</section>

							<section className="rmk-ws-block" data-testid="remake-ws-direction">
								<div className="rmk-ws-block-head">
									<div className="rmk-ws-heading">
										<h2 className="rmk-ws-section-title">{t("studio.remake.ws.directionTitle")}</h2>
										<span className="rmk-ws-note">{t("studio.remake.ws.directionNote")}</span>
									</div>
									<div className="rmk-ws-refresh">
										<input
											className="rmk-ws-input rmk-ws-refresh-input"
											type="text"
											value={preferenceHint}
											placeholder={t("studio.remake.ws.preferencePlaceholder")}
											aria-label={t("studio.remake.ws.preferencePlaceholder")}
											disabled={drafting}
											onChange={(event) => setPreferenceHint(event.target.value)}
											onKeyDown={(event) => {
												if (event.key === "Enter" && !event.nativeEvent.isComposing) regenerateSuggestions();
											}}
										/>
										<Button
											type="button"
											variant="ghost"
											size="md"
											icon={<RiRefreshLine size={13} />}
											disabled={drafting}
											onClick={regenerateSuggestions}
											data-testid="remake-ws-regenerate"
										>
											{t("studio.remake.ws.regenerate")}
										</Button>
									</div>
								</div>

								<div className="rmk-ws-sugs">
									{suggestions.map((suggestion) => {
										const isSelected = !useCustomOnly && activeSuggestion?.id === suggestion.id;
										return (
											<Button
												key={suggestion.id}
												type="button"
												variant="plain"
												className="rmk-ws-sug"
												data-selected={isSelected}
												aria-pressed={isSelected}
												disabled={drafting}
												onClick={() => {
													setUseCustomOnly(false);
													setSelectedSuggestionId(suggestion.id);
												}}
											>
												<span className="rmk-ws-sug-kicker">{suggestion.kicker}</span>
												<h3 className="rmk-ws-sug-title">{suggestion.title}</h3>
												<p className="rmk-ws-sug-hook">{suggestion.hookPitch}</p>
												<ul className="rmk-ws-sug-shifts">
													{suggestion.shifts.map((shift, idx) => (
														<li key={idx}>{shift}</li>
													))}
												</ul>
												<span className="rmk-ws-sug-style">
													{t("studio.remake.ws.sugStyle", { style: suggestion.visualStyle })}
												</span>
												{isSelected ? (
													<span className="rmk-ws-sug-check" aria-hidden="true">
														<RiCheckLine size={12} />
													</span>
												) : null}
											</Button>
										);
									})}
								</div>

								<div className="rmk-ws-own" data-selected={useCustomOnly}>
									<Button
										type="button"
										variant="plain"
										className="rmk-ws-own-toggle"
										aria-pressed={useCustomOnly}
										disabled={drafting}
										onClick={() => setUseCustomOnly((prev) => !prev)}
										data-testid="remake-ws-custom-toggle"
									>
										<span className="rmk-ws-own-radio" aria-hidden="true">
											<RiCheckLine size={12} />
										</span>
										<span className="rmk-ws-own-text">
											<span className="rmk-ws-own-title">{t("studio.remake.ws.customTitle")}</span>
											<span className="rmk-ws-note">
												{useCustomOnly ? t("studio.remake.ws.customNoteOn") : t("studio.remake.ws.customNoteOff")}
											</span>
										</span>
									</Button>
									<div className="rmk-ws-direction">
										<textarea
											className="rmk-ws-textarea"
											value={customDirection}
											disabled={drafting}
											aria-label={useCustomOnly ? t("studio.remake.ws.customAria") : t("studio.remake.ws.extraAria")}
											placeholder={useCustomOnly ? t("studio.remake.ws.customPlaceholder") : t("studio.remake.ws.extraPlaceholder")}
											onChange={(event) => setCustomDirection(event.target.value)}
											data-testid="remake-ws-direction-input"
										/>
										{useCustomOnly ? (
											<div className="rmk-chips">
												{(["xianxia", "urban", "mystery", "revenge"] as const).map((tagKey) => (
													<Button
														key={tagKey}
														type="button"
														variant="plain"
														className="rmk-chip"
														disabled={drafting}
														onClick={() =>
															setCustomDirection((prev) =>
																prev.trim()
																	? t("studio.remake.ws.tagAppend", { text: prev.trim(), tag: t(`studio.remake.ws.dirTag.${tagKey}`) })
																	: t("studio.remake.ws.tagStart", { tag: t(`studio.remake.ws.dirTag.${tagKey}`) }),
															)
														}
													>
														{t(`studio.remake.ws.dirTag.${tagKey}`)}
													</Button>
												))}
											</div>
										) : null}
									</div>
								</div>

								<div className="rmk-ws-model-row">
									<span className="rmk-ws-option-label">{t("studio.remake.ws.adaptModel")}</span>
									{models.length > 0 ? (
										<SelectDropdown
											size="sm"
											value={scriptModelId}
											options={models.map((model) => ({
												value: model.modelKey,
												label: model.name || model.id,
											}))}
											onValueChange={setScriptModelId}
											disabled={drafting}
											ariaLabel={t("studio.remake.ws.adaptModel")}
											testId="remake-ws-model-select"
										/>
									) : (
										<span className="rmk-ws-note">{t("studio.remake.ws.modelUnavailable")}</span>
									)}
								</div>
							</section>

							{draftError ? (
								<p className="rmk-ws-alert-note" data-tone="danger" role="alert" data-testid="remake-ws-draft-error">
									{draftError}
								</p>
							) : null}
						</div>
					</div>

<footer className="rmk-ws-dock rmk-ws-dock-options">
													<div className="rmk-ws-options">
														<div className="rmk-ws-option">
															<span className="rmk-ws-option-label">{t("studio.remake.ws.styleLabel")}</span>
															<SegmentTabs
																value={styleMode}
																options={[
																	{ value: "live", label: t("studio.remake.ws.style.live") },
																	{
																		value: "suggested",
																		label: useCustomOnly
																			? t("studio.remake.ws.style.described")
																			: (activeSuggestion?.visualStyle ?? t("studio.remake.ws.style.suggested")),
																	},
																]}
																onChange={setStyleMode}
																ariaLabel={t("studio.remake.ws.styleLabel")}
																testIdPrefix="remake-ws-style"
																disabled={drafting}
															/>
														</div>
														<div className="rmk-ws-option">
															<span className="rmk-ws-option-label">
																{t("studio.remake.ws.shotCountLabel", { max: MAX_REMAKE_EPISODE_SEC })}
															</span>
															<SegmentTabs
																value={String(shotCount)}
																options={SHOT_COUNT_OPTIONS.map((option) => ({
																	value: String(option),
																	label:
																		option === "auto"
																			? t("studio.remake.ws.shotCountAuto")
																			: t("studio.remake.ws.shotCountOption", { count: option }),
																}))}
																onChange={(next) => setShotCount(next === "auto" ? "auto" : (Number(next) as ShotCountOption))}
																ariaLabel={t("studio.remake.ws.shotCountLabel", { max: MAX_REMAKE_EPISODE_SEC })}
																testIdPrefix="remake-ws-shotcount"
																disabled={drafting}
															/>
														</div>
														<div className="rmk-ws-option">
															<span className="rmk-ws-option-label">{t("studio.remake.ws.ratioLabel")}</span>
															<SegmentTabs
																value={aspectRatio}
																options={[
																	{ value: "9:16", label: t("studio.remake.ws.ratioPortrait") },
																	{ value: "16:9", label: t("studio.remake.ws.ratioLandscape") },
																]}
																onChange={setAspectRatio}
																ariaLabel={t("studio.remake.ws.ratioLabel")}
																testIdPrefix="remake-ws-ratio"
																disabled={drafting}
															/>
														</div>
													</div>
																				<div className="rmk-ws-dock-actions">
								{draft ? (
									<Button
										type="button"
										variant="ghost"
										size="lg"
										onClick={() => goToStep(hasWorkflow ? 3 : 2)}
										iconAfter={<RiArrowRightLine size={14} aria-hidden />}
										data-testid="remake-ws-continue"
									>
										{hasWorkflow ? t("studio.remake.ws.backToRun") : t("studio.remake.ws.continueCast")}
									</Button>
								) : null}
								<Button
									type="button"
									variant="primary"
									size="md"
									loading={drafting}
									disabled={drafting || (useCustomOnly && !customDirection.trim())}
									onClick={() => void handleDraftScript()}
									data-testid="remake-ws-draft-btn"
								>
									{drafting
										? t("studio.remake.ws.generating", { sec: elapsed })
										: runs.length > 0
											? t("studio.remake.ws.draftAgain")
											: useCustomOnly
												? t("studio.remake.ws.draftCustom")
												: t("studio.remake.ws.draft")}
								</Button>
							</div>
						</footer>
					</>
				) : null}

				{step === 2 ? (
					<>
						<div className="rmk-ws-stage">
						{hasWorkflow ? (
							<div className="rmk-ws-alert" data-testid="remake-ws-started-hint">
								<span>{t("studio.remake.ws.startedHint")}</span>
								<Button
									type="button"
									variant="secondary"
									size="sm"
									icon={<RiFileCopyLine size={12} />}
									disabled={applying}
									onClick={onAdaptAgain}
									data-testid="remake-ws-duplicate-run"
								>
									{t("studio.remake.ws.duplicateRun")}
								</Button>
							</div>
						) : null}

						<section className="rmk-ws-block" data-testid="remake-ws-cast">
							<div className="rmk-ws-lead">
								<span className="rmk-ws-kicker">
									{t("studio.remake.ws.kickerDraft", {
										genre: draft.genreTag || kindLabel,
										ratio: draft.aspectRatio,
										shots: draft.shots.length,
										sec: totalSec,
									})}
								</span>
								<input
									className="rmk-ws-title-input"
									value={draft.adaptedTitle}
									aria-label={t("studio.remake.ws.editTitle")}
									onChange={(event) => updateDraft((current) => ({ ...current, adaptedTitle: event.target.value }))}
								/>
								<textarea
									className="rmk-ws-textarea"
									value={draft.logline}
									rows={2}
									aria-label={t("studio.remake.ws.editLogline")}
									onChange={(event) => updateDraft((current) => ({ ...current, logline: event.target.value }))}
								/>
							</div>
						</section>

						<section className="rmk-ws-block">
							<div className="rmk-ws-block-head">
								<div className="rmk-ws-heading">
									<h2 className="rmk-ws-section-title">{t("studio.remake.ws.charactersTitle")}</h2>
									<span className="rmk-ws-note">
										{t("studio.remake.ws.castLocked", { locked: lockedCastCount, total: draft.characters.length })}
									</span>
								</div>
								<div className="rmk-ws-row">
									<Button
										type="button"
										variant="ghost"
										size="md"
										icon={<RiAddLine size={14} />}
										disabled={castBusyAny}
										onClick={addCharacter}
										data-testid="remake-ws-add-character"
									>
										{t("studio.remake.ws.addCharacter")}
									</Button>
									{imageModels.length > 0 ? (
										<SelectDropdown
											size="sm"
											value={imageModelValue}
											options={modelOptions(imageModels)}
											onValueChange={(value) => updateModelChoice("imageModel", value)}
											ariaLabel={t("studio.remake.ws.castModel")}
											testId="remake-ws-cast-model"
										/>
									) : null}
									<Button
										type="button"
										variant="secondary"
										size="md"
										icon={<RiSparklingLine size={13} />}
										loading={portraitProgress !== null}
										disabled={castBusyAny || lockedCastCount === draft.characters.length}
										onClick={() => void generateAllPortraits()}
										data-testid="remake-ws-cast-all"
									>
										{portraitProgress
											? t("studio.remake.ws.castProgress", {
													done: portraitProgress.done,
													total: portraitProgress.total,
												})
											: t("studio.remake.ws.castAll")}
									</Button>
								</div>
							</div>
							<input
								ref={castFileRef}
								type="file"
								hidden
								accept="image/png,image/jpeg,image/webp"
								data-testid="remake-ws-cast-file"
								onChange={(event) => {
									const file = event.target.files?.[0];
									const targetId = castUploadTargetRef.current;
									event.currentTarget.value = "";
									if (file && targetId) void uploadPortrait(targetId, file);
								}}
							/>
							<div className="rmk-ws-cast-grid">
								{draft.characters.map((character) => {
									const busy = castBusy[character.id];
									const locked = Boolean(character.photoUrl);
									const error = castErrors[character.id];
									const selectedImageLabel = imageModelValue
										? (imageModels.find(
												(model) => `${model.providerId}::${model.modelId}` === imageModelValue,
											)?.displayName ?? imageModelValue)
										: undefined;
									const retryModelNotice =
										error?.modelKey && selectedImageLabel && imageModelValue !== error.modelKey
											? t("studio.remake.ws.castRetryModel", { model: selectedImageLabel })
											: null;
									const canGen = Boolean(workflow && nodeIdForChar(character.id));
									return (
										<article key={character.id} className="rmk-ws-cast-card" data-locked={locked}>
											<div className="rmk-ws-cast-frame">
												{character.photoUrl ? (
													<img className="rmk-ws-cast-photo" src={character.photoUrl} alt={t("studio.remake.ws.castAlt", { name: character.name })} />
												) : (
													<div className="rmk-ws-cast-empty">
														<span className="rmk-ws-cast-photo">{character.name.trim().slice(0, 1)}</span>
														<span className="rmk-ws-note">{t("studio.remake.ws.castPending")}</span>
													</div>
												)}
												<span className="rmk-ws-cast-role">{character.role || t("studio.remake.ws.noRole")}</span>
												{locked ? (
													<span className="rmk-ws-cast-lock">
														<RiCheckLine size={11} />
														{t("studio.remake.ws.castLockedBadge")}
													</span>
												) : null}
												{busy ? (
													<span className="rmk-ws-cast-veil" role="status">
														<span className="rmk-spin" aria-hidden="true" />
														{busy === "gen" ? t("studio.remake.ws.castGenerating") : t("studio.remake.ws.castUploading")}
													</span>
												) : null}
												{draft.characters.length > 1 ? (
													<IconButton
														type="button"
														variant="secondary"
														size="sm"
														className="rmk-ws-cast-remove"
														icon={<RiDeleteBinLine size={13} />}
														aria-label={t("studio.remake.ws.removeCharacter", { name: character.name })}
														title={t("studio.remake.ws.removeCharacter", { name: character.name })}
														disabled={castBusyAny}
														onClick={() => removeCharacter(character.id)}
													/>
												) : null}
											</div>
											<div className="rmk-ws-cast-body">
												<input
													className="rmk-ws-input"
													value={character.name}
													aria-label={t("remake.character.name")}
													readOnly={castBusyAny}
													onChange={(event) => updateCharacter(character.id, { name: event.target.value })}
												/>
												<input
													className="rmk-ws-input"
													value={character.role ?? ""}
													placeholder={t("remake.character.role")}
													aria-label={t("remake.character.role")}
													readOnly={castBusyAny}
													onChange={(event) => updateCharacter(character.id, { role: event.target.value })}
												/>
												<input
													className="rmk-ws-input"
													value={character.description ?? ""}
													placeholder={t("remake.character.description")}
													aria-label={t("remake.character.description")}
													readOnly={castBusyAny}
													onChange={(event) => updateCharacter(character.id, { description: event.target.value })}
												/>
												<textarea
													className="rmk-ws-textarea"
													rows={3}
													value={character.visualPrompt}
													placeholder={t("studio.remake.ws.castPromptPlaceholder")}
													aria-label={t("studio.remake.ws.castPromptAria", { name: character.name })}
													readOnly={castBusyAny}
													onChange={(event) => updateCharacter(character.id, { visualPrompt: event.target.value })}
												/>
											</div>
											{error ? (
												<div
													className="rmk-ws-cast-error"
													role="alert"
													data-testid={`remake-ws-cast-error-${character.id}`}
												>
													<strong>
														{t("studio.remake.ws.castErrorTitle", { name: character.name })}
														{error.model ? ` · ${error.model}` : ""}
													</strong>
													<span>{error.message}</span>
													{locked ? <span>{t("studio.remake.ws.castKeptLast")}</span> : null}
													{error.remaining ? (
														<span data-testid={`remake-ws-cast-remaining-${character.id}`}>
															{t("studio.remake.ws.castRemaining", { count: error.remaining })}
														</span>
													) : null}
													{retryModelNotice ? <span>{retryModelNotice}</span> : null}
												</div>
											) : null}
											<div className="rmk-ws-cast-actions">
												<Button
													type="button"
													variant={locked ? "secondary" : "primary"}
													size="sm"
													icon={error || locked ? <RiRefreshLine size={12} /> : <RiSparklingLine size={12} />}
													loading={busy === "gen"}
													disabled={castBusyAny || !canGen}
													onClick={() => void generatePortrait(character)}
													data-testid={`remake-ws-cast-gen-${character.id}`}
												>
													{error
														? t("studio.remake.ws.castRetry")
														: locked
															? t("studio.remake.ws.castRegen")
															: t("studio.remake.ws.castGen")}
												</Button>
												{error && imageModels.length > 0 ? (
													<SelectDropdown
														size="sm"
														value={imageModelValue}
														options={modelOptions(imageModels)}
														onValueChange={(value) => updateModelChoice("imageModel", value)}
														ariaLabel={t("studio.remake.ws.castChangeModel", { name: character.name })}
														testId={`remake-ws-cast-change-${character.id}`}
													/>
												) : null}
												<Button
													type="button"
													variant="ghost"
													size="sm"
													icon={<RiImageLine size={12} />}
													aria-expanded={libraryFor === character.id}
													disabled={castBusyAny}
													onClick={() => setLibraryFor(character.id)}
													data-testid={`remake-ws-cast-library-${character.id}`}
												>
													{t("studio.remake.ws.libraryOpen")}
												</Button>
												<Button
													type="button"
													variant="ghost"
													size="sm"
													icon={<RiUploadLine size={12} />}
													loading={busy === "up"}
													disabled={castBusyAny}
													onClick={() => {
														castUploadTargetRef.current = character.id;
														castFileRef.current?.click();
													}}
													data-testid={`remake-ws-cast-upload-${character.id}`}
												>
													{t("studio.remake.ws.castUpload")}
												</Button>
											</div>
											{!canGen ? (
												<span className="rmk-ws-note">{t("studio.remake.ws.castNeedsWorkflowHint")}</span>
											) : null}
										</article>
									);
								})}
							</div>
						</section>

						<section className="rmk-ws-block">
							<div className="rmk-ws-block-head">
								<div className="rmk-ws-heading">
									<h2 className="rmk-ws-section-title">{t("studio.remake.ws.curveTitle")}</h2>
									<span className="rmk-ws-note">{t("studio.remake.ws.curveNote")}</span>
								</div>
							</div>
							<RemakeTensionCurve shots={draft.shots} activeShotIdx={activeShotIdx} onSelectShot={focusShot} />
						</section>

						<section className="rmk-ws-block">
							<div className="rmk-ws-block-head">
								<div className="rmk-ws-heading">
									<h2 className="rmk-ws-section-title">{t("studio.remake.ws.script")}</h2>
									<span className="rmk-ws-note">
										{t("studio.remake.ws.scriptNote", { count: draft.shots.length })}
									</span>
								</div>
								<Button type="button" variant="secondary" size="sm" icon={<RiAddLine size={14} />} onClick={addShot}>
									{t("studio.remake.ws.addShot")}
								</Button>
							</div>
							<div className="rmk-ws-shot-grid">
								{draft.shots.map((shot, index) => {
									const sceneName = draft.scenes.find((scene) => scene.id === shot.sceneId)?.name || "—";
									const stage = stageKeyFor(index, draft.shots.length);
									const active = activeShotIdx === index;
									const note = timingNoteFor(shot);
									const dialogueError = dialogueErrors[index];
									return (
										<article
											key={`${shot.index ?? index}-${index}`}
											ref={(el) => {
												if (el) shotRefs.current.set(index, el);
												else shotRefs.current.delete(index);
											}}
											className="rmk-ws-shot"
											data-active={active}
											onClick={() => setActiveShotIdx(index)}
											onFocusCapture={() => setActiveShotIdx(index)}
											data-testid={`remake-ws-shot-${index}`}
										>
											<header className="rmk-ws-shot-head">
												<span className="rmk-ws-beat-index">S{String(index + 1).padStart(2, "0")}</span>
												<span className="rmk-ws-shot-meta">
													{sceneName} · {shot.durationSec}s
												</span>
												<span className="rmk-ws-beat-stage">{t(`studio.remake.ws.stage.${stage}`)}</span>
												{draft.shots.length > 2 ? (
													<IconButton
														type="button"
														variant="ghost"
														size="sm"
														icon={<RiDeleteBinLine size={12} />}
														aria-label={t("studio.remake.ws.removeShot", { index: index + 1 })}
														title={t("studio.remake.ws.removeShot", { index: index + 1 })}
														onClick={(event) => {
															event.stopPropagation();
															removeShot(index);
														}}
													/>
												) : null}
											</header>
											<input
												className="rmk-ws-input rmk-ws-shot-title-input"
												value={shot.title}
												aria-label={t("studio.remake.ws.shotTitleAria", { index: index + 1 })}
												onChange={(event) => updateShot(index, (current) => ({ ...current, title: event.target.value }))}
											/>
											<textarea
												className="rmk-ws-textarea rmk-ws-shot-dialogue"
												value={dialogueValue(index, shot)}
												rows={Math.max(2, dialogueValue(index, shot).split("\n").length)}
												placeholder={t("studio.remake.ws.dialoguePlaceholder")}
												aria-label={t("studio.remake.ws.shotDialogueAria", { index: index + 1 })}
												onChange={(event) => onDialogueChange(index, shot, event.target.value)}
												data-testid={`remake-ws-shot-dialogue-${index}`}
											/>
											{dialogueError ? (
												<span className="rmk-ws-shot-note" data-tone="danger" role="alert">
													{dialogueError}
												</span>
											) : note ? (
												<span className="rmk-ws-shot-note" data-testid="remake-ws-timing-note">
													{note}
												</span>
											) : null}
											<footer className="rmk-ws-shot-foot">
												{shot.characterIds.map((cid) => {
													const actor = draft.characters.find((character) => character.id === cid);
													if (!actor) return null;
													return (
														<span key={cid} className="rmk-ws-shot-actor">
															{actor.photoUrl ? (
																<img className="rmk-ws-mini-avatar" src={actor.photoUrl} alt="" />
															) : (
																<span className="rmk-ws-mini-avatar">{actor.name.trim().slice(0, 1)}</span>
															)}
															{actor.name}
														</span>
													);
												})}
												<span className="rmk-ws-shot-camera" title={shot.camera}>
													{shot.camera}
												</span>
											</footer>
											<button
												type="button"
												className="rmk-ws-shot-more"
												data-testid={`remake-ws-shot-settings-${index}`}
												onClick={() => setShotSettingsIndex(index)}
											>
												<RiSettingsLine size={12} aria-hidden />
												{t("studio.remake.ws.moreShotSettings")}
											</button>
										</article>
									);
								})}
							</div>
						</section>

						{shotSourceValue === "text-to-video" ? (
							<p className="rmk-ws-note" data-testid="remake-ws-shooting-notice">
								{t("studio.remake.ws.directVideoNotice")}
							</p>
						) : null}
						{overEpisodeLimit ? (
							<p className="rmk-ws-alert-note" data-tone="danger" role="alert" data-testid="remake-ws-limit-warning">
								{t("studio.remake.ws.limitWarning", { total: totalSec, max: MAX_REMAKE_EPISODE_SEC })}
							</p>
						) : null}

						</div>
<footer className="rmk-ws-dock rmk-ws-dock-options">
													<div className="rmk-ws-options-panel">
														<Button
															type="button"
															variant="secondary"
															size="sm"
															icon={<RiSettingsLine size={12} />}
															aria-haspopup="dialog"
															aria-expanded={settingsOpen}
															onClick={() => setSettingsOpen(true)}
															data-testid="remake-ws-settings-toggle"
														>
															{t("studio.remake.ws.settingsTitle")}
														</Button>
														<span className="rmk-ws-options-summary">
															{shotSourceValue === "text-to-video"
																? t("studio.remake.ws.shotSourceText")
																: t("studio.remake.ws.shotSourceImage")}
														</span>
													</div>
																				<div className="rmk-ws-dock-actions">

								<Button
									type="button"
									variant="secondary"
									size="lg"
									icon={<RiClapperboardLine size={14} />}
									onClick={onOpenWorkbench}
									data-testid="remake-ws-edit"
								>
									{t("studio.remake.ws.openWorkbench")}
								</Button>
								{hasWorkflow ? (
									<Button
										type="button"
										variant="ghost"
										size="lg"
										iconAfter={<RiArrowRightLine size={14} />}
										onClick={() => goToStep(3)}
										data-testid="remake-ws-back-to-stage"
									>
										{t("studio.remake.ws.backToStage")}
									</Button>
								) : null}
								<Button
									type="button"
									variant="primary"
									size="lg"
									loading={applying}
									disabled={applying || overEpisodeLimit}
									iconAfter={applying ? undefined : <RiArrowRightLine size={14} />}
									onClick={onApply}
									data-testid="remake-ws-apply"
								>
									{applying
										? t("studio.remake.ws.syncing")
										: hasWorkflow
											? t("studio.remake.ws.reopenShoot")
											: t("studio.remake.ws.confirmShoot")}
								</Button>
							</div>
						</footer>
					</>
				) : null}

				{step === 3 ? (
					<>
						<div className="rmk-ws-stage">
						<section className="rmk-ws-block" data-testid="remake-ws-production">
							<div className="rmk-ws-lead">
								<span className="rmk-ws-kicker">{t("studio.remake.ws.status.ready")}</span>
								<h1 className="rmk-ws-lead-title">{draft.adaptedTitle}</h1>
								<p className="rmk-ws-lead-text">
									{workflow
										? t("studio.remake.ws.workflowSummary", {
												nodes: workflow.nodeCount,
												date: formatDate(workflow.appliedAt),
											})
										: t("studio.remake.ws.productionEmpty")}
								</p>
							</div>
						</section>
						{workflow ? (
							<RemakeProductionStage
								key={runKey}
								runtime={runtime}
								cwd={cwd}
								appliedNodeIds={workflow.nodeIds ?? []}
								nodeMap={workflow.nodeMap ?? null}
								plan={draft}
								onApply={onApply}
								onPrepare={onPrepare}
								onOpenCanvas={onOpenCanvas}
								onOpenStoryboard={onOpenStoryboard}
								onUpdatePlan={(plan) => updateDraft(() => plan)}
							/>
						) : null}
						</div>
						<footer className="rmk-ws-dock">
							<div className="rmk-ws-dock-actions">
								<Button
									type="button"
									variant="secondary"
									size="lg"
									icon={<RiClapperboardLine size={14} />}
									onClick={onOpenWorkbench}
									data-testid="remake-ws-production-edit"
								>
									{t("studio.remake.ws.openWorkbench")}
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="lg"
									icon={<RiRefreshLine size={14} />}
									onClick={() => goToStep(1)}
									data-testid="remake-ws-adapt-again"
								>
									{t("studio.remake.ws.adaptAgain")}
								</Button>
								{workflow ? (
									<Button
										type="button"
										variant="primary"
										size="lg"
										icon={<RiFilmLine size={16} />}
										onClick={onOpenCanvas}
										data-testid="remake-ws-open-canvas"
									>
										{t("studio.remake.ws.openCanvas")}
									</Button>
								) : (
									<Button
										type="button"
										variant="primary"
										size="lg"
										loading={applying}
										disabled={applying}
										onClick={onApply}
										data-testid="remake-ws-apply"
									>
										{t("studio.remake.ws.confirmShoot")}
									</Button>
								)}
							</div>
						</footer>
					</>
				) : null}
			</div>
			{shotSettingsShot ? (
				<RemakeModal
					title={t("studio.remake.ws.moreShotSettings")}
					subtitle={`S${String((shotSettingsIndex ?? 0) + 1).padStart(2, "0")} · ${
						shotSettingsShot.title || `${t("remake.defaultShotTitle")} ${(shotSettingsIndex ?? 0) + 1}`
					} · ${shotSettingsShot.durationSec}s`}
					testId="remake-shot-settings-modal"
					onClose={() => setShotSettingsIndex(null)}
					footer={
						<Button
							type="button"
							variant="primary"
							size="sm"
							onClick={() => setShotSettingsIndex(null)}
							data-testid="remake-shot-settings-close"
						>
							{t("remake.modal.close")}
						</Button>
					}
				>
					<div className="rmk-shot-editor-modal">
						<ShotEditor
							shot={shotSettingsShot}
							index={shotSettingsIndex ?? 0}
							plan={draft}
							canRemove={draft.shots.length > 2}
							onChange={(updater) => {
								if (shotSettingsIndex === null) return;
								const targetIndex = shotSettingsIndex;
								updateShot(targetIndex, updater);
								setDialogueDrafts((prev) => {
									const next = { ...prev };
									delete next[targetIndex];
									return next;
								});
							}}
							onRemove={() => {
								if (shotSettingsIndex === null) return;
								removeShot(shotSettingsIndex);
								setShotSettingsIndex(null);
							}}
						/>
					</div>
				</RemakeModal>
			) : null}
			{settingsOpen && step === 2 ? (
				<RemakeModal
					title={t("studio.remake.ws.settingsTitle")}
					testId="remake-ws-settings-modal"
					size="sm"
					onClose={() => setSettingsOpen(false)}
					footer={
						<Button
							type="button"
							variant="primary"
							size="sm"
							onClick={() => setSettingsOpen(false)}
							data-testid="remake-ws-settings-done"
						>
							{t("remake.modal.close")}
						</Button>
					}
				>
					<div className="rmk-ws-options">
						<div className="rmk-ws-option">
							<span className="rmk-ws-option-label">{t("studio.remake.ws.shotSource")}</span>
							<SelectDropdown
								size="sm"
								value={shotSourceValue}
								options={[
									{ value: "image-to-video", label: t("studio.remake.ws.shotSourceImage") },
									{ value: "text-to-video", label: t("studio.remake.ws.shotSourceText") },
								]}
								onValueChange={updateShotSource}
								ariaLabel={t("studio.remake.ws.shotSource")}
								testId="remake-ws-shot-source"
							/>
						</div>
						<div className="rmk-ws-option">
							<span className="rmk-ws-option-label">{t("studio.remake.ws.videoModel")}</span>
							{videoModels.length > 0 ? (
								<SelectDropdown
									size="sm"
									value={videoModelValue}
									options={modelOptions(videoModels)}
									onValueChange={(value) => updateModelChoice("videoModel", value)}
									ariaLabel={t("studio.remake.ws.videoModel")}
									testId="remake-ws-video-model"
								/>
							) : (
								<span className="rmk-ws-note">{t("studio.remake.ws.modelUnavailable")}</span>
							)}
						</div>
					</div>
				</RemakeModal>
			) : null}
			{libraryCharacter && libraryFor ? (
				<RemakeModal
					title={t("studio.remake.ws.libraryOpen")}
					subtitle={libraryCharacter.name}
					testId="remake-ws-library-modal"
					size="md"
					onClose={() => setLibraryFor(null)}
					footer={
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setLibraryFor(null)}
							data-testid="remake-ws-library-close"
						>
							{t("remake.modal.close")}
						</Button>
					}
				>
					<div className="rmk-ws-lib" data-testid={`remake-ws-library-${libraryCharacter.id}`}>
						{libraryStatus === "loading" ? (
							<p className="rmk-ws-note">{t("studio.remake.ws.libraryLoading")}</p>
						) : null}
						{libraryStatus === "error" ? (
							<p className="rmk-ws-note" data-tone="danger" role="alert">
								{t("studio.remake.ws.libraryError")}
							</p>
						) : null}
						{libraryStatus === "ready" && library.length === 0 ? (
							<p className="rmk-ws-note">{t("studio.remake.ws.libraryEmpty")}</p>
						) : null}
						{library.length > 0 ? (
							<div className="rmk-ws-lib-grid">
								{library.map((item) => {
									const selected = libraryCharacter.libraryItemId === item.id;
									return (
										<button
											key={item.id}
											type="button"
											className="rmk-ws-lib-tile"
											data-selected={selected}
											aria-pressed={selected}
											disabled={castBusyAny}
											title={item.name}
											onClick={() => bindLibraryItem(libraryCharacter.id, item)}
											data-testid={`remake-ws-lib-tile-${item.id}`}
										>
											<img src={item.imageUrl} alt={item.name} />
											<span>{item.name}</span>
										</button>
									);
								})}
							</div>
						) : null}
					</div>
				</RemakeModal>
			) : null}
		</div>
	);
}

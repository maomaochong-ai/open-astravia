import { Button, Switch } from "@astravia-org/ui";
import { MotionSelect, SettingRow, SettingSection, SettingsPageShellView } from "@astravia-org/theme-ui/settings";
import { useNavigate } from "@tanstack/react-router";
import type { SpeechInputStatus } from "@preload/api";
import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	computeDownloadSpeed,
	type DownloadSpeedSample,
	FARSIGHT_MODELS,
	type FarsightMirrorMode,
	formatDownloadSpeed,
	formatModelSizeMb,
	isModelPlatformSupported,
	isVisionModelName,
	modelDownloadDir,
	readFarsightMirrorMode,
	reconcileFarsightDownloads,
	resolveMirror,
	resolveModelFiles,
	writeFarsightMirrorMode,
} from "../farsight/model-library";
import { SETTINGS_SECTION } from "../registry";
import { FarsightGuideRow, FarsightGuideStage } from "./FarsightGuide";
import { useSettingsPageHeader } from "./useSettingsPageHeader";

type Mode = "drive" | "guide" | "dry-run";
type SttEngine = "stream" | "local" | "duplex" | "browser";
type ControlTarget = "own-window" | "frontmost";

interface FarsightPrefs {
	visionModel: string;
	customVisionUrl: string;
	mode: Mode;
	sttEngine: SttEngine;
	ttsOn: boolean;
	screenControl: boolean;
	controlTarget: ControlTarget;
	duplex: boolean;
	collapsed: boolean;
	hidden: boolean;
}

const PREF_KEYS = {
	visionModel: "astravia.farsight.vision-model",
	customVisionUrl: "astravia.farsight.custom-vision-url",
	mode: "astravia.farsight.mode",
	sttEngine: "astravia.farsight.stt-engine",
	ttsOn: "astravia.farsight.tts",
	screenControl: "astravia.farsight.screen-control",
	controlTarget: "astravia.farsight.control-target",
	duplex: "astravia.farsight.duplex",
	collapsed: "astravia.farsight.collapsed",
	hidden: "astravia.farsight.hidden",
} as const;
const PREFS_EVENT = "astravia:farsight-prefs-changed";

function readPrefs(): FarsightPrefs {
	const get = (key: string): string | null => {
		try {
			return window.localStorage.getItem(key);
		} catch {
			return null;
		}
	};
	const bool = (key: string, fallback: boolean): boolean => (get(key) === null ? fallback : get(key) !== "0");
	const mode = get(PREF_KEYS.mode);
	const stt = get(PREF_KEYS.sttEngine);
	const target = get(PREF_KEYS.controlTarget);
	return {
		visionModel: get(PREF_KEYS.visionModel) || "host-agent",
		customVisionUrl:
			get(PREF_KEYS.customVisionUrl)?.trim() || "http://127.0.0.1:11434/v1/chat/completions",
		mode: mode === "guide" || mode === "dry-run" ? mode : "drive",
		sttEngine: stt === "local" || stt === "duplex" || stt === "browser" ? stt : "stream",
		ttsOn: bool(PREF_KEYS.ttsOn, true),
		screenControl: bool(PREF_KEYS.screenControl, true),
		controlTarget: target === "frontmost" ? "frontmost" : "own-window",
		duplex: bool(PREF_KEYS.duplex, false),
		collapsed: bool(PREF_KEYS.collapsed, true),
		hidden: bool(PREF_KEYS.hidden, false),
	};
}

function writePrefs(patch: Partial<FarsightPrefs>): void {
	const put = (key: string, value: string): void => {
		try {
			window.localStorage.setItem(key, value);
		} catch {
			// ignore
		}
	};
	if (patch.visionModel !== undefined) put(PREF_KEYS.visionModel, patch.visionModel);
	if (patch.customVisionUrl !== undefined) put(PREF_KEYS.customVisionUrl, patch.customVisionUrl);
	if (patch.mode !== undefined) put(PREF_KEYS.mode, patch.mode);
	if (patch.sttEngine !== undefined) put(PREF_KEYS.sttEngine, patch.sttEngine);
	if (patch.ttsOn !== undefined) put(PREF_KEYS.ttsOn, patch.ttsOn ? "1" : "0");
	if (patch.screenControl !== undefined) put(PREF_KEYS.screenControl, patch.screenControl ? "1" : "0");
	if (patch.controlTarget !== undefined) put(PREF_KEYS.controlTarget, patch.controlTarget);
	if (patch.duplex !== undefined) put(PREF_KEYS.duplex, patch.duplex ? "1" : "0");
	if (patch.collapsed !== undefined) put(PREF_KEYS.collapsed, patch.collapsed ? "1" : "0");
	if (patch.hidden !== undefined) put(PREF_KEYS.hidden, patch.hidden ? "1" : "0");
	const next = readPrefs();
	try {
		window.dispatchEvent(new CustomEvent(PREFS_EVENT, { detail: next }));
	} catch {
		// ignore
	}
}

interface PermissionState {
	microphone: "granted" | "denied" | "unknown";
	accessibility: "granted" | "denied" | "unknown";
	screenRecording: "granted" | "denied" | "unknown";
}

const MODELS = FARSIGHT_MODELS;

interface FarsightRuntimeServiceStatus {
	phase: string;
	installed: boolean;
	message?: string;
}

interface FarsightServiceRuntimeHandle {
	eouService?: {
		ensure(): Promise<void>;
		stop?(): Promise<void>;
		status?(): Promise<FarsightRuntimeServiceStatus>;
	};
	qwenService?: {
		ensure(modelDir: string): Promise<void>;
		stop?(): Promise<void>;
		status?(): Promise<FarsightRuntimeServiceStatus>;
	};
}

function runtimeServiceFor(
	runtime: FarsightServiceRuntimeHandle | undefined,
	modelId: string,
): { stop?(): Promise<void>; status?(): Promise<FarsightRuntimeServiceStatus> } | undefined {
	if (modelId.startsWith("qwen2.5-vl-")) return runtime?.qwenService;
	if (modelId === "livekit-eou") return runtime?.eouService;
	return undefined;
}

function readFarsightServiceRuntime(): FarsightServiceRuntimeHandle | undefined {
	try {
		return (globalThis as unknown as Record<string, FarsightServiceRuntimeHandle | undefined>)[
			"__astraviaFarsightRuntime_v1"
		];
	} catch {
		return undefined;
	}
}

const MODEL_STATE_KEY = "astravia.farsight.model-downloads";
const MODEL_ITEM_KEY = "astravia.farsight.model-download-items";

function readDownloadIds(): Record<string, string[]> {
	try {
		const raw = window.localStorage.getItem(MODEL_ITEM_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as Record<string, string | string[]>;
		const result: Record<string, string[]> = {};
		for (const [key, value] of Object.entries(parsed)) {
			result[key] = Array.isArray(value) ? value : [value];
		}
		return result;
	} catch {
		return {};
	}
}

function writeDownloadIds(ids: Record<string, string[]>): void {
	try {
		window.localStorage.setItem(MODEL_ITEM_KEY, JSON.stringify(ids));
	} catch {
		// ignore
	}
}

function sameRecord<T>(left: Record<string, T>, right: Record<string, T>): boolean {
	const leftKeys = Object.keys(left);
	const rightKeys = Object.keys(right);
	if (leftKeys.length !== rightKeys.length) return false;
	return leftKeys.every((key) => JSON.stringify(left[key]) === JSON.stringify(right[key]));
}

function readModelStates(): Record<string, string> {
	try {
		const raw = window.localStorage.getItem(MODEL_STATE_KEY);
		return raw ? (JSON.parse(raw) as Record<string, string>) : {};
	} catch {
		return {};
	}
}

function writeModelStates(states: Record<string, string>): void {
	try {
		window.localStorage.setItem(MODEL_STATE_KEY, JSON.stringify(states));
	} catch {
		// ignore
	}
}

export function FarsightSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	const navigate = useNavigate();
	// 模型角色、档位与下载状态是动态拼接的键，运行时在 settings 命名空间内查找。
	const tx = t as unknown as (key: string) => string;
	const [guideOpen, setGuideOpen] = useState(false);
	useSettingsPageHeader({
		title: t("tabFarsight"),
		description: t("farsight.description"),
		action: (
			<Button size="sm" variant="secondary" aria-label={t("farsight.guide.title")} onClick={() => setGuideOpen(true)}>
				<span className="icon-[solar--question-circle-linear] h-3.5 w-3.5" aria-hidden="true" />
				{t("farsight.guide.open")}
			</Button>
		),
	});
	const [prefs, setPrefs] = useState<FarsightPrefs>(readPrefs);
	const [permissions, setPermissions] = useState<PermissionState>({
		microphone: "unknown",
		accessibility: "unknown",
		screenRecording: "unknown",
	});
	const [speechStatus, setSpeechStatus] = useState<SpeechInputStatus | null>(null);
	const [modelStates, setModelStates] = useState<Record<string, string>>(readModelStates);
	const [downloadIds, setDownloadIds] = useState<Record<string, string[]>>(readDownloadIds);
	const [progress, setProgress] = useState<Record<string, { received: number; total: number }>>({});
	const [speeds, setSpeeds] = useState<Record<string, number>>({});
	const speedSamplesRef = useRef<Record<string, DownloadSpeedSample>>({});
	const [health, setHealth] = useState<Record<string, boolean>>({});
	const [serviceStatus, setServiceStatus] = useState<Record<string, FarsightRuntimeServiceStatus>>({});
	const [serviceBusy, setServiceBusy] = useState<string | null>(null);
	const [ollamaModels, setOllamaModels] = useState<string[]>([]);
	const [downloadsLoaded, setDownloadsLoaded] = useState(false);
	const [ollamaProbed, setOllamaProbed] = useState(false);
	const [serviceError, setServiceError] = useState<{ modelId: string; message: string } | null>(null);
	const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});
	const [mirrorMode, setMirrorMode] = useState<FarsightMirrorMode>(readFarsightMirrorMode);
	const [busyModel, setBusyModel] = useState<string | null>(null);
	const reconcileInFlightRef = useRef(false);

	const refreshPermissions = useCallback(async () => {
		try {
			const snapshot = await window.astravia.permissions.checkAll();
			setPermissions({
				microphone: snapshot.microphone ?? "unknown",
				accessibility: snapshot.accessibility,
				screenRecording: snapshot.screenRecording,
			});
		} catch {
			setPermissions({ microphone: "unknown", accessibility: "unknown", screenRecording: "unknown" });
		}
		try {
			const speech = window.astravia.speechInput;
			if (speech) setSpeechStatus(await speech.getStatus());
		} catch {
			// 语音输入在当前平台未编入时保持未知。
		}
	}, []);

	useEffect(() => {
		let cancelled = false;
		let inFlight = false;
		const probeHealth = async (): Promise<void> => {
			if (inFlight) return;
			inFlight = true;
			try {
				await Promise.all(
					MODELS.filter((model) => Boolean(model.healthUrl)).map(async (model) => {
						if (!isModelPlatformSupported(model)) return;
						let ok = false;
						const runtime = readFarsightServiceRuntime();
						const service = runtimeServiceFor(runtime, model.id);
						if (service?.status) {
							try {
								const status = await service.status();
								ok = status.phase === "ready";
								if (!cancelled) {
									setServiceStatus((prev) => {
										const current = prev[model.id];
										if (
											current?.phase === status.phase &&
											current.installed === status.installed &&
											current.message === status.message
										) {
											return prev;
										}
										return { ...prev, [model.id]: status };
									});
									setHealth((prev) => (prev[model.id] === ok ? prev : { ...prev, [model.id]: ok }));
								}
								return;
							} catch {
								// 旧宿主未提供状态查询时回退到 HTTP 健康检查。
							}
						}
						try {
							const controller = new AbortController();
							const timer = window.setTimeout(() => controller.abort(), 800);
							try {
								const response = await fetch(model.healthUrl ?? "", { signal: controller.signal });
								ok = response.ok;
							} finally {
								window.clearTimeout(timer);
							}
						} catch {
							ok = false;
						}
						if (!cancelled) {
							setHealth((prev) => (prev[model.id] === ok ? prev : { ...prev, [model.id]: ok }));
						}
					}),
				);
			} finally {
				inFlight = false;
			}
		};
		void probeHealth();
		const healthTimer = window.setInterval(() => void probeHealth(), 5000);
		const onFocus = (): void => void probeHealth();
		window.addEventListener("focus", onFocus);
		return () => {
			cancelled = true;
			window.clearInterval(healthTimer);
			window.removeEventListener("focus", onFocus);
		};
	}, []);

	useEffect(() => {
		let cancelled = false;
		const probe = async (): Promise<void> => {
			try {
				const controller = new AbortController();
				const timer = window.setTimeout(() => controller.abort(), 1200);
				try {
					const response = await fetch("http://127.0.0.1:11434/api/tags", {
						method: "GET",
						signal: controller.signal,
					});
					if (!response.ok) return;
					const payload = (await response.json()) as { models?: Array<{ name?: string; model?: string }> };
					const names: string[] = [];
					for (const entry of payload.models ?? []) {
						const name = typeof entry.name === "string" ? entry.name : entry.model ?? "";
						if (!name || !isVisionModelName(name) || names.includes(name)) continue;
						names.push(name);
					}
					if (!cancelled) setOllamaModels(names.sort());
				} finally {
					window.clearTimeout(timer);
				}
			} catch {
				// Ollama 未运行时不展示额外选项。
			} finally {
				if (!cancelled) setOllamaProbed(true);
			}
		};
		void probe();
		const timer = window.setInterval(() => void probe(), 15_000);
		const onFocus = (): void => void probe();
		window.addEventListener("focus", onFocus);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
		};
	}, []);

	useEffect(() => {
		let inFlight = false;
		const refresh = (): void => {
			if (inFlight) return;
			inFlight = true;
			void refreshPermissions().finally(() => {
				inFlight = false;
			});
		};
		refresh();
		const onFocus = (): void => refresh();
		const onVisibility = (): void => {
			if (document.visibilityState === "visible") refresh();
		};
		window.addEventListener("focus", onFocus);
		document.addEventListener("visibilitychange", onVisibility);
		const permissionTimer = window.setInterval(() => {
			if (document.visibilityState === "visible") refresh();
		}, 1500);
		const onPrefs = (event: Event): void => {
			const detail = (event as CustomEvent<FarsightPrefs>).detail;
			setPrefs(detail ?? readPrefs());
		};
		window.addEventListener(PREFS_EVENT, onPrefs);
		return () => {
			window.clearInterval(permissionTimer);
			window.removeEventListener("focus", onFocus);
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener(PREFS_EVENT, onPrefs);
		};
	}, [refreshPermissions]);

	const update = (patch: Partial<FarsightPrefs>): void => {
		writePrefs(patch);
		setPrefs(readPrefs());
	};

	const setModelState = (modelId: string, status: string): void => {
		setModelStates((prev) => {
			if (prev[modelId] === status) return prev;
			const next = { ...prev, [modelId]: status };
			writeModelStates(next);
			return next;
		});
	};

	const downloadsFor = (modelId: string): string[] => downloadIds[modelId] ?? [];

	const forEachDownload = async (modelId: string, action: (id: string) => Promise<void>): Promise<void> => {
		for (const id of downloadsFor(modelId)) {
			try {
				await action(id);
			} catch {
				// 单个下载记录操作失败不影响其余文件；下一拍对账会修正状态。
			}
		}
	};

	const reconcileFromHost = useCallback(async () => {
		if (reconcileInFlightRef.current) return;
		reconcileInFlightRef.current = true;
		try {
			const items = await window.astravia.downloads.list();
			const reconciled = reconcileFarsightDownloads(MODELS, readModelStates(), readDownloadIds(), items);
			setModelStates((prev) => {
				if (sameRecord(prev, reconciled.states)) return prev;
				writeModelStates(reconciled.states);
				return reconciled.states;
			});
			setDownloadIds((prev) => {
				if (sameRecord(prev, reconciled.ids)) return prev;
				writeDownloadIds(reconciled.ids);
				return reconciled.ids;
			});
			setProgress((prev) => (sameRecord(prev, reconciled.progress) ? prev : reconciled.progress));
			setDownloadsLoaded(true);
			const now = Date.now();
			const nextSpeeds: Record<string, number> = {};
			for (const [modelId, modelProgress] of Object.entries(reconciled.progress)) {
				const bps = computeDownloadSpeed(speedSamplesRef.current[modelId], modelProgress.received, now);
				if (bps > 0) nextSpeeds[modelId] = bps;
				speedSamplesRef.current[modelId] = { at: now, bytes: modelProgress.received };
			}
			setSpeeds((prev) => (sameRecord(prev, nextSpeeds) ? prev : nextSpeeds));
		} catch {
			// 下载管理器暂时不可用时忽略，下一拍再试。
		} finally {
			reconcileInFlightRef.current = false;
		}
	}, []);

	// 始终以宿主下载管理器的真实条目对账，清理被删除的记录并恢复丢失的 ID。
	useEffect(() => {
		void reconcileFromHost();
		const timer = window.setInterval(() => void reconcileFromHost(), 1500);
		const onFocus = (): void => void reconcileFromHost();
		window.addEventListener("focus", onFocus);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
		};
	}, [reconcileFromHost]);

	const downloadModel = async (model: (typeof MODELS)[number]): Promise<void> => {
		if (model.bundled || busyModel) return;
		if (!isModelPlatformSupported(model)) return;
		setBusyModel(model.id);
		setDownloadErrors((prev) => {
			const next = { ...prev };
			delete next[model.id];
			return next;
		});
		try {
			// 清理旧记录但保留 .part 断点文件，下一次 start 会从断点继续。
			await forEachDownload(model.id, (id) => window.astravia.downloads.remove(id, false));
			const resolveSources = window.astravia.downloads.resolveModelSources;
			let files: readonly { url: string; filename: string; path: string; size: number }[];
			if (typeof resolveSources === "function") {
				const resolved = await resolveSources({
					hfRepo: model.hfRepo,
					...(model.hfRevision ? { hfRevision: model.hfRevision } : {}),
					...(model.hfFile ? { hfFile: model.hfFile } : {}),
					mirrorMode,
				});
				files = resolved.files;
			} else {
				const mirror = await resolveMirror(mirrorMode);
				files = await resolveModelFiles(model, mirror);
			}
			const baseDir = await window.astravia.downloads.getDefaultDir();
			const saveDir = modelDownloadDir(baseDir, model.id);
			const ids: string[] = [];
			try {
				for (const file of files) {
					const item = await window.astravia.downloads.start({
						url: file.url,
						filename: file.filename,
						relativePath: file.path,
						overwrite: true,
						saveDir,
						...(file.size > 0 ? { size: file.size } : {}),
					});
					ids.push(item.id);
				}
			} catch (error) {
				for (const id of ids) await window.astravia.downloads.cancel(id).catch(() => undefined);
				throw error;
			}
			setDownloadIds((prev) => {
				const next = { ...prev, [model.id]: ids };
				writeDownloadIds(next);
				return next;
			});
			setModelState(model.id, "downloading");
			void reconcileFromHost();
		} catch (error) {
			setModelState(model.id, "failed");
			setDownloadErrors((prev) => ({
				...prev,
				[model.id]: error instanceof Error ? error.message : String(error),
			}));
		} finally {
			setBusyModel(null);
		}
	};

	const pauseModel = async (modelId: string): Promise<void> => {
		await forEachDownload(modelId, (id) => window.astravia.downloads.pause(id));
		setModelState(modelId, "paused");
		void reconcileFromHost();
	};

	const resumeModel = async (modelId: string): Promise<void> => {
		await forEachDownload(modelId, (id) => window.astravia.downloads.resume(id));
		setModelState(modelId, "downloading");
		void reconcileFromHost();
	};

	const cancelModel = async (modelId: string): Promise<void> => {
		await forEachDownload(modelId, (id) => window.astravia.downloads.cancel(id));
		setModelState(modelId, "canceled");
		void reconcileFromHost();
	};

	const revealModel = (modelId: string): void => {
		const first = downloadsFor(modelId)[0];
		if (first) void window.astravia.downloads.showInFolder(first);
	};

	const removeModel = async (modelId: string): Promise<void> => {
		await forEachDownload(modelId, (id) => window.astravia.downloads.remove(id, true));
		setModelState(modelId, "idle");
		setDownloadIds((prev) => {
			const next = { ...prev };
			delete next[modelId];
			writeDownloadIds(next);
			return next;
		});
	};

	const waitForServiceSettled = async (
		modelId: string,
		service: { status?(): Promise<FarsightRuntimeServiceStatus> } | undefined,
	): Promise<void> => {
		if (!service?.status) return;
		for (let attempt = 0; attempt < 40; attempt += 1) {
			const status = await service.status().catch(() => null);
			if (status) {
				setServiceStatus((prev) => ({ ...prev, [modelId]: status }));
				if (status.phase === "ready") {
					setHealth((prev) => ({ ...prev, [modelId]: true }));
					return;
				}
				if (status.phase === "failed") {
					setHealth((prev) => ({ ...prev, [modelId]: false }));
					throw new Error(status.message || t("farsight.models.startFailedGeneric"));
				}
			}
			await new Promise((resolve) => window.setTimeout(resolve, 400));
		}
		await reconcileFromHost();
	};

	const startService = async (modelId: string): Promise<void> => {
		const runtime = readFarsightServiceRuntime();
		if (!runtime) {
			setServiceError({ modelId, message: t("farsight.models.serviceUnavailable") });
			return;
		}
		const service = runtimeServiceFor(runtime, modelId);
		setServiceBusy(modelId);
		setServiceError(null);
		try {
			if (modelId.startsWith("qwen2.5-vl-")) {
				const baseDir = await window.astravia.downloads.getDefaultDir();
				await runtime.qwenService?.ensure(modelDownloadDir(baseDir, modelId));
			} else {
				await runtime.eouService?.ensure();
			}
			await waitForServiceSettled(modelId, service);
			await reconcileFromHost();
		} catch (error) {
			setServiceError({ modelId, message: error instanceof Error ? error.message : String(error) });
		} finally {
			setServiceBusy(null);
		}
	};

	const stopService = async (modelId: string): Promise<void> => {
		const runtime = readFarsightServiceRuntime();
		const service = runtimeServiceFor(runtime, modelId);
		if (!service?.stop) return;
		setServiceBusy(modelId);
		setServiceError(null);
		try {
			await service.stop();
			const status = await service.status?.().catch(() => null);
			if (status) setServiceStatus((prev) => ({ ...prev, [modelId]: status }));
			setHealth((prev) => ({ ...prev, [modelId]: false }));
			await reconcileFromHost();
		} catch {
			// 停止失败保留原健康状态。
		} finally {
			setServiceBusy(null);
		}
	};

	const permLabel = (status: PermissionState["accessibility"], kind: "microphone" | "crossApp"): string =>
		status === "granted"
			? t("farsight.permission.granted")
			: status === "unknown" && kind === "crossApp"
				? t("farsight.permission.notRequired")
				: t("farsight.permission.required");

	const qwenModel =
		MODELS.find((model) => model.id.startsWith("qwen2.5-vl-") && isModelPlatformSupported(model)) ??
		MODELS.find((model) => model.id === "qwen2.5-vl-7b");
	const qwenModelId = qwenModel?.id ?? "qwen2.5-vl-7b";
	const qwenRunning = health[qwenModelId] === true;
	const qwenDownloaded = modelStates[qwenModelId] === "downloaded";
	const qwenAvailable = qwenDownloaded || qwenRunning;
	const visionOptions = [
		{ value: "host-agent", label: t("farsight.brain.host"), group: t("farsight.brain.groupHost") },
		{ value: "local-custom:qwen2.5vl:7b", label: t("farsight.brain.customLocal"), group: t("farsight.brain.groupLocal") },
		...(qwenAvailable
			? [
					{
						value: `builtin-local:${qwenModelId}`,
						label: qwenRunning
							? `${t("farsight.brain.builtin")} · ${t("farsight.models.running")}`
							: t("farsight.brain.builtin"),
						group: t("farsight.brain.groupLocal"),
					},
				]
			: []),
		...ollamaModels.map((name) => ({
			value: `local-ollama:${name}`,
			label: name,
			group: t("farsight.brain.groupOllama"),
		})),
	];
	const visionOptionValues = visionOptions.map((option) => option.value).join("|");
	const visionValue = visionOptions.some((option) => option.value === prefs.visionModel)
		? prefs.visionModel
		: "host-agent";
	useEffect(() => {
		if (!downloadsLoaded || !ollamaProbed) return;
		if (visionOptions.some((option) => option.value === prefs.visionModel)) return;
		writePrefs({ visionModel: "host-agent" });
		setPrefs(readPrefs());
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [downloadsLoaded, ollamaProbed, prefs.visionModel, visionOptionValues]);

	const localSttAvailable =
		modelStates["sensevoice"] === "downloaded" ||
		modelStates["whisper-base"] === "downloaded" ||
		health["sensevoice"] === true ||
		health["whisper-base"] === true;
	const amphionAvailable = modelStates["amphion-live"] === "downloaded" || health["amphion-live"] === true;
	const idleSuffix = ` · ${t("farsight.models.state.idle")}`;
	const browserSttSupported =
		typeof window !== "undefined" &&
		Boolean(
			(window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
				.SpeechRecognition ??
				(window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
					.webkitSpeechRecognition,
		);
	const sttOptions = [
		{ value: "stream", label: t("farsight.prefs.sttStream") },
		{
			value: "local",
			label: `${t("farsight.prefs.sttLocal")}${localSttAvailable ? "" : idleSuffix}`,
			...(localSttAvailable ? {} : { disabled: true }),
		},
		{
			value: "duplex",
			label: `${t("farsight.prefs.sttDuplex")}${amphionAvailable ? "" : idleSuffix}`,
			...(amphionAvailable ? {} : { disabled: true }),
		},
		{
			value: "browser",
			label: browserSttSupported
				? t("farsight.prefs.sttBrowser")
				: `${t("farsight.prefs.sttBrowser")} · ${t("farsight.prefs.sttBrowserUnavailable")}`,
			...(browserSttSupported ? {} : { disabled: true }),
		},
	];

	const permissionTone = (status: PermissionState["accessibility"]): string =>
		status === "granted" ? "text-emerald-400" : "text-amber-400";
	const speechLabel = (): string => {
		if (!speechStatus) return t("farsight.permission.speechUnknown");
		switch (speechStatus.phase) {
			case "ready":
				return t("farsight.permission.speechReady");
			case "loading":
			case "listening":
			case "stopping":
				return t("farsight.permission.speechLoading");
			case "unsupported":
				return t("farsight.permission.speechUnsupported");
			case "unavailable":
				return t("farsight.permission.speechUnavailable");
			default:
				return t("farsight.permission.speechError", { code: speechStatus.errorCode ?? "unknown" });
		}
	};
	const speechTone = (): string => {
		if (!speechStatus) return "text-muted-foreground";
		if (speechStatus.phase === "ready" || speechStatus.phase === "listening") return "text-emerald-400";
		if (speechStatus.phase === "loading" || speechStatus.phase === "stopping") return "text-amber-400";
		return "text-amber-400";
	};
	const isMacPlatform =
		typeof navigator !== "undefined" &&
		/mac/i.test(`${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`);
	const supportsFrontmostTarget =
		typeof navigator === "undefined" || /mac|win/i.test(`${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`);
	const modelStateTone = (state: string): string => {
		if (state === "downloaded") return "text-emerald-400";
		if (state === "failed") return "text-destructive";
		return "text-muted-foreground";
	};

	return (
		<SettingsPageShellView>
			<SettingSection
				section={SETTINGS_SECTION["farsight-permissions"]}
				title={t(SETTINGS_SECTION["farsight-permissions"].titleKey)}
			>
				<SettingRow title={t("farsight.permission.mic")} description={t("farsight.permission.micHint")}>
					<div className="flex items-center gap-2">
					<span className={`text-[12px] ${permissionTone(permissions.microphone)}`}>
						{permLabel(permissions.microphone, "microphone")}
					</span>
						{permissions.microphone !== "granted" && (
							<Button
								type="button"
								variant="field"
								size="sm"
								onClick={() => void window.astravia.permissions.openPane("microphone")}
							>
								{t("farsight.permission.openMicrophone")}
							</Button>
						)}
					</div>
				</SettingRow>
				<SettingRow
					title={t("farsight.permission.speech")}
					description={t("farsight.permission.speechHint")}
					border={isMacPlatform}
				>
					<span className={`text-[12px] ${speechTone()}`}>{speechLabel()}</span>
				</SettingRow>
				{isMacPlatform && (
					<>
					<SettingRow
						title={t("farsight.permission.accessibility")}
						description={t("farsight.permission.accessibilityHint")}
					>
						<div className="flex items-center gap-2">
							<span className={`text-[12px] ${permissionTone(permissions.accessibility)}`}>
								{permLabel(permissions.accessibility, "crossApp")}
							</span>
							{permissions.accessibility !== "granted" && (
								<Button
									type="button"
									variant="field"
									size="sm"
									onClick={() => void window.astravia.permissions.openPane("accessibility")}
								>
									{t("farsight.permission.open")}
								</Button>
							)}
						</div>
					</SettingRow>
					<SettingRow
						title={t("farsight.permission.screen")}
						description={t("farsight.permission.screenHint")}
					>
						<div className="flex items-center gap-2">
							<span className={`text-[12px] ${permissionTone(permissions.screenRecording)}`}>
								{permLabel(permissions.screenRecording, "crossApp")}
							</span>
							{permissions.screenRecording !== "granted" && (
								<Button
									type="button"
									variant="field"
									size="sm"
									onClick={() => void window.astravia.permissions.openPane("screen-recording")}
								>
									{t("farsight.permission.open")}
								</Button>
							)}
						</div>
					</SettingRow>
					<SettingRow
						title={t("farsight.permission.crossApp")}
						description={t("farsight.permission.crossAppHint")}
						border={false}
					>
						<Button
							type="button"
							variant="field"
							size="sm"
							onClick={() =>
								void navigate({ to: "/settings/$tab", params: { tab: "permissions" }, search: {} })
							}
						>
							{t("farsight.permission.openPermissions")}
						</Button>
					</SettingRow>
					</>
				)}
			</SettingSection>

			<SettingSection
				section={SETTINGS_SECTION["farsight-brain"]}
				title={t(SETTINGS_SECTION["farsight-brain"].titleKey)}
			>
				<SettingRow
					title={t("farsight.brain.model")}
					description={t("farsight.brain.modelHint")}
					border={visionValue.startsWith("local-custom")}
				>
					<MotionSelect
						value={visionValue}
						onValueChange={(visionModel) => update({ visionModel })}
						options={visionOptions}
						triggerClassName="w-[196px] max-w-full"
						aria-label={t("farsight.brain.model")}
					/>
				</SettingRow>
				{visionValue.startsWith("local-custom") ? (
					<SettingRow
						title={t("farsight.brain.customVisionUrl")}
						description={t("farsight.brain.customVisionUrlHint")}
						border={false}
					>
						<input
							type="url"
							value={prefs.customVisionUrl}
							onChange={(event) => update({ customVisionUrl: event.currentTarget.value })}
							placeholder="http://127.0.0.1:11434/v1/chat/completions"
							aria-label={t("farsight.brain.customVisionUrl")}
							className="h-8 w-[260px] max-w-full rounded-md border border-border bg-background px-2.5 text-[12px] text-foreground outline-none focus:border-primary/60"
						/>
					</SettingRow>
				) : null}
			</SettingSection>

			<SettingSection
				section={SETTINGS_SECTION["farsight-prefs"]}
				title={t(SETTINGS_SECTION["farsight-prefs"].titleKey)}
			>
				<SettingRow title={t("farsight.prefs.mode")}>
					<MotionSelect
						value={prefs.mode}
						onValueChange={(next) => update({ mode: next as Mode })}
						options={[
							{ value: "drive", label: t("farsight.prefs.modeDrive") },
							{ value: "guide", label: t("farsight.prefs.modeGuide") },
							{ value: "dry-run", label: t("farsight.prefs.modeDryRun") },
						]}
						triggerClassName="min-w-[150px]"
						aria-label={t("farsight.prefs.mode")}
					/>
				</SettingRow>
				<SettingRow title={t("farsight.prefs.stt")} description={t("farsight.prefs.sttHint")}>
					<MotionSelect
						value={prefs.sttEngine}
						onValueChange={(next) =>
							update({ sttEngine: next as SttEngine, duplex: next === "duplex" })
						}
						options={sttOptions}
						triggerClassName="min-w-[150px]"
						aria-label={t("farsight.prefs.stt")}
					/>
				</SettingRow>
				<SettingRow title={t("farsight.prefs.screenControl")}>
					<Switch
						checked={prefs.screenControl}
						onCheckedChange={(screenControl) => update({ screenControl })}
						aria-label={t("farsight.prefs.screenControl")}
					/>
				</SettingRow>
				<SettingRow
					title={t("farsight.prefs.controlTarget")}
					description={t("farsight.prefs.controlTargetHint")}
				>
					<MotionSelect
						value={prefs.controlTarget}
						disabled={!prefs.screenControl}
						onValueChange={(next) => update({ controlTarget: next as ControlTarget })}
						options={[
							{ value: "own-window", label: t("farsight.prefs.controlTargetOwn") },
							{
								value: "frontmost",
								label: supportsFrontmostTarget
									? t("farsight.prefs.controlTargetFrontmost")
									: `${t("farsight.prefs.controlTargetFrontmost")} · ${t("farsight.prefs.controlTargetUnsupported")}`,
								disabled: !supportsFrontmostTarget,
							},
						]}
						triggerClassName="min-w-[150px]"
						aria-label={t("farsight.prefs.controlTarget")}
					/>
				</SettingRow>				<SettingRow title={t("farsight.prefs.duplex")}>
					<Switch
						checked={prefs.duplex}
						onCheckedChange={(duplex) => update({ duplex })}
						aria-label={t("farsight.prefs.duplex")}
					/>
				</SettingRow>
				<SettingRow title={t("farsight.prefs.tts")}>
					<Switch
						checked={prefs.ttsOn}
						onCheckedChange={(ttsOn) => {
							update({ ttsOn });
							if (ttsOn) {
								const speak = window.astravia?.speechInput?.speak;
								if (typeof speak === "function") {
									void speak.call(window.astravia.speechInput, t("farsight.prefs.ttsEnabledSample")).catch(
										() => undefined,
									);
								}
							}
						}}
						aria-label={t("farsight.prefs.tts")}
					/>
				</SettingRow>
				<SettingRow
					title={t("farsight.prefs.capsule")}
					description={t("farsight.prefs.capsuleHint")}
				>
					<MotionSelect
						value={prefs.hidden ? "hidden" : prefs.collapsed ? "orb" : "expanded"}
						onValueChange={(shape) =>
							update({ hidden: shape === "hidden", collapsed: shape !== "expanded" })
						}
						options={[
							{ value: "expanded", label: t("farsight.prefs.capsuleExpanded") },
							{ value: "orb", label: t("farsight.prefs.capsuleOrb") },
							{ value: "hidden", label: t("farsight.prefs.capsuleHidden") },
						]}
						triggerClassName="min-w-[150px]"
						aria-label={t("farsight.prefs.capsule")}
					/>
				</SettingRow>
				<FarsightGuideRow />
			</SettingSection>

			<SettingSection
				section={SETTINGS_SECTION["farsight-models"]}
				title={t(SETTINGS_SECTION["farsight-models"].titleKey)}
			>
				<SettingRow title={t("farsight.models.mirror")} description={t("farsight.models.mirrorHint")} border={false}>
					<MotionSelect
						value={mirrorMode}
						onValueChange={(next) => {
							const mode: FarsightMirrorMode = next === "cn" || next === "direct" ? next : "auto";
							setMirrorMode(mode);
							writeFarsightMirrorMode(mode);
						}}
						options={[
							{ value: "auto", label: t("farsight.models.mirrorAuto") },
							{ value: "cn", label: t("farsight.models.mirrorCn") },
							{ value: "direct", label: t("farsight.models.mirrorDirect") },
						]}
						triggerClassName="min-w-[150px]"
						aria-label={t("farsight.models.mirror")}
					/>
				</SettingRow>
				{[
					{ key: "voice", ids: ["streaming-asr", "sensevoice", "amphion-live", "whisper-base"] },
					{ key: "turn", ids: ["livekit-eou"] },
					{ key: "vision", ids: ["qwen2.5-vl-7b", "qwen2.5-vl-3b", "dexter-0.8b"] },
				].map((group) => (
					<div key={group.key} className="mx-4 mb-3 flex flex-col overflow-hidden rounded-xl border border-border/50 bg-card/30">
						<div className="px-4 pt-3 pb-2">
							<div className="text-[12px] font-medium text-foreground">{tx(`farsight.models.group.${group.key}`)}</div>
							<div className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
								{tx(`farsight.models.group.${group.key}Hint`)}
							</div>
						</div>
						{group.ids.map((modelId, index) => {
							const model = MODELS.find((entry) => entry.id === modelId);
							if (!model) return null;
							const supported = isModelPlatformSupported(model);
							const storedState = modelStates[model.id] ?? (model.bundled ? "bundled" : "idle");
							const state = !supported && !model.bundled ? "unsupported" : storedState;
							const downloadable = !model.bundled && supported;
							const downloadError = downloadErrors[model.id];
							const modelProgress = progress[model.id];
							const busy = busyModel === model.id;
							const sizeText = formatModelSizeMb(model.expectedMb ?? 0);
							const canStartService =
								supported &&
								storedState === "downloaded" &&
								(model.id === "livekit-eou" || model.id.startsWith("qwen2.5-vl-"));
							const servicePhase = serviceStatus[model.id]?.phase;
							const serviceStarting = servicePhase === "starting" || servicePhase === "installing";
							const startBusy = serviceBusy === model.id && !health[model.id] && !serviceStarting;
							const stopBusy = serviceBusy === model.id && (health[model.id] || servicePhase === "stopping");
							const badgeTone = health[model.id] || storedState === "downloaded"
								? "bg-emerald-500/15 text-emerald-400"
								: storedState === "failed" || servicePhase === "failed"
									? "bg-destructive/15 text-destructive"
									: storedState === "downloading" || storedState === "paused" || serviceStarting || serviceBusy === model.id
										? "bg-amber-500/15 text-amber-400"
										: "bg-foreground/8 text-muted-foreground";
							const titleBadge = (
								<span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium whitespace-nowrap ${badgeTone}`}>
									{health[model.id]
										? t("farsight.models.running")
										: serviceStarting || startBusy
											? tx("farsight.models.starting")
											: stopBusy
												? tx("farsight.models.stopping")
												: servicePhase === "failed"
													? tx("farsight.models.state.failed")
													: tx(`farsight.models.state.${state}`)}
								</span>
							);
							const progressText =
								downloadable &&
								(state === "downloading" || state === "paused") &&
								modelProgress &&
								modelProgress.total > 0
									? `${Math.round(modelProgress.received / 1048576)} / ${Math.round(modelProgress.total / 1048576)} MB${speeds[model.id] ? ` · ${formatDownloadSpeed(speeds[model.id])}` : ""}`
									: "";
							const requirementText = !supported && model.requirementKey ? tx(model.requirementKey) : "";
							const noteText = model.noteKey ? tx(model.noteKey) : "";
							return (
								<SettingRow
									key={model.id}
									title={model.name}
									titleBadge={titleBadge}
									descriptionMultiline
									description={`${tx(model.roleKey)}${sizeText ? ` · ${sizeText}` : ""}${progressText ? ` · ${progressText}` : ""}${requirementText ? ` · ${requirementText}` : ""}${noteText ? ` · ${noteText}` : ""}`}
									border={index < group.ids.length - 1}
								>
									<div className="flex w-[184px] flex-col items-end gap-1">
										<div className="flex min-h-7 w-full flex-wrap items-center justify-end gap-1.5">
										{downloadable &&
											state !== "downloaded" &&
											state !== "downloading" &&
											state !== "paused" &&
											state !== "failed" && (
												<Button
													type="button"
													variant="primary"
													size="sm"
													disabled={busy}
													onClick={() => void downloadModel(model)}
												>
													{t("farsight.models.download")}
												</Button>
											)}
										{downloadable && state === "downloading" && (
											<>
												<Button
													type="button"
													variant="field"
													size="sm"
													disabled={busy}
													onClick={() => void pauseModel(model.id)}
												>
													{t("farsight.models.pause")}
												</Button>
												<Button
													type="button"
													variant="ghost"
													size="sm"
													disabled={busy}
													onClick={() => void cancelModel(model.id)}
												>
													{t("farsight.models.cancel")}
												</Button>
											</>
										)}
										{downloadable && state === "paused" && (
											<Button
												type="button"
												variant="primary"
												size="sm"
												disabled={busy}
												onClick={() => void resumeModel(model.id)}
											>
												{t("farsight.models.resume")}
											</Button>
										)}
										{downloadable && state === "failed" && (
											<>
												<Button
													type="button"
													variant="primary"
													size="sm"
													disabled={busy || downloadsFor(model.id).length === 0}
													onClick={() => void resumeModel(model.id)}
												>
													{t("farsight.models.retry")}
												</Button>
												<Button
													type="button"
													variant="destructive"
													size="sm"
													disabled={busy}
													onClick={() => void removeModel(model.id)}
												>
													{t("farsight.models.remove")}
												</Button>
											</>
										)}
										{canStartService && (
											<Button
												type="button"
												variant={health[model.id] ? "field" : "primary"}
												size="sm"
												disabled={busy || serviceBusy === model.id || serviceStarting}
												onClick={() =>
													void (health[model.id] ? stopService(model.id) : startService(model.id))
												}
											>
												{serviceStarting || startBusy
													? tx("farsight.models.starting")
													: stopBusy
														? tx("farsight.models.stopping")
														: health[model.id]
															? t("farsight.models.stop")
															: t("farsight.models.start")}
											</Button>
										)}
										{downloadable && state === "downloaded" && (
											<>
												<Button
													type="button"
													variant="field"
													size="sm"
													disabled={busy}
													onClick={() => revealModel(model.id)}
												>
													{t("farsight.models.reveal")}
												</Button>
												<Button
													type="button"
													variant="destructive"
													size="sm"
													disabled={busy}
													onClick={() => void removeModel(model.id)}
												>
													{t("farsight.models.remove")}
												</Button>
											</>
										)}
										</div>
										{downloadError && (
											<span className="w-full rounded-md bg-destructive/10 px-2 py-1 text-left text-[11px] leading-snug break-words text-destructive">
												{downloadError}
											</span>
										)}
										{(serviceError?.modelId === model.id ||
											(serviceStatus[model.id]?.phase === "failed" && serviceStatus[model.id]?.message)) && (
											<span className="w-full rounded-md bg-destructive/10 px-2 py-1 text-left text-[11px] leading-snug break-words text-destructive">
												{serviceError?.modelId === model.id
													? serviceError.message
													: serviceStatus[model.id]?.message}
											</span>
										)}
									</div>
								</SettingRow>
							);
						})}
					</div>
				))}
			</SettingSection>
			{guideOpen ? <FarsightGuideStage onClose={() => setGuideOpen(false)} /> : null}
		</SettingsPageShellView>
	);
}

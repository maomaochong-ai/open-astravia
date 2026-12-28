import { SettingRow, SettingSection } from "@astravia-org/theme-ui/settings";
import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useState } from "react";
import { SETTINGS_SECTION } from "../registry";

type Mode = "drive" | "guide" | "dry-run";
type SttEngine = "stream" | "local" | "duplex";

interface FarsightPrefs {
	visionModel: string;
	mode: Mode;
	sttEngine: SttEngine;
	ttsOn: boolean;
	screenControl: boolean;
	duplex: boolean;
	collapsed: boolean;
	hidden: boolean;
}

const PREF_KEYS = {
	visionModel: "astravia.farsight.vision-model",
	mode: "astravia.farsight.mode",
	sttEngine: "astravia.farsight.stt-engine",
	ttsOn: "astravia.farsight.tts",
	screenControl: "astravia.farsight.screen-control",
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
	return {
		visionModel: get(PREF_KEYS.visionModel) || "builtin-local:qwen2.5-vl-7b",
		mode: mode === "guide" || mode === "dry-run" ? mode : "drive",
		sttEngine: stt === "local" || stt === "duplex" ? stt : "stream",
		ttsOn: bool(PREF_KEYS.ttsOn, true),
		screenControl: bool(PREF_KEYS.screenControl, true),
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
	if (patch.mode !== undefined) put(PREF_KEYS.mode, patch.mode);
	if (patch.sttEngine !== undefined) put(PREF_KEYS.sttEngine, patch.sttEngine);
	if (patch.ttsOn !== undefined) put(PREF_KEYS.ttsOn, patch.ttsOn ? "1" : "0");
	if (patch.screenControl !== undefined) put(PREF_KEYS.screenControl, patch.screenControl ? "1" : "0");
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
	accessibility: "granted" | "denied" | "unknown";
	screenRecording: "granted" | "denied" | "unknown";
}

interface ModelEntry {
	id: string;
	name: string;
	roleKey: string;
	tierKey: string;
	downloadUrl?: string;
	filename?: string;
	healthUrl?: string;
}

const MODELS: ModelEntry[] = [
	{ id: "streaming-asr", name: "Zipformer Streaming ASR", roleKey: "farsight.models.role.streaming", tierKey: "farsight.models.tier.bundled" },
	{ id: "sensevoice", name: "SenseVoiceSmall", roleKey: "farsight.models.role.sensevoice", tierKey: "farsight.models.tier.recommended", healthUrl: "http://127.0.0.1:8081/" },
	{ id: "amphion-live", name: "AmphionLive", roleKey: "farsight.models.role.amphion", tierKey: "farsight.models.tier.flagship", healthUrl: "http://127.0.0.1:8769/healthz" },
	{
		id: "whisper-base",
		name: "Whisper Base",
		roleKey: "farsight.models.role.whisper",
		tierKey: "farsight.models.tier.fallback",
		downloadUrl: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
		filename: "ggml-base.bin",
	},
	{ id: "livekit-eou", name: "LiveKit Turn-Detector", roleKey: "farsight.models.role.eou", tierKey: "farsight.models.tier.pairing", healthUrl: "http://127.0.0.1:8085/" },
	{ id: "qwen2.5-vl-7b", name: "Qwen2.5-VL-7B-Instruct", roleKey: "farsight.models.role.vlm", tierKey: "farsight.models.tier.offline", healthUrl: "http://127.0.0.1:8086/v1/models" },
	{ id: "dexter-0.8b", name: "Dexter-1-0.8B", roleKey: "farsight.models.role.dexter", tierKey: "farsight.models.tier.advanced", healthUrl: "http://127.0.0.1:8084/" },
];

const MODEL_STATE_KEY = "astravia.farsight.model-downloads";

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

function ChoiceRow<T extends string>({
	value,
	options,
	onChange,
}: {
	value: T;
	options: readonly { value: T; label: string }[];
	onChange: (value: T) => void;
}): JSX.Element {
	return (
		<div className="flex items-center gap-1 rounded-full bg-foreground/[0.06] p-0.5">
			{options.map((option) => (
				<button
					key={option.value}
					type="button"
					aria-pressed={value === option.value}
					onClick={() => onChange(option.value)}
					className={`h-7 rounded-full px-3 text-[12px] font-medium transition-colors ${
						value === option.value
							? "bg-foreground/[0.1] text-foreground"
							: "text-foreground/80 hover:bg-foreground/[0.07]"
					}`}
				>
					{option.label}
				</button>
			))}
		</div>
	);
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }): JSX.Element {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			onClick={() => onChange(!checked)}
			className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-primary" : "bg-foreground/20"}`}
		>
			<span
				className={`absolute top-0.5 h-4 w-4 rounded-full bg-background transition-transform ${checked ? "translate-x-4" : "translate-x-0.5"}`}
			/>
		</button>
	);
}

export function FarsightSettings(): JSX.Element {
	const { t } = useTranslation("settings");
	const tx = t as unknown as (key: string) => string;
	const [prefs, setPrefs] = useState<FarsightPrefs>(readPrefs);
	const [permissions, setPermissions] = useState<PermissionState>({
		accessibility: "unknown",
		screenRecording: "unknown",
	});
	const [modelStates, setModelStates] = useState<Record<string, string>>(readModelStates);
	const [health, setHealth] = useState<Record<string, boolean>>({});

	const refreshPermissions = useCallback(async () => {
		try {
			const snapshot = await window.astravia.permissions.checkAll();
			setPermissions({
				accessibility: snapshot.accessibility,
				screenRecording: snapshot.screenRecording,
			});
		} catch {
			setPermissions({ accessibility: "unknown", screenRecording: "unknown" });
		}
	}, []);

	useEffect(() => {
		let cancelled = false;
		for (const model of MODELS) {
			if (!model.healthUrl) continue;
			void (async () => {
				let ok = false;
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
				if (!cancelled) setHealth((prev) => ({ ...prev, [model.id]: ok }));
			})();
		}
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		void refreshPermissions();
		const onFocus = (): void => void refreshPermissions();
		window.addEventListener("focus", onFocus);
		const onPrefs = (event: Event): void => {
			const detail = (event as CustomEvent<FarsightPrefs>).detail;
			setPrefs(detail ?? readPrefs());
		};
		window.addEventListener(PREFS_EVENT, onPrefs);
		return () => {
			window.removeEventListener("focus", onFocus);
			window.removeEventListener(PREFS_EVENT, onPrefs);
		};
	}, [refreshPermissions]);

	const update = (patch: Partial<FarsightPrefs>): void => {
		writePrefs(patch);
		setPrefs(readPrefs());
	};

	const downloadModel = async (model: ModelEntry): Promise<void> => {
		if (!model.downloadUrl) return;
		setModelStates((prev) => {
			const next = { ...prev, [model.id]: "downloading" };
			writeModelStates(next);
			return next;
		});
		try {
			const item = await window.astravia.downloads.start({
				url: model.downloadUrl,
				filename: model.filename,
			});
			const dispose = window.astravia.downloads.onEvent((event) => {
				if (event.item?.id !== item.id) return;
				if (event.type === "removed") {
					dispose();
					return;
				}
				if (event.item.status === "completed" || event.item.status === "failed" || event.item.status === "canceled") {
					const status = event.item.status === "completed" ? "downloaded" : event.item.status;
					setModelStates((prev) => {
						const next = { ...prev, [model.id]: status };
						writeModelStates(next);
						return next;
					});
					if (event.item.status === "completed") dispose();
				}
			});
		} catch {
			setModelStates((prev) => {
				const next = { ...prev, [model.id]: "failed" };
				writeModelStates(next);
				return next;
			});
		}
	};

	const permLabel = (status: PermissionState["accessibility"]): string =>
		status === "granted" ? t("farsight.permission.granted") : t("farsight.permission.required");

	return (
		<div className="mx-auto w-full max-w-3xl px-4 py-2">
			<SettingSection section={SETTINGS_SECTION["farsight-permissions"]}>
				<SettingRow title={t("farsight.permission.mic")} description={t("farsight.permission.micHint")}>
					<span className="text-[12px] text-muted-foreground">{t("farsight.permission.micManaged")}</span>
				</SettingRow>
				<SettingRow title={t("farsight.permission.accessibility")} description={t("farsight.permission.accessibilityHint")}>
					<div className="flex items-center gap-2">
						<span className={`text-[12px] ${permissions.accessibility === "granted" ? "text-emerald-500" : "text-amber-500"}`}>
							{permLabel(permissions.accessibility)}
						</span>
						{permissions.accessibility !== "granted" && (
							<button
								type="button"
								onClick={() => void window.astravia.permissions.openPane("accessibility")}
								className="h-7 rounded-full bg-foreground/[0.07] px-3 text-[12px] font-medium hover:bg-foreground/[0.1]"
							>
								{t("farsight.permission.open")}
							</button>
						)}
					</div>
				</SettingRow>
				<SettingRow title={t("farsight.permission.screen")} description={t("farsight.permission.screenHint")}>
					<div className="flex items-center gap-2">
						<span className={`text-[12px] ${permissions.screenRecording === "granted" ? "text-emerald-500" : "text-amber-500"}`}>
							{permLabel(permissions.screenRecording)}
						</span>
						{permissions.screenRecording !== "granted" && (
							<button
								type="button"
								onClick={() => void window.astravia.permissions.openPane("screen-recording")}
								className="h-7 rounded-full bg-foreground/[0.07] px-3 text-[12px] font-medium hover:bg-foreground/[0.1]"
							>
								{t("farsight.permission.open")}
							</button>
						)}
					</div>
				</SettingRow>
			</SettingSection>

			<SettingSection section={SETTINGS_SECTION["farsight-brain"]}>
				<SettingRow title={t("farsight.brain.model")} description={t("farsight.brain.modelHint")}>
					<ChoiceRow
						value={prefs.visionModel}
						options={[
							{ value: "builtin-local:qwen2.5-vl-7b", label: t("farsight.brain.builtin") },
							{ value: "local-ollama", label: t("farsight.brain.ollama") },
						]}
						onChange={(visionModel) => update({ visionModel })}
					/>
				</SettingRow>
			</SettingSection>

			<SettingSection section={SETTINGS_SECTION["farsight-prefs"]}>
				<SettingRow title={t("farsight.prefs.mode")}>
					<ChoiceRow
						value={prefs.mode}
						options={[
							{ value: "drive", label: t("farsight.prefs.modeDrive") },
							{ value: "guide", label: t("farsight.prefs.modeGuide") },
							{ value: "dry-run", label: t("farsight.prefs.modeDryRun") },
						]}
						onChange={(mode) => update({ mode })}
					/>
				</SettingRow>
				<SettingRow title={t("farsight.prefs.stt")}>
					<ChoiceRow
						value={prefs.sttEngine}
						options={[
							{ value: "stream", label: t("farsight.prefs.sttStream") },
							{ value: "local", label: t("farsight.prefs.sttLocal") },
							{ value: "duplex", label: t("farsight.prefs.sttDuplex") },
						]}
						onChange={(sttEngine) => update({ sttEngine, duplex: sttEngine === "duplex" })}
					/>
				</SettingRow>
				<SettingRow title={t("farsight.prefs.screenControl")}>
					<Switch checked={prefs.screenControl} onChange={(screenControl) => update({ screenControl })} label={t("farsight.prefs.screenControl")} />
				</SettingRow>
				<SettingRow title={t("farsight.prefs.duplex")}>
					<Switch checked={prefs.duplex} onChange={(duplex) => update({ duplex })} label={t("farsight.prefs.duplex")} />
				</SettingRow>
				<SettingRow title={t("farsight.prefs.tts")}>
					<Switch checked={prefs.ttsOn} onChange={(ttsOn) => update({ ttsOn })} label={t("farsight.prefs.tts")} />
				</SettingRow>
				<SettingRow title={t("farsight.prefs.capsule")} description={t("farsight.prefs.capsuleHint")}>
					<ChoiceRow
						value={prefs.hidden ? "hidden" : prefs.collapsed ? "orb" : "expanded"}
						options={[
							{ value: "expanded", label: t("farsight.prefs.capsuleExpanded") },
							{ value: "orb", label: t("farsight.prefs.capsuleOrb") },
							{ value: "hidden", label: t("farsight.prefs.capsuleHidden") },
						]}
						onChange={(shape) => update({ hidden: shape === "hidden", collapsed: shape !== "expanded" })}
					/>
				</SettingRow>
			</SettingSection>

			<SettingSection section={SETTINGS_SECTION["farsight-models"]}>
				{MODELS.map((model) => {
					const state = modelStates[model.id] ?? (model.id === "streaming-asr" ? "bundled" : "idle");
					const downloadable = Boolean(model.downloadUrl);
					return (
						<SettingRow key={model.id} title={model.name} description={tx(model.roleKey)}>
							<div className="flex items-center gap-2">
								<span className="rounded-full bg-foreground/[0.07] px-2 py-0.5 text-[11px] text-muted-foreground">
									{tx(model.tierKey)}
								</span>
								{health[model.id] && (
									<span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-500">{tx("farsight.models.running")}</span>
								)}
								<span className="text-[12px] text-muted-foreground">{tx(`farsight.models.state.${state}`)}</span>
								{downloadable && state !== "downloaded" && state !== "downloading" && (
									<button
										type="button"
										onClick={() => void downloadModel(model)}
										className="h-7 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground"
									>
										{t("farsight.models.download")}
									</button>
								)}
							</div>
						</SettingRow>
					);
				})}
			</SettingSection>
		</div>
	);
}

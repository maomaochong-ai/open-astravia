import { useTranslation } from "@astravia-org/plugin-sdk";
import { SettingSection } from "@astravia-org/theme-ui/plugin-ui";
import { Button, cn, INPUT_FILL_CLASS, Input } from "@astravia-org/ui";
import { type JSX, useEffect, useState } from "react";
import type { ProviderSettings, ProviderSettingsStore } from "../settings/provider-settings.js";

export type ProbeResult =
	| { readonly ok: true; readonly detail?: string }
	| { readonly ok: false; readonly detail: string };

/**
 * 配置页需要的副作用出口。全部走 props 注入，组件本身不 import ctx——
 * 这样整页可以在 jsdom 里用窄 fake 测出来，不必挂真实宿主。
 */
export interface SettingsPorts {
	store: ProviderSettingsStore;
	/** 打一次 ComfyUI 的只读接口，确认地址可达。 */
	probe(baseUrl: string): Promise<ProbeResult>;
}

type ProbeState = { phase: "idle" } | { phase: "checking" } | ({ phase: "done" } & ProbeResult);

/** 卡片内的行分隔：与宿主设置行一样两端让出 px-4，1px 实线而不是描边。 */
function RowDivider(): JSX.Element {
	return <div className="mx-4 h-px bg-border/60 dark:bg-border" aria-hidden="true" />;
}

/**
 * 一行配置。标题、说明在上，输入框在下——纵向排布比左右分栏更耐窄侧栏，
 * 也让长 URL 有完整宽度可用。输入框用宿主的 Input + 填充皮肤，与内置设置页同皮。
 */
function Field({
	title,
	description,
	value,
	placeholder,
	onCommit,
}: {
	title: string;
	description: string;
	value: string;
	placeholder?: string;
	onCommit: (next: string) => void;
}): JSX.Element {
	const [draft, setDraft] = useState(value);
	// 外部（另一个视图、迁移写入）改了值时跟随，但不要打断正在输入的用户。
	useEffect(() => setDraft(value), [value]);
	return (
		<div className="px-4 py-3">
			<div className="text-[13px] font-medium text-foreground">{title}</div>
			<div className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{description}</div>
			<Input
				className={cn(INPUT_FILL_CLASS, "mt-2")}
				value={draft}
				placeholder={placeholder}
				spellCheck={false}
				autoComplete="off"
				onChange={(event) => setDraft(event.target.value)}
				onBlur={() => {
					if (draft !== value) onCommit(draft);
				}}
				onKeyDown={(event) => {
					if (event.key === "Enter") event.currentTarget.blur();
				}}
			/>
		</div>
	);
}

function dotClass(state: ProbeState): string {
	if (state.phase === "checking") return "bg-amber-500";
	if (state.phase === "done") return state.ok ? "bg-emerald-500" : "bg-destructive";
	return "bg-muted-foreground";
}

/** 工作区配置页：服务地址、连通性自检与模板任务。分组卡片与按钮都来自宿主。 */
export function SettingsView({ ports }: { ports: SettingsPorts }): JSX.Element {
	const { t } = useTranslation();
	const [settings, setSettings] = useState<ProviderSettings>(() => ports.store.current());
	const [probe, setProbe] = useState<ProbeState>({ phase: "idle" });

	useEffect(() => ports.store.subscribe(setSettings), [ports.store]);
	useEffect(() => {
		void ports.store.load();
	}, [ports.store]);

	const runProbe = (): void => {
		setProbe({ phase: "checking" });
		void ports
			.probe(settings.baseUrl)
			.then((result) => setProbe({ phase: "done", ...result }))
			.catch((error: unknown) => setProbe({ phase: "done", ok: false, detail: String(error) }));
	};

	const probeText =
		probe.phase === "checking"
			? t("settings.connection.checking")
			: probe.phase === "done"
				? probe.ok
					? t("settings.connection.ok")
					: t("settings.connection.failed")
				: t("settings.connection.idle");

	return (
		// 宿主把插件页铺满且不替它滚动（外层 overflow-hidden、插件根是 display: contents），滚动容器得自己给。
		<div className="min-h-0 flex-1 overflow-y-auto" data-testid="comfy-settings">
			<div className="mx-auto flex w-full max-w-2xl flex-col gap-2 px-6 pt-10 pb-5">
				<div className="mb-4">
					<h1 className="text-[15px] font-semibold text-foreground">{t("settings.title")}</h1>
					<p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{t("settings.tagline")}</p>
				</div>

				<SettingSection section={{ id: "comfy-connection", title: t("settings.connection.heading") }}>
					<Field
						title={t("settings.baseUrl.title")}
						description={t("settings.baseUrl.description")}
						value={settings.baseUrl}
						placeholder="http://127.0.0.1:8188"
						onCommit={(next) => void ports.store.update({ baseUrl: next })}
					/>
					<RowDivider />
					<div className="px-4 py-3">
						<div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
							<span
								className={cn(
									"size-2 shrink-0 rounded-full",
									dotClass(probe),
									probe.phase === "checking" && "animate-pulse",
								)}
								aria-hidden="true"
							/>
							<span className="text-[13px] text-foreground">{probeText}</span>
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="ms-auto"
								disabled={probe.phase === "checking"}
								onClick={runProbe}
							>
								{t("settings.connection.test")}
							</Button>
						</div>
						{probe.phase === "done" && probe.detail ? (
							<p
								className={cn(
									"mt-2 text-[12px] leading-relaxed",
									probe.ok ? "text-muted-foreground" : "text-destructive",
								)}
							>
								{probe.detail}
							</p>
						) : null}
					</div>
				</SettingSection>

				<SettingSection section={{ id: "comfy-template", title: t("settings.template.heading") }}>
					<Field
						title={t("settings.templatePromptId.title")}
						description={t("settings.templatePromptId.description")}
						value={settings.templatePromptId}
						placeholder={t("settings.template.placeholder")}
						onCommit={(next) => void ports.store.update({ templatePromptId: next })}
					/>
					<RowDivider />
					<Field
						title={t("settings.referenceTemplatePromptId.title")}
						description={t("settings.referenceTemplatePromptId.description")}
						value={settings.referenceTemplatePromptId}
						placeholder={t("settings.template.placeholder")}
						onCommit={(next) => void ports.store.update({ referenceTemplatePromptId: next })}
					/>
					<RowDivider />
					<p className="px-4 py-3 text-[12px] leading-relaxed text-muted-foreground">
						{t("settings.template.hint")}
					</p>
				</SettingSection>

				<p className="px-4 text-[12px] leading-relaxed text-muted-foreground">{t("settings.footer")}</p>
			</div>
		</div>
	);
}

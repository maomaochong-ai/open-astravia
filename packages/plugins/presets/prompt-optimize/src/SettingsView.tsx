import { ModelPicker, useTranslation } from "@astravia-org/plugin-sdk";
import { SegmentedControl, SettingRow, SettingSection } from "@astravia-org/theme-ui/plugin-ui";
import { Button, Stepper, Switch, TEXTAREA_FILL_CLASS, cn } from "@astravia-org/ui";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { PresetList } from "./PresetList";
import { setRuntimeSettings } from "./runtime";
import {
	defaultSettings,
	loadSettings,
	type OptimizeMode,
	type OptimizerSettings,
	RESULT_COUNT_MAX,
	RESULT_COUNT_MIN,
	saveSettings,
} from "./settings";

/** 改动后多久写盘：边打字边存，但不必每个字都写一次。 */
const SAVE_DELAY_MS = 400;

/**
 * 设置 → 更多选项里的「优化提示词」页。宿主没有声明式的设置 schema，页面自己拼，
 * 但分组卡片、设置行、分段控件与模型选择器都用宿主的，看起来与内置设置页一致。改动自动保存。
 */
export function SettingsView(): JSX.Element {
	const { t } = useTranslation();
	const [settings, setSettings] = useState<OptimizerSettings | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pending = useRef<OptimizerSettings | null>(null);

	useEffect(() => {
		let alive = true;
		void loadSettings().then((value) => {
			if (!alive) return;
			setSettings(value);
			setRuntimeSettings(value);
		});
		return () => {
			alive = false;
		};
	}, []);

	// 离开页面时把还没写盘的改动写掉。
	useEffect(
		() => () => {
			if (timer.current) clearTimeout(timer.current);
			if (pending.current) void saveSettings(pending.current);
		},
		[],
	);

	const update = useCallback((patch: Partial<OptimizerSettings>) => {
		setSettings((previous) => {
			if (!previous) return previous;
			const next = { ...previous, ...patch };
			// 立刻生效：魔杖按钮读的是运行时设置，不能等写盘完成。
			setRuntimeSettings(next);
			pending.current = next;
			if (timer.current) clearTimeout(timer.current);
			timer.current = setTimeout(() => {
				pending.current = null;
				void saveSettings(next);
			}, SAVE_DELAY_MS);
			return next;
		});
	}, []);

	if (!settings) {
		return <div className="px-6 py-4 text-[12px] text-muted-foreground">{t("settings.loading")}</div>;
	}

	return (
		// 宿主把插件页铺满且不替它滚动（外层 overflow-hidden、插件根是 display: contents），滚动容器得自己给。
		<div className="min-h-0 flex-1 overflow-y-auto">
			<div className="mx-auto flex w-full max-w-2xl flex-col gap-2 px-6 pt-10 pb-5">
				<div>
					<h1 className="text-[15px] font-semibold text-foreground">{t("settings.title")}</h1>
					<p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{t("settings.tagline")}</p>
					{/* 会花钱的事必须写在用户动手之前，而不是只藏在提示里。 */}
					<p className="mt-1 mb-4 text-[12px] leading-relaxed text-muted-foreground/80">{t("settings.costHint")}</p>
				</div>

				<SettingSection section={{ id: "prompt-optimizer-mode", title: t("settings.modeSection") }}>
					<SettingRow
						title={t("settings.mode")}
						description={t(`settings.modeHint.${settings.mode}`)}
						border={settings.mode === "direct"}
					>
						<SegmentedControl<OptimizeMode>
							items={[
								{ key: "direct", label: t("settings.modeDirect") },
								{ key: "options", label: t("settings.modeOptions") },
							]}
							value={settings.mode}
							onChange={(mode) => update({ mode })}
							className="h-8"
						/>
					</SettingRow>
					{settings.mode === "direct" ? (
						<div className="px-4 py-3">
							<div className="text-[13px] font-medium text-foreground">{t("settings.guidance")}</div>
							<div className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{t("settings.guidanceHint")}</div>
							<textarea
								value={settings.guidance}
								onChange={(event) => update({ guidance: event.target.value })}
								rows={4}
								placeholder={t("settings.guidancePlaceholder")}
								aria-label={t("settings.guidance")}
								className={cn(TEXTAREA_FILL_CLASS, "mt-2 w-full resize-y leading-relaxed")}
							/>
						</div>
					) : null}
				</SettingSection>

				{settings.mode === "options" ? (
					<SettingSection
						section={{ id: "prompt-optimizer-presets", title: t("settings.presets") }}
						description={t("settings.presetsHint")}
					>
						{/* 恢复默认放在清单上方：先给动作，再给可编辑的条目，用户从上往下读得通。 */}
						<SettingRow title={t("settings.resetPresets")} description={t("settings.resetPresetsDesc")}>
							<Button variant="field" onClick={() => update({ presets: defaultSettings().presets })}>
								{t("settings.resetPresets")}
							</Button>
						</SettingRow>
						<PresetList presets={settings.presets} onChange={(presets) => update({ presets })} />
					</SettingSection>
				) : null}

				<SettingSection section={{ id: "prompt-optimizer-generation", title: t("settings.generationSection") }}>
					<SettingRow title={t("settings.model")} description={t("settings.modelHint")}>
						<ModelPicker
							value={settings.modelKey}
							onChange={(modelKey) => update({ modelKey })}
							emptyOption={{ label: t("settings.modelDefault") }}
							placeholder={t("settings.modelDefault")}
							ariaLabel={t("settings.model")}
							className="w-56"
							// 这一行在页面底部：向上展开，别先被推出可视区再翻回来。
							menuSide="top"
						/>
					</SettingRow>
					<SettingRow title={t("settings.resultCount")} description={t("settings.resultCountHint")}>
						<Stepper
							value={settings.resultCount}
							onValueChange={(resultCount) => update({ resultCount })}
							min={RESULT_COUNT_MIN}
							max={RESULT_COUNT_MAX}
							size="sm"
							aria-label={t("settings.resultCount")}
						/>
					</SettingRow>
					<SettingRow title={t("settings.useConversation")} description={t("settings.useConversationHint")} border={false}>
						<Switch
							checked={settings.useConversation}
							onCheckedChange={(useConversation) => update({ useConversation })}
							aria-label={t("settings.useConversation")}
						/>
					</SettingRow>
				</SettingSection>
			</div>
		</div>
	);
}

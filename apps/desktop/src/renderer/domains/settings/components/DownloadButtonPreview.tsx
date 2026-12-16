import { updaterStateAtom } from "@shared/store/atoms";
import { SettingSection } from "@astravia-org/theme-ui/settings";
import { UpdateEntryButtonPreviewView, type UpdateEntryButtonPreviewState } from "@astravia-org/theme-ui/settings";
import type { UpdateEntryPhase } from "@astravia-org/theme-ui/shared";
import type { UpdaterState } from "@preload/api";
import { useAtomValue } from "jotai";
import { useEffect, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";

function phaseOf(state: UpdaterState): UpdateEntryPhase {
	switch (state.phase) {
		case "available":
			return "available";
		case "downloading":
			return "downloading";
		case "ready":
			return "ready";
		case "error":
			return state.latestVersion ? "error" : "available";
		default:
			return "available";
	}
}

/** 外观设置里的下载按钮状态预览：默认停在侧栏当前所处的状态，只挂载被选中的那一档。 */
export function DownloadButtonPreview(): JSX.Element {
	const { t } = useTranslation("settings");
	const state = useAtomValue(updaterStateAtom);
	const currentPhase = phaseOf(state);
	const [selected, setSelected] = useState<UpdateEntryPhase>(currentPhase);
	const pickedRef = useRef(false);
	useEffect(() => {
		if (!pickedRef.current) setSelected(currentPhase);
	}, [currentPhase]);

	const states: UpdateEntryButtonPreviewState[] = [
		{ phase: "available", label: t("appearance.downloadButtonPreview.available") },
		{ phase: "downloading", label: t("appearance.downloadButtonPreview.downloading") },
		{ phase: "ready", label: t("appearance.downloadButtonPreview.ready") },
		{ phase: "error", label: t("appearance.downloadButtonPreview.error") },
	];
	const percent = state.phase === "downloading" ? Math.round((state.progress ?? 0) * 100) : 62;
	return (
		<SettingSection
			section={SETTINGS_SECTION["appearance-download-button"]}
			title={t("appearance.downloadButtonPreview.title")}
			description={t("appearance.downloadButtonPreview.hint")}
		>
			<UpdateEntryButtonPreviewView
				states={states}
				selected={selected}
				onSelect={(phase) => {
					pickedRef.current = true;
					setSelected(phase);
				}}
				downloadingPercent={percent}
				previewTitle={t("appearance.downloadButtonPreview.preview")}
				previewLabel={t("appearance.downloadButtonPreview.previewLabel")}
				stateLabel={t("appearance.downloadButtonPreview.state")}
			/>
		</SettingSection>
	);
}

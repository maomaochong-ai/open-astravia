import { updaterRestartDialogOpenAtom, updaterStateAtom } from "@shared/store/atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

/** 侧栏更新入口覆盖的阶段：发现新版本到下载完成这一段，图标一直常驻。 */
export type SidebarUpdatePhase = "available" | "downloading" | "ready" | "error";

export interface SidebarUpdateButtonModel {
	phase: SidebarUpdatePhase;
	label: string;
	/** 下载进度 0–100；只有 downloading 阶段有意义。 */
	percent: number;
	onOpen: () => void;
}

/**
 * 点击行为与上游一致：只负责把人带到更新对话框，不在侧栏直接动手。
 * - available：对话框里有版本介绍和「立即更新」（主进程本来也会自动下载）；
 * - downloading：对话框里看进度，再点一次不会重复下载；
 * - ready：立即重启放在对话框里；
 * - error：打开对话框才能看到失败原因，对话框里同时给「重试」。
 */
export function useSidebarUpdateButtonModel(): SidebarUpdateButtonModel | null {
	const { t } = useTranslation("project");
	const state = useAtomValue(updaterStateAtom);
	const openDialog = useSetAtom(updaterRestartDialogOpenAtom);
	const version = state.latestVersion ?? "";

	const onOpen = useCallback(() => {
		openDialog(true);
	}, [openDialog]);

	switch (state.phase) {
		case "available":
			return { phase: "available", label: t("update.newVersion", { version }), percent: 0, onOpen };
		case "downloading": {
			// 进度来自 IPC：夹在 0–100 再给进度环，越界值会让圆弧跑到圈外。
			const percent = Math.min(100, Math.max(0, Math.round((state.progress ?? 0) * 100)));
			return { phase: "downloading", label: t("update.downloading", { version, pct: percent }), percent, onOpen };
		}
		case "ready":
			return { phase: "ready", label: t("update.ready", { version }), percent: 100, onOpen };
		case "error":
			// 从没拿到版本号的失败（开发态、首次检查就断网）不往侧栏塞红点，入口仍在「设置 → 通用」。
			// 文案优先用主进程给的失败原因（检查失败 / 下载失败 / 安装失败各不相同），没有时退回通用说法。
			return state.latestVersion
				? { phase: "error", label: state.error ?? t("update.checkFailed"), percent: 0, onOpen }
				: null;
		default:
			return null;
	}
}

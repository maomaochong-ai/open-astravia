import type { ReleaseNoteImageTarget } from "@astravia-org/theme-ui/overlays";
import { openAstraviaGithub } from "@shared/github";
import { openReleaseNotePreview } from "@shared/lib/open-release-note";
import { useShortcutScope } from "@shared/shortcuts";
import { useSponsors } from "@shared/sponsors/useSponsors";
import { updaterCurrentNotesDialogOpenAtom, updaterRestartDialogOpenAtom, updaterStateAtom } from "@shared/store/atoms";
import { type FilePreviewItem, filePreviewAtom } from "@shared/store/file-preview-atoms";
import { useAtom, useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { UpdateRestartDialogBadge, UpdateRestartDialogViewProps } from "./UpdateRestartDialogView";

export type UpdateRestartDialogModel = UpdateRestartDialogViewProps;

/** 说明配图交给通用灯箱：文件名取自 Release 地址，开发态内嵌的 data URL 按类型补一个。 */
export function releaseNoteImagePreviewItem(image: ReleaseNoteImageTarget): FilePreviewItem {
	const inline = /^data:image\/([a-z]+);/i.exec(image.src);
	const fromUrl = inline ? undefined : image.src.split(/[?#]/)[0]?.split("/").pop();
	const name = fromUrl || `${image.alt.trim() || "release-note"}.${inline?.[1] ?? "webp"}`;
	return { name, url: image.src, kind: "image" };
}

const BANNER_SRC = "./update-banner.webp";
// GitHub 的发布列表只带最近约 10 版说明，落后更多版本时由这里看完整记录。
const RELEASES_URL = "https://github.com/maomaochong-ai/open-astravia/releases";

/**
 * 更新对话框的数据：同一个视图承载两种内容。
 * - 版本介绍（currentNotes 打开）：当前运行版本的发布说明，打包时随安装包带上。
 * - 更新（restart 打开）：按 updater 阶段显示检查中 / 已是最新 / 新版本 / 下载进度 / 立即重启 / 出错。
 */
export function useUpdateRestartDialogModel(): UpdateRestartDialogModel {
	const { t } = useTranslation("common");
	const [updateOpen, setUpdateOpen] = useAtom(updaterRestartDialogOpenAtom);
	const [notesOpen, setNotesOpen] = useAtom(updaterCurrentNotesDialogOpenAtom);
	const state = useAtomValue(updaterStateAtom);
	const [previewItem, setFilePreview] = useAtom(filePreviewAtom);
	const overlayRef = useRef<HTMLDivElement>(null);
	// undefined = 读取中；null = 没有随包说明
	const [currentNote, setCurrentNote] = useState<string | null | undefined>(undefined);

	const visible = notesOpen || updateOpen;
	const sponsors = useSponsors("update", updateOpen);

	useEffect(() => {
		if (!notesOpen) return;
		let cancelled = false;
		setCurrentNote(undefined);
		window.astravia.updater
			.getCurrentReleaseNote()
			.then((note) => {
				if (!cancelled) setCurrentNote(note);
			})
			.catch(() => {
				if (!cancelled) setCurrentNote(null);
			});
		return () => {
			cancelled = true;
		};
	}, [notesOpen]);

	const close = () => {
		setNotesOpen(false);
		setUpdateOpen(false);
	};

	// 灯箱开着时让出键盘：Esc 先关灯箱，再按一次才关弹窗。
	useShortcutScope({
		id: "modal:update-restart",
		kind: "modal",
		active: visible && previewItem === null,
		exclusive: true,
		bindings: [{ key: "escape", run: close }],
	});

	/*
	 * 两处正文都可能很长（一次版本几十条改动）：这里给出与设置页卡片同一条
	 * 「查看更多」，把它交给文件预览读全文。版本介绍读的是随包说明，更新读的是
	 * feed 里的 releaseNote，两者用同一个落点。
	 */
	const viewMore = (releaseNote: string | undefined, version: string | undefined) =>
		releaseNote
			? ({
					onViewMore: () => openReleaseNotePreview(setFilePreview, releaseNote, version),
					viewMoreLabel: t("updateDialog.viewMore"),
				} as const)
			: {};

	const base = {
		bannerSrc: BANNER_SRC,
		closeLabel: t("updateDialog.close"),
		githubStar: { label: t("githubStar.label"), onClick: openAstraviaGithub },
		onClose: close,
		onOpenImage: (image: ReleaseNoteImageTarget) => setFilePreview(releaseNoteImagePreviewItem(image)),
		overlayRef,
		visible,
	};

	if (notesOpen) {
		return {
			...base,
			badge: { label: t("updateDialog.badgeCurrent"), tone: "neutral" },
			bannerVersion: state.currentVersion,
			emptyText: t("updateDialog.currentEmpty"),
			loading: currentNote === undefined,
			releaseNote: currentNote ?? undefined,
			...viewMore(currentNote ?? undefined, state.currentVersion),
			subtitle: t("updateDialog.currentSubtitle"),
			title: t("updateDialog.currentTitle", { version: state.currentVersion }),
		};
	}

	const latest = state.latestVersion ?? "";
	const updateBase = { ...base, sponsors };
	// 头部徽章：
	const badge = (label: string, tone: UpdateRestartDialogBadge["tone"]): UpdateRestartDialogBadge => ({
		label,
		tone,
	});
	// 跨多个版本更新：最新一版直接展示，更早的各版折叠，末尾给出完整更新记录的入口。
	const earlier = state.earlierReleaseNotes?.length
		? {
				earlierReleaseNotes: state.earlierReleaseNotes.map((item) => ({
					id: item.version,
					note: item.note,
					title: t("updateDialog.versionHeading", { version: item.version }),
				})),
				earlierTitle: t("updateDialog.earlierTitle"),
				viewAll: {
					label: t("updateDialog.viewAll"),
					onClick: () => void window.astravia.shell.openExternal(RELEASES_URL),
				},
			}
		: {};

	switch (state.phase) {
		case "checking":
			return {
				...updateBase,
				badge: badge(t("updateDialog.badgeChecking"), "neutral"),
				bannerVersion: latest || state.currentVersion,
				status: { kind: "checking", text: t("updateDialog.checking") },
				subtitle: t("updateDialog.currentVersion", { version: state.currentVersion }),
				title: t("updateDialog.checkingTitle"),
			};
		case "available":
			return {
				...updateBase,
				badge: badge(t("updateDialog.badgeAvailable"), "primary"),
				bannerVersion: latest,
				primary: {
					label: t("updateDialog.updateNow"),
					onClick: () => void window.astravia.updater.download(),
				},
				releaseNote: state.releaseNote,
				...viewMore(state.releaseNote, latest),
				...earlier,
				subtitle: t("updateDialog.versionChange", { currentVersion: state.currentVersion, latestVersion: latest }),
				title: t("updateDialog.availableTitle", { version: latest }),
			};
		case "downloading": {
			const progress = state.progress ?? 0;
			return {
				...updateBase,
				badge: badge(t("updateDialog.badgeDownloading", { progress: Math.round(progress * 100) }), "primary"),
				bannerVersion: latest,
				releaseNote: state.releaseNote,
				...earlier,
				status: {
					kind: "progress",
					progress,
					text: t("updateDialog.downloading", { progress: Math.round(progress * 100) }),
					detail: t("updateDialog.downloadDetail"),
				},
				subtitle: t("updateDialog.versionChange", { currentVersion: state.currentVersion, latestVersion: latest }),
				title: t("updateDialog.downloadingTitle", { version: latest }),
			};
		}
		case "ready":
			return {
				...updateBase,
				badge: badge(t("updateDialog.badgeReady"), "primary"),
				bannerVersion: latest,
				primary: {
					// 只有这一阶段能真的「动手把它装上去」：给它呼吸，其余按钮保持安静。
					emphasis: true,
					label: t("updateDialog.restartNow"),
					onClick: () => {
						close();
						void window.astravia.updater.install();
					},
				},
				releaseNote: state.releaseNote,
				...viewMore(state.releaseNote, latest),
				...earlier,
				subtitle: t("updateDialog.readyMessage", { currentVersion: state.currentVersion, latestVersion: latest }),
				title: t("updateDialog.readyTitle", { version: latest }),
			};
		case "installing":
			return {
				...updateBase,
				badge: badge(t("updateDialog.badgeInstalling"), "neutral"),
				bannerVersion: latest,
				primary: { disabled: true, label: t("updateDialog.installing"), onClick: close },
				title: t("updateDialog.installingTitle"),
			};
		case "error":
			return {
				...updateBase,
				badge: badge(t("updateDialog.badgeError"), "danger"),
				bannerVersion: latest,
				primary: { label: t("updateDialog.retry"), onClick: () => void window.astravia.updater.check() },
				status: { kind: "error", text: state.error ?? t("updateDialog.errorFallback") },
				subtitle: t("updateDialog.currentVersion", { version: state.currentVersion }),
				title: t("updateDialog.errorTitle"),
			};
		default:
			return {
				...updateBase,
				badge: badge(t("updateDialog.badgeLatest"), "neutral"),
				bannerVersion: state.currentVersion,
				primary: {
					label: t("updateDialog.viewCurrent"),
					onClick: () => {
						setUpdateOpen(false);
						setNotesOpen(true);
					},
				},
				subtitle: t("updateDialog.currentVersion", { version: state.currentVersion }),
				title: t("updateDialog.latestTitle"),
			};
	}
}

import { isSshProjectUri } from "@astravia/ssh-transport/project-uri";
import { getFileIcon } from "@astravia-org/theme-ui/shared/fileIcons";
import { activeSessionCwdAtom, useOpenFilePreview } from "@shared/hooks/useOpenFilePreview";
import { resolveLocalFilePath } from "@shared/lib/resolve-local-file-path";
import type { RendererMarkdownModel } from "@shared/models/renderer-markdown-model";
import {
	fileExplorerPreferencesAtom,
	linkOpenTargetAtom,
	openUrlInActivityWorkspaceAtom,
	resolvedThemeAtom,
	resolveLinkOpenTarget,
} from "@shared/store/atoms";
import { showToast } from "@shared/store/toast-atoms";
import { atom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useMarkdownHost } from "./useMarkdownHost";
import { useMarkdownLabels } from "./useMarkdownLabels";

const noActiveCwdAtom = atom(null);

/** Connects renderer state and file/url actions to the host-neutral markdown view. */
export function useRendererMarkdownModel(
	cwdOverride?: string | null,
	preferInlinePreview = true,
	workspaceIdOverride?: string,
): RendererMarkdownModel {
	const labels = useMarkdownLabels();
	const { t } = useTranslation("chat");
	const theme = useAtomValue(resolvedThemeAtom);
	const iconTheme = useAtomValue(fileExplorerPreferencesAtom).iconTheme;
	const activeCwd = useAtomValue(cwdOverride === undefined ? activeSessionCwdAtom : noActiveCwdAtom);
	const openUrlInWorkspace = useSetAtom(openUrlInActivityWorkspaceAtom);
	const linkOpenTarget = useAtomValue(linkOpenTargetAtom);
	const cwd = cwdOverride === undefined ? activeCwd : cwdOverride;
	const workspaceId = workspaceIdOverride ?? cwd;
	const host = useMarkdownHost(cwd);

	const onOpenFile = useOpenFilePreview(cwd, workspaceId ?? null, preferInlinePreview);
	const revealFile = useCallback(
		(path: string) => {
			const resolved = resolveLocalFilePath(path, cwd);
			// showItemInFolder 遇到不存在的路径会静默无反应，先确认文件还在。
			void window.astravia.fs
				.stat(resolved)
				.catch(() => null)
				.then((stat) => {
					if (stat) {
						void window.astravia.shell.showItemInFolder(resolved);
						return;
					}
					showToast({ variant: "warning", message: t("markdown.fileMissing", { path: resolved }) });
				});
		},
		[cwd, t],
	);
	// 远程项目里的文件在远端机器上，本机文件管理器定位不到。
	const onRevealFile = cwd && isSshProjectUri(cwd) ? undefined : revealFile;
	const onOpenUrl = useCallback(
		(url: string, options?: { alternate?: boolean }) => {
			const target = resolveLinkOpenTarget(linkOpenTarget, options?.alternate === true);
			// 内置浏览器只承载网页，且要挂在某个工作空间下；其余情况交给系统（邮件地址走邮件客户端）。
			if (target === "builtin" && workspaceId && /^https?:/i.test(url)) {
				openUrlInWorkspace({ workspaceId, url });
				return;
			}
			void window.astravia.shell.openExternal(url).catch((error: unknown) => {
				console.warn("[markdown] open external link failed", error);
			});
		},
		[linkOpenTarget, openUrlInWorkspace, workspaceId],
	);
	const getFileIconClass = useCallback(
		(fileName: string) => getFileIcon(fileName, false, false, iconTheme),
		[iconTheme],
	);

	return useMemo(
		() => ({
			theme: theme === "dark" ? "dark" : "light",
			labels,
			host,
			getFileIconClass,
			onOpenFile,
			onRevealFile,
			onOpenUrl,
		}),
		[theme, labels, host, getFileIconClass, onOpenFile, onRevealFile, onOpenUrl],
	);
}

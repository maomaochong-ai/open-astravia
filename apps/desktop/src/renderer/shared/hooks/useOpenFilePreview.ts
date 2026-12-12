import { useNarrowScreen } from "@shared/hooks/useNarrowScreen";
import { resolveLocalFilePath } from "@shared/lib/resolve-local-file-path";
import { pathBasename } from "@shared/lib/utils";
import { filePreviewAtom, openFileInActivityWorkspaceAtom } from "@shared/store/atoms";
import { activeSessionCwdAtom } from "@shared/store/chat-atoms";
import { useSetAtom } from "jotai";
import { useCallback } from "react";

export { activeSessionCwdAtom };

/**
 * 点开一个文件引用：宽屏且在会话里时打开活动面板的文件预览，否则走全屏浮层预览。
 * 消息里的文件徽标、输入框里的文件 token 与 markdown 里的链接共用这一个入口，
 * 点开的效果才一致。
 */
export function useOpenFilePreview(
	cwd: string | null,
	workspaceId: string | null,
	preferInlinePreview = true,
): (path: string) => void {
	const setFilePreview = useSetAtom(filePreviewAtom);
	const openFileInWorkspace = useSetAtom(openFileInActivityWorkspaceAtom);
	const narrow = useNarrowScreen();

	return useCallback(
		(path: string) => {
			const resolved = resolveLocalFilePath(path, cwd);
			const name = pathBasename(resolved);
			if (preferInlinePreview && !narrow && cwd) {
				// 打开预览的同时让文件树定位到这份文件：交付物是代码时，用户点进来要能顺着
				// 目录把它放到项目里的位置，而不是停在上一次浏览的目录。
				//
				// 不再用 `isSubPath` 挑分支：模型写出的交付物常常落在工作区外（临时目录、
				// 会话缓存、别的项目）。以前这类路径会掉到独立浮层预览，活动面板连 tab 都不切，
				// 用户看到的是「点了没反应」。现在统一走文件 tab；树那边自己判断能否落位，
				// 路径在工作区外时它保持原样不动，预览照样把内容显示出来。
				if (workspaceId) openFileInWorkspace({ workspaceId, path: resolved });
				return;
			}
			setFilePreview({ name, path: resolved });
		},
		[preferInlinePreview, narrow, cwd, workspaceId, setFilePreview, openFileInWorkspace],
	);
}

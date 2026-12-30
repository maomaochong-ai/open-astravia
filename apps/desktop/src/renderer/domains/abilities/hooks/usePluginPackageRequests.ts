import { isPluginPackageFile } from "@shared/lib/plugin-package-files";
import { requestPluginPackageInstallAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useEffect } from "react";

function hasExternalFiles(event: DragEvent): boolean {
	return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

function isFileInput(target: EventTarget | null): boolean {
	return target instanceof HTMLInputElement && target.type === "file";
}

/** 收集系统打开的和拖进窗口的 `.astraviapkg`，排进安装授权队列。 */
export function usePluginPackageRequests(): void {
	const request = useSetAtom(requestPluginPackageInstallAtom);

	useEffect(() => {
		const takeOpened = (): void => {
			void window.astravia.plugins
				.takeOpenedPackages()
				.then(request)
				.catch((error: unknown) => console.warn("Opened plugin packages could not be read", error));
		};
		const unsubscribe = window.astravia.plugins.onPackageOpened(takeOpened);
		// 冷启动或渲染进程恢复时，请求可能早于这次订阅。
		takeOpened();
		return unsubscribe;
	}, [request]);

	useEffect(() => {
		// 拖动途中读不到文件名，只能先接受所有外部文件，否则没有拖放区的页面收不到 drop。
		// 已有拖放区的页面会拦下事件，走不到这里。
		const onDragOver = (event: DragEvent): void => {
			if (event.defaultPrevented || !hasExternalFiles(event) || isFileInput(event.target)) return;
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
		};
		// 捕获阶段取文件，页面拖放区随后照常收到事件来收起高亮；它们自己会跳过插件包。
		const onDrop = (event: DragEvent): void => {
			const packages = Array.from(event.dataTransfer?.files ?? []).filter(isPluginPackageFile);
			if (packages.length === 0) return;
			event.preventDefault();
			request(packages.map((file) => window.astravia.fs.pathForFile(file)));
		};
		window.addEventListener("dragover", onDragOver);
		window.addEventListener("drop", onDrop, true);
		return () => {
			window.removeEventListener("dragover", onDragOver);
			window.removeEventListener("drop", onDrop, true);
		};
	}, [request]);
}

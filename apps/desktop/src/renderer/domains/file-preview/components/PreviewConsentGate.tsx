import type { FilePreviewItem } from "@astravia-org/theme-ui/file-preview";
import { PreviewConsentView } from "@astravia-org/theme-ui/file-preview/PreviewConsentView";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { usePreviewConsent } from "../hooks/usePreviewConsent";

/**
 * 拦在预览之前：插件预览器读取失败时只会显示笼统的「无法加载」，用户看不出是范围限制，也没有放行入口。
 * 带 url 的条目由宿主提供内容，不涉及本机路径授权。
 */
export function PreviewConsentGate({ item, children }: { item: FilePreviewItem; children: ReactNode }): JSX.Element {
	if (!item.path || item.url) return <>{children}</>;
	return (
		<LocalFileGate key={item.path} path={item.path}>
			{children}
		</LocalFileGate>
	);
}

function LocalFileGate({ path, children }: { path: string; children: ReactNode }): JSX.Element | null {
	const { t } = useTranslation("chat");
	const { status, request } = usePreviewConsent(path);

	if (status === "allowed") return <>{children}</>;
	// 本机路径判断只需一次 IPC 往返，显示加载动画反而会让每次切换文件都闪一下。
	if (status === "checking") return null;
	return (
		<PreviewConsentView
			path={path}
			labels={{
				title: t("previewConsent.title"),
				description: t("previewConsent.description"),
				allow: t("previewConsent.allow"),
			}}
			pending={status === "requesting"}
			error={status === "failed" ? t("previewConsent.error") : undefined}
			onAllow={() => void request()}
		/>
	);
}

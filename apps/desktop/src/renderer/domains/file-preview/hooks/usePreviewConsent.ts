import { previewConsentRevisionAtom } from "@shared/store/atoms";
import { useAtom } from "jotai";
import { useEffect, useState } from "react";

export type PreviewConsentStatus = "checking" | "allowed" | "required" | "requesting" | "failed";

/** 文件不在可预览范围内时，先征得用户同意。真正的询问与放行都在主进程。 */
export function usePreviewConsent(path: string): { status: PreviewConsentStatus; request: () => Promise<void> } {
	const [status, setStatus] = useState<PreviewConsentStatus>("checking");
	const [revision, setRevision] = useAtom(previewConsentRevisionAtom);

	// biome-ignore lint/correctness/useExhaustiveDependencies: revision 变化表示有新的位置被放行，需要重新判断
	useEffect(() => {
		let cancelled = false;
		void window.astravia.fs.needsPreviewConsent(path).then(
			(required) => {
				if (!cancelled) setStatus(required ? "required" : "allowed");
			},
			// 查询本身失败时不拦，交给预览自己读取并报错。
			() => {
				if (!cancelled) setStatus("allowed");
			},
		);
		return () => {
			cancelled = true;
		};
	}, [path, revision]);

	const request = async (): Promise<void> => {
		setStatus("requesting");
		try {
			if (await window.astravia.fs.requestPreviewConsent(path)) setRevision((current) => current + 1);
			else setStatus("required");
		} catch {
			setStatus("failed");
		}
	};

	return { status, request };
}

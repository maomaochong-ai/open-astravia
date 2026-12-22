import { activeSessionAtom, selectedModelAtom } from "@shared/store/atoms";
import { localModelsConfigAtom } from "@shared/store/model-catalog-atoms";
import { readRecentChatModel, resolveNewChatModel } from "@shared/store/new-chat-model";
import { showToast } from "@shared/store/toast-atoms";
import { useAtomValue, useStore } from "jotai";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

/** Resolve the initial selection once, leaving any later choice in the composer to the user. */
export function useNewSessionModelDefault(enabled: boolean): void {
	const config = useAtomValue(localModelsConfigAtom);
	const store = useStore();
	const { t } = useTranslation("settings");
	const applied = useRef(false);
	const baseModel = useRef(store.get(selectedModelAtom));
	const resolvedKey = useRef<string | null>(null);
	const previousModel = useRef(store.get(activeSessionAtom) ? store.get(selectedModelAtom) : null);
	const notice = useRef<string | null>(null);

	useLayoutEffect(() => {
		if (!enabled) {
			const current = store.get(selectedModelAtom);
			if (resolvedKey.current !== null) {
				// 只为普通对话解析的默认模型不能泄漏给同页的 Team 草稿；用户手动改过的选择保留。
				if (current === resolvedKey.current) {
					store.set(selectedModelAtom, baseModel.current);
					applied.current = false;
				}
				resolvedKey.current = null;
			} else if (current === baseModel.current) {
				applied.current = false;
			}
			return;
		}
		if (!config) return;
		const selected = store.get(selectedModelAtom);
		if (resolvedKey.current !== null && selected !== resolvedKey.current) resolvedKey.current = null;
		const { key, unavailable } = resolveNewChatModel(
			config,
			previousModel.current,
			readRecentChatModel(selected),
			applied.current ? selected : null,
		);
		applied.current = true;
		if (key !== selected) {
			store.set(selectedModelAtom, key);
			resolvedKey.current = key;
		}
		if (unavailable) {
			const signature = `${unavailable}\u0000${key ?? ""}`;
			if (notice.current !== signature) {
				notice.current = signature;
				showToast({
					variant: "info",
					message: key
						? t("defaultModelSection.fallback", { unavailable, model: key })
						: t("defaultModelSection.noFallback", { unavailable }),
				});
			}
		} else {
			notice.current = null;
		}
	}, [config, enabled, store, t]);
}

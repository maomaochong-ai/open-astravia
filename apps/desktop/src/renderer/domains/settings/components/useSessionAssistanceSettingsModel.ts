import { showToast } from "@shared/store/toast-atoms";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
	DesktopSessionAssistancePatch,
	DesktopSessionAssistancePreference,
} from "../../../../shared/session-assistance-preferences";
import { recordSettingsUsage } from "./recordSettingsUsage";

/** 会话辅助任务：自动标题与输入预测，各自独立保存专用模型。 */
export type SessionAssistanceTask = "title" | "promptPrediction";

/** null 表示未指定专用模型：模型与推理档位都跟随会话。 */
type SessionAssistancePreference = DesktopSessionAssistancePreference | null;
type PreferenceByTask = Readonly<Record<SessionAssistanceTask, SessionAssistancePreference>>;

const FOLLOW_SESSION: PreferenceByTask = { title: null, promptPrediction: null };
const TASKS: readonly SessionAssistanceTask[] = ["title", "promptPrediction"];
const USAGE_TARGET: Readonly<Record<SessionAssistanceTask, string>> = {
	title: "session-title-model",
	promptPrediction: "prompt-prediction-model",
};

interface SessionAssistanceTaskLabels {
	title: string;
	description: string;
}

export interface SessionAssistanceSettingsModel {
	actions: {
		/** 选模型；null 表示清除专用模型、回到跟随会话。 */
		selectModel: (task: SessionAssistanceTask, modelKey: string | null) => void;
		selectReasoning: (task: SessionAssistanceTask, level: string) => void;
	};
	labels: {
		followSession: string;
		tasks: Readonly<Record<SessionAssistanceTask, SessionAssistanceTaskLabels>>;
	};
	/** 首次读取完成前为 true；此时禁用选择器，避免读取结果覆盖用户刚做的选择。 */
	loading: boolean;
	preferences: PreferenceByTask;
}

function samePreference(left: SessionAssistancePreference, right: SessionAssistancePreference): boolean {
	return left?.modelKey === right?.modelKey && left?.reasoning === right?.reasoning;
}

/** 每次只提交一组：主进程按组整体替换，补丁里省略的另一组保持不变。 */
function patchFor(task: SessionAssistanceTask, preference: SessionAssistancePreference): DesktopSessionAssistancePatch {
	return task === "title" ? { title: preference } : { promptPrediction: preference };
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 「Agent 配置 → 个性化」里自动标题、输入预测的专用模型偏好。
 *
 * 只读写 `config.sessionAssistance`，不触碰主聊天的模型与档位设置。
 * 保存顺序由主进程的配置队列保证；只有最新选择保存失败时才回滚界面。
 */
export function useSessionAssistanceSettingsModel(): SessionAssistanceSettingsModel {
	const { t } = useTranslation("settings");
	const [preferences, setPreferences] = useState<PreferenceByTask>(FOLLOW_SESSION);
	const [loading, setLoading] = useState(true);
	// 界面显示值的同步副本：同一帧内的连续操作要基于最新选择计算，不能读到尚未重渲染的旧值。
	const displayedRef = useRef<PreferenceByTask>(FOLLOW_SESSION);
	// 主进程已确认写入的值，保存失败时回滚到这里。
	const persistedRef = useRef<PreferenceByTask>(FOLLOW_SESSION);
	const saveRevision = useRef<Record<SessionAssistanceTask, number>>({ title: 0, promptPrediction: 0 });

	const display = useCallback((task: SessionAssistanceTask, preference: SessionAssistancePreference) => {
		displayedRef.current = { ...displayedRef.current, [task]: preference };
		setPreferences(displayedRef.current);
	}, []);

	useEffect(() => {
		let cancelled = false;
		const revisionAtLoad = { ...saveRevision.current };
		void window.astravia.config
			.get()
			.then((config) => {
				if (cancelled) return;
				for (const task of TASKS) {
					if (revisionAtLoad[task] !== saveRevision.current[task]) continue;
					const loaded = config.sessionAssistance?.[task] ?? null;
					persistedRef.current = { ...persistedRef.current, [task]: loaded };
					display(task, loaded);
				}
			})
			.catch((error: unknown) => {
				if (cancelled) return;
				showToast({
					variant: "error",
					title: t("agentSettings.sessionAssistance.loadFailed"),
					message: errorMessage(error),
				});
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [display, t]);

	const commit = useCallback(
		(task: SessionAssistanceTask, next: SessionAssistancePreference) => {
			if (samePreference(next, displayedRef.current[task])) return;
			const revision = ++saveRevision.current[task];
			display(task, next);
			void window.astravia.config
				.set({ sessionAssistance: patchFor(task, next) })
				.then(() => {
					persistedRef.current = { ...persistedRef.current, [task]: next };
					recordSettingsUsage({ tab: "agent", action: next ? "changed" : "cleared", target: USAGE_TARGET[task] });
				})
				.catch((error: unknown) => {
					if (saveRevision.current[task] !== revision) return;
					display(task, persistedRef.current[task]);
					showToast({
						variant: "error",
						title: t("agentSettings.sessionAssistance.saveFailed"),
						message: errorMessage(error),
					});
				});
		},
		[display, t],
	);

	const selectModel = useCallback(
		(task: SessionAssistanceTask, modelKey: string | null) => {
			if (modelKey === null) {
				commit(task, null);
				return;
			}
			if (modelKey === displayedRef.current[task]?.modelKey) return;
			// 档位按模型各自定义，换模型不沿用旧档位；选择器会显示新模型自己的默认档位。
			commit(task, { modelKey });
		},
		[commit],
	);

	const selectReasoning = useCallback(
		(task: SessionAssistanceTask, level: string) => {
			const current = displayedRef.current[task];
			// 跟随会话时档位同样跟随会话，选择器也不会提供档位栏。
			if (!current) return;
			commit(task, { modelKey: current.modelKey, reasoning: level });
		},
		[commit],
	);

	const labels = useMemo<SessionAssistanceSettingsModel["labels"]>(
		() => ({
			followSession: t("agentSettings.sessionAssistance.followSession"),
			tasks: {
				title: {
					title: t("agentSettings.sessionAssistance.titleModel"),
					description: t("agentSettings.sessionAssistance.titleModelDesc"),
				},
				promptPrediction: {
					title: t("agentSettings.sessionAssistance.promptPredictionModel"),
					description: t("agentSettings.sessionAssistance.promptPredictionModelDesc"),
				},
			},
		}),
		[t],
	);

	return {
		actions: { selectModel, selectReasoning },
		labels,
		loading,
		preferences,
	};
}

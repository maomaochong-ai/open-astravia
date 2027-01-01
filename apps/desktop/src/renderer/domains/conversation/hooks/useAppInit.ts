import { useBatchTasks } from "@domains/batch-tasks/hooks/useBatchTasks";
import { useProjectActions } from "@domains/project/hooks/useProjects";
import { cloudEnabled } from "@shared/components/cloud-slots";
import { fetchServerInfo, isTransientNetworkError } from "@shared/lib/api";
import {
	defaultConversationCwdAtom,
	defaultExecutionModeAtom,
	defaultImConversationCwdAtom,
	deployModeAtom,
	knowledgeBaseEnabledAtom,
	knowledgeProcessingCwdAtom,
	persistDefaultConversationCwd,
	setLinkOpenTargetAtom,
	workspacePathAtom,
} from "@shared/store/atoms";
import { modelCatalog } from "@shared/store/model-catalog";
import { useSetAtom } from "jotai";
import { useEffect } from "react";
import { DESKTOP_DEFAULT_EXECUTION_MODE } from "@/shared/execution-mode-defaults";

export function useAppInit(): void {
	const setWorkspacePath = useSetAtom(workspacePathAtom);
	const setDefaultConversationCwd = useSetAtom(defaultConversationCwdAtom);
	const setDefaultImConversationCwd = useSetAtom(defaultImConversationCwdAtom);
	const setDefaultExecutionMode = useSetAtom(defaultExecutionModeAtom);
	const setDeployMode = useSetAtom(deployModeAtom);
	const setKnowledgeBaseEnabled = useSetAtom(knowledgeBaseEnabledAtom);
	const setKnowledgeProcessingCwd = useSetAtom(knowledgeProcessingCwdAtom);
	const setLinkOpenTarget = useSetAtom(setLinkOpenTargetAtom);
	const { refreshProjects } = useProjectActions();
	const { refreshProjects: refreshBatchProjects } = useBatchTasks();

	useEffect(() => {
		// Fetch deploy mode from server（lite 构建不询问服务端，保持默认部署形态）
		if (cloudEnabled) {
			void fetchServerInfo()
				.then((info) => setDeployMode(info.deploy_mode))
				.catch((error: unknown) => {
					if (!isTransientNetworkError(error)) console.error(error);
				});
		}
		void window.astravia.config.get().then((config) => {
			// 工作区路径只认主进程配置：不再往 localStorage 写镜像，
			// 否则写盘失败时会出现「本次显示新路径、重启回默认」的分叉。
			if (config.workspacePath) setWorkspacePath(config.workspacePath);
			if (config.defaultConversationCwd) {
				setDefaultConversationCwd(config.defaultConversationCwd);
				persistDefaultConversationCwd(config.defaultConversationCwd);
			}
			if (config.defaultImConversationCwd) {
				setDefaultImConversationCwd(config.defaultImConversationCwd);
			}
			const executionMode = config.defaultExecutionMode ?? DESKTOP_DEFAULT_EXECUTION_MODE;
			setDefaultExecutionMode(executionMode);
			setKnowledgeBaseEnabled(config.knowledgeBase?.enabled === true);
			setLinkOpenTarget(config.linkOpenTarget === "system" ? "system" : "builtin");
			if (config.knowledgeProcessingCwd) {
				setKnowledgeProcessingCwd(config.knowledgeProcessingCwd);
			}
		});
		// 只预热模型目录，避免异步启动读取覆盖已打开会话或新会话页解析出的选择。
		void modelCatalog.revalidate();
		void refreshProjects().catch(console.error);
		void refreshBatchProjects().catch(console.error);
		// 远程模型 & credits 余额已由 useAuth 在 token 变化时统一拉取，这里不再重复。
		// 注意：此处之前有一段 cleanup `currentUnsubscribe?.()`，但 useAppInit
		// 挂在 RootLayout 上、与应用同生命周期，cleanup 永远不会触发——已删除。
		// session 订阅的清理统一由 useSessionManager.openSession 管理。
	}, [
		setWorkspacePath,
		setDefaultConversationCwd,
		setDefaultExecutionMode,
		setDeployMode,
		refreshProjects,
		refreshBatchProjects,
		setDefaultImConversationCwd,
		setKnowledgeBaseEnabled,
		setKnowledgeProcessingCwd,
		setLinkOpenTarget,
	]);
}

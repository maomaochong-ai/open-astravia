import { activeSessionAtom, mountedActivityWorkspacesAtom } from "@shared/store/atoms";
import { useActiveSessionRuntimeIds } from "@shared/workspace/active-session-runtime";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { useThemeComponent } from "@astravia-org/theme-sdk";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useMemo } from "react";
import { useActivityPanelModel } from "../hooks/useActivityPanelModel";
import { useActivityPluginScenario } from "../hooks/useActivityPluginScenario";
import { ActivityTabMetaHost } from "../registry/ActivityTabMetaHost";
import { ActivityPanelContextProvider } from "../registry/context";
import type { ActivityTabDefinition, ActivityTabId, ActivityTabMeta } from "../registry/types";
import { useActivityTabDefinitions } from "../registry/useActivityTabDefinitions";
import { ActivityPanelFrame } from "./activity-panel/ActivityPanelFrame";
import { ActivityPanelView } from "./activity-panel/ActivityPanelView";
import type { ActivityWorkspace } from "@shared/workspace/activity-workspace";
import type { ActivityPanelProps } from "./activity-panel/types";

function ActivityPanelWithMeta({
	cwd,
	workspaceId,
	definitions,
	metaById,
	knowledgeHistory,
	enablePluginTabs,
	standaloneScope,
}: {
	cwd: string | null;
	workspaceId: string;
	definitions: readonly ActivityTabDefinition[];
	metaById: ReadonlyMap<ActivityTabId, ActivityTabMeta | null>;
	knowledgeHistory: boolean;
	enablePluginTabs: boolean;
	standaloneScope: string | null;
}): JSX.Element {
	const { actions, model } = useActivityPanelModel({
		cwd,
		workspaceId,
		definitions,
		metaById,
		knowledgeHistory,
		standaloneScope,
		enablePluginTabs,
	});
	const Frame = useThemeComponent("activity.panelFrame", ActivityPanelFrame);
	return <ActivityPanelView actions={actions} Frame={Frame} model={model} />;
}

export function ActivityPanel(props: ActivityPanelProps): JSX.Element {
	const { enablePluginTabs = true, knowledgeHistory = false, enabledBuiltinTabs, pluginScenario, standaloneScope = null } = props;
	const { workspace } = props;
	const cwd = workspace.cwd;

	const definitions = useActivityTabDefinitions({
		enablePluginTabs,
		knowledgeHistory,
		enabledBuiltinTabs,
		pluginScenario,
		workspaceId: workspace.id,
	});

	const contextValue = useMemo(() => ({ workspace, knowledgeHistory }), [workspace, knowledgeHistory]);
	useMountedActivityWorkspace(workspace);

	return (
		<ActivityPanelContextProvider value={contextValue}>
			<ActivityTabMetaHost definitions={definitions}>
				{(metaById) => (
					<ActivityPanelWithMeta
						cwd={cwd}
						workspaceId={workspace.id}
						definitions={definitions}
						metaById={metaById}
						knowledgeHistory={knowledgeHistory}
						enablePluginTabs={enablePluginTabs}
						standaloneScope={standaloneScope}
					/>
				)}
			</ActivityTabMetaHost>
		</ActivityPanelContextProvider>
	);
}

/**
 * 登记挂载中的工作空间，供插件 API 把会话 cwd 翻成面板真正使用的工作空间键
 * （普通对话两者同值，Team 不同）。
 */
function useMountedActivityWorkspace(workspace: ActivityWorkspace): void {
	const setMounted = useSetAtom(mountedActivityWorkspacesAtom);
	const { id, cwd, runtimeIds } = workspace;
	useEffect(() => {
		const entry = { id, cwd, runtimeIds };
		setMounted((previous) => [entry, ...previous.filter((item) => item.id !== id)]);
		return () => setMounted((previous) => previous.filter((item) => item.id !== id));
	}, [id, cwd, runtimeIds, setMounted]);
}

/** Conversation-page adapter. The generic panel itself never reads conversation state. */
export function ConversationActivityPanel(): JSX.Element {
	const activeSession = useAtomValue(activeSessionAtom);
	const pluginScenario = useActivityPluginScenario();
	const runtimeIds = useActiveSessionRuntimeIds();
	const workspace = useMemo(
		() =>
			createActivityWorkspace(
				activeSession?.cwd ?? "conversation:unbound",
				activeSession?.cwd ?? null,
				runtimeIds,
			),
		[activeSession?.cwd, runtimeIds],
	);
	return <ActivityPanel workspace={workspace} pluginScenario={pluginScenario} />;
}

/** Adapter for non-conversation hosts that intentionally inherit the current plugin scenario. */
export function CurrentScenarioActivityPanel(
	props: Omit<ActivityPanelProps, "pluginScenario">,
): JSX.Element {
	const pluginScenario = useActivityPluginScenario();
	return <ActivityPanel {...props} pluginScenario={pluginScenario} />;
}

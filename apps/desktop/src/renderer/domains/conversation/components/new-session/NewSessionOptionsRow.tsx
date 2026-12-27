import { useState } from "react";
import { AgentModeIconToggle } from "./AgentModeIconToggle";
import { NewSessionAgentSelector } from "./NewSessionAgentSelector";
import { NewSessionSwarmSelector } from "./NewSessionSwarmSelector";
import { NewSessionProjectSelector } from "./project-selector/NewSessionProjectSelector";
import type { ProjectOption, ProjectSelection } from "./project-selector/project-selection";
import type { NewSessionTargetKey } from "./target";
import type { NewSessionSwarmModel } from "./useNewSessionSwarm";

interface NewSessionOptionsRowProps {
	readonly selection: ProjectSelection;
	readonly options: readonly ProjectOption[];
	readonly takenNames: readonly string[];
	readonly creatingProject: boolean;
	readonly onSelectProject: (cwd: string | null) => void;
	readonly onSelectPendingProject: (name: string) => void;
	readonly targetKey?: NewSessionTargetKey | null;
	readonly onSelectTarget?: (targetKey: NewSessionTargetKey | null) => void;
	readonly swarm?: NewSessionSwarmModel;
	/** 窄插槽下项目选择器改挂到输入框下方，这一行只留模式与专家两枚 chip。 */
	readonly showProjectSelector?: boolean;
}

/**
 * hero 与输入框之间的会话前置选项：左边选项目，右边选专家；专家下方的「蜂巢协作」打开蜂巢技能选择舞台。
 */
export function NewSessionOptionsRow({
	selection,
	options,
	takenNames,
	creatingProject,
	onSelectProject,
	onSelectPendingProject,
	targetKey = null,
	onSelectTarget = () => undefined,
	swarm,
	showProjectSelector = true,
}: NewSessionOptionsRowProps): JSX.Element {
	const [swarmOpen, setSwarmOpen] = useState(false);
	return (
		<div className="mx-auto mb-4 flex w-full max-w-2xl items-center gap-2">
			<AgentModeIconToggle />
			{showProjectSelector && (
				<NewSessionProjectSelector
					selection={selection}
					options={options}
					takenNames={takenNames}
					creating={creatingProject}
					onSelectProject={onSelectProject}
					onSelectPendingProject={onSelectPendingProject}
				/>
			)}
			<NewSessionAgentSelector
				selectedKey={targetKey}
				onSelect={onSelectTarget}
				onStartSwarm={swarm ? () => setSwarmOpen(true) : undefined}
			/>
			{swarm ? <NewSessionSwarmSelector {...swarm} open={swarmOpen} onOpenChange={setSwarmOpen} /> : null}
		</div>
	);
}

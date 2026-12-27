import type { SkillInfo } from "@preload/api";
import { type SwarmSkillBee, swarmSkillBee, swarmSkillIconUrl } from "@shared/lib/swarm-skill-bee";
import { inputSegmentsAtom } from "@shared/store/chat-atoms";
import { atom, useAtomValue, useStore } from "jotai";
import { useCallback, useMemo, useState } from "react";
import { useSkillList } from "../../hooks/useSkillList";
import { focusInputEditor, replaceInputSegments } from "../input-bar/editor/inputEditorHandle";
import { swarmSkillInDraft, withSwarmSkill } from "./swarm-choice";

export interface NewSessionSwarmOption {
	readonly name: string;
	readonly label: string;
	readonly description: string;
	/** 输入框 token 与按钮上用的图片 URL；选择器里直接画 `bee`。 */
	readonly icon?: string;
	readonly bee: SwarmSkillBee | null;
}

export interface NewSessionSwarmModel {
	readonly options: readonly NewSessionSwarmOption[];
	/** 草稿里的蜂巢技能：输入框是唯一记录处，`/` 面板与这里始终一致。 */
	readonly selected: NewSessionSwarmOption | null;
	/** 本次会话不用蜂巢。草稿里选了蜂巢技能时以技能为准。 */
	readonly off: boolean;
	readonly onSelect: (name: string | null) => void;
	readonly onOffChange: (off: boolean) => void;
	/** 新建蜂巢技能的表单打开中；关闭后重新读取列表。 */
	readonly creating: boolean;
	readonly onCreatingChange: (creating: boolean) => void;
}

function toOption(skill: SkillInfo): NewSessionSwarmOption {
	const icon = swarmSkillIconUrl(skill);
	return {
		name: skill.name,
		label: skill.alias || skill.name,
		description: skill.description,
		bee: swarmSkillBee(skill),
		...(icon ? { icon } : {}),
	};
}

/** 即将新建的会话如何用蜂巢：已选蜂巢技能、明确不用，或还没决定（由模型按任务判断）。 */
export function useNewSessionSwarm(cwd: string): NewSessionSwarmModel {
	const store = useStore();
	const [creating, setCreating] = useState(false);
	const { items } = useSkillList({ open: !creating, cwd, filter: "", surface: "commandPalette" });
	const options = useMemo(
		() =>
			items
				.filter((skill) => skill.swarmColor !== undefined)
				.sort((a, b) => Number(b.source === "builtin") - Number(a.source === "builtin"))
				.map(toOption),
		[items],
	);
	const namesKey = options.map((option) => option.name).join("\n");
	const names = useMemo(() => new Set(namesKey.split("\n")), [namesKey]);
	const selectedNameAtom = useMemo(() => atom((get) => swarmSkillInDraft(get(inputSegmentsAtom), names)), [names]);
	const selectedName = useAtomValue(selectedNameAtom);
	const [switchedOff, setSwitchedOff] = useState(false);

	const onSelect = useCallback(
		(name: string | null) => {
			const option = options.find((candidate) => candidate.name === name);
			setSwitchedOff(false);
			replaceInputSegments(
				withSwarmSkill(
					store.get(inputSegmentsAtom),
					names,
					option ? { name: option.name, alias: option.label, icon: option.icon } : null,
				),
			);
			focusInputEditor();
		},
		[names, options, store],
	);
	const onOffChange = useCallback(
		(off: boolean) => {
			if (off && swarmSkillInDraft(store.get(inputSegmentsAtom), names)) onSelect(null);
			setSwitchedOff(off);
		},
		[names, onSelect, store],
	);

	return {
		options,
		selected: options.find((option) => option.name === selectedName) ?? null,
		off: switchedOff && selectedName === null,
		onSelect,
		onOffChange,
		creating,
		onCreatingChange: setCreating,
	};
}

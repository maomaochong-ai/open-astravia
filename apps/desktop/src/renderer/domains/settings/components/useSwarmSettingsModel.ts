import { useModelOptions } from "@shared/components/ModelSelect";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	dangerousFlagProblem,
	joinSwarmList,
	parseSwarmList,
	SWARM_BUILTIN_DANGEROUS_COMMAND_FLAGS,
	SWARM_MAX_ACTIVE_WORKERS,
	SWARM_MAX_WORKERS_PER_SWARM,
	type SwarmListEntryProblem,
	sandboxReadOnlyPathProblem,
} from "../swarm-settings";
import type { EditableEntryListLabels } from "./EditableEntryList";
import { recordSettingsUsage } from "./recordSettingsUsage";

const CONFIGURATION_ID = "astravia.swarm";

export interface SwarmSettingsValues {
	readonly enabled: boolean;
	readonly workerDefaultModel: string;
	readonly maxActiveWorkers: number;
	readonly maxWorkersPerSwarm: number;
	readonly dangerousCommandFlags: string;
	readonly sandboxReadOnlyPaths: string;
}

const DEFAULTS: SwarmSettingsValues = {
	enabled: true,
	workerDefaultModel: "",
	maxActiveWorkers: SWARM_MAX_ACTIVE_WORKERS.default,
	maxWorkersPerSwarm: SWARM_MAX_WORKERS_PER_SWARM.default,
	dangerousCommandFlags: joinSwarmList(SWARM_BUILTIN_DANGEROUS_COMMAND_FLAGS),
	sandboxReadOnlyPaths: "",
};

function parseValues(value: Record<string, unknown>): SwarmSettingsValues {
	return {
		enabled: typeof value.enabled === "boolean" ? value.enabled : DEFAULTS.enabled,
		workerDefaultModel: typeof value.workerDefaultModel === "string" ? value.workerDefaultModel : "",
		maxActiveWorkers: typeof value.maxActiveWorkers === "number" ? value.maxActiveWorkers : DEFAULTS.maxActiveWorkers,
		maxWorkersPerSwarm:
			typeof value.maxWorkersPerSwarm === "number" ? value.maxWorkersPerSwarm : DEFAULTS.maxWorkersPerSwarm,
		dangerousCommandFlags:
			typeof value.dangerousCommandFlags === "string" ? value.dangerousCommandFlags : DEFAULTS.dangerousCommandFlags,
		sandboxReadOnlyPaths: typeof value.sandboxReadOnlyPaths === "string" ? value.sandboxReadOnlyPaths : "",
	};
}

export interface SwarmSettingsLabels {
	readonly createSkill: string;
	readonly manageSkills: string;
	readonly enabled: string;
	readonly enabledDescription: string;
	readonly workerDefaultModel: string;
	readonly workerDefaultModelDescription: string;
	readonly followCoordinator: string;
	readonly workerDefaultModelUnavailable: string;
	readonly maxActiveWorkers: string;
	readonly maxActiveWorkersDescription: string;
	readonly maxWorkersPerSwarm: string;
	readonly maxWorkersPerSwarmDescription: string;
	readonly workersSection: string;
	readonly safetySection: string;
	readonly dangerousCommandFlags: string;
	readonly dangerousCommandFlagsDescription: string;
	readonly addFlag: string;
	readonly flagPlaceholder: string;
	readonly sandboxReadOnlyPaths: string;
	readonly sandboxReadOnlyPathsDescription: string;
	readonly addPath: string;
	readonly pathPlaceholder: string;
	readonly entryList: EditableEntryListLabels;
	readonly increase: string;
	readonly decrease: string;
	readonly invalidFlag: string;
	readonly invalidPath: string;
}

export interface SwarmSettingsModel {
	readonly values: SwarmSettingsValues;
	readonly listed: readonly string[];
	readonly customFlags: readonly string[];
	readonly builtinFlags: readonly string[];
	readonly readOnlyPaths: readonly string[];
	readonly workerDefaultModelUnavailable: boolean;
	readonly enabled: boolean;
	readonly labels: SwarmSettingsLabels;
	readonly actions: {
		readonly toggleEnabled: (checked: boolean) => void;
		readonly setWorkerDefaultModel: (key: string | null) => void;
		readonly setMaxActiveWorkers: (value: number) => void;
		readonly setMaxWorkersPerSwarm: (value: number) => void;
		readonly saveFlag: (flag: string, replacing: string | null) => string | null;
		readonly removeFlag: (flag: string) => void;
		readonly saveReadOnlyPath: (path: string, replacing: string | null) => string | null;
		readonly removeReadOnlyPath: (path: string) => void;
	};
}

/** 蜂巢模式设置页的读写模型：直连 `astravia.swarm` 运行时配置，所有改动立即生效。 */
export function useSwarmSettingsModel(): SwarmSettingsModel {
	const { t } = useTranslation("settings");
	const { t: tCommon } = useTranslation("common");
	const [values, setValues] = useState<SwarmSettingsValues>(DEFAULTS);
	const { options: modelOptions } = useModelOptions();

	const load = useCallback(async () => {
		const catalog = await window.astravia.runtimeConfiguration.list();
		const entry = catalog.entries.find((candidate) => candidate.configurationId === CONFIGURATION_ID);
		if (entry && typeof entry.value === "object" && entry.value !== null) {
			setValues(parseValues(entry.value as Record<string, unknown>));
		}
	}, []);

	useEffect(() => {
		void load();
		return window.astravia.runtimeConfiguration.onChanged(() => void load());
	}, [load]);

	const update = useCallback((patch: Partial<SwarmSettingsValues>) => {
		setValues((current) => ({ ...current, ...patch }));
		void window.astravia.runtimeConfiguration.set(CONFIGURATION_ID, patch);
		recordSettingsUsage({ tab: "agent", action: "changed", target: "swarm" });
	}, []);

	const listed = useMemo(() => parseSwarmList(values.dangerousCommandFlags), [values.dangerousCommandFlags]);
	const builtinFlags = useMemo(
		() => SWARM_BUILTIN_DANGEROUS_COMMAND_FLAGS.filter((flag) => listed.includes(flag)),
		[listed],
	);
	const customFlags = useMemo(
		() => listed.filter((flag) => !SWARM_BUILTIN_DANGEROUS_COMMAND_FLAGS.includes(flag)),
		[listed],
	);
	const readOnlyPaths = useMemo(() => parseSwarmList(values.sandboxReadOnlyPaths), [values.sandboxReadOnlyPaths]);
	const workerDefaultModelUnavailable =
		values.workerDefaultModel !== "" && !modelOptions.some((option) => option.key === values.workerDefaultModel);

	const problemText = useCallback(
		(problem: SwarmListEntryProblem, invalid: string) => {
			if (problem === "invalid") return invalid;
			return problem === "duplicate" ? t("swarmSettings.entryDuplicate") : t("swarmSettings.entryListFull");
		},
		[t],
	);

	const saveFlag = useCallback(
		(flag: string, replacing: string | null): string | null => {
			const trimmed = flag.trim();
			const rest = listed.filter((existing) => existing !== replacing);
			const problem = dangerousFlagProblem(trimmed, rest);
			if (problem) return problemText(problem, t("swarmSettings.flagInvalid"));
			const next =
				replacing === null ? [...listed, trimmed] : listed.map((item) => (item === replacing ? trimmed : item));
			update({ dangerousCommandFlags: joinSwarmList(next) });
			return null;
		},
		[listed, problemText, t, update],
	);

	const removeFlag = useCallback(
		(flag: string) => {
			update({ dangerousCommandFlags: joinSwarmList(listed.filter((item) => item !== flag)) });
		},
		[listed, update],
	);

	const saveReadOnlyPath = useCallback(
		(path: string, replacing: string | null): string | null => {
			const trimmed = path.trim();
			const rest = readOnlyPaths.filter((existing) => existing !== replacing);
			const problem = sandboxReadOnlyPathProblem(trimmed, rest);
			if (problem) return problemText(problem, t("swarmSettings.pathInvalid"));
			const next =
				replacing === null
					? [...readOnlyPaths, trimmed]
					: readOnlyPaths.map((item) => (item === replacing ? trimmed : item));
			update({ sandboxReadOnlyPaths: joinSwarmList(next) });
			return null;
		},
		[problemText, readOnlyPaths, t, update],
	);

	const removeReadOnlyPath = useCallback(
		(path: string) => {
			update({ sandboxReadOnlyPaths: joinSwarmList(readOnlyPaths.filter((item) => item !== path)) });
		},
		[readOnlyPaths, update],
	);

	const labels = useMemo<SwarmSettingsLabels>(
		() => ({
			createSkill: t("swarmSettings.createSkill"),
			manageSkills: t("swarmSettings.manageSkills"),
			enabled: t("swarmSettings.enabled"),
			enabledDescription: t("swarmSettings.enabledDesc"),
			workerDefaultModel: t("swarmSettings.workerDefaultModel"),
			workerDefaultModelDescription: t("swarmSettings.workerDefaultModelDesc"),
			followCoordinator: t("swarmSettings.followCoordinator"),
			workerDefaultModelUnavailable: t("swarmSettings.workerDefaultModelUnavailable"),
			maxActiveWorkers: t("swarmSettings.maxActiveWorkers"),
			maxActiveWorkersDescription: t("swarmSettings.maxActiveWorkersDesc"),
			maxWorkersPerSwarm: t("swarmSettings.maxWorkersPerSwarm"),
			maxWorkersPerSwarmDescription: t("swarmSettings.maxWorkersPerSwarmDesc"),
			workersSection: t("section_swarm-workers"),
			safetySection: t("section_swarm-safety"),
			dangerousCommandFlags: t("swarmSettings.dangerousCommandFlags"),
			dangerousCommandFlagsDescription: t("swarmSettings.dangerousCommandFlagsDesc"),
			addFlag: t("swarmSettings.addFlag"),
			flagPlaceholder: t("swarmSettings.flagPlaceholder"),
			sandboxReadOnlyPaths: t("swarmSettings.sandboxReadOnlyPaths"),
			sandboxReadOnlyPathsDescription: t("swarmSettings.sandboxReadOnlyPathsDesc"),
			addPath: t("swarmSettings.addPath"),
			pathPlaceholder: t("swarmSettings.pathPlaceholder"),
			increase: t("swarmSettings.increase"),
			decrease: t("swarmSettings.decrease"),
			invalidFlag: t("swarmSettings.flagInvalid"),
			invalidPath: t("swarmSettings.pathInvalid"),
			entryList: {
				add: t("swarmSettings.addEntry"),
				locked: t("swarmSettings.entryBuiltin"),
				edit: (entry) => t("swarmSettings.editEntry", { entry }),
				remove: (entry) => t("swarmSettings.removeEntry", { entry }),
				save: tCommon("actions.save"),
				cancel: tCommon("actions.cancel"),
			},
		}),
		[t, tCommon],
	);

	return {
		values,
		listed,
		customFlags,
		builtinFlags,
		readOnlyPaths,
		workerDefaultModelUnavailable,
		enabled: values.enabled,
		labels,
		actions: {
			toggleEnabled: (checked) => update({ enabled: checked }),
			setWorkerDefaultModel: (key) => update({ workerDefaultModel: key ?? "" }),
			setMaxActiveWorkers: (value) => update({ maxActiveWorkers: value }),
			setMaxWorkersPerSwarm: (value) => update({ maxWorkersPerSwarm: value }),
			saveFlag,
			removeFlag,
			saveReadOnlyPath,
			removeReadOnlyPath,
		},
	};
}

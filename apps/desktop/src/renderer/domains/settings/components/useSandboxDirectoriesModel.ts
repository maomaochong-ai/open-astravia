import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	EMPTY_SANDBOX_DIRECTORIES,
	MAX_SANDBOX_DIRECTORIES,
	normalizeSandboxDirectories,
	type SandboxDirectories,
	type SandboxDirectoryProblem,
} from "@/shared/sandbox-directories";
import type { EditableEntryListLabels } from "./EditableEntryList";

export type SandboxDirectoryAccess = keyof SandboxDirectories;

export interface SandboxDirectoriesModel {
	readonly directories: SandboxDirectories;
	readonly entryLabels: EditableEntryListLabels;
	/** 保存新目录，或替换 `replacing`；返回不能保存的原因，成功返回 null。 */
	save(access: SandboxDirectoryAccess, path: string, replacing: string | null): Promise<string | null>;
	remove(access: SandboxDirectoryAccess, path: string): void;
	pickFolder(): Promise<string | null>;
}

const PROBLEM_KEYS = {
	invalid: "sandboxDirectories.problemInvalid",
	missing: "sandboxDirectories.problemMissing",
	"not-directory": "sandboxDirectories.problemNotDirectory",
	"too-broad": "sandboxDirectories.problemTooBroad",
	sensitive: "sandboxDirectories.problemSensitive",
} as const satisfies Record<SandboxDirectoryProblem, string>;

export function useSandboxDirectoriesModel(): SandboxDirectoriesModel {
	const { t } = useTranslation(["settings", "common"]);
	const [directories, setDirectories] = useState<SandboxDirectories>(EMPTY_SANDBOX_DIRECTORIES);

	useEffect(() => {
		void window.astravia.config
			.get()
			.then((config) => setDirectories(normalizeSandboxDirectories(config.sandboxDirectories)));
	}, []);

	const update = useCallback(async (access: SandboxDirectoryAccess, paths: readonly string[]) => {
		await window.astravia.config.set({ sandboxDirectories: { [access]: paths } });
		setDirectories((current) => ({ ...current, [access]: paths }));
	}, []);

	const save = useCallback(
		async (access: SandboxDirectoryAccess, path: string, replacing: string | null) => {
			const others = [...directories.readable, ...directories.writable].filter((existing) => existing !== replacing);
			if (others.includes(path)) return t("sandboxDirectories.problemDuplicate");
			const listed = directories[access];
			if (replacing === null && listed.length >= MAX_SANDBOX_DIRECTORIES) return t("sandboxDirectories.problemFull");
			const problem = await window.astravia.config.checkSandboxDirectory(path);
			if (problem) return t(PROBLEM_KEYS[problem]);
			await update(
				access,
				replacing === null
					? [...listed, path]
					: listed.map((existing) => (existing === replacing ? path : existing)),
			);
			return null;
		},
		[directories, t, update],
	);

	const remove = useCallback(
		(access: SandboxDirectoryAccess, path: string) =>
			void update(
				access,
				directories[access].filter((existing) => existing !== path),
			),
		[directories, update],
	);

	const pickFolder = useCallback(() => window.astravia.dialog.selectFolder(), []);

	const entryLabels = useMemo<EditableEntryListLabels>(
		() => ({
			add: t("sandboxDirectories.add"),
			locked: "",
			edit: (entry) => t("sandboxDirectories.edit", { entry }),
			remove: (entry) => t("sandboxDirectories.remove", { entry }),
			save: t("common:actions.save"),
			cancel: t("common:actions.cancel"),
		}),
		[t],
	);

	return { directories, entryLabels, save, remove, pickFolder };
}

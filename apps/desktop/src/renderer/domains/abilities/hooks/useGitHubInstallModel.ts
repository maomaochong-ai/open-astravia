import type {
	GitHubInspection,
	GitHubInstallErrorCode,
	GitHubPluginCandidate,
	GitHubSkillCandidate,
} from "@preload/api";
import { i18n } from "@shared/i18n";
import { ipcErrorMessage } from "@shared/lib/ipc-error";
import { showToast } from "@shared/store/toast-atoms";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type GitHubInstallPhase = "idle" | "inspecting" | "ready" | "installing";

export interface GitHubInstallModel {
	address: string;
	setAddress: (address: string) => void;
	phase: GitHubInstallPhase;
	/** 仓库内容已下载的字节数；还没开始下载时为 0。 */
	receivedBytes: number;
	error: string | null;
	inspection: GitHubInspection | null;
	selected: ReadonlySet<string>;
	toggle: (key: string) => void;
	installed: ReadonlySet<string>;
	failures: ReadonlyMap<string, string>;
	inspect: () => void;
	cancelInspection: () => void;
	install: () => void;
	/** 正在等用户授权的插件；同一时间只有一个。 */
	pendingPlugin: GitHubPluginCandidate | null;
	installPendingPlugin: () => Promise<void>;
	finishPendingPlugin: (installed: boolean) => void;
}

/** 主进程用 `github-install:<code>` 表示已知的失败，其余原样显示。 */
export function gitHubInstallErrorText(reason: unknown): string {
	const message = ipcErrorMessage(reason);
	const code = /github-install:([a-z-]+)/u.exec(message)?.[1] as GitHubInstallErrorCode | undefined;
	return code ? i18n.t(`abilities:github.error.${code}`) : message;
}

export function isSelectablePlugin(candidate: GitHubPluginCandidate): boolean {
	return candidate.status === "ready" && !candidate.preview.blocked;
}

export function isSelectableSkill(candidate: GitHubSkillCandidate): boolean {
	return candidate.status !== "conflict";
}

function selectableKeys(inspection: GitHubInspection): string[] {
	return [
		...inspection.plugins.filter(isSelectablePlugin).map((item) => item.key),
		...inspection.skills.filter(isSelectableSkill).map((item) => item.key),
	];
}

/** 一次「从 GitHub 安装」：检测仓库、勾选、技能直接安装，插件逐个授权后安装。 */
export function useGitHubInstallModel({
	onInstalled,
	onDone,
}: {
	onInstalled: () => void;
	/** 勾选的全部装好了。 */
	onDone: () => void;
}): GitHubInstallModel {
	const [address, setAddressText] = useState("");
	const [phase, setPhase] = useState<GitHubInstallPhase>("idle");
	const [receivedBytes, setReceivedBytes] = useState(0);
	const [error, setError] = useState<string | null>(null);
	const [inspection, setInspection] = useState<GitHubInspection | null>(null);
	const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
	const [installed, setInstalled] = useState<ReadonlySet<string>>(new Set());
	const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map());
	const [queue, setQueue] = useState<readonly string[]>([]);
	/** 当前这次检测；结果回来时若已换成别的，直接丢弃。 */
	const currentId = useRef<string | null>(null);

	const discard = useCallback(() => {
		const id = currentId.current;
		currentId.current = null;
		if (id) void window.astravia.abilities.disposeGitHubInspection(id).catch(() => undefined);
	}, []);
	useEffect(() => discard, [discard]);
	useEffect(
		() =>
			window.astravia.abilities.onGitHubInspectionProgress((progress) => {
				if (progress.id === currentId.current) setReceivedBytes(progress.receivedBytes);
			}),
		[],
	);

	const reset = useCallback(() => {
		discard();
		setPhase("idle");
		setReceivedBytes(0);
		setError(null);
		setInspection(null);
		setSelected(new Set());
		setInstalled(new Set());
		setFailures(new Map());
		setQueue([]);
	}, [discard]);

	const inspect = useCallback(() => {
		if (!address.trim()) return;
		reset();
		const id = crypto.randomUUID();
		currentId.current = id;
		setPhase("inspecting");
		window.astravia.abilities.inspectGitHub(id, address).then(
			(result) => {
				if (currentId.current !== id) return;
				setInspection(result);
				setPhase("ready");
				const keys = selectableKeys(result);
				const [only] = keys;
				if (keys.length !== 1 || !only) return;
				setSelected(new Set([only]));
				// 仓库里就这一个插件，没有什么可挑的，直接进入授权。
				if (result.plugins.length === 1 && result.skills.length === 0 && !result.marketplace) {
					setPhase("installing");
					setQueue([only]);
				}
			},
			(reason: unknown) => {
				if (currentId.current !== id) return;
				currentId.current = null;
				setError(gitHubInstallErrorText(reason));
				setPhase("idle");
			},
		);
	}, [address, reset]);

	const install = useCallback(() => {
		const id = currentId.current;
		if (!id || !inspection || phase !== "ready" || selected.size === 0) return;
		setPhase("installing");
		setFailures(new Map());
		void (async () => {
			const done = new Set(installed);
			const failed = new Map<string, string>();
			const names: string[] = [];
			for (const skill of inspection.skills) {
				if (!selected.has(skill.key) || done.has(skill.key)) continue;
				try {
					await window.astravia.abilities.installFromGitHub(id, skill.key);
					done.add(skill.key);
					names.push(skill.title ?? skill.name);
				} catch (reason) {
					failed.set(skill.key, gitHubInstallErrorText(reason));
				}
			}
			if (names.length > 0) {
				showToast({
					variant: "success",
					message: i18n.t("abilities:github.skillsInstalled", {
						count: names.length,
						names: names.slice(0, 3).join(i18n.t("abilities:updateAll.separator")),
					}),
				});
				onInstalled();
			}
			// 安装途中关掉了舞台：已装好的留下，不再继续问授权。
			if (currentId.current !== id) return;
			setInstalled(done);
			setFailures(failed);
			const plugins = inspection.plugins.filter((item) => selected.has(item.key) && !done.has(item.key));
			if (plugins.length > 0) setQueue(plugins.map((item) => item.key));
			else if (failed.size === 0) onDone();
			else setPhase("ready");
		})();
	}, [inspection, installed, onDone, onInstalled, phase, selected]);

	const pendingPlugin = useMemo(
		() => inspection?.plugins.find((item) => item.key === queue[0]) ?? null,
		[inspection, queue],
	);

	const installPendingPlugin = useCallback(async (): Promise<void> => {
		const id = currentId.current;
		if (!id || !pendingPlugin) return;
		try {
			await window.astravia.abilities.installFromGitHub(id, pendingPlugin.key);
		} catch (reason) {
			throw new Error(gitHubInstallErrorText(reason));
		}
	}, [pendingPlugin]);

	const finishPendingPlugin = useCallback(
		(success: boolean) => {
			const key = queue[0];
			if (!key) return;
			const done = success ? new Set([...installed, key]) : installed;
			const rest = queue.slice(1);
			setInstalled(done);
			setQueue(rest);
			if (success) onInstalled();
			if (rest.length > 0) return;
			if ([...selected].every((item) => done.has(item))) onDone();
			else setPhase("ready");
		},
		[installed, onDone, onInstalled, queue, selected],
	);

	return {
		address,
		setAddress: (next) => {
			setAddressText(next);
			// 地址变了：旧检测结果即使晚到也不能再展示，正在进行的检测立即作废。
			if (currentId.current !== null || inspection || error || phase !== "idle") reset();
		},
		phase,
		receivedBytes,
		error,
		inspection,
		selected,
		toggle: (key) =>
			setSelected((current) => {
				const next = new Set(current);
				if (!next.delete(key)) next.add(key);
				return next;
			}),
		installed,
		failures,
		inspect,
		cancelInspection: reset,
		install,
		pendingPlugin,
		installPendingPlugin,
		finishPendingPlugin,
	};
}

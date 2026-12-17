import type {
	IdentityFileError,
	IdentityFileInspection,
	SshHostFormInput,
	SshHostProbe,
	SshHostSummary,
	WslDistroInfo,
} from "@preload/api-types/ssh";
import { confirmDialogAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IDENTITY_FILE_EXTENSIONS } from "@/shared/ssh-identity-file";

export interface SshHostFormState {
	/** 主机种类：SSH 主机，或本机的一个 WSL 发行版（ADR-0169）。 */
	kind: "ssh" | "wsl";
	/** WSL 发行版名（`kind === "wsl"` 时使用）。 */
	distro: string;
	label: string;
	/** 主机地址：IP、域名，或 ~/.ssh/config 里的别名。 */
	host: string;
	/** 用户名，可空（空则由 ssh config 或本机用户名决定）。 */
	username: string;
	port: string;
	identityFile: string;
	authMethod: "key" | "password";
	password: string;
}

/**
 * 某一行的探测结果。成功、警告与失败都留在行内，不打断用户去看别处。
 * 警告档专门表示「连上了但远端缺工具」：它不是失败，但用户接下来一定会踩到。
 */
export interface SshHostRowMessage {
	tone: "success" | "warning" | "error";
	text: string;
	/** 原始 stderr。默认折叠——它对定位问题有用，但不该当作首行文案。 */
	details?: string;
}

/** 私钥路径检查后给用户看的单行反馈。 */
export interface SshIdentityFileFeedback {
	tone: "muted" | "warning" | "error";
	text: string;
}

type IdentityFileStatus =
	| { kind: "idle" }
	| { kind: "checking" }
	| { kind: "done"; inspection: IdentityFileInspection };

const IDENTITY_FILE_ERROR_KEY = {
	empty: "sshIdentityFileErrorEmpty",
	invalid: "sshIdentityFileErrorInvalid",
	"not-found": "sshIdentityFileErrorNotFound",
	"not-a-file": "sshIdentityFileErrorNotAFile",
	unreadable: "sshIdentityFileErrorUnreadable",
} as const satisfies Record<IdentityFileError, string>;

export interface SshHostsSettingsLabels {
	title: string;
	description: string;
	loading: string;
	section: string;
	add: string;
	addTitle: string;
	editTitle: string;
	save: string;
	cancel: string;
	empty: string;
	emptyHint: string;
	importFromConfig: string;
	importNone: string;
	importDone: string;
	fieldLabel: string;
	fieldLabelHint: string;
	kindSsh: string;
	kindWsl: string;
	fieldDistro: string;
	fieldDistroHint: string;
	/** WSL 发行版下拉的文案。 */
	wsl: {
		label: string;
		hint: string;
		placeholder: string;
		none: string;
		refresh: string;
		showInternal: string;
	};
	fieldHost: string;
	fieldHostHint: string;
	fieldUsername: string;
	fieldUsernameHint: string;
	passwordIgnoresConfigKey: string;
	fieldPort: string;
	fieldIdentityFile: string;
	fieldIdentityFileHint: string;
	identityFilePick: string;
	identityFileDialogTitle: string;
	identityFileFilterPrivateKey: string;
	identityFileFilterAll: string;
	authKey: string;
	authPassword: string;
	fieldPassword: string;
	fieldPasswordHint: string;
	fieldPasswordSavedHint: string;
	test: string;
	testing: string;
	testDetails: string;
	edit: string;
	remove: string;
	removeTitle: string;
	removeConfirm: string;
	statusConnected: string;
	statusUnverifiable: string;
	statusUnknown: string;
}

export interface SshHostsSettingsModel {
	loading: boolean;
	hosts: readonly SshHostSummary[];
	/** 正在编辑的主机 id；`"new"` 表示新增表单展开中；null 表示表单关闭。 */
	editingId: string | "new" | null;
	form: SshHostFormState;
	saving: boolean;
	formError: string | null;
	/** 私钥路径检查结果的就地提示；只作提示，不阻止保存。 */
	identityFileFeedback: SshIdentityFileFeedback | null;
	/** 原生文件选择框打开期间为 true，按钮据此禁用。 */
	identityFilePicking: boolean;
	/** 正在测试的主机 id。按行记录而不是全局布尔，多台主机可各自独立测试。 */
	testingId: string | null;
	rowMessage: Readonly<Record<string, SshHostRowMessage>>;
	importing: boolean;
	/** 本机已安装的 WSL 发行版（含内部发行版，由界面决定是否展示）。 */
	wslDistros: readonly WslDistroInfo[];
	wslDistrosLoading: boolean;
	labels: SshHostsSettingsLabels;
	actions: {
		startAdd: () => void;
		startEdit: (host: SshHostSummary) => void;
		cancelEdit: () => void;
		setForm: (patch: Partial<SshHostFormState>) => void;
		submit: () => Promise<void>;
		pickIdentityFile: () => Promise<void>;
		inspectIdentityFile: () => Promise<void>;
		test: (host: SshHostSummary) => Promise<void>;
		remove: (host: SshHostSummary) => void;
		importFromConfig: () => Promise<void>;
		refreshWslDistros: () => Promise<void>;
	};
}

const EMPTY_FORM: SshHostFormState = {
	kind: "ssh",
	distro: "",
	label: "",
	host: "",
	username: "",
	port: "",
	identityFile: "",
	authMethod: "key",
	password: "",
};

export function useSshHostsSettingsModel(): SshHostsSettingsModel {
	const { t } = useTranslation("settings");
	const setConfirm = useSetAtom(confirmDialogAtom);
	const [loading, setLoading] = useState(true);
	const [hosts, setHosts] = useState<readonly SshHostSummary[]>([]);
	const [editingId, setEditingId] = useState<string | "new" | null>(null);
	const [form, setFormState] = useState<SshHostFormState>(EMPTY_FORM);
	const [saving, setSaving] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	const [identityFilePicking, setIdentityFilePicking] = useState(false);
	const [identityFileStatus, setIdentityFileStatus] = useState<IdentityFileStatus>({ kind: "idle" });
	const inspectSeqRef = useRef(0);
	const formSessionRef = useRef(0);
	const [testingId, setTestingId] = useState<string | null>(null);
	const [rowMessage, setRowMessage] = useState<Record<string, SshHostRowMessage>>({});
	const [importing, setImporting] = useState(false);
	const [wslDistros, setWslDistros] = useState<readonly WslDistroInfo[]>([]);
	const [wslDistrosLoading, setWslDistrosLoading] = useState(true);

	const refresh = useCallback(async () => {
		setHosts(await window.astravia.ssh.listHosts());
	}, []);

	/**
	 * 发行版列表只在需要时读：Windows 上每次 `wsl.exe -l` 都是几百毫秒的进程启动，
	 * 打开设置页就等它没有意义。用户切到「本机 WSL」或打开编辑框时再读。
	 */
	const refreshWslDistros = useCallback(async () => {
		setWslDistrosLoading(true);
		try {
			setWslDistros(await window.astravia.ssh.listWslDistros());
		} catch {
			// 读不到就退化成空列表，用户可以自己填；这里不该拦住新建主机。
			setWslDistros([]);
		} finally {
			setWslDistrosLoading(false);
		}
	}, []);

	useEffect(() => {
		void refresh().finally(() => setLoading(false));
		// 主机状态由后台动作（工具调用、文件树刷新）改变，不经过本页面；没有这条订阅
		// 列表会一直停在打开设置页那一刻的状态上。
		const offHosts = window.astravia.ssh.onHostsChanged(() => void refresh());
		const offStatus = window.astravia.ssh.onHostStatusChanged(({ hostId, status }) => {
			setHosts((previous) => previous.map((host) => (host.id === hostId ? { ...host, status } : host)));
		});
		return () => {
			offHosts();
			offStatus();
		};
	}, [refresh]);

	const setForm = useCallback(
		(patch: Partial<SshHostFormState>) => {
			setFormState((previous) => ({ ...previous, ...patch }));
			// 用户一开始改动就清掉上次的报错，避免旧错误跟着新输入继续显示。
			setFormError(null);
			// 切到 WSL 时补读一次发行版：用户刚点「本机 WSL」就应当看到可选列表。
			if (patch.kind === "wsl") void refreshWslDistros();
		},
		[refreshWslDistros],
	);

	const beginEditSession = useCallback(() => {
		inspectSeqRef.current += 1;
		formSessionRef.current += 1;
	}, []);

	const startAdd = useCallback(() => {
		beginEditSession();
		setFormState(EMPTY_FORM);
		setFormError(null);
		setIdentityFileStatus({ kind: "idle" });
		setEditingId("new");
	}, [beginEditSession]);

	const inspectIdentityPath = useCallback(async (raw: string) => {
		const seq = ++inspectSeqRef.current;
		const value = raw.trim();
		if (value.length === 0) {
			setIdentityFileStatus({ kind: "idle" });
			return;
		}
		setIdentityFileStatus({ kind: "checking" });
		try {
			const inspection = await window.astravia.ssh.inspectIdentityFile(value);
			if (seq !== inspectSeqRef.current) return;
			setIdentityFileStatus({ kind: "done", inspection });
		} catch {
			if (seq !== inspectSeqRef.current) return;
			setIdentityFileStatus({ kind: "done", inspection: { ok: false, resolvedPath: value, error: "unreadable" } });
		}
	}, []);

	const startEdit = useCallback(
		(host: SshHostSummary) => {
			const kind = host.kind === "wsl" ? "wsl" : "ssh";
			beginEditSession();
			setFormState({
				kind,
				distro: kind === "wsl" ? host.target : "",
				label: host.label,
				...splitTarget(kind === "wsl" ? "" : host.target),
				port: host.port === undefined ? "" : String(host.port),
				identityFile: host.identityFile ?? "",
				authMethod: host.authMethod ?? "key",
				password: "",
			});
			setFormError(null);
			setEditingId(host.id);
			if (host.identityFile?.trim()) void inspectIdentityPath(host.identityFile);
			else setIdentityFileStatus({ kind: "idle" });
		},
		[beginEditSession, inspectIdentityPath],
	);

	const cancelEdit = useCallback(() => {
		beginEditSession();
		setEditingId(null);
		setFormError(null);
		setIdentityFileStatus({ kind: "idle" });
	}, [beginEditSession]);

	const pickIdentityFile = useCallback(async () => {
		if (editingId === null || identityFilePicking) return;
		const session = formSessionRef.current;
		setIdentityFilePicking(true);
		try {
			const selected = await window.astravia.dialog.selectFile({
				title: t("sshIdentityFileDialogTitle"),
				defaultPath: form.identityFile.trim() || undefined,
				filters: [
					{ name: t("sshIdentityFileFilterPrivateKey"), extensions: [...IDENTITY_FILE_EXTENSIONS] },
					{ name: t("sshIdentityFileFilterAll"), extensions: ["*"] },
				],
			});
			if (selected === null || session !== formSessionRef.current) return;
			setForm({ identityFile: selected });
			await inspectIdentityPath(selected);
		} catch (error) {
			if (session === formSessionRef.current) setFormError(error instanceof Error ? error.message : String(error));
		} finally {
			setIdentityFilePicking(false);
		}
	}, [editingId, form.identityFile, identityFilePicking, inspectIdentityPath, setForm, t]);

	const inspectIdentityFile = useCallback(async () => {
		await inspectIdentityPath(form.identityFile);
	}, [form.identityFile, inspectIdentityPath]);

	const submit = useCallback(async () => {
		if (editingId === null) return;
		// WSL 发行版没有端口、用户名与认证方式：target 就是发行版名，其余字段一律不带。
		const input: SshHostFormInput =
			form.kind === "wsl"
				? (() => {
						const distro = form.distro.trim();
						return { kind: "wsl" as const, target: distro, label: form.label.trim() || distro };
					})()
				: (() => {
						const port = form.port.trim();
						const target = composeTarget(form.username, form.host);
						return {
							label: form.label.trim() || target,
							target,
							...(port ? { port: Number(port) } : {}),
							...(form.authMethod === "password"
								? { authMethod: "password" as const, ...(form.password ? { password: form.password } : {}) }
								: form.identityFile.trim()
									? { identityFile: form.identityFile.trim() }
									: {}),
						};
					})();
		setSaving(true);
		setFormError(null);
		try {
			if (editingId === "new") await window.astravia.ssh.createHost(input);
			else await window.astravia.ssh.updateHost({ ...input, id: editingId });
			beginEditSession();
			setEditingId(null);
			await refresh();
		} catch (error) {
			// 表单保持打开且保留已输入内容：让用户在原地改，而不是重填一遍。
			setFormError(toMessage(error));
		} finally {
			setSaving(false);
		}
	}, [beginEditSession, editingId, form, refresh]);

	const test = useCallback(
		async (host: SshHostSummary) => {
			setTestingId(host.id);
			setRowMessage((previous) => {
				const { [host.id]: _removed, ...rest } = previous;
				return rest;
			});
			try {
				const outcome = classifyProbe(await window.astravia.ssh.testHost(host.id));
				/*
				 * 连上了就只说成功。缺 git / rg 时此前会附加一句「相关功能会不可用」——实测这类
				 * 提示被读成「连接有问题」，用户会回头排查一台其实好好的机器；而缺什么工具本来
				 * 就会在真正用到时由工具自己报错。这里只保留「连接成功（平台）」。
				 */
				const message: SshHostRowMessage =
					outcome.kind === "failed"
						? { tone: "error", text: t("sshTestFailed"), details: outcome.details }
						: { tone: "success", text: t("sshTestOk", { platform: outcome.platform }) };
				setRowMessage((previous) => ({ ...previous, [host.id]: message }));
			} catch (error) {
				setRowMessage((previous) => ({
					...previous,
					[host.id]: { tone: "error", text: t("sshTestFailed"), details: toMessage(error) },
				}));
			} finally {
				setTestingId(null);
			}
		},
		[t],
	);

	const remove = useCallback(
		(host: SshHostSummary) => {
			setConfirm({
				title: t("sshRemoveTitle"),
				message: t("sshRemoveConfirm", { name: host.label }),
				confirmLabel: t("sshRemove"),
				variant: "danger",
				onConfirm: () => {
					void window.astravia.ssh
						.removeHost(host.id)
						.then(() => refresh())
						.catch((error: unknown) => {
							// 主机仍被项目引用是最常见的失败，原因要让用户看见而不是静默失败。
							setRowMessage((previous) => ({
								...previous,
								[host.id]: { tone: "error", text: toMessage(error) },
							}));
						});
				},
			});
		},
		[refresh, setConfirm, t],
	);

	const importFromConfig = useCallback(async () => {
		setImporting(true);
		try {
			const aliases = await window.astravia.ssh.listConfigAliases();
			const added = await window.astravia.ssh.importFromConfig(aliases);
			await refresh();
			setConfirm({
				title: t("sshImportFromConfig"),
				message: added.length === 0 ? t("sshImportNone") : t("sshImportDone", { count: added.length }),
				variant: "default",
				onConfirm: () => {},
			});
		} finally {
			setImporting(false);
		}
	}, [refresh, setConfirm, t]);

	const labels = useMemo<SshHostsSettingsLabels>(
		() => ({
			title: t("tabSshHosts"),
			description: t("sshHostsDescription"),
			loading: t("loading"),
			section: t("section_ssh-hosts-list"),
			add: t("sshAddHost"),
			addTitle: t("sshAddHost"),
			editTitle: t("sshEditHost"),
			save: t("sshSaveHost"),
			cancel: t("cancel"),
			empty: t("sshHostsEmpty"),
			emptyHint: t("sshHostsEmptyHint"),
			importFromConfig: t("sshImportFromConfig"),
			importNone: t("sshImportNone"),
			importDone: t("sshImportDone", { count: 0 }),
			fieldLabel: t("sshFieldLabel"),
			fieldLabelHint: t("sshFieldLabelHint"),
			kindSsh: t("sshKindSsh"),
			kindWsl: t("sshKindWsl"),
			fieldDistro: t("sshFieldDistro"),
			fieldDistroHint: t("sshFieldDistroHint"),
			wsl: {
				label: t("wslDistroLabel"),
				hint: t("wslDistroHint"),
				placeholder: t("wslDistroPlaceholder"),
				none: t("wslDistroNone"),
				refresh: t("wslDistroRefresh"),
				showInternal: t("wslDistroShowInternal"),
			},
			fieldHost: t("sshFieldHost"),
			fieldHostHint: t("sshFieldHostHint"),
			fieldUsername: t("sshFieldUsername"),
			fieldUsernameHint: t("sshFieldUsernameHint"),
			passwordIgnoresConfigKey: t("sshPasswordIgnoresConfigKey"),
			fieldPort: t("sshFieldPort"),
			fieldIdentityFile: t("sshFieldIdentityFile"),
			fieldIdentityFileHint: t("sshFieldIdentityFileHint"),
			identityFilePick: t("sshIdentityFilePick"),
			identityFileDialogTitle: t("sshIdentityFileDialogTitle"),
			identityFileFilterPrivateKey: t("sshIdentityFileFilterPrivateKey"),
			identityFileFilterAll: t("sshIdentityFileFilterAll"),
			authKey: t("sshAuthKey"),
			authPassword: t("sshAuthPassword"),
			fieldPassword: t("sshFieldPassword"),
			fieldPasswordHint: t("sshFieldPasswordHint"),
			fieldPasswordSavedHint: t("sshFieldPasswordSavedHint"),
			test: t("sshTest"),
			testing: t("sshTesting"),
			testDetails: t("sshTestDetails"),
			edit: t("sshEditHost"),
			remove: t("sshRemove"),
			removeTitle: t("sshRemoveTitle"),
			removeConfirm: t("sshRemoveConfirm", { name: "" }),
			statusConnected: t("sshStatusConnected"),
			statusUnverifiable: t("sshStatusUnverifiable"),
			statusUnknown: t("sshStatusUnknown"),
		}),
		[t],
	);

	const identityFileFeedback = useMemo<SshIdentityFileFeedback | null>(() => {
		if (identityFileStatus.kind === "idle") return null;
		if (identityFileStatus.kind === "checking") return { tone: "muted", text: t("sshIdentityFileChecking") };
		const { inspection } = identityFileStatus;
		if (!inspection.ok) {
			return { tone: "error", text: t(IDENTITY_FILE_ERROR_KEY[inspection.error ?? "unreadable"]) };
		}
		if (inspection.warning === "permissions-too-open") {
			return { tone: "warning", text: t("sshIdentityFileWarningPermissions") };
		}
		return { tone: "muted", text: t("sshIdentityFileOk", { path: inspection.resolvedPath }) };
	}, [identityFileStatus, t]);

	return {
		loading,
		hosts,
		editingId,
		form,
		saving,
		formError,
		identityFileFeedback,
		identityFilePicking,
		testingId,
		rowMessage,
		importing,
		wslDistros,
		wslDistrosLoading,
		labels,
		actions: {
			startAdd,
			startEdit,
			cancelEdit,
			setForm,
			submit,
			pickIdentityFile,
			inspectIdentityFile,
			test,
			remove,
			importFromConfig,
			refreshWslDistros,
		},
	};
}

/**
 * 探测结果分三种情况，供调用方挑文案。
 *
 * 判定与文案分开：i18n 的 key 是字面量类型，把 `t` 当参数透传过不了类型检查；拆开
 * 之后这段判断也能独立测试。
 *
 * 「连上了但缺工具」必须与「连上了」区分开：远端没有 git 时用户照样能建项目、能读写
 * 文件，只是 Agent 跑 git 会失败——报成连接失败会让他去查一台其实好好的机器。
 */
export type SshProbeOutcome =
	| { kind: "failed"; details: string }
	| { kind: "ok"; platform: string }
	| { kind: "ok-missing-tools"; platform: string; tools: string };

export function classifyProbe(probe: SshHostProbe): SshProbeOutcome {
	if (!probe.ok) return { kind: "failed", details: probe.error };
	const platform = [probe.os, probe.arch].filter(Boolean).join(" ");
	const missing = [probe.hasGit ? "" : "git", probe.hasRipgrep ? "" : "rg"].filter((tool) => tool.length > 0);
	if (missing.length === 0) return { kind: "ok", platform };
	// 用半角逗号分隔：这个列表会直接拼进中英文两种文案，顿号在英文句子里不成立。
	return { kind: "ok-missing-tools", platform, tools: missing.join(", ") };
}

/** `user@host` 拆成两个输入框；别名或纯主机名没有用户名。 */
export function splitTarget(target: string): { host: string; username: string } {
	const at = target.lastIndexOf("@");
	return at <= 0 ? { host: target, username: "" } : { username: target.slice(0, at), host: target.slice(at + 1) };
}

export function composeTarget(username: string, host: string): string {
	const name = username.trim();
	return name ? `${name}@${host.trim()}` : host.trim();
}

function toMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

import type { BuiltinMcpLabelKey } from "@domains/settings/mcp/builtin-mcp-presets";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	loadMcpTools,
	type McpReferenceServer,
	type McpToolsState,
	peekMcpTools,
	toMcpReferenceServers,
} from "./mcp-references";

export type McpReferenceList =
	/** 设置里没打开：面板保持原样。 */
	{ readonly enabled: false } | { readonly enabled: true; readonly servers: readonly McpReferenceServer[] };

const DISABLED: McpReferenceList = { enabled: false };

/**
 * 每次展开都重读设置与服务列表：开关改完下次打开就生效，项目里新加的服务也能立刻看到。
 * 只读配置文件，不连接任何服务。
 */
export function useMcpReferenceServers(open: boolean, cwd: string | undefined): McpReferenceList {
	const { t } = useTranslation("settings");
	const [state, setState] = useState<McpReferenceList>(DISABLED);

	useEffect(() => {
		if (!open) return;
		let cancelled = false;
		void (async () => {
			const config = await window.astravia.config.get();
			if (config.inputMcpReferences !== true) {
				if (!cancelled) setState(DISABLED);
				return;
			}
			const entries = await window.astravia.mcp.listReferenceable(cwd);
			if (!cancelled) {
				setState({ enabled: true, servers: toMcpReferenceServers(entries, (key: BuiltinMcpLabelKey) => t(key)) });
			}
		})().catch((error: unknown) => {
			console.warn("[useMcpReferenceServers] read MCP servers failed", error);
			if (!cancelled) setState(DISABLED);
		});
		return () => {
			cancelled = true;
		};
	}, [cwd, open, t]);

	return state;
}

/** 下钻后才取这个服务的工具；结果进模块级缓存，见 loadMcpTools。 */
export function useMcpTools(server: McpReferenceServer | null, cwd: string | undefined): McpToolsState {
	const [state, setState] = useState<McpToolsState>({ status: "loading" });

	useEffect(() => {
		if (!server) return;
		const cached = peekMcpTools(server, cwd);
		if (cached) {
			setState({ status: "ready", tools: cached });
			return;
		}
		let cancelled = false;
		setState({ status: "loading" });
		loadMcpTools(server, cwd).then(
			(tools) => {
				if (!cancelled) setState({ status: "ready", tools });
			},
			(error: unknown) => {
				if (!cancelled) setState({ status: "error", message: readableError(error) });
			},
		);
		return () => {
			cancelled = true;
		};
	}, [cwd, server]);

	return useMemo(() => (server ? state : { status: "loading" }), [server, state]);
}

/** Electron 会给 IPC 错误套一层「Error invoking remote method …: Error: 」，用户只需要看原因。 */
function readableError(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
}

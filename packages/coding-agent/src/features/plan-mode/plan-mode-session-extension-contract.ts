import type { SessionEvent } from "@astravia/runtime-core";
import {
	defineSessionExtensionEndpoint,
	defineSessionExtensionObservation,
} from "@astravia/runtime-core/session-extensions";
import { Value } from "@sinclair/typebox/value";
import {
	CODING_AGENT_PLAN_MODE_EXTENSION_ID,
	type CodingAgentPermissionMode,
	type CodingAgentPlanModeState,
} from "./contracts.js";
import { CodingAgentPlanModeStateSchema } from "./plan-mode-snapshot.js";
import type { SwarmAccessRole } from "./plan-mode-tool-policy.js";

export interface CodingAgentSwarmRoleVerifier {
	readonly cwd: string;
	readonly copies: readonly { readonly worker: string; readonly cwd: string }[];
}

export interface CodingAgentSwarmRoleClaims {
	readonly cwd: string;
	readonly paths: readonly string[];
}

/** 宿主读取当前权限模式与最近一份计划。 */
export const CODING_AGENT_PLAN_MODE_STATE_READ = defineSessionExtensionEndpoint<void, CodingAgentPlanModeState>(
	CODING_AGENT_PLAN_MODE_EXTENSION_ID,
	"read",
);

/** 用户手势切换权限模式；模型自身只能经 `exit_plan_mode` 的审批放宽，不能调用这里。 */
export const CODING_AGENT_PERMISSION_MODE_SET = defineSessionExtensionEndpoint<
	{ readonly permissionMode: CodingAgentPermissionMode },
	CodingAgentPlanModeState
>(CODING_AGENT_PLAN_MODE_EXTENSION_ID, "set-permission-mode");

/**
 * 宿主设置会话的蜂巢访问角色：开巢后的普通会话成为只读协调者，只读工蜂/核实者走只读 profile，
 * 通用工蜂隐藏协调者工具。传 `role: null` 解除。
 */
export const CODING_AGENT_SWARM_ROLE_SET = defineSessionExtensionEndpoint<
	{
		readonly role: SwarmAccessRole | null;
		readonly verifier?: CodingAgentSwarmRoleVerifier;
		readonly claims?: CodingAgentSwarmRoleClaims;
	},
	{ readonly role: SwarmAccessRole | null }
>(CODING_AGENT_PLAN_MODE_EXTENSION_ID, "set-swarm-role");

export const CODING_AGENT_PLAN_MODE_OBSERVATION = defineSessionExtensionObservation<CodingAgentPlanModeState>(
	CODING_AGENT_PLAN_MODE_EXTENSION_ID,
	"changed",
);

/** 在宿主协议边界识别并校验 Plan Mode 观察；其他扩展事件返回 undefined。 */
export function readCodingAgentPlanModeObservation(event: SessionEvent): CodingAgentPlanModeState | undefined {
	if (
		event.type !== "session.extension" ||
		event.extensionId !== CODING_AGENT_PLAN_MODE_OBSERVATION.extensionId ||
		event.event !== CODING_AGENT_PLAN_MODE_OBSERVATION.event ||
		!Value.Check(CodingAgentPlanModeStateSchema, event.payload)
	) {
		return undefined;
	}
	return event.payload.plan
		? { permissionMode: event.payload.permissionMode, plan: { ...event.payload.plan } }
		: { permissionMode: event.payload.permissionMode };
}

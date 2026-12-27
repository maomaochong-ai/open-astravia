export type SandboxPathCapability = "file.read" | "file.write";

/**
 * 命令工具在单次调用上申请的提权档位（ADR-0178）。
 * - network：只放开网络，文件限制与敏感路径拒绝规则不变。
 * - unsandboxed：这一条命令不套沙箱，走完全访问的执行路径。
 */
export type SandboxCommandEscalation = "network" | "unsandboxed";

export type SandboxPermissionCapability = SandboxPathCapability | SandboxCommandEscalation;

export type SandboxPermissionDecision = "deny" | "allow_once" | "allow_session";

/** 工具越过工作区读写某个路径。 */
export interface SandboxPathPermissionRequest {
	capability: SandboxPathCapability;
	toolName: string;
	target: string;
	resolvedTarget: string;
	grantRoot?: string;
	reason: string;
	command?: string;
}

/** 命令工具为一条命令申请提权。 */
export interface SandboxCommandEscalationRequest {
	capability: SandboxCommandEscalation;
	toolName: string;
	command: string;
	cwd: string;
	/** 模型给出的申请原因，原样展示给用户。 */
	justification: string;
	/**
	 * unsandboxed 的会话级授权只认这个程序（命令里写的第一个程序，原样比较）。
	 * 命令不是单个简单命令时没有值，此时只能本次允许。
	 */
	program?: string;
}

export type SandboxPermissionRequest = SandboxPathPermissionRequest | SandboxCommandEscalationRequest;

export interface SandboxShellGrant {
	allowReadRoots: string[];
	allowWriteRoots: string[];
	/** 用户为这条命令批准的提权；缺省即默认沙箱。 */
	escalation?: SandboxCommandEscalation;
}

export interface SandboxSessionGrantEntry {
	id: string;
	sessionId: string;
	toolName: string;
	capability: SandboxPermissionCapability;
	/** 授权覆盖的范围：路径权限为根目录，unsandboxed 为程序，network 为空串（本会话所有命令）。 */
	grantRoot: string;
	firstTarget: string;
	createdAt: number;
}

import type { RuntimeConfigurationSnapshotSource } from "@astravia/runtime-core/configuration";
import type {
	SandboxPathPermissionRequest,
	SandboxPermissionRequest,
	SandboxSessionGrantEntry,
	SandboxShellGrant,
} from "@astravia/runtime-core/sandbox";
import type { BackgroundCommandService, CodingToolRegistration } from "@astravia/runtime-tools";
import type { ConversationScenario } from "../../profiles/index.js";

export interface CodingAgentSandboxWorkspacePathAccess {
	readonly allowed: boolean;
	readonly workspaceRoot: string;
	readonly targetPath: string;
	readonly targetBoundary: string;
}

export interface CodingAgentSandboxHostServices {
	resolveWorkspacePathAccess(
		requestedPath: string,
		workspaceCwd: string,
	): Promise<CodingAgentSandboxWorkspacePathAccess>;
	assertPathNotDenied(targetPath: string, toolName: string): void;
	/** 递归搜索的根覆盖了敏感目录时拒绝：搜索会进入它，与直接访问它等价。 */
	assertSearchRootNotDenied(rootPath: string, toolName: string): void;
	collectShellWritePermissionRequests(command: string, cwd: string): SandboxPathPermissionRequest[];
	/** 默认沙箱是否断网；不断网的平台上 network 提权无需审批。 */
	readonly restrictsNetwork: boolean;
	/** unsandboxed 会话级授权认的程序；命令不是单个简单命令时为 undefined。 */
	resolveCommandProgram(command: string): string | undefined;
	isDeniedPath(targetPath: string): boolean;
	findSessionGrant(sessionId: string, request: SandboxPermissionRequest): SandboxSessionGrantEntry | undefined;
	addSessionGrant(sessionId: string, request: SandboxPermissionRequest): SandboxSessionGrantEntry;
	/**
	 * read 越过 cwd 时，目标边界是否落在本会话额外可读的根目录里（如同空间兄弟项目，ADR-0159）。
	 * 命中则免确认读取；未实现或未命中时走原有授权流程。
	 */
	findSessionReadRoot?(sessionId: string, targetBoundary: string): Promise<string | undefined>;
	/** 目标是否在本会话的大结果目录里：路径由应用给出，只读工具可直接读，不受拒绝列表限制。 */
	isSessionResultPath(targetBoundary: string): Promise<boolean>;
	/** 用户在设置里长期放行的工作区外目录（已取 realpath，ADR-0190）；命中则不再询问。 */
	resolveUserDirectories(): Promise<{ readonly readable: readonly string[]; readonly writable: readonly string[] }>;
	/** 目标是否在其中某个目录里。 */
	isInsideDirectories(targetBoundary: string, directories: readonly string[]): boolean;
	runWithShellGrant<T>(cwd: string, grant: SandboxShellGrant, callback: () => Promise<T>): Promise<T>;
}

export interface CodingAgentSandboxHostOptions {
	readonly windowsSandboxHostPath?: string;
	readonly linuxBubblewrapPath?: string;
	readonly macosSandboxExecPath?: string;
	readonly scope?: CodingAgentSandboxScope;
}

/**
 * How one session's OS sandbox differs from the default of "write the working directory, read
 * everything but the sensitive list". Applies on macOS and Linux.
 */
export interface CodingAgentSandboxScope {
	/**
	 * When set, commands may write only inside these absolute paths (and temp directories), not the
	 * working directory. Read before each command, with that command and its working directory.
	 */
	readonly writableRoots?: (command: { readonly command: string; readonly cwd: string }) => readonly string[];
	/** Absolute or `~/` paths commands may read but not write; those under the home also show under the sandbox's home. */
	readonly readOnlyPaths?: readonly string[];
}

export interface CodingAgentSandboxToolSet {
	readonly read: CodingToolRegistration;
	readonly write: CodingToolRegistration;
	readonly edit: CodingToolRegistration;
	readonly command: CodingToolRegistration;
	readonly hostServices: CodingAgentSandboxHostServices;
}

export interface CodingAgentSandboxEnvironment {
	createToolSet(options: CodingAgentSandboxHostOptions): CodingAgentSandboxToolSet | undefined;
}

export interface CodingAgentSessionExecutionEnvironmentContext {
	readonly sessionId: string;
	readonly cwd: string;
	readonly agentDir?: string;
	readonly scenario: ConversationScenario;
	readonly env?: Readonly<Record<string, string>>;
	readonly configurationSource?: RuntimeConfigurationSnapshotSource;
}

/** Session 独占的命令 Tool 与后台任务宿主；任务控制 Tool、产品模式和激活策略不属于该环境。 */
export interface CodingAgentSessionExecutionEnvironment {
	readonly registrations: readonly CodingToolRegistration[];
	readonly backgroundService: BackgroundCommandService;
	readonly sandbox: CodingAgentSandboxEnvironment;
	dispose(): void | Promise<void>;
}

export type CodingAgentSessionExecutionEnvironmentFactory = (
	context: CodingAgentSessionExecutionEnvironmentContext,
) => CodingAgentSessionExecutionEnvironment | Promise<CodingAgentSessionExecutionEnvironment>;

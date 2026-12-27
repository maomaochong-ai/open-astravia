import type { RuntimeConfigurationSnapshotSource } from "@astravia/runtime-core/configuration";
import type { CodingToolRegistration } from "@astravia/runtime-tools";
import {
	createNodeSandboxHost,
	getSandboxShellGrant,
	type NodeSandboxHost,
	type NodeSandboxHostOptions,
} from "../../sandbox/index.js";
import {
	createForegroundCommandToolExecutor,
	type ForegroundCommandOperations,
} from "../shared/foreground-command-executor.js";
import { createBashToolRegistration } from "../tools/bash/index.js";
import { createEditToolRegistration, type EditPathPolicy } from "../tools/edit/index.js";
import { createReadToolRegistration, type ReadToolOptions } from "../tools/read/index.js";
import { createShellToolRegistration } from "../tools/shell/index.js";
import { createWriteToolRegistration, type WritePathPolicy } from "../tools/write/index.js";

export interface NodeSandboxCodingToolEnvironmentOptions extends NodeSandboxHostOptions {
	readonly cwd: string;
	readonly environment?: () => Readonly<Record<string, string | undefined>>;
	readonly protectedDirectories?: readonly string[];
	readonly editPathPolicy: EditPathPolicy;
	readonly writePathPolicy: WritePathPolicy;
	readonly configurationSource?: RuntimeConfigurationSnapshotSource;
	readonly readOptions?: Pick<ReadToolOptions, "binaryContentHint" | "preserveFullText" | "readPdf">;
	/** 用户批准 unsandboxed 的那条命令走的执行路径：宿主完全访问模式下的命令执行。 */
	readonly unsandboxedCommandOperations: ForegroundCommandOperations;
}

export interface NodeSandboxCodingToolEnvironment {
	readonly read: CodingToolRegistration;
	readonly write: CodingToolRegistration;
	readonly edit: CodingToolRegistration;
	readonly command: CodingToolRegistration;
	readonly hostServices: NodeSandboxHost;
}

/** Creates the concrete Node tools that may be exposed by a Session sandbox policy. */
export function createNodeSandboxCodingToolEnvironment(
	options: NodeSandboxCodingToolEnvironmentOptions,
): NodeSandboxCodingToolEnvironment | undefined {
	const hostServices = createNodeSandboxHost(options);
	if (!hostServices) return undefined;
	const sandboxed = hostServices.commandOperations;
	const unsandboxed = options.unsandboxedCommandOperations;
	const operations: ForegroundCommandOperations = {
		exec: (command, cwd, execOptions) =>
			(getSandboxShellGrant(cwd)?.escalation === "unsandboxed" ? unsandboxed : sandboxed).exec(
				command,
				cwd,
				execOptions,
			),
	};
	const executor = createForegroundCommandToolExecutor({
		operations,
		environment: options.environment,
		protectedDirectories: options.protectedDirectories,
	});
	const command =
		hostServices.platform === "win32"
			? createShellToolRegistration(options.cwd, { executor })
			: createBashToolRegistration(options.cwd, { executor });

	return {
		read: createReadToolRegistration(options.cwd, {
			...options.readOptions,
			configurationSource: options.configurationSource,
		}),
		write: createWriteToolRegistration(options.cwd, { pathPolicy: options.writePathPolicy }),
		edit: createEditToolRegistration(options.cwd, { pathPolicy: options.editPathPolicy }),
		command,
		hostServices,
	};
}

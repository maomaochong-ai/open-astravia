import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
	type CodingAgentSessionExecutionEnvironmentFactory,
	type CodingAgentToolEnvironmentFactory,
	createCodingAgentEditPathPolicy,
	createCodingAgentSessionCommandEnvironment,
	createCodingAgentWritePathPolicy,
} from "@astravia/coding-agent/composition";
import { CONFIG_DIR_NAME, getKnowledgeDir, getUserSkillsDir } from "@astravia/coding-agent/config";
import { CODING_AGENT_READ_TOOL_OPTIONS } from "@astravia/coding-agent/host";
import type { SettingsRuntime } from "@astravia/coding-agent/settings";
import {
	createNodeFileToolRegistrations,
	createNodeHostCodingToolEnvironment,
	createNodeHostSessionCommandEnvironment,
	createNodePathBoundaryClassifier,
	createNodePdfTextReader,
	createNodeSandboxCodingToolEnvironment,
	createNodeShellEnvironment,
	getNodeShellCommandPrefix,
	resolveNodeShell,
} from "@astravia/runtime-node/coding";

/**
 * `read` 直读 PDF：文本层优先，扫不动走 OCR。懒建，只影响真的读到 `.pdf` 的那一次调用。
 */
let pdfTextReaderLazy: ((absolutePath: string) => Promise<string | null>) | undefined;
const pdfTextReader = (absolutePath: string): Promise<string | null> => {
	pdfTextReaderLazy ??= createNodePdfTextReader();
	return pdfTextReaderLazy(absolutePath);
};

export interface CliCodingAgentToolEnvironmentOptions {
	readonly agentDir: string;
	readonly settings: SettingsRuntime;
}

/** CLI Composition Root selection of Coding Agent's Node tool implementations. */
export function createCliCodingAgentToolEnvironmentFactory(
	options: CliCodingAgentToolEnvironmentOptions,
): CodingAgentToolEnvironmentFactory {
	return (context) => {
		const host = createCliNodeToolHost(context.cwd, context.agentDir, options);
		return createNodeHostCodingToolEnvironment({
			cwd: context.cwd,
			toolsDirectory: host.toolsDirectory,
			resolveShell: host.resolveShell,
			environment: host.environment,
			protectedDirectories: host.protectedCommandDirectories,
			editPathPolicy: host.editPathPolicy,
			writePathPolicy: host.writePathPolicy,
			configurationSource: context.configurationSource,
			readOptions: { ...CODING_AGENT_READ_TOOL_OPTIONS, readPdf: pdfTextReader },
		});
	};
}

/** CLI Composition Root selection of Session-local command and sandbox implementations. */
export function createCliCodingAgentSessionExecutionEnvironmentFactory(
	options: CliCodingAgentToolEnvironmentOptions,
): CodingAgentSessionExecutionEnvironmentFactory {
	return (context) => {
		const host = createCliNodeToolHost(context.cwd, context.agentDir, options);
		const command = createNodeHostSessionCommandEnvironment({
			cwd: context.cwd,
			resolveShell: host.resolveShell,
			environment: host.environment,
			sessionEnvironment: createCodingAgentSessionCommandEnvironment(context.sessionId, context.env),
			protectedDirectories: host.protectedCommandDirectories,
		});
		return {
			registrations: [
				...createNodeFileToolRegistrations({
					cwd: context.cwd,
					editPathPolicy: host.editPathPolicy,
					writePathPolicy: host.writePathPolicy,
					configurationSource: context.configurationSource,
					readOptions: { ...CODING_AGENT_READ_TOOL_OPTIONS, readPdf: pdfTextReader },
				}),
				...command.registrations,
			],
			backgroundService: command.backgroundService,
			sandbox: {
				createToolSet: (sandboxOptions) =>
					createNodeSandboxCodingToolEnvironment({
						...sandboxOptions,
						cwd: context.cwd,
						resolveShell: host.resolveShell,
						environment: command.commandEnvironment,
						unsandboxedCommandOperations: command.commandOperations,
						protectedDirectories: host.protectedCommandDirectories,
						editPathPolicy: host.editPathPolicy,
						writePathPolicy: host.writePathPolicy,
						configurationSource: context.configurationSource,
						readOptions: { ...CODING_AGENT_READ_TOOL_OPTIONS, readPdf: pdfTextReader },
					}),
			},
			dispose: () => command.dispose(),
		};
	};
}

function createCliNodeToolHost(
	cwd: string,
	configuredAgentDir: string | undefined,
	options: CliCodingAgentToolEnvironmentOptions,
) {
	const agentDir = configuredAgentDir ?? options.agentDir;
	const settingsPath = join(agentDir, "settings.json");
	const toolsDirectory = join(agentDir, "bin");
	const protectedCommandDirectories = [
		resolve(agentDir, "skills"),
		resolve(getUserSkillsDir()),
		resolve(cwd, CONFIG_DIR_NAME, "skills"),
	];
	const pathClassifier = createNodePathBoundaryClassifier({
		readOnlyDirectories: [
			...protectedCommandDirectories,
			resolve(homedir(), ".agents", "skills"),
			resolve(cwd, ".agents", "skills"),
		],
		managedDirectory: join(getKnowledgeDir(), "wiki"),
	});
	const boundaries = {
		isProtectedSkillPath: pathClassifier.isReadOnlyPath,
		isKnowledgeWikiPath: pathClassifier.isManagedPath,
	};
	const resolveShell = () => {
		const shell = resolveNodeShell({ customShellPath: options.settings.getShellPath(), settingsPath });
		return { ...shell, commandPrefix: getNodeShellCommandPrefix(shell.executable) };
	};

	return {
		toolsDirectory,
		resolveShell,
		environment: () => createNodeShellEnvironment(toolsDirectory),
		protectedCommandDirectories,
		editPathPolicy: createCodingAgentEditPathPolicy(boundaries),
		writePathPolicy: createCodingAgentWritePathPolicy(boundaries),
	};
}

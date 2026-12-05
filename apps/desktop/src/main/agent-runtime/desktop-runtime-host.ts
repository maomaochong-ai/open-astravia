import {
	type PromptRequest,
	RuntimeHost,
	type RuntimeHostOptions,
	type RuntimeQueuePromptIfRunningOutcome,
	type RuntimeTurnPromptOutcome,
} from "@astravia/runtime-core";
import { getAvailableLinuxBubblewrapPath, getAvailableMacosSandboxExecPath } from "../sandbox/capability.js";
import { resolveWindowsSandboxHostBinary } from "../sandbox/windows-binary-resolver.js";

/** 在 prompt 进入 RuntimeHost 前补充产品侧上下文；实现不得抛错，失败时原样返回。 */
export type DesktopPromptRequestDecorator = (sessionId: string, request: PromptRequest) => Promise<PromptRequest>;

/**
 * 桌面进程的 RuntimeHost。
 *
 * 窗口、手机远程、自动化、Team 成员的轮次都经同一个实例的这几个入口进入，所以产品侧
 * 每轮上下文（如同空间兄弟项目，）在这里统一补，而不是散落到每个调用方。
 */
export interface DesktopRuntimeHostOptions extends RuntimeHostOptions {
	readonly decoratePromptRequest: DesktopPromptRequestDecorator;
}

export class DesktopRuntimeHost extends RuntimeHost {
	private readonly decoratePromptRequest: DesktopPromptRequestDecorator;

	constructor({ decoratePromptRequest, ...options }: DesktopRuntimeHostOptions) {
		super(options);
		this.decoratePromptRequest = decoratePromptRequest;
	}

	override async prompt(sessionId: string, request: PromptRequest): Promise<RuntimeTurnPromptOutcome> {
		return super.prompt(sessionId, await this.decorate(sessionId, request));
	}

	override async promptWhenAvailable(
		sessionId: string,
		request: PromptRequest,
		signal?: AbortSignal,
	): Promise<RuntimeTurnPromptOutcome> {
		return super.promptWhenAvailable(sessionId, await this.decorate(sessionId, request), signal);
	}

	override async queuePromptIfRunning(
		sessionId: string,
		request: PromptRequest,
	): Promise<RuntimeQueuePromptIfRunningOutcome> {
		return super.queuePromptIfRunning(sessionId, await this.decorate(sessionId, request));
	}

	private async decorate(sessionId: string, request: PromptRequest): Promise<PromptRequest> {
		try {
			return await this.decoratePromptRequest(sessionId, request);
		} catch {
			return request;
		}
	}
}

/**
 * 组装一台桌面 RuntimeHost：沙箱路径在这里一次性解析，调用方不必知道三个平台的差异。
 * 测试与 composition 都走这个入口，避免两处各拼一份。
 */
export function createDesktopRuntimeHost(
	options: Omit<DesktopRuntimeHostOptions, "sandboxHostPath" | "linuxBubblewrapPath" | "macosSandboxExecPath">,
): DesktopRuntimeHost {
	return new DesktopRuntimeHost({
		...options,
		sandboxHostPath: resolveWindowsSandboxHostBinary()?.path,
		linuxBubblewrapPath: getAvailableLinuxBubblewrapPath(),
		macosSandboxExecPath: getAvailableMacosSandboxExecPath(),
	});
}

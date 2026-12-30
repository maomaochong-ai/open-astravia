import type { HistoryEntry, ProjectInfo, SessionHistoryInfo } from "../contracts.js";
import { runtimeError } from "../errors.js";
import type { RuntimeHostSessionLifecycle } from "./runtime-host-session-lifecycle.js";
import type { RuntimeHostSessionOperations } from "./runtime-host-session-operations.js";
import type {
	RuntimeSessionAccess,
	RuntimeSessionAccessResolver,
	RuntimeSessionCatalog,
	RuntimeSessionFileHistoryReader,
} from "./session-services.js";

export interface RuntimeHostCatalogFacadeOptions {
	readonly catalog?: RuntimeSessionCatalog;
	readonly fileHistoryReader?: RuntimeSessionFileHistoryReader;
	readonly accessResolver?: RuntimeSessionAccessResolver;
	readonly normalizePath?: (path: string) => string;
	readonly sessionLifecycle: RuntimeHostSessionLifecycle;
	readonly sessionOperations: RuntimeHostSessionOperations;
}

/** Offline Session catalog commands coordinated with the Host's live Session ownership. */
export class RuntimeHostCatalogFacade {
	private readonly normalizePath: (path: string) => string;

	constructor(private readonly options: RuntimeHostCatalogFacadeOptions) {
		this.normalizePath = options.normalizePath ?? ((path) => path);
	}

	readSessionHistoryFromFile(path: string): { history: HistoryEntry[] } {
		return this.requireFileHistoryReader().read(path);
	}

	async readSessionHistoryFromFileAsync(path: string): Promise<{ history: HistoryEntry[] }> {
		const reader = this.requireFileHistoryReader();
		return reader.readAsync ? await reader.readAsync(path) : reader.read(path);
	}

	resolveSessionAccess(sessionPath: string): Promise<RuntimeSessionAccess | undefined> {
		return this.options.accessResolver?.resolve(this.normalizePath(sessionPath)) ?? Promise.resolve(undefined);
	}

	async listProjects(): Promise<ProjectInfo[]> {
		return [...(await this.requireCatalog().listProjects())];
	}

	async listSessions(cwd: string, sessionDir?: string): Promise<SessionHistoryInfo[]> {
		return [...(await this.requireCatalog().listSessions(cwd, sessionDir))];
	}

	async deleteSession(sessionPath: string): Promise<void> {
		await this.assertCapability(sessionPath, "delete");
		const existing = this.options.sessionLifecycle.findBySessionPath(sessionPath);
		if (existing) await this.options.sessionLifecycle.disposeSession(existing.sessionId);
		await this.requireCatalog().deleteSessionArtifacts(sessionPath);
	}

	async relocateSession(sessionPath: string, cwd: string): Promise<void> {
		await this.assertCapability(sessionPath, "rename");
		const catalog = this.requireCatalog();
		if (!catalog.relocateSession) {
			throw runtimeError("INVALID_REQUEST", `Session does not support relocation: ${sessionPath}`, false, "runtime");
		}
		const existing = this.options.sessionLifecycle.findBySessionPath(sessionPath);
		if (existing) await this.options.sessionLifecycle.disposeSession(existing.sessionId);
		await catalog.relocateSession(sessionPath, cwd);
	}

	async renameSession(sessionPath: string, name: string): Promise<void> {
		await this.assertCapability(sessionPath, "rename");
		const existing = this.options.sessionLifecycle.findBySessionPath(sessionPath);
		if (existing) {
			await this.options.sessionOperations.renameSessionById(existing.sessionId, name);
			return;
		}
		// 会话正在恢复（已持有所有权锁、尚未注册进目录）时，直接走目录会撞上同一把锁；
		// 等这次创建完成后再按活动 Session 改名。
		const pending = this.options.sessionLifecycle.pendingCreationByPath(sessionPath);
		if (pending) {
			const created = await pending.catch(() => undefined);
			if (created) {
				await this.options.sessionOperations.renameSessionById(created.sessionId, name);
				return;
			}
		}
		await this.requireCatalog().renameSession(sessionPath, name);
	}

	private requireCatalog(): RuntimeSessionCatalog {
		if (!this.options.catalog) {
			throw runtimeError(
				"INTERNAL_ERROR",
				"RuntimeHost requires an explicit sessionCatalog composition.",
				false,
				"runtime",
			);
		}
		return this.options.catalog;
	}

	private requireFileHistoryReader(): RuntimeSessionFileHistoryReader {
		if (!this.options.fileHistoryReader) {
			throw runtimeError(
				"INTERNAL_ERROR",
				"RuntimeHost requires an explicit sessionFileHistoryReader composition.",
				false,
				"runtime",
			);
		}
		return this.options.fileHistoryReader;
	}

	private async assertCapability(sessionPath: string, capability: "rename" | "delete"): Promise<void> {
		if (!this.options.accessResolver) return;
		const access = await this.options.accessResolver.resolve(this.normalizePath(sessionPath));
		if (access?.[capability]) return;
		throw runtimeError("INVALID_REQUEST", `Session does not support ${capability}: ${sessionPath}`, false, "runtime");
	}
}

import type { PluginStorageApi, PluginStorageChangeEvent } from "@astravia-org/plugin-sdk";

export interface PluginStorageBridge {
	storageList(sessionId: string, prefix?: string): ReturnType<PluginStorageApi["list"]>;
	storageReadFile(
		sessionId: string,
		path: string,
		encoding: "utf8" | "base64",
	): ReturnType<PluginStorageApi["readFile"]>;
	storageReadSnapshot(
		sessionId: string,
		paths: readonly string[],
		encoding: "utf8" | "base64",
	): ReturnType<PluginStorageApi["readSnapshot"]>;
	storageCommit(
		sessionId: string,
		changes: Parameters<PluginStorageApi["commit"]>[0],
		expectedRevision?: string,
	): ReturnType<PluginStorageApi["commit"]>;
	storagePutBlob(
		sessionId: string,
		input: Parameters<PluginStorageApi["putBlob"]>[0],
	): ReturnType<PluginStorageApi["putBlob"]>;
	storagePutBlobFromFile(
		sessionId: string,
		input: Parameters<PluginStorageApi["putBlobFromFile"]>[0],
	): ReturnType<PluginStorageApi["putBlobFromFile"]>;
	storagePutBlobFromPath(
		sessionId: string,
		input: Parameters<NonNullable<PluginStorageApi["putBlobFromPath"]>>[0],
	): ReturnType<NonNullable<PluginStorageApi["putBlobFromPath"]>>;
	storageReadBlob(sessionId: string, id: string): ReturnType<PluginStorageApi["readBlob"]>;
	storageGetBlobRef(sessionId: string, id: string): ReturnType<PluginStorageApi["getBlobRef"]>;
	storageDeleteBlob(sessionId: string, id: string): ReturnType<PluginStorageApi["deleteBlob"]>;
	/** 只通知当前插件自己的变更；返回取消订阅。 */
	onStorageChanged(listener: (event: PluginStorageChangeEvent) => void): () => void;
}

/** Pure renderer bridge: permission ownership stays with the caller, while argument forwarding is contract-tested here. */
export function createPluginStorageApi(
	capabilitySessionId: string,
	bridge: PluginStorageBridge,
	requireRead: () => void,
	requireWrite: () => void,
): PluginStorageApi {
	return {
		list: (prefix) => {
			requireRead();
			return bridge.storageList(capabilitySessionId, prefix);
		},
		readFile: (path, encoding) => {
			requireRead();
			return bridge.storageReadFile(capabilitySessionId, path, encoding);
		},
		writeFile: (path, data, encoding) => {
			requireWrite();
			return bridge.storageCommit(capabilitySessionId, [{ type: "write", path, data, encoding }]);
		},
		commit: (changes, options) => {
			requireWrite();
			return bridge.storageCommit(capabilitySessionId, changes, options?.expectedRevision);
		},
		readSnapshot: (paths, encoding) => {
			requireRead();
			return bridge.storageReadSnapshot(capabilitySessionId, paths, encoding);
		},
		onDidChange: (listener) => {
			requireRead();
			return { dispose: bridge.onStorageChanged(listener) };
		},
		putBlob: (input) => {
			requireWrite();
			return bridge.storagePutBlob(capabilitySessionId, input);
		},
		putBlobFromFile: (input) => {
			requireWrite();
			return bridge.storagePutBlobFromFile(capabilitySessionId, input);
		},
		putBlobFromPath: (input) => {
			requireWrite();
			return bridge.storagePutBlobFromPath(capabilitySessionId, input);
		},
		readBlob: (id) => {
			requireRead();
			return bridge.storageReadBlob(capabilitySessionId, id);
		},
		getBlobRef: (id) => {
			requireRead();
			return bridge.storageGetBlobRef(capabilitySessionId, id);
		},
		deleteBlob: (id) => {
			requireWrite();
			return bridge.storageDeleteBlob(capabilitySessionId, id);
		},
	};
}

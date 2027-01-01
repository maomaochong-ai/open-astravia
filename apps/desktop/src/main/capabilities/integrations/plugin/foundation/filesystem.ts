import { isAbsolute } from "node:path";
import {
	type FilesystemEntry,
	type FilesystemFileRef,
	type FilesystemListRecursiveInput,
	type FilesystemReadBinaryFileResult,
	type FilesystemReadFileResult,
	type FilesystemStatResult,
	FOUNDATION_FILESYSTEM_CAPABILITIES,
} from "@astravia-org/capability-sdk";
import { assertPathReadableForPreview, withFilesystemGrants } from "../../../../filesystem/filesystem-service.js";
import { PLUGIN_CAPABILITY_PERMISSIONS, type PluginCapabilitySessionAccess } from "../types.js";

export const pluginFilesystemMethods = {
	readDirectory(this: PluginCapabilitySessionAccess, sessionId: string, path: string): Promise<FilesystemEntry[]> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "read"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.READ_DIRECTORY, { path }),
		);
	},

	readFile(this: PluginCapabilitySessionAccess, sessionId: string, path: string): Promise<FilesystemReadFileResult> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "read"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.READ_FILE, { path }),
		);
	},

	readBinaryFile(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		path: string,
	): Promise<FilesystemReadBinaryFileResult> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "read"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.READ_BINARY_FILE, { path }),
		);
	},

	async getPreviewUrl(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		path: string,
		options?: { readonly mimeType?: unknown; readonly kind?: unknown },
	): Promise<string | null> {
		// Reuse the same capability-granted path boundary as stat/read so a plugin cannot turn
		// this into an arbitrary file preview oracle.
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ });
		const stat = await withFilesystemGrants(this.fileGrantRoots(sessionId, "read"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.STAT, { path }),
		);
		if (!stat) return null;
		if (!isAbsolute(path) && !/^ssh:\/\//i.test(path)) return null;
		try {
			assertPathReadableForPreview(path);
		} catch {
			return null;
		}
		const mimeType =
			typeof options?.mimeType === "string" &&
			/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(options.mimeType)
				? options.mimeType
				: null;
		const kind =
			options?.kind === "image" || options?.kind === "video" || options?.kind === "audio" ? options.kind : null;
		const params = new URLSearchParams({ path });
		if (mimeType) params.set("mime", mimeType);
		if (kind) params.set("kind", kind);
		return `astravia-media://local/stream?${params.toString()}`;
	},

	writeFile(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		path: string,
		content: string,
		encoding?: "utf8" | "base64",
	): Promise<undefined> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_WRITE });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "write"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.WRITE_FILE, { path, content, encoding }),
		);
	},

	stat(this: PluginCapabilitySessionAccess, sessionId: string, path: string): Promise<FilesystemStatResult | null> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "read"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.STAT, { path }),
		);
	},

	rename(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		oldPath: string,
		newPath: string,
	): Promise<undefined> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_WRITE });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "write"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.RENAME, { oldPath, newPath }),
		);
	},

	delete(this: PluginCapabilitySessionAccess, sessionId: string, path: string): Promise<undefined> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_WRITE });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "write"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.DELETE, { path }),
		);
	},

	move(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		sourcePath: string,
		destinationDirectory: string,
	): Promise<undefined> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_WRITE });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "write"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.MOVE, { sourcePath, destinationDirectory }),
		);
	},

	createDirectory(this: PluginCapabilitySessionAccess, sessionId: string, path: string): Promise<undefined> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_WRITE });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "write"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.CREATE_DIRECTORY, { path }),
		);
	},

	listFilesRecursive(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		path: string,
		options: Omit<FilesystemListRecursiveInput, "path"> = {},
	): Promise<FilesystemFileRef[]> {
		const client = this.client(sessionId, { permission: PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ });
		return withFilesystemGrants(this.fileGrantRoots(sessionId, "read"), () =>
			client.invoke(FOUNDATION_FILESYSTEM_CAPABILITIES.LIST_FILES_RECURSIVE, { ...options, path }),
		);
	},
};

export type PluginFilesystemMethods = typeof pluginFilesystemMethods;

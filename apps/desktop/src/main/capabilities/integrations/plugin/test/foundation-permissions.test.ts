import {
	CAPABILITY_CONSTRAINT_KINDS,
	CAPABILITY_ERROR_CODES,
	FOUNDATION_FILESYSTEM_CAPABILITIES,
	FOUNDATION_NETWORK_CAPABILITIES,
	FOUNDATION_STORAGE_CAPABILITIES,
} from "@astravia-org/capability-sdk";
import { describe, expect, it } from "vitest";
import { PLUGIN_CAPABILITY_PERMISSIONS, PluginCapabilityAdapter } from "../index.js";
import { RecordingAccessFactory } from "./helpers/recording-access-factory.js";

describe("PluginCapabilityAdapter foundation permissions", () => {
	it("maps plugin permissions to exact filesystem capability grants", async () => {
		const access = new RecordingAccessFactory();
		const adapter = new PluginCapabilityAdapter(access, {
			isOfficialPlugin: () => false,
			resolvePermissions: () => [PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ],
		});

		const sessionId = adapter.openSession("reader");
		const grantedIds = access.sessions[0]?.grants.map((grant) => grant.capabilityId);

		expect(grantedIds).toEqual([
			FOUNDATION_FILESYSTEM_CAPABILITIES.READ_DIRECTORY.id,
			FOUNDATION_FILESYSTEM_CAPABILITIES.READ_FILE.id,
			FOUNDATION_FILESYSTEM_CAPABILITIES.READ_BINARY_FILE.id,
			FOUNDATION_FILESYSTEM_CAPABILITIES.STAT.id,
			FOUNDATION_FILESYSTEM_CAPABILITIES.LIST_FILES_RECURSIVE.id,
		]);
		await expect(adapter.readFile(sessionId, "C:/project/file.txt")).resolves.toEqual({
			content: "data",
			encoding: "utf8",
		});
		expect(() => adapter.writeFile(sessionId, "C:/project/file.txt", "data")).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);
	});

	it("requires fs.read before previewing or copying a path into plugin storage", async () => {
		const access = new RecordingAccessFactory();
		const adapter = new PluginCapabilityAdapter(access, {
			isOfficialPlugin: () => false,
			resolvePermissions: () => [PLUGIN_CAPABILITY_PERMISSIONS.STORAGE_WRITE],
		});
		const sessionId = adapter.openSession("storage-only");

		await expect(
			adapter.putStorageBlobFromPath(sessionId, {
				path: "C:/media/large.mp4",
				mimeType: "video/mp4",
			}),
		).rejects.toMatchObject({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED });
		await expect(adapter.getPreviewUrl(sessionId, "C:/media/large.mp4")).rejects.toMatchObject({
			code: CAPABILITY_ERROR_CODES.ACCESS_DENIED,
		});
		expect(access.invocations).toEqual([]);
	});

	it("maps network and namespaced storage permissions to exact capability grants", async () => {
		const access = new RecordingAccessFactory();
		let permissions: readonly string[] = [
			PLUGIN_CAPABILITY_PERMISSIONS.NETWORK_FETCH,
			PLUGIN_CAPABILITY_PERMISSIONS.STORAGE_READ,
			PLUGIN_CAPABILITY_PERMISSIONS.STORAGE_WRITE,
		];
		const adapter = new PluginCapabilityAdapter(access, {
			isOfficialPlugin: () => false,
			resolvePermissions: () => permissions,
		});

		const sessionId = adapter.openSession("storage-user");
		const namespaceConstraint = {
			kind: CAPABILITY_CONSTRAINT_KINDS.NAMESPACE,
			value: "storage-user",
		};

		expect(access.sessions[0]?.grants).toEqual([
			{
				capabilityId: FOUNDATION_NETWORK_CAPABILITIES.REQUEST.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.LIST.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.READ_FILE.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.READ_SNAPSHOT.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.READ_BLOB.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.GET_BLOB_REF.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.COMMIT.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.PUT_BLOB.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.PUT_BLOB_FROM_FILE.id,
				constraints: [namespaceConstraint],
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.DELETE_BLOB.id,
				constraints: [namespaceConstraint],
			},
		]);

		await expect(adapter.requestNetwork(sessionId, { url: "https://example.com" })).resolves.toHaveProperty(
			"status",
			200,
		);
		await expect(adapter.readStorageFile(sessionId, "records/item.json", "utf8")).resolves.toBe("data");
		await expect(
			adapter.commitStorage(sessionId, [
				{ type: "write", path: "records/item.json", data: '{"ok":true}', encoding: "utf8" },
			]),
		).resolves.toMatchObject({ revision: "revision-2" });
		await expect(
			adapter.putStorageBlob(sessionId, { id: "blob", data: "ZGF0YQ==", mimeType: "image/png" }),
		).resolves.toHaveProperty("id", "blob");

		expect(access.invocations).toEqual([
			{
				capabilityId: FOUNDATION_NETWORK_CAPABILITIES.REQUEST.id,
				input: { namespace: "storage-user", request: { url: "https://example.com" } },
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.READ_FILE.id,
				input: { namespace: "storage-user", path: "records/item.json", encoding: "utf8" },
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.COMMIT.id,
				input: {
					namespace: "storage-user",
					changes: [{ type: "write", path: "records/item.json", data: '{"ok":true}', encoding: "utf8" }],
				},
			},
			{
				capabilityId: FOUNDATION_STORAGE_CAPABILITIES.PUT_BLOB.id,
				input: {
					namespace: "storage-user",
					blob: { id: "blob", data: "ZGF0YQ==", mimeType: "image/png" },
				},
			},
		]);

		permissions = [];
		expect(() => adapter.readStorageFile(sessionId, "records/item.json", "utf8")).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);
	});

	it("allows empty file content", async () => {
		const access = new RecordingAccessFactory();
		const adapter = new PluginCapabilityAdapter(access, {
			isOfficialPlugin: () => false,
			resolvePermissions: () => [PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_WRITE],
		});
		const sessionId = adapter.openSession("writer");

		await expect(adapter.writeFile(sessionId, "C:/project/empty.txt", "")).resolves.toBeUndefined();
	});

	it("binds the network capability input to the session plugin", async () => {
		const access = new RecordingAccessFactory();
		const adapter = new PluginCapabilityAdapter(access, {
			isOfficialPlugin: () => false,
			resolvePermissions: () => [PLUGIN_CAPABILITY_PERMISSIONS.NETWORK_FETCH],
		});
		const sessionId = adapter.openSession("network-owner");

		await adapter.requestNetwork(sessionId, { url: "https://example.com" });

		expect(access.invocations).toEqual([
			{
				capabilityId: FOUNDATION_NETWORK_CAPABILITIES.REQUEST.id,
				input: { namespace: "network-owner", request: { url: "https://example.com" } },
			},
		]);
	});

	it("rejects an explicitly undefined network field at the Capability boundary", () => {
		const access = new RecordingAccessFactory();
		const adapter = new PluginCapabilityAdapter(access, {
			isOfficialPlugin: () => false,
			resolvePermissions: () => [PLUGIN_CAPABILITY_PERMISSIONS.NETWORK_FETCH],
		});
		const sessionId = adapter.openSession("network-owner");

		expect(() =>
			adapter.requestNetwork(sessionId, {
				url: "https://jsk.nbyz.cn/prod-api/gis/cityFeature/tree/current",
				body: undefined,
			}),
		).toThrow(".body is undefined, which is not a JSON value");
		expect(access.invocations).toEqual([]);
	});
});

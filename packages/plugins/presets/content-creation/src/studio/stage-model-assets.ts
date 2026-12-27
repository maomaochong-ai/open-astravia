export interface StageModelAsset {
	readonly name: string;
	readonly format: "glb" | "gltf" | "obj";
	readonly data: ArrayBuffer | string;
}

export interface StoredStageModelAsset {
	readonly name: string;
	readonly format: "glb" | "gltf" | "obj";
	readonly dataBase64: string;
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunk = 0x4000;
	for (let index = 0; index < bytes.length; index += chunk) {
		binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
	}
	return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

function encodeData(data: ArrayBuffer | string): string {
	if (typeof data === "string") return bytesToBase64(new TextEncoder().encode(data));
	return bytesToBase64(new Uint8Array(data));
}

export function serializeStageModelAssets(
	assets: Readonly<Record<string, StageModelAsset>>,
): Record<string, StoredStageModelAsset> {
	const result: Record<string, StoredStageModelAsset> = {};
	for (const [id, asset] of Object.entries(assets)) {
		if (!asset || typeof asset.name !== "string") continue;
		try {
			result[id] = { name: asset.name, format: asset.format, dataBase64: encodeData(asset.data) };
		} catch {
			// Skip assets that cannot be encoded; the rest of the stage still persists.
		}
	}
	return result;
}

export function deserializeStageModelAssets(raw: unknown): Record<string, StageModelAsset> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const result: Record<string, StageModelAsset> = {};
	for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
		if (!value || typeof value !== "object") continue;
		const record = value as Partial<StoredStageModelAsset>;
		if (typeof record.name !== "string" || typeof record.dataBase64 !== "string") continue;
		const format = record.format === "gltf" || record.format === "obj" ? record.format : "glb";
		try {
			const bytes = base64ToBytes(record.dataBase64);
			result[id] =
				format === "obj"
					? { name: record.name, format, data: new TextDecoder().decode(bytes) }
					: {
							name: record.name,
							format,
							data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
						};
		} catch {
			// Ignore corrupt entries.
		}
	}
	return result;
}

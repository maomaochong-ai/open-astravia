import type { PluginArtifactsApi, PluginFsApi, PluginStorageApi } from "@astravia-org/plugin-sdk";
import { joinContentPath } from "../shared/path";
import type {
	ContentArtifactStore,
	ContentGenerationReference,
	GeneratedContent,
	ImportedContentAsset,
	StoredContentData,
	StoredGeneratedContent,
	StoredImportedContent,
} from "./types";

const OUTPUT_DIRECTORY = "output";

export class PluginContentArtifactStore implements ContentArtifactStore {
	constructor(
		private readonly fs: PluginFsApi,
		private readonly storage: PluginStorageApi,
		private readonly artifacts: PluginArtifactsApi,
	) {}

	async putImported(id: string, content: ImportedContentAsset): Promise<StoredImportedContent> {
		let stored: { id: string; mimeType: string };
		if (content.file) {
			stored = await this.storage.putBlobFromFile({ id, file: content.file, mimeType: content.mimeType });
		} else if (content.sourcePath !== undefined) {
			if (typeof this.storage.putBlobFromPath === "function") {
				stored = await this.storage.putBlobFromPath({
					id,
					path: content.sourcePath,
					mimeType: content.mimeType,
				});
			} else {
				// Older hosts lack zero-copy path import; smaller files still work through readBinaryFile.
				const file = await this.fs.readBinaryFile(content.sourcePath);
				const mimeType = file.mimeType === "application/octet-stream" ? content.mimeType : file.mimeType;
				stored = await this.storage.putBlob({ id, data: file.data, mimeType });
			}
		} else {
			stored = await this.storage.putBlob({ id, data: content.data, mimeType: content.mimeType });
		}
		return { blobId: stored.id, mimeType: stored.mimeType };
	}

	async deleteImported(blobId: string): Promise<void> {
		await this.storage.deleteBlob(blobId);
	}

	async putGenerated(cwd: string, fileName: string, content: GeneratedContent): Promise<StoredGeneratedContent> {
		const relativePath = `${OUTPUT_DIRECTORY}/${fileName}`;
		const outputDirectory = joinContentPath(cwd, OUTPUT_DIRECTORY);
		const outputPath = joinContentPath(cwd, relativePath);
		await this.fs.createDirectory(outputDirectory);
		if (content.source.type === "inline") {
			await this.fs.writeFile(outputPath, content.source.data, "base64");
			return { filePath: relativePath, mimeType: content.mimeType };
		}
		const saved = await this.artifacts.persist(content.source.artifactId, {
			type: "workspace-file",
			path: outputPath,
		});
		if (saved.type !== "workspace-file") throw new Error("Media artifact was not saved to the workspace");
		return { filePath: relativePath, mimeType: saved.mimeType };
	}

	async releaseGenerated(content: GeneratedContent): Promise<void> {
		if (content.source.type === "host-artifact") {
			await this.artifacts.release(content.source.artifactId).catch(() => undefined);
		}
	}

	async readReference(reference: ContentGenerationReference): Promise<StoredContentData | null> {
		if (reference.source.type === "workspace-file") {
			if (!(await this.fs.stat(reference.source.path))) return null;
			const file = await this.fs.readBinaryFile(reference.source.path);
			return { data: file.data, mimeType: file.mimeType };
		}
		return this.storage.readBlob(reference.source.blobId);
	}
}

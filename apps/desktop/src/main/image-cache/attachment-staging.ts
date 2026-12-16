import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
	MAX_STAGED_ATTACHMENT_BYTES,
	type StagedAttachmentRejection,
	type StagedAttachmentResult,
} from "../../shared/image-cache.js";
import { imageCacheSessionDirectory } from "./image-cache-service.js";

export interface StageLocalAttachmentsOptions {
	readonly cacheRoot?: string;
	readonly maxBytes?: number;
}

/**
 * 把用户从本机附加的文件复制进会话缓存（与粘贴的图片同目录、同一套过期清理）。
 *
 * 远程项目的工具跑在远端，read 只对本机的 Astravia 目录例外改读本机；附件不复制过来，模型
 * 拿到的就是一条远端不存在的路径。每个文件放进独立子目录，保留原文件名给用户和模型看。
 */
export async function stageLocalAttachments(
	sessionId: string,
	paths: readonly string[],
	options: StageLocalAttachmentsOptions = {},
): Promise<StagedAttachmentResult[]> {
	const directory = join(imageCacheSessionDirectory(sessionId, options.cacheRoot), "attachments");
	const maxBytes = options.maxBytes ?? MAX_STAGED_ATTACHMENT_BYTES;
	const results: StagedAttachmentResult[] = [];
	for (const sourcePath of paths) {
		const reject = (reason: StagedAttachmentRejection): StagedAttachmentResult => ({
			sourcePath,
			status: "rejected",
			reason,
		});
		try {
			const entry = await stat(sourcePath);
			if (entry.isDirectory()) {
				results.push(reject("directory"));
				continue;
			}
			if (entry.size > maxBytes) {
				results.push(reject("too-large"));
				continue;
			}
			const target = join(directory, randomUUID().slice(0, 8), basename(sourcePath));
			await mkdir(dirname(target), { recursive: true });
			// 支持写时克隆的文件系统（APFS、Btrfs）上几乎不占时间和空间，其余退回普通复制。
			await copyFile(sourcePath, target, constants.COPYFILE_FICLONE);
			results.push({ sourcePath, status: "staged", path: target, sizeBytes: entry.size });
		} catch {
			results.push(reject("unreadable"));
		}
	}
	return results;
}

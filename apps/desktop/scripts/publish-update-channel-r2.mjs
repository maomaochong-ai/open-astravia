// 把发版流水线已经发布到 GitHub Release 的更新清单，放到客户端真正读取的固定入口
// <prefix>/latest*.yml：清单里的安装包引用改写成相对路径 v<版本>/<文件名>，于是同一个
// app/ 目录既放按版本命名的安装包，也放"当前版本"清单，https://dl.astravia.dev/app
// 成为稳定的 generic 更新源，客户端不再需要访问 GitHub。
import { readFile, readdir } from "node:fs/promises";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { parse, stringify } from "yaml";
import {
	contentTypeFor,
	METADATA_CACHE_CONTROL,
	normalizeUrlPrefix,
	requireEnv,
	verifyRemoteMetadataVersions,
} from "./publish-update-artifacts-r2.mjs";
import { DESKTOP_UPDATE_METADATA_FILES, verifyLiveFeed } from "./verify-update-feed.mjs";

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

function decodeReference(reference) {
	try {
		return decodeURIComponent(reference);
	} catch {
		return reference;
	}
}

/**
 * 清单里的安装包引用改成相对更新源的版本目录路径。已经是相对路径时结果不变，
 * 因此重复发布同一份清单是幂等的。
 */
export function channelArtifactPath(version, reference) {
	const trimmed = String(reference ?? "").trim();
	if (!trimmed) throw new Error("[update-channel-r2] update metadata has an empty artifact reference");
	const { pathname } = new URL(trimmed, "https://artifact.invalid/");
	const fileName = pathname.slice(pathname.lastIndexOf("/") + 1);
	if (!fileName) throw new Error(`[update-channel-r2] cannot derive a file name from ${trimmed}`);
	return posix.join(`v${version}`, fileName);
}

/**
 * 只改写安装包引用，版本、sha512、大小和发布日期保持原样：客户端校验下载结果依赖它们。
 */
export function rewriteChannelMetadata(document, { version, metadataFile }) {
	if (!document || typeof document !== "object" || Array.isArray(document)) {
		throw new Error(`[update-channel-r2] ${metadataFile} is not update metadata`);
	}
	if (document.version !== version) {
		throw new Error(
			`[update-channel-r2] ${metadataFile} declares version ${String(document.version)}, expected ${version}`,
		);
	}
	if (!Array.isArray(document.files) || document.files.length === 0) {
		throw new Error(`[update-channel-r2] ${metadataFile} lists no installers`);
	}
	const files = document.files.map((file) => {
		if (!file || typeof file.url !== "string" || typeof file.size !== "number") {
			throw new Error(`[update-channel-r2] ${metadataFile} has an invalid file entry: ${JSON.stringify(file)}`);
		}
		return { ...file, url: channelArtifactPath(version, file.url) };
	});
	const rewritten = { ...document, files };
	if (typeof document.path === "string" && document.path.trim()) {
		rewritten.path = channelArtifactPath(version, document.path);
	}
	return rewritten;
}

export function resolveChannelPrefix(updateUrl) {
	const prefix = normalizeUrlPrefix(updateUrl);
	if (!prefix) {
		throw new Error(
			"[update-channel-r2] ASTRAVIA_UPDATE_URL must point at a directory such as https://dl.astravia.dev/app",
		);
	}
	return prefix;
}

/**
 * 只认客户端真正会读取的三份清单。分架构暂存的 latest-mac-arm64.yml 之类即使
 * 一起下载下来也不能发布，否则会覆盖掉合并后的 macOS 清单。
 */
export async function readChannelMetadata({ directory, version }) {
	const entries = await readdir(directory, { withFileTypes: true });
	const available = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
	const metadataFiles = DESKTOP_UPDATE_METADATA_FILES.filter((fileName) => available.has(fileName));
	if (metadataFiles.length === 0) {
		throw new Error(
			`[update-channel-r2] ${directory} contains none of ${DESKTOP_UPDATE_METADATA_FILES.join(", ")}`,
		);
	}
	return Promise.all(
		metadataFiles.map(async (metadataFile) => ({
			metadataFile,
			document: rewriteChannelMetadata(parse(await readFile(join(directory, metadataFile), "utf8")), {
				version,
				metadataFile,
			}),
		})),
	);
}

/**
 * 清单引用的安装包必须已经在 R2 上且大小一致。rclone 上传的安装包不带对象元数据，
 * 因此这里只能核大小；sha512 留在清单里由客户端下载后校验。
 */
export async function assertChannelObjects({ prefix, documents, headObject }) {
	for (const { metadataFile, document } of documents) {
		for (const file of document.files) {
			const key = posix.join(prefix, decodeReference(file.url));
			const head = await headObject(key);
			if (!head) {
				throw new Error(`[update-channel-r2] ${metadataFile} references ${key}, which is not on R2`);
			}
			if (head.ContentLength !== file.size) {
				throw new Error(
					`[update-channel-r2] ${key} on R2 is ${head.ContentLength} bytes, ${metadataFile} expects ${file.size}`,
				);
			}
		}
	}
}

export async function main(argv = process.argv.slice(2)) {
	const { values } = parseArgs({
		args: argv,
		options: {
			"metadata-dir": { type: "string" },
			"expect-version": { type: "string" },
			"dry-run": { type: "boolean", default: false },
		},
	});
	const directory = values["metadata-dir"]?.trim();
	if (!directory) throw new Error("[update-channel-r2] --metadata-dir is required");
	const version = values["expect-version"]?.trim().replace(/^v/, "");
	if (!version || !VERSION_PATTERN.test(version)) {
		throw new Error("[update-channel-r2] --expect-version must be a semantic version such as 0.6.43");
	}
	const updateUrl = requireEnv("ASTRAVIA_UPDATE_URL");
	const prefix = resolveChannelPrefix(updateUrl);
	const documents = await readChannelMetadata({ directory, version });
	const metadataFiles = documents.map(({ metadataFile }) => metadataFile);

	await verifyRemoteMetadataVersions({ updateUrl, metadataFiles, releaseVersion: version });
	if (values["dry-run"]) {
		for (const { metadataFile, document } of documents) {
			console.log(`[update-channel-r2] ${metadataFile} → ${posix.join(prefix, metadataFile)}`);
			console.log(stringify(document));
		}
		console.log("[update-channel-r2] dry run: nothing published, installers not checked against R2");
		return;
	}

	const bucket = requireEnv("ASTRAVIA_R2_BUCKET");
	const client = new S3Client({
		region: "auto",
		endpoint: `https://${requireEnv("ASTRAVIA_R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
		credentials: {
			accessKeyId: requireEnv("ASTRAVIA_R2_ACCESS_KEY_ID"),
			secretAccessKey: requireEnv("ASTRAVIA_R2_SECRET_ACCESS_KEY"),
		},
	});

	await assertChannelObjects({
		prefix,
		documents,
		headObject: async (key) => {
			try {
				return await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
			} catch (error) {
				if (error?.$metadata?.httpStatusCode === 404 || error?.name === "NotFound") return undefined;
				throw error;
			}
		},
	});

	for (const { metadataFile, document } of documents) {
		const key = posix.join(prefix, metadataFile);
		await client.send(
			new PutObjectCommand({
				Bucket: bucket,
				Key: key,
				Body: stringify(document),
				ContentType: contentTypeFor(metadataFile),
				CacheControl: METADATA_CACHE_CONTROL,
			}),
		);
		console.log(`[update-channel-r2] published ${key} → v${version}`);
	}

	await verifyLiveFeed({ updateUrl, version, metadataFiles });
	console.log(`[update-channel-r2] ${updateUrl} serves ${version} for ${metadataFiles.join(", ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	});
}

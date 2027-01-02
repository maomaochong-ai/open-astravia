import { createHash, type Hash, randomUUID } from "node:crypto";
import { appendFile, type FileHandle, mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
	applyConversationDocumentCommand,
	applyStoredEventToConversationDocument,
	type ConversationDocument,
	type ConversationDocumentCommand,
	type ConversationDocumentCommandResult,
	type ConversationDocumentEntry,
	type ConversationDocumentForkResult,
	type ConversationDocumentStore,
	conversationDocumentEntry,
	conversationDocumentEntryPersistence,
	createEmptyConversationDocument,
	createSeededConversationDocument,
	extractConversationEntryText,
	nativeConversationEntryId,
	resolveConversationUserTurnTip,
	selectConversationDocumentEntries,
	selectConversationDocumentModelMessages,
} from "@astravia/runtime-core/conversation";
import {
	type AppendResult,
	type ContinueConversationInput,
	type ConversationContinuationResult,
	type ConversationContinuationStore,
	type ConversationMetadata,
	type ConversationRepository,
	type ConversationSnapshot,
	type CreateConversationInput,
	FailInterruptedTurnRecoveryPolicy,
	type StoredConversation,
	type StoredSessionEvent,
} from "@astravia/runtime-core/kernel";
import {
	CONVERSATION_SCHEMA_VERSION,
	CONVERSATION_STORAGE_ERROR_CODES,
	type ConversationContinuationSeedRecord,
	type ConversationDocumentOperationRecord,
	type ConversationEventRecord,
	type ConversationFileHeader,
	type ConversationSnapshotRecord,
	ConversationStorageError,
	isConversationContinuationSeedRecord,
	isConversationDocumentCommand,
	isConversationSnapshot,
} from "@astravia/runtime-storage/conversation";
import {
	appendConversationFileText,
	applyConversationRecords,
	type ConversationFileParseAccumulator,
	conversationFileFromAccumulator,
	conversationFromFile,
	createConversationFileParseAccumulator,
	createDocumentEntryReference,
	documentFromFile,
	encodeConversationSessionId,
	initialConversationDocument,
	type ParsedConversationFile,
	serializeConversationLine,
	validateConversationEvent,
} from "./conversation-file-codec.js";
import { acquireConversationFileLock } from "./conversation-file-lock.js";
import { publishConversationFileExclusive } from "./conversation-file-publisher.js";
import { nodeErrorCode } from "./node-error-code.js";

/**
 * 缓存的源文件字节上限。长会话（数十 MB）每解析一次就要秒级，
 * 但也不能无上限驻留，因此超出后按访问顺序淘汰。
 * 解析后的对象与投影通常是原始字节的数倍，4 MB 源文件已对应可观的堆占用。
 */
const MAX_CACHED_CONVERSATION_BYTES = 4 * 1024 * 1024;
/** 缓存会话份数上限；只保留最近活跃的少量会话，避免多会话常驻主进程堆。 */
const MAX_CACHED_CONVERSATION_ENTRIES = 4;
/**
 * 单次同步解析的字节上限。长会话可达数十 MB，一次读完并 JSON.parse 全部行会把
 * 主进程事件循环按住数秒（diagnostics 里的 main loop blocked）。按块读取、每块
 * 只解析完整行，块间让出事件循环，把长任务拆成短任务。
 */
const CONVERSATION_READ_CHUNK_BYTES = 256 * 1024;

function yieldToEventLoop(): Promise<void> {
	return new Promise((resolve) => setImmediate(resolve));
}

export interface FileConversationRepositoryOptions {
	readonly rootDir: string;
	/** 缓存的源文件字节上限；仅供测试注入较小的预算。 */
	readonly maxCachedConversationBytes?: number;
	/** 缓存的会话份数上限；仅供测试注入较小的预算。 */
	readonly maxCachedConversationEntries?: number;
}

interface CachedConversationFile {
	readonly ino: number;
	readonly mtimeMs: number;
	/** 已解析到的文件字节偏移；总是落在完整记录边界上。 */
	readonly offset: number;
	/** 已解析前缀的 SHA-256 十六进制摘要，用来在 mtime 变化时确认外部追写没有改写旧内容。 */
	readonly prefixDigest: string;
	/** 与目录中解析进度同步推进的摘要状态，供下一次追写继续累积。 */
	readonly prefixHash: Hash;
	readonly accumulator: ConversationFileParseAccumulator;
	file: ParsedConversationFile;
	document: ConversationDocument | undefined;
	/** document 已折叠到的 records 数量。 */
	documentRecords: number;
	conversation: StoredConversation | undefined;
	conversationRecords: number;
}

export class FileConversationRepository
	implements ConversationRepository, ConversationDocumentStore, ConversationContinuationStore
{
	private readonly rootDir: string;
	private readonly maxCachedConversationBytes: number;
	private readonly maxCachedConversationEntries: number;
	private readonly queues = new Map<string, Promise<void>>();
	/**
	 * 会话文件只追加，但每次文档命令都要读全文。长会话下这份重复解析会吃满单核，
	 * 因此按会话缓存解析累加器与已折叠的文档，只处理新增字节。
	 */
	private readonly parsedFiles = new Map<string, CachedConversationFile>();
	private cachedBytes = 0;
	private closed = false;

	constructor(options: FileConversationRepositoryOptions) {
		this.rootDir = resolve(options.rootDir);
		this.maxCachedConversationBytes = options.maxCachedConversationBytes ?? MAX_CACHED_CONVERSATION_BYTES;
		this.maxCachedConversationEntries = options.maxCachedConversationEntries ?? MAX_CACHED_CONVERSATION_ENTRIES;
	}

	/** Stable absolute path used by a composition root as the session identity path. */
	resolveConversationPath(sessionId: string): string {
		return this.conversationPath(sessionId);
	}

	/** Stable absolute directory containing this repository's session artifacts. */
	resolveSessionDirectory(): string {
		return this.rootDir;
	}

	async create(input: CreateConversationInput): Promise<ConversationMetadata> {
		this.assertOpen();
		return this.exclusive(input.sessionId, async () => {
			await this.ensureRoot();
			const header: ConversationFileHeader = {
				recordType: "conversation.header",
				schemaVersion: CONVERSATION_SCHEMA_VERSION,
				sessionId: input.sessionId,
				createdAt: input.createdAt,
				...(input.agentId ? { agentId: input.agentId } : {}),
				...(input.cwd ? { cwd: input.cwd } : {}),
			};
			const path = this.conversationPath(input.sessionId);
			try {
				await publishConversationFileExclusive(path, serializeConversationLine(header));
			} catch (error) {
				if (nodeErrorCode(error) === "EEXIST") {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.ALREADY_EXISTS,
						`Conversation already exists: ${input.sessionId}`,
						{ cause: error },
					);
				}
				throw error;
			}
			return {
				sessionId: input.sessionId,
				createdAt: input.createdAt,
				version: 0,
			};
		});
	}

	async load(sessionId: string): Promise<StoredConversation> {
		this.assertOpen();
		return this.exclusive(sessionId, () => this.withFileLock(sessionId, () => this.readConversation(sessionId)));
	}

	async readDocument(sessionId: string): Promise<ConversationDocument> {
		this.assertOpen();
		return this.exclusive(sessionId, () =>
			this.withFileLock(sessionId, async () => {
				const file = await this.readConversationFile(sessionId);
				return this.documentFor(sessionId, file);
			}),
		);
	}

	async execute(
		sessionId: string,
		expectedRevision: number | null,
		command: ConversationDocumentCommand,
	): Promise<ConversationDocumentCommandResult> {
		this.assertOpen();
		if (!isConversationDocumentCommand(command)) {
			throw new ConversationStorageError(
				CONVERSATION_STORAGE_ERROR_CODES.INVALID_COMMAND,
				`Command for ${sessionId} does not match the conversation document command schema`,
			);
		}
		if (
			expectedRevision === null &&
			command.type !== "session.name.set" &&
			command.type !== "custom.append" &&
			command.type !== "entry.label.set"
		) {
			throw new ConversationStorageError(
				CONVERSATION_STORAGE_ERROR_CODES.INVALID_COMMAND,
				`Command ${command.type} requires an expected conversation document revision`,
			);
		}
		return this.exclusive(sessionId, () =>
			this.withFileLock(sessionId, async () => {
				const file = await this.readConversationFile(sessionId);
				if (file.header.schemaVersion !== CONVERSATION_SCHEMA_VERSION) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.READ_ONLY,
						`Conversation ${sessionId} uses read-only schema version ${file.header.schemaVersion}`,
					);
				}
				const document = this.documentFor(sessionId, file);
				if (expectedRevision !== null && document.revision !== expectedRevision) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.DOCUMENT_VERSION_CONFLICT,
						`Conversation document ${sessionId} is at revision ${document.revision}, expected ${expectedRevision}`,
					);
				}
				const result = applyConversationDocumentCommand(document, command);
				if (!result.changed) return result;
				const record: ConversationDocumentOperationRecord = {
					recordType: "conversation.document.operation",
					schemaVersion: CONVERSATION_SCHEMA_VERSION,
					revision: result.document.revision,
					command,
				};
				await this.assertAppendBase(sessionId);
				const text = serializeConversationLine(record);
				await appendFile(this.conversationPath(sessionId), text, "utf8");
				await this.rememberAppendedRecords(sessionId, text, result.document);
				return result;
			}),
		);
	}

	async fork(sessionId: string, entryId: string): Promise<ConversationDocumentForkResult> {
		this.assertOpen();
		return this.exclusive(sessionId, () =>
			this.withFileLock(sessionId, async () => {
				const file = await this.readConversationFile(sessionId);
				if (file.header.schemaVersion !== CONVERSATION_SCHEMA_VERSION) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.READ_ONLY,
						`Conversation ${sessionId} uses read-only schema version ${file.header.schemaVersion}`,
					);
				}
				return this.writeFork(sessionId, entryId, file);
			}),
		);
	}

	async continueConversation(input: ContinueConversationInput): Promise<ConversationContinuationResult> {
		this.assertOpen();
		return this.exclusive(input.sourceSessionId, () =>
			this.withFileLock(input.sourceSessionId, async () => {
				const sourceFile = await this.readConversationFile(input.sourceSessionId);
				if (sourceFile.header.schemaVersion !== CONVERSATION_SCHEMA_VERSION) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.READ_ONLY,
						`Conversation ${input.sourceSessionId} uses read-only schema version ${sourceFile.header.schemaVersion}`,
					);
				}
				// 先取得增量投影的文档，再一次性投影会话：否则 conversationFromFile 会自己再折叠一遍全量记录。
				const sourceDocument = this.documentFor(input.sourceSessionId, sourceFile);
				const sourceConversation = conversationFromFile(input.sourceSessionId, sourceFile, sourceDocument);
				if (sourceConversation.version !== input.expectedVersion) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.VERSION_CONFLICT,
						`Conversation ${input.sourceSessionId} is at version ${sourceConversation.version}, expected ${input.expectedVersion}`,
					);
				}
				const recoveryPlan = new FailInterruptedTurnRecoveryPolicy().plan(sourceConversation);
				if (recoveryPlan.status !== "interrupt" || recoveryPlan.turnId !== input.turnId) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.INVALID_COMMAND,
						`Conversation ${sourceConversation.sessionId} cannot continue inactive turn ${input.turnId}`,
					);
				}
				const carried = buildContinuationEntries(sourceDocument);
				if (!carried) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.INVALID_COMMAND,
						`Conversation ${input.sourceSessionId} has no compaction boundary to continue from`,
					);
				}

				const sessionId = randomUUID();
				const sourceSessionPath = this.conversationPath(input.sourceSessionId);
				const sessionPath = this.conversationPath(sessionId);
				const header: ConversationFileHeader = {
					recordType: "conversation.header",
					schemaVersion: CONVERSATION_SCHEMA_VERSION,
					sessionId,
					createdAt: input.timestamp,
					agentId: sourceFile.header.agentId,
					cwd: sourceFile.header.cwd,
					parentSessionPath: sourceSessionPath,
					parentEntryId: carried.sourceEntryId,
				};
				const seedCandidate: unknown = {
					recordType: "conversation.continuation.seed",
					schemaVersion: CONVERSATION_SCHEMA_VERSION,
					sourceSessionId: input.sourceSessionId,
					sourceSessionPath,
					sourceEntryId: carried.sourceEntryId,
					reason: input.reason,
					entries: carried.entries,
					activeLeafId: carried.activeLeafId,
				};
				if (!isConversationContinuationSeedRecord(seedCandidate)) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
						`Conversation ${input.sourceSessionId} produced an invalid continuation seed`,
					);
				}
				const seed: ConversationContinuationSeedRecord = seedCandidate;
				const continuedEvent = {
					type: "turn.continued",
					sessionId,
					turnId: input.turnId,
					sourceSessionId: input.sourceSessionId,
					snapshotId: input.snapshotId,
					reason: input.reason,
					timestamp: input.timestamp,
				} as const;
				const continuedRecord = {
					recordType: "conversation.event",
					schemaVersion: CONVERSATION_SCHEMA_VERSION,
					sequence: 1,
					event: continuedEvent,
					documentEntry: null,
				} satisfies ConversationEventRecord;
				const transferredEvent = {
					type: "turn.transferred",
					sessionId: input.sourceSessionId,
					turnId: input.turnId,
					targetSessionId: sessionId,
					reason: input.reason,
					timestamp: input.timestamp,
				} as const;
				const transferredRecord = {
					recordType: "conversation.event",
					schemaVersion: CONVERSATION_SCHEMA_VERSION,
					sequence: input.expectedVersion + 1,
					event: transferredEvent,
					documentEntry: null,
				} satisfies ConversationEventRecord;
				validateConversationEvent(sessionId, continuedEvent);
				validateConversationEvent(input.sourceSessionId, transferredEvent);

				const seedDocument = createSeededConversationDocument(
					{
						sessionId,
						createdAt: input.timestamp,
						agentId: header.agentId,
						cwd: header.cwd,
						parentSessionPath: sourceSessionPath,
						parentEntryId: carried.sourceEntryId,
					},
					carried.entries,
					carried.activeLeafId,
				);
				const seedConversation: StoredConversation = {
					sessionId,
					createdAt: input.timestamp,
					version: 0,
					messages: selectConversationDocumentModelMessages(seedDocument),
					events: [],
				};

				await this.ensureRoot();
				let targetPublished = false;
				let sourceMarked = false;
				try {
					await publishConversationFileExclusive(
						sessionPath,
						[
							serializeConversationLine(header),
							serializeConversationLine(seed),
							serializeConversationLine(continuedRecord),
						].join(""),
					);
					targetPublished = true;
					sourceMarked = await this.markTransferredTurn(sourceSessionPath, transferredRecord);
				} catch (error) {
					if (targetPublished) await rm(sessionPath, { force: true });
					throw error;
				}

				return {
					sourceSessionId: input.sourceSessionId,
					sourceSessionPath,
					// 源文件在交棒期间被删掉时不能谎报版本：标记没写进去，源就还停在原版本。
					sourceVersion: sourceMarked ? input.expectedVersion + 1 : input.expectedVersion,
					sessionId,
					sessionDirectory: this.rootDir,
					sessionPath,
					version: 1,
					seedConversation,
					seedDocument,
					transferredEvent,
					continuedEvent,
				};
			}),
		);
	}

	async append(
		sessionId: string,
		expectedVersion: number,
		events: readonly StoredSessionEvent[],
	): Promise<AppendResult> {
		this.assertOpen();
		return this.exclusive(sessionId, () =>
			this.withFileLock(sessionId, async () => {
				const file = await this.readConversationFile(sessionId);
				// 会话版本就是事件条数；为了拿它投影一整份 conversation（含消息数组）会在每次落盘时白跑一遍全量折叠。
				const version = file.eventRecords.length;
				if (version !== expectedVersion) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.VERSION_CONFLICT,
						`Conversation ${sessionId} is at version ${version}, expected ${expectedVersion}`,
					);
				}
				for (const event of events) validateConversationEvent(sessionId, event);
				if (events.length === 0) return { version: expectedVersion };

				let document = this.documentFor(sessionId, file);
				const records = events.map((event, index) => {
					const sequence = expectedVersion + index + 1;
					if (file.header.schemaVersion !== CONVERSATION_SCHEMA_VERSION) {
						return {
							recordType: "conversation.event" as const,
							schemaVersion: file.header.schemaVersion,
							sequence,
							event,
						};
					}
					const documentEntry = createDocumentEntryReference(event, sequence, document.activeLeafId);
					const record = {
						recordType: "conversation.event" as const,
						schemaVersion: CONVERSATION_SCHEMA_VERSION,
						sequence,
						event,
						documentEntry,
					} satisfies ConversationEventRecord;
					document = applyStoredEventToConversationDocument(document, event, sequence, documentEntry ?? undefined);
					return record;
				});
				await this.assertAppendBase(sessionId);
				const text = records.map(serializeConversationLine).join("");
				await appendFile(this.conversationPath(sessionId), text, "utf8");
				// 自己追加的这段记录直接并入缓存：否则下一轮读取的 mtime 与本进程记下的不一致，
				// 每次落盘都要整份重解析，这条快路径等于没生效。
				await this.rememberAppendedRecords(sessionId, text, document);
				return {
					version: expectedVersion + events.length,
				};
			}),
		);
	}

	async saveSnapshot(sessionId: string, snapshot: ConversationSnapshot): Promise<void> {
		this.assertOpen();
		await this.exclusive(sessionId, () =>
			this.withFileLock(sessionId, async () => {
				if (!isConversationSnapshot(snapshot)) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.INVALID_EVENT,
						`Snapshot for ${sessionId} does not match the conversation snapshot schema`,
					);
				}
				if (snapshot.sessionId !== sessionId) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.INVALID_EVENT,
						`Snapshot session ${snapshot.sessionId} does not match ${sessionId}`,
					);
				}
				const conversation = await this.readConversation(sessionId);
				if (snapshot.version !== conversation.version) {
					throw new ConversationStorageError(
						CONVERSATION_STORAGE_ERROR_CODES.VERSION_CONFLICT,
						`Snapshot version ${snapshot.version} does not match conversation version ${conversation.version}`,
					);
				}
				await this.ensureRoot();
				const record: ConversationSnapshotRecord = {
					recordType: "conversation.snapshot",
					schemaVersion: CONVERSATION_SCHEMA_VERSION,
					snapshot,
				};
				const target = this.snapshotPath(sessionId);
				const temporary = `${target}.${randomUUID()}.tmp`;
				try {
					await writeFile(temporary, `${JSON.stringify(record)}\n`, {
						encoding: "utf8",
						flag: "wx",
					});
					await rename(temporary, target);
				} catch (error) {
					await rm(temporary, { force: true });
					throw error;
				}
			}),
		);
	}

	async close(): Promise<void> {
		if (this.closed) return;
		this.closed = true;
		await Promise.all(this.queues.values());
		this.parsedFiles.clear();
		this.cachedBytes = 0;
	}

	private async readConversation(sessionId: string): Promise<StoredConversation> {
		const file = await this.readConversationFile(sessionId);
		const cached = this.parsedFiles.get(sessionId);
		if (cached && cached.file === file && cached.conversation && cached.conversationRecords === file.records.length) {
			return cached.conversation;
		}
		const conversation = conversationFromFile(sessionId, file, this.documentFor(sessionId, file));
		if (cached && cached.file === file) {
			cached.conversation = conversation;
			cached.conversationRecords = file.records.length;
		}
		return conversation;
	}

	/**
	 * 把自己刚写进文件的记录并入缓存，让下一次读取按「身份未变」直接命中。
	 *
	 * 只并入本进程确实写成功的那段字节：文件身份在这期间被别人换掉时直接放弃缓存，
	 * 下次读取从头解析，不会拿旧累加器算出半份投影。
	 */
	private async rememberAppendedRecords(
		sessionId: string,
		text: string,
		document: ConversationDocument,
	): Promise<void> {
		const entry = this.parsedFiles.get(sessionId);
		if (!entry) return;
		try {
			appendConversationFileText(entry.accumulator, text, sessionId);
		} catch {
			// 累加器已推进到一半时不能继续用它，宁可丢掉缓存。
			this.forgetParsedFile(sessionId);
			return;
		}
		const textBytes = Buffer.byteLength(text, "utf8");
		const stats = await stat(this.conversationPath(sessionId));
		if (stats.ino !== entry.ino || stats.size !== entry.offset + textBytes) {
			this.forgetParsedFile(sessionId);
			return;
		}
		entry.prefixHash.update(text, "utf8");
		const file = conversationFileFromAccumulator(entry.accumulator, sessionId);
		this.rememberParsedFile(sessionId, {
			ino: entry.ino,
			mtimeMs: stats.mtimeMs,
			offset: stats.size,
			prefixDigest: entry.prefixHash.copy().digest("hex"),
			prefixHash: entry.prefixHash,
			accumulator: entry.accumulator,
			file,
			document,
			documentRecords: file.records.length,
			conversation: undefined,
			conversationRecords: -1,
		});
	}

	/**
	 * 缓存按源文件字节数与份数封顶，超出后按访问顺序淘汰，避免多会话/长会话把内存吃光。
	 *
	 * 始终保留当前最新访问的 1 份，即使它单个文件就超过字节预算：长会话的所有回合/文档命令都要
	 * 落在这份增量状态上，把它自己淘汰掉会让每次写入都退化成整份重解析（主线程秒级阻塞）。
	 */
	private rememberParsedFile(sessionId: string, entry: CachedConversationFile): void {
		const previous = this.parsedFiles.get(sessionId);
		if (previous) this.cachedBytes -= previous.offset;
		this.parsedFiles.delete(sessionId);
		this.parsedFiles.set(sessionId, entry);
		this.cachedBytes += entry.offset;
		while (
			this.parsedFiles.size > 1 &&
			(this.parsedFiles.size > this.maxCachedConversationEntries ||
				this.cachedBytes > this.maxCachedConversationBytes)
		) {
			const oldest = this.parsedFiles.keys().next();
			if (oldest.done) break;
			this.forgetParsedFile(oldest.value);
		}
	}

	private forgetParsedFile(sessionId: string): void {
		const entry = this.parsedFiles.get(sessionId);
		if (!entry) return;
		this.parsedFiles.delete(sessionId);
		this.cachedBytes -= entry.offset;
	}

	/**
	 * 追写前确认基底仍是同一个会话文件。
	 *
	 * `appendFile` 在目标文件已被别的写入者删除或改名后会**新建**一个没有文件头的
	 * 文件：那之后这个会话既读不出历史，也不会再出现在侧栏里（列表要求文件头可读），
	 * 磁盘上只剩一条孤儿记录，用户看到的就是「会话凭空消失」。宁可让本次追写失败、
	 * 由上层重试或报错，也不要重建这种残档。
	 */
	private async assertAppendBase(sessionId: string): Promise<void> {
		const path = this.conversationPath(sessionId);
		let stats: Awaited<ReturnType<typeof stat>>;
		try {
			stats = await stat(path);
		} catch (error) {
			if (nodeErrorCode(error) !== "ENOENT") throw error;
			this.forgetParsedFile(sessionId);
			throw new ConversationStorageError(
				CONVERSATION_STORAGE_ERROR_CODES.NOT_FOUND,
				`Conversation disappeared before append: ${sessionId}`,
				{ cause: error },
			);
		}
		const cached = this.parsedFiles.get(sessionId);
		if (!cached) return;
		// inode 变了说明原文件被整体替换；长度回退说明被截断。两种情况下继续追写都会
		// 把新记录接到别人的文件尾巴上（或重建残档），版本号也不再可信。
		if (cached.ino !== stats.ino || stats.size < cached.offset) {
			this.forgetParsedFile(sessionId);
			throw new ConversationStorageError(
				CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
				`Conversation file was replaced or truncated during append: ${sessionId}`,
			);
		}
	}

	/**
	 * 给源会话补一条「回合已转出」标记。
	 *
	 * 交棒期间源文件可能已被删除（用户删除、团队目录迁移）。此时直接 `appendFile`
	 * 会造出一个没有文件头的孤儿文件——列表读不出它，用户以为会话丢了。放弃补标记
	 * 只是少一条展示元数据，远好过凭空生成一个残档。
	 */
	private async markTransferredTurn(
		sourceSessionPath: string,
		transferredRecord: ConversationEventRecord,
	): Promise<boolean> {
		try {
			await stat(sourceSessionPath);
		} catch (error) {
			if (nodeErrorCode(error) === "ENOENT") return false;
			throw error;
		}
		await appendFile(sourceSessionPath, serializeConversationLine(transferredRecord), "utf8");
		return true;
	}

	/**
	 * 按会话缓存解析结果，只读取上次偏移之后的新增字节。
	 *
	 * 会话文件是只追加的：inode、大小、mtime 三者都没变时直接复用解析结果，连文件都不打开；
	 * 大小只增且 mtime 未变时只解析新增的完整行；mtime 变了但大小只增时，先校验已解析前缀的
	 * 摘要，摘要一致才按追加处理（外部进程/另一个实例追写也能走增量），摘要不一致、大小回退
	 * 或 inode 变化（重写/迁移）时重新全量解析。
	 *
	 * 摘要必须参与判定：只按「大小只增」判断会把「被原地重写成更长的文件」当成追加，
	 * 只解析尾部就会读出一份坏投影。
	 */
	private async readConversationFile(sessionId: string): Promise<ParsedConversationFile> {
		const path = this.conversationPath(sessionId);
		// 先 stat 再决定要不要开文件：命中缓存时不必拿 fd，也避开无读权限但可 stat 的场景。
		let stats: Awaited<ReturnType<typeof stat>>;
		try {
			stats = await stat(path);
		} catch (error) {
			if (nodeErrorCode(error) === "ENOENT") {
				this.forgetParsedFile(sessionId);
				throw new ConversationStorageError(
					CONVERSATION_STORAGE_ERROR_CODES.NOT_FOUND,
					`Conversation not found: ${sessionId}`,
					{ cause: error },
				);
			}
			throw error;
		}
		const cachedEntry = this.parsedFiles.get(sessionId);
		if (
			cachedEntry !== undefined &&
			cachedEntry.ino === stats.ino &&
			cachedEntry.offset === stats.size &&
			cachedEntry.mtimeMs === stats.mtimeMs
		) {
			// 身份完全一致：复用已解析结果，并把它标成最近使用。
			this.rememberParsedFile(sessionId, cachedEntry);
			return cachedEntry.file;
		}

		let handle: FileHandle;
		try {
			handle = await open(path, "r");
		} catch (error) {
			if (nodeErrorCode(error) === "ENOENT") {
				this.forgetParsedFile(sessionId);
				throw new ConversationStorageError(
					CONVERSATION_STORAGE_ERROR_CODES.NOT_FOUND,
					`Conversation not found: ${sessionId}`,
					{ cause: error },
				);
			}
			throw error;
		}

		try {
			const cached = this.parsedFiles.get(sessionId);
			// 同 inode 且严格增长时才可能复用旧前缀；mtime 变化时必须用摘要确认旧前缀未被改写。
			let appendOnly = false;
			if (cached !== undefined && cached.ino === stats.ino && stats.size > cached.offset) {
				appendOnly =
					stats.mtimeMs === cached.mtimeMs ||
					(await this.prefixMatches(handle, cached.offset, cached.prefixDigest));
			}
			const appendBase = appendOnly ? cached : undefined;
			const accumulator = appendBase ? appendBase.accumulator : createConversationFileParseAccumulator();
			const offset = appendBase ? appendBase.offset : 0;
			const prefixHash = appendBase ? appendBase.prefixHash : createHash("sha256");
			try {
				const nextOffset = await this.consumeConversationBytes(
					handle,
					accumulator,
					offset,
					stats.size,
					sessionId,
					prefixHash,
				);
				const file = conversationFileFromAccumulator(accumulator, sessionId);
				this.rememberParsedFile(sessionId, {
					ino: stats.ino,
					mtimeMs: stats.mtimeMs,
					offset: nextOffset,
					prefixDigest: prefixHash.copy().digest("hex"),
					prefixHash,
					accumulator,
					file,
					document: appendBase ? appendBase.document : undefined,
					documentRecords: appendBase ? appendBase.documentRecords : 0,
					conversation: appendBase ? appendBase.conversation : undefined,
					conversationRecords: appendBase ? appendBase.conversationRecords : -1,
				});
				return file;
			} catch (error) {
				// 累加器可能已在失败前部分推进，不能留下半成品给下一次读取。
				this.forgetParsedFile(sessionId);
				throw error;
			}
		} finally {
			await handle.close();
		}
	}

	/** 校验文件前 `length` 字节是否仍是缓存解析时的那份内容。 */
	private async prefixMatches(handle: FileHandle, length: number, expectedDigest: string): Promise<boolean> {
		if (length <= 0) return true;
		const hash = createHash("sha256");
		const buffer = Buffer.allocUnsafe(CONVERSATION_READ_CHUNK_BYTES);
		let position = 0;
		while (position < length) {
			const wanted = Math.min(buffer.length, length - position);
			const { bytesRead } = await handle.read(buffer, 0, wanted, position);
			if (bytesRead === 0) return false;
			hash.update(buffer.subarray(0, bytesRead));
			position += bytesRead;
		}
		return hash.digest("hex") === expectedDigest;
	}

	/**
	 * 逐块读取新增字节并追加到累加器；每块都落在记录边界上，不完整尾行交由解析器报错。
	 */
	private async consumeConversationBytes(
		handle: FileHandle,
		accumulator: ConversationFileParseAccumulator,
		offset: number,
		size: number,
		sessionId: string,
		prefixHash: Hash,
	): Promise<number> {
		if (size <= offset) return offset;
		const decoder = new StringDecoder("utf8");
		// 单行可能横跨很多个 256KB 块（旧版蜂群快照单行可达数百 MB）。
		// 用片段数组累积，避免每块都与尚未闭合的整行做字符串拼接与 lastIndexOf。
		const pendingChunks: string[] = [];
		let position = offset;

		while (position < size) {
			const length = Math.min(CONVERSATION_READ_CHUNK_BYTES, size - position);
			const buffer = Buffer.allocUnsafe(length);
			let filled = 0;
			while (filled < length) {
				const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
				if (bytesRead === 0) break;
				filled += bytesRead;
			}
			if (filled === 0) break;
			position += filled;
			prefixHash.update(buffer.subarray(0, filled));

			const piece = decoder.write(buffer.subarray(0, filled));
			const boundary = piece.lastIndexOf("\n");
			if (boundary >= 0) {
				pendingChunks.push(piece.slice(0, boundary + 1));
				appendConversationFileText(accumulator, pendingChunks.join(""), sessionId);
				pendingChunks.length = 0;
				const rest = piece.slice(boundary + 1);
				if (rest.length > 0) pendingChunks.push(rest);
			} else if (piece.length > 0) {
				pendingChunks.push(piece);
			}
			if (position < size) await yieldToEventLoop();
		}

		// 尾部不完整时仍交给解析器报既有错误，不静默截断。
		const tail = pendingChunks.join("") + decoder.end();
		if (tail.length > 0) appendConversationFileText(accumulator, tail, sessionId);
		// 偏移按实际读到的字节推进：重编码后的字节数在尾部多字节字符被截断时会多算 1–2 字节，
		// 下次就会从记录中间开始解析，把截断伪装成文件损坏。
		return position;
	}

	/**
	 * 文档投影是记录上的纯折叠，只补算新增记录，避免每次读取都重放全量历史。
	 */
	private documentFor(sessionId: string, file: ParsedConversationFile): ConversationDocument {
		const cached = this.parsedFiles.get(sessionId);
		if (!cached || cached.file !== file) {
			// 缓存没有对应本次解析结果时退化为整份折叠。
			return documentFromFile(sessionId, file);
		}
		if (cached.document && cached.documentRecords === file.records.length) return cached.document;
		const base = cached.document ?? initialConversationDocument(sessionId, file);
		cached.document = applyConversationRecords(sessionId, base, file.records.slice(cached.documentRecords));
		cached.documentRecords = file.records.length;
		return cached.document;
	}

	private async writeFork(
		sessionId: string,
		entryId: string,
		file: ParsedConversationFile,
	): Promise<ConversationDocumentForkResult> {
		const document = this.documentFor(sessionId, file);
		const selectedEntry = conversationDocumentEntry(document, entryId);
		const text = extractConversationEntryText(selectedEntry);
		if (
			selectedEntry.type !== "message" ||
			!isObject(selectedEntry.message) ||
			selectedEntry.message.role !== "user"
		) {
			throw new Error("Invalid entry ID for forking");
		}
		const tipId = resolveConversationUserTurnTip(document, entryId);
		const branch = selectConversationDocumentEntries(document, tipId);
		const selectedEntryIds = new Set(branch.map((entry) => entry.id));
		const branchIndexById = new Map(branch.map((entry, index) => [entry.id, index]));
		const selectedTurnIds = new Set(
			file.eventRecords.flatMap((record) => {
				const recordEntryId = eventRecordDocumentEntryId(record);
				return recordEntryId && selectedEntryIds.has(recordEntryId) ? [record.event.turnId] : [];
			}),
		);
		// Implicit entries (turn.failed) derive their ID from the replayed event sequence.
		// If skipping earlier branches/turns shifts any selected implicit entry's sequence,
		// promote the branch prefix through the last selected implicit entry into the fork
		// seed so every entry keeps its exact ID and parent chain without ID collisions.
		let simulatedSequence = 0;
		let lastSelectedImplicitIndex = -1;
		let hasShiftedImplicit = false;
		for (const source of file.records) {
			const replayable = replayableForkRecord(source, {
				turnIds: selectedTurnIds,
				selectedEntryIds,
				skippedEntryIds: NO_ENTRY_IDS,
			});
			if (!replayable) continue;
			simulatedSequence += 1;
			if (replayable.entryId === null) continue;
			if (conversationDocumentEntryPersistence(replayable.event) !== "implicit") continue;
			const branchIndex = branchIndexById.get(replayable.entryId) ?? -1;
			if (branchIndex > lastSelectedImplicitIndex) lastSelectedImplicitIndex = branchIndex;
			if (nativeConversationEntryId(simulatedSequence) !== replayable.entryId) hasShiftedImplicit = true;
		}
		const newSessionId = randomUUID();
		const newPath = this.conversationPath(newSessionId);
		const sourceSessionPath = this.conversationPath(sessionId);
		const header: ConversationFileHeader = {
			recordType: "conversation.header",
			schemaVersion: CONVERSATION_SCHEMA_VERSION,
			sessionId: newSessionId,
			createdAt: Date.now(),
			agentId: file.header.schemaVersion === CONVERSATION_SCHEMA_VERSION ? file.header.agentId : undefined,
			cwd: file.header.schemaVersion === CONVERSATION_SCHEMA_VERSION ? file.header.cwd : undefined,
			parentSessionPath: sourceSessionPath,
			parentEntryId: entryId,
		};
		const sourceSeed = file.seed ?? file.continuationSeed ?? file.importSeed;
		const sourceSeedEntryIds = new Set(sourceSeed?.entries.map((entry) => entry.id) ?? []);
		let lastSeededIndex = -1;
		for (let index = 0; index < branch.length; index += 1) {
			const candidate = branch[index];
			if (candidate && sourceSeedEntryIds.has(candidate.id)) lastSeededIndex = index;
		}
		if (hasShiftedImplicit && lastSelectedImplicitIndex > lastSeededIndex) {
			lastSeededIndex = lastSelectedImplicitIndex;
		}
		const rawSeedEntries =
			lastSeededIndex >= 0 ? rewriteForkSeedEntries(document, branch.slice(0, lastSeededIndex + 1)) : [];
		const seededEntryIds = new Set(rawSeedEntries.map((entry) => entry.id));
		const replayedTurnIds = new Set(
			file.eventRecords.flatMap((record) => {
				const recordEntryId = eventRecordDocumentEntryId(record);
				return recordEntryId && selectedEntryIds.has(recordEntryId) && !seededEntryIds.has(recordEntryId)
					? [record.event.turnId]
					: [];
			}),
		);
		// Counted separately from the sequence simulation above: once the seed is
		// extended, records owned by seeded entries are no longer replayed, so the
		// replayed count can legitimately differ from the simulated sequence.
		let replayedEventCount = 0;
		for (const source of file.records) {
			const replayable = replayableForkRecord(source, {
				turnIds: replayedTurnIds,
				selectedEntryIds,
				skippedEntryIds: seededEntryIds,
			});
			if (replayable) replayedEventCount += 1;
		}
		// Any future append allocates `event-${sequence}` for sequence > replayedEventCount
		// (including implicit turn.failed events). Remap branch/seed `event-N` IDs above
		// replayedEventCount so future appends in the fork can never collide with them.
		const remappedIds = buildForkSafeEntryIdMap(branch, replayedEventCount);
		const seedEntries = rawSeedEntries.map((entry) => remapForkEntry(entry, remappedIds));
		const finalEntries = new Map(branch.map((entry) => [entry.id, remapForkEntry(entry, remappedIds)]));
		const seedCandidate: unknown =
			seedEntries.length === 0
				? undefined
				: {
						recordType: "conversation.continuation.seed",
						schemaVersion: CONVERSATION_SCHEMA_VERSION,
						sourceSessionId: sessionId,
						sourceSessionPath,
						sourceEntryId: entryId,
						reason: "fork",
						entries: seedEntries,
						activeLeafId: seedEntries.at(-1)?.id ?? null,
					};
		if (seedCandidate !== undefined && !isConversationContinuationSeedRecord(seedCandidate)) {
			throw new ConversationStorageError(
				CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
				`Conversation ${sessionId} produced an invalid fork seed`,
			);
		}
		const seed: ConversationContinuationSeedRecord | undefined = seedCandidate;
		const records: Array<ConversationEventRecord | ConversationDocumentOperationRecord> = [];
		const targetIdentity = {
			sessionId: newSessionId,
			createdAt: header.createdAt,
			agentId: header.agentId,
			cwd: header.cwd,
			parentSessionPath: header.parentSessionPath,
			parentEntryId: header.parentEntryId,
		};
		let targetDocument = seed
			? createSeededConversationDocument(targetIdentity, seed.entries, seed.activeLeafId)
			: createEmptyConversationDocument(targetIdentity);
		let eventSequence = 0;
		for (const source of file.records) {
			if (source.recordType === "conversation.document.operation") {
				const replayed = rewriteForkDocumentOperation(
					source.command,
					finalEntries,
					selectedEntryIds,
					seededEntryIds,
				);
				if (!replayed) continue;
				if (replayed.requiresActiveLeaf && targetDocument.activeLeafId !== replayed.parentId) {
					const selected = applyConversationDocumentCommand(targetDocument, {
						type: "active_leaf.set",
						entryId: replayed.parentId,
					});
					if (selected.changed) {
						records.push({
							recordType: "conversation.document.operation",
							schemaVersion: CONVERSATION_SCHEMA_VERSION,
							revision: selected.document.revision,
							command: { type: "active_leaf.set", entryId: replayed.parentId },
						});
						targetDocument = selected.document;
					}
				}
				const result = applyConversationDocumentCommand(targetDocument, replayed.command);
				records.push({
					recordType: "conversation.document.operation",
					schemaVersion: CONVERSATION_SCHEMA_VERSION,
					revision: result.document.revision,
					command: replayed.command,
				});
				targetDocument = result.document;
				continue;
			}
			const replayable = replayableForkRecord(source, {
				turnIds: replayedTurnIds,
				selectedEntryIds,
				skippedEntryIds: seededEntryIds,
			});
			if (!replayable) continue;
			const entry = replayable.entryId ? finalEntries.get(replayable.entryId) : undefined;
			const persistence = conversationDocumentEntryPersistence(replayable.event);
			eventSequence += 1;
			const forkedEvent = rewriteForkStoredEvent(replayable.event, newSessionId, entry);
			const record = {
				recordType: "conversation.event",
				schemaVersion: CONVERSATION_SCHEMA_VERSION,
				sequence: eventSequence,
				event: forkedEvent,
				documentEntry:
					persistence === "reference" && entry
						? { id: entry.id, parentId: entry.parentId, timestamp: entry.timestamp }
						: null,
			} satisfies ConversationEventRecord;
			records.push(record);
			targetDocument = applyStoredEventToConversationDocument(
				targetDocument,
				record.event,
				record.sequence,
				record.documentEntry ?? undefined,
			);
		}
		await this.ensureRoot();
		await publishConversationFileExclusive(
			newPath,
			[
				serializeConversationLine(header),
				...(seed ? [serializeConversationLine(seed)] : []),
				...records.map(serializeConversationLine),
			].join(""),
		);
		return { sessionId: newSessionId, path: newPath, text };
	}

	private async withFileLock<T>(sessionId: string, operation: () => Promise<T>): Promise<T> {
		await this.ensureRoot();
		const release = await acquireConversationFileLock(this.lockPath(sessionId), sessionId);
		try {
			return await operation();
		} finally {
			await release();
		}
	}

	private async ensureRoot(): Promise<void> {
		await mkdir(this.rootDir, { recursive: true });
	}

	private conversationPath(sessionId: string): string {
		return join(this.rootDir, `${encodeConversationSessionId(sessionId)}.conversation.jsonl`);
	}

	private snapshotPath(sessionId: string): string {
		return join(this.rootDir, `${encodeConversationSessionId(sessionId)}.snapshot.json`);
	}

	private lockPath(sessionId: string): string {
		return `${this.conversationPath(sessionId)}.lock`;
	}

	private assertOpen(): void {
		if (this.closed) {
			throw new ConversationStorageError(
				CONVERSATION_STORAGE_ERROR_CODES.CLOSED,
				"Conversation repository is closed",
			);
		}
	}

	private async exclusive<T>(sessionId: string, operation: () => Promise<T>): Promise<T> {
		const previous = this.queues.get(sessionId) ?? Promise.resolve();
		let release = () => {};
		const gate = new Promise<void>((resolveGate) => {
			release = resolveGate;
		});
		const queued = previous.then(() => gate);
		this.queues.set(sessionId, queued);
		await previous;
		try {
			return await operation();
		} finally {
			release();
			if (this.queues.get(sessionId) === queued) {
				this.queues.delete(sessionId);
			}
		}
	}
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function rewriteForkSeedEntries(
	document: ConversationDocument,
	entries: readonly ConversationDocumentEntry[],
): readonly ConversationDocumentEntry[] {
	const selectedIds = new Set(entries.map((entry) => entry.id));
	const sourceById = new Map(document.entries.map((entry) => [entry.id, entry]));
	const resolveSelectedAncestor = (entryId: string): string | undefined => {
		let currentId: string | undefined = entryId;
		const visited = new Set<string>();
		while (currentId && !visited.has(currentId)) {
			if (selectedIds.has(currentId)) return currentId;
			visited.add(currentId);
			currentId = sourceById.get(currentId)?.parentId ?? undefined;
		}
		return undefined;
	};
	return entries.map((entry): ConversationDocumentEntry => {
		if (entry.type === "branch_summary" && entry.fromId !== "root" && !selectedIds.has(entry.fromId)) {
			return { ...entry, fromId: resolveSelectedAncestor(entry.fromId) ?? "root" };
		}
		if (entry.type === "compaction" && !selectedIds.has(entry.firstKeptEntryId)) {
			return { ...entry, firstKeptEntryId: resolveSelectedAncestor(entry.firstKeptEntryId) ?? entry.id };
		}
		if (entry.type === "label" && !selectedIds.has(entry.targetId)) {
			return {
				...entry,
				targetId: resolveSelectedAncestor(entry.targetId) ?? entry.parentId ?? entry.id,
			};
		}
		return entry;
	});
}

function buildContinuationEntries(document: ConversationDocument): {
	readonly sourceEntryId: string;
	readonly entries: readonly ConversationDocumentEntry[];
	readonly activeLeafId: string | null;
} | null {
	const branch = selectConversationDocumentEntries(document);
	let compactionIndex = -1;
	for (let index = branch.length - 1; index >= 0; index -= 1) {
		const entry = branch[index];
		if (entry?.type === "compaction" && entry.summaryMessage) {
			compactionIndex = index;
			break;
		}
	}
	if (compactionIndex < 0) return null;
	const compaction = branch[compactionIndex];
	if (!compaction || compaction.type !== "compaction") return null;
	const firstKeptIndex = branch.findIndex((entry) => entry.id === compaction.firstKeptEntryId);
	if (firstKeptIndex < 0 || firstKeptIndex >= compactionIndex) {
		throw new ConversationStorageError(
			CONVERSATION_STORAGE_ERROR_CODES.CORRUPT,
			`Conversation ${document.identity.sessionId} has an invalid compaction kept tail`,
		);
	}
	const carried = [compaction, ...branch.slice(firstKeptIndex, compactionIndex), ...branch.slice(compactionIndex + 1)];
	const targetIds = new Map(carried.map((entry, index) => [entry.id, `seed-${index + 1}`]));
	const entries: ConversationDocumentEntry[] = [];
	let parentId: string | null = null;
	for (const source of carried) {
		const id = targetIds.get(source.id);
		if (!id) throw new Error(`Continuation entry ID was not allocated for ${source.id}`);
		const entry = rewriteContinuationEntry(source, id, parentId, targetIds);
		entries.push(entry);
		parentId = id;
	}
	const first = entries[0];
	if (!first || first.type !== "compaction") {
		throw new Error("Continuation seed must start with a compaction entry");
	}
	const firstKeptEntryId = entries[1]?.id ?? first.id;
	entries[0] = { ...first, firstKeptEntryId };
	return {
		sourceEntryId: compaction.id,
		entries,
		activeLeafId: entries.at(-1)?.id ?? null,
	};
}

function eventRecordDocumentEntryId(record: ParsedConversationFile["eventRecords"][number]): string | null {
	const persistence = conversationDocumentEntryPersistence(record.event);
	if (persistence === "none") return null;
	if (persistence === "implicit") return nativeConversationEntryId(record.sequence);
	if (record.schemaVersion === CONVERSATION_SCHEMA_VERSION) {
		return record.documentEntry?.id ?? null;
	}
	return nativeConversationEntryId(record.sequence);
}

const NO_ENTRY_IDS: ReadonlySet<string> = new Set<string>();

interface ForkReplayFilters {
	/** `undefined` is a valid turn id: some events (e.g. manual compaction) carry none. */
	readonly turnIds: ReadonlySet<string | undefined>;
	readonly selectedEntryIds: ReadonlySet<string>;
	/** Entries carried by the fork seed; their events must not be replayed on top of it. */
	readonly skippedEntryIds: ReadonlySet<string>;
}

/**
 * Decides whether one record lands in the fork file. The sequence simulation, the
 * replay count and the replay itself must agree on that answer, so the rule lives
 * in exactly one place.
 */
function replayableForkRecord(
	source: ParsedConversationFile["records"][number],
	filters: ForkReplayFilters,
): { readonly event: StoredSessionEvent; readonly entryId: string | null } | null {
	if (source.recordType !== "conversation.event") return null;
	if (!filters.turnIds.has(source.event.turnId)) return null;
	const entryId = eventRecordDocumentEntryId(source);
	if (source.event.type === "message.appended" && !entryId) return null;
	if (entryId && (filters.skippedEntryIds.has(entryId) || !filters.selectedEntryIds.has(entryId))) return null;
	return { event: source.event, entryId };
}

function rewriteForkDocumentOperation(
	command: ConversationDocumentOperationRecord["command"],
	finalEntries: ReadonlyMap<string, ConversationDocumentEntry>,
	selectedEntryIds: ReadonlySet<string>,
	seededEntryIds: ReadonlySet<string>,
): {
	readonly command: ConversationDocumentOperationRecord["command"];
	readonly parentId: string | null;
	readonly requiresActiveLeaf: boolean;
} | null {
	switch (command.type) {
		case "custom.append": {
			if (!selectedEntryIds.has(command.entryId) || seededEntryIds.has(command.entryId)) return null;
			const entry = finalEntries.get(command.entryId);
			if (!entry || entry.type !== "custom") return null;
			return {
				command: {
					type: "custom.append",
					entryId: entry.id,
					customType: entry.customType,
					data: entry.data,
					timestamp: entry.timestamp,
				},
				parentId: entry.parentId,
				requiresActiveLeaf: true,
			};
		}
		case "branch_summary.append": {
			if (!selectedEntryIds.has(command.entryId) || seededEntryIds.has(command.entryId)) return null;
			const entry = finalEntries.get(command.entryId);
			if (!entry || entry.type !== "branch_summary") return null;
			return {
				command: {
					type: "branch_summary.append",
					entryId: entry.id,
					parentId: entry.parentId,
					summary: entry.summary,
					...(entry.details !== undefined ? { details: entry.details } : {}),
					...(entry.fromHook !== undefined ? { fromHook: entry.fromHook } : {}),
					timestamp: entry.timestamp,
				},
				parentId: entry.parentId,
				requiresActiveLeaf: false,
			};
		}
		case "message.append": {
			if (!selectedEntryIds.has(command.record.id) || seededEntryIds.has(command.record.id)) return null;
			const entry = finalEntries.get(command.record.id);
			if (!entry || entry.type !== "message") return null;
			return {
				command:
					entry.id === command.record.id
						? command
						: { type: "message.append", record: { ...command.record, id: entry.id } },
				parentId: entry.parentId,
				requiresActiveLeaf: true,
			};
		}
		case "entry.label.set": {
			if (!selectedEntryIds.has(command.entryId) || seededEntryIds.has(command.entryId)) return null;
			const entry = finalEntries.get(command.entryId);
			if (!entry || entry.type !== "label") return null;
			return {
				command: {
					type: "entry.label.set",
					entryId: entry.id,
					targetId: entry.targetId,
					...(entry.label !== undefined ? { label: entry.label } : {}),
					timestamp: entry.timestamp,
				},
				parentId: entry.parentId,
				requiresActiveLeaf: true,
			};
		}
		default:
			return null;
	}
}

function parseNativeEventEntrySequence(entryId: string): number | null {
	const match = /^event-(\d+)$/.exec(entryId);
	if (!match) return null;
	const sequence = Number(match[1]);
	return Number.isSafeInteger(sequence) && sequence >= 1 ? sequence : null;
}

function buildForkSafeEntryIdMap(
	entries: readonly ConversationDocumentEntry[],
	replayedEventCount: number,
): ReadonlyMap<string, string> {
	const remapped = new Map<string, string>();
	const usedIds = new Set(entries.map((entry) => entry.id));
	for (const entry of entries) {
		const nativeSequence = parseNativeEventEntrySequence(entry.id);
		if (nativeSequence === null || nativeSequence <= replayedEventCount) continue;
		let candidate = `fork-${entry.id}`;
		let suffix = 1;
		while (usedIds.has(candidate)) {
			candidate = `fork-${entry.id}-${suffix}`;
			suffix += 1;
		}
		usedIds.add(candidate);
		remapped.set(entry.id, candidate);
	}
	return remapped;
}

function remapForkEntry(
	entry: ConversationDocumentEntry,
	remappedIds: ReadonlyMap<string, string>,
): ConversationDocumentEntry {
	if (remappedIds.size === 0) return entry;
	const id = remappedIds.get(entry.id) ?? entry.id;
	const parentId = entry.parentId ? (remappedIds.get(entry.parentId) ?? entry.parentId) : null;
	switch (entry.type) {
		case "compaction":
			return {
				...entry,
				id,
				parentId,
				firstKeptEntryId: remappedIds.get(entry.firstKeptEntryId) ?? entry.firstKeptEntryId,
			};
		case "branch_summary":
			return {
				...entry,
				id,
				parentId,
				fromId: entry.fromId === "root" ? "root" : (remappedIds.get(entry.fromId) ?? entry.fromId),
			};
		case "label":
			return {
				...entry,
				id,
				parentId,
				targetId: remappedIds.get(entry.targetId) ?? entry.targetId,
			};
		case "tool_timing":
			return { ...entry, id, parentId, phases: [...entry.phases] };
		default:
			return { ...entry, id, parentId };
	}
}

function rewriteForkStoredEvent(
	event: StoredSessionEvent,
	newSessionId: string,
	entry: ConversationDocumentEntry | undefined,
): StoredSessionEvent {
	if (event.type === "context.compacted" && "firstKeptEntryId" in event.record && entry?.type === "compaction") {
		return {
			...event,
			sessionId: newSessionId,
			record: {
				...event.record,
				firstKeptEntryId: entry.firstKeptEntryId,
			},
		};
	}
	return { ...event, sessionId: newSessionId };
}

function rewriteContinuationEntry(
	entry: ConversationDocumentEntry,
	id: string,
	parentId: string | null,
	targetIds: ReadonlyMap<string, string>,
): ConversationDocumentEntry {
	switch (entry.type) {
		case "compaction":
			return { ...entry, id, parentId };
		case "branch_summary":
			return { ...entry, id, parentId, fromId: targetIds.get(entry.fromId) ?? entry.fromId };
		case "label":
			return { ...entry, id, parentId, targetId: targetIds.get(entry.targetId) ?? entry.targetId };
		case "tool_timing":
			return { ...entry, id, parentId, phases: [...entry.phases] };
		default:
			return { ...entry, id, parentId };
	}
}

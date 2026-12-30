import { selectConversationDocumentEntries } from "./commands.js";
import type { ConversationDocument, ConversationDocumentEntry } from "./document.js";
import { conversationDocumentAppendedBranchEntries } from "./document-state.js";

/**
 * 跟踪活动分支上最新一条可解析条目。
 *
 * 文档变化绝大多数只是向当前分支末尾追加条目；此时只需反向扫描新增片段。
 * 分支切换、删除重写或没有追加谱系时回退到完整分支扫描，保持与逐条扫描一致的语义。
 */
export class ConversationDocumentBranchEntryTracker<T> {
	private entries: readonly ConversationDocumentEntry[] | undefined;
	private activeLeafId: string | null = null;
	private value: T | undefined;
	private current = false;

	constructor(private readonly readEntry: (entry: ConversationDocumentEntry) => T | undefined) {}

	update(document: ConversationDocument): T | undefined {
		if (this.current && this.entries === document.entries && this.activeLeafId === document.activeLeafId) {
			return this.value;
		}
		if (this.current && this.entries) {
			const appended = conversationDocumentAppendedBranchEntries(document, this.entries, this.activeLeafId);
			if (appended) {
				for (let index = appended.length - 1; index >= 0; index -= 1) {
					const entry = appended[index];
					if (!entry) continue;
					const value = this.readEntry(entry);
					if (value !== undefined) {
						this.value = value;
						break;
					}
				}
				this.entries = document.entries;
				this.activeLeafId = document.activeLeafId;
				return this.value;
			}
		}
		this.refresh(document);
		return this.value;
	}

	private refresh(document: ConversationDocument): void {
		const branch = selectConversationDocumentEntries(document);
		let value: T | undefined;
		for (let index = branch.length - 1; index >= 0; index -= 1) {
			const entry = branch[index];
			if (!entry) continue;
			value = this.readEntry(entry);
			if (value !== undefined) break;
		}
		this.entries = document.entries;
		this.activeLeafId = document.activeLeafId;
		this.value = value;
		this.current = true;
	}
}

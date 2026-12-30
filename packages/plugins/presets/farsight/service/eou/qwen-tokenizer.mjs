import { readFile } from "node:fs/promises";

const PRETOKENIZE_PATTERN =
	/(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;

const BYTE_ENCODER = new Map();
const BYTE_DECODER = new Map();

function buildByteTables() {
	const bytes = [];
	for (let value = 33; value <= 126; value++) bytes.push(value);
	for (let value = 161; value <= 172; value++) bytes.push(value);
	for (let value = 174; value <= 255; value++) bytes.push(value);
	const chars = [...bytes];
	let extra = 0;
	for (let value = 0; value < 256; value++) {
		if (bytes.includes(value)) continue;
		bytes.push(value);
		chars.push(256 + extra);
		extra += 1;
	}
	for (let index = 0; index < bytes.length; index++) {
		const byte = bytes[index];
		const character = String.fromCharCode(chars[index]);
		BYTE_ENCODER.set(byte, character);
		BYTE_DECODER.set(character, byte);
	}
}
buildByteTables();

function bytesToByteLevel(text) {
	const bytes = Buffer.from(text, "utf8");
	let result = "";
	for (const byte of bytes) result += BYTE_ENCODER.get(byte) ?? "";
	return result;
}

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export class Qwen2Tokenizer {
	constructor(spec) {
		this.vocab = spec.model.vocab;
		this.idToToken = new Map(Object.entries(this.vocab).map(([token, id]) => [id, token]));
		this.ranks = new Map();
		for (const [index, merge] of spec.model.merges.entries()) {
			const key = Array.isArray(merge) ? merge.join(" ") : String(merge);
			this.ranks.set(key, index);
		}
		this.addedTokens = Array.isArray(spec.added_tokens) ? spec.added_tokens : [];
		this.addedByContent = new Map(this.addedTokens.map((token) => [token.content, token.id]));
		const specialContents = this.addedTokens
			.map((token) => token.content)
			.filter((content) => typeof content === "string" && content.length > 0)
			.sort((left, right) => right.length - left.length);
		this.specialPattern =
			specialContents.length > 0
				? new RegExp(`(${specialContents.map(escapeRegExp).join("|")})`, "g")
				: null;
		this.cache = new Map();
	}

	static async fromFile(filePath) {
		const spec = JSON.parse(await readFile(filePath, "utf8"));
		return new Qwen2Tokenizer(spec);
	}

	encode(text, options = {}) {
		const maxLength = options.maxLength;
		const addSpecialTokens = options.addSpecialTokens ?? false;
		if (addSpecialTokens && this.addedByContent.has("<|endoftext|>")) {
			text = `<|endoftext|>${text}`;
		}
		const pieces = this.specialPattern ? text.split(this.specialPattern) : [text];
		const ids = [];
		for (const piece of pieces) {
			if (!piece) continue;
			const specialId = this.addedByContent.get(piece);
			if (specialId !== undefined) {
				ids.push(specialId);
				continue;
			}
			for (const id of this.encodeChunk(piece)) ids.push(id);
		}
		if (typeof maxLength === "number" && maxLength > 0 && ids.length > maxLength) {
			// Qwen2Tokenizer 默认 truncation_side = left，截断时保留末尾上下文。
			return ids.slice(ids.length - maxLength);
		}
		return ids;
	}

	encodeChunk(text) {
		const normalized = text.normalize("NFC");
		const result = [];
		for (const match of normalized.matchAll(PRETOKENIZE_PATTERN)) {
			const piece = match[0];
			if (!piece) continue;
			for (const id of this.encodePiece(bytesToByteLevel(piece))) result.push(id);
		}
		return result;
	}

	encodePiece(piece) {
		const cached = this.cache.get(piece);
		if (cached) return cached;
		let symbols = Array.from(piece);
		while (symbols.length > 1) {
			let bestIndex = -1;
			let bestRank = Number.POSITIVE_INFINITY;
			for (let index = 0; index < symbols.length - 1; index++) {
				const rank = this.ranks.get(`${symbols[index]} ${symbols[index + 1]}`);
				if (rank !== undefined && rank < bestRank) {
					bestRank = rank;
					bestIndex = index;
				}
			}
			if (bestIndex < 0) break;
			const left = symbols[bestIndex];
			const right = symbols[bestIndex + 1];
			const merged = `${left}${right}`;
			symbols = [
				...symbols.slice(0, bestIndex),
				merged,
				...symbols.slice(bestIndex + 2),
			];
		}
		const ids = [];
		for (const symbol of symbols) {
			const id = this.vocab[symbol];
			if (id !== undefined) ids.push(id);
		}
		this.cache.set(piece, ids);
		return ids;
	}
}

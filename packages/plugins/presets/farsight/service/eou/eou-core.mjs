export const MAX_EOU_TOKENS = 128;
export const MAX_EOU_TURNS = 6;

/**
 * LiveKit 多语言模型文本预处理：NFKC、小写、去除标点（保留撇号与连字符）、折叠空白。
 */
export function normalizeEouText(text) {
	if (typeof text !== "string" || text.length === 0) return "";
	let normalized = text.normalize("NFKC").toLowerCase();
	let filtered = "";
	for (const character of normalized) {
		if (/\p{P}/u.test(character) && character !== "'" && character !== "-") continue;
		filtered += character;
	}
	normalized = filtered.replace(/\s+/g, " ").trim();
	return normalized;
}

/**
 * 把历史消息与当前转写整理为 Qwen 对话消息：仅保留 user/assistant，
 * 至多 6 条；相邻同角色消息合并，与 LiveKit 训练数据格式一致。
 */
export function buildEouMessages(text, history = []) {
	const items = [];
	if (Array.isArray(history)) {
		for (const entry of history) {
			if (!entry || typeof entry !== "object") continue;
			const role = entry.role === "assistant" ? "assistant" : entry.role === "user" ? "user" : null;
			if (!role) continue;
			const content = typeof entry.text === "string" ? entry.text : typeof entry.content === "string" ? entry.content : "";
			items.push({ role, content });
		}
	}
	items.push({ role: "user", content: typeof text === "string" ? text : "" });

	const normalized = [];
	for (const item of items.slice(-MAX_EOU_TURNS)) {
		const content = normalizeEouText(item.content);
		if (!content) continue;
		const previous = normalized[normalized.length - 1];
		if (previous && previous.role === item.role) previous.content += ` ${content}`;
		else normalized.push({ role: item.role, content });
	}
	return normalized;
}

/** Qwen 对话模板：`<|im_start|>role\ncontent<|im_end|>\n`，并去掉最后一条消息的结束标记。 */
export function formatQwenChat(messages) {
	let prompt = "";
	for (const message of messages) {
		prompt += `<|im_start|>${message.role}\n${message.content}<|im_end|>\n`;
	}
	const lastEnd = prompt.lastIndexOf("<|im_end|>");
	return lastEnd >= 0 ? prompt.slice(0, lastEnd) : prompt;
}

export function buildEouPrompt(text, history = []) {
	return formatQwenChat(buildEouMessages(text, history));
}

export function thresholdForLanguage(languages, language) {
	const table = languages && typeof languages === "object" ? languages : {};
	const requested = typeof language === "string" ? language.trim().toLowerCase() : "";
	const candidates = [];
	if (requested) {
		candidates.push(requested);
		const base = requested.split(/[-_]/)[0];
		if (base) candidates.push(base);
	}
	candidates.push("zh", "en");
	for (const candidate of candidates) {
		const entry = table[candidate];
		if (entry && typeof entry.threshold === "number" && Number.isFinite(entry.threshold)) return entry.threshold;
	}
	return 0.02;
}

export function decideComplete(probability, threshold) {
	return Number.isFinite(probability) && probability >= threshold;
}

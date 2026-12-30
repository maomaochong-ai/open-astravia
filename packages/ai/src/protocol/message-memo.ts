interface MemoEntry<Value> {
	readonly content: unknown;
	readonly size: number;
	readonly value: Value;
}

/**
 * 按消息对象记住由其内容算出的结果（token 数、字节数、序列化等）。
 *
 * 每一轮里同一段历史会被反复处理：每次模型调用前、每条消息落盘后、每次刷新上下文状态时。
 * 历史消息不再改动，所以只有新消息需要真正计算。内容被替换或原地增减时，content 引用或
 * size 会变，结果随之作废。`reusable` 供结果还依赖消息之外的条件时使用，返回 false 就重算。
 */
export function memoizeByMessage<Target extends { readonly content: unknown }, Value, Extra extends unknown[] = []>(
	compute: (message: Target, ...extra: Extra) => Value,
	reusable: (value: Value, ...extra: Extra) => boolean = () => true,
): (message: Target, ...extra: Extra) => Value {
	const entries = new WeakMap<Target, MemoEntry<Value>>();
	return (message, ...extra) => {
		const content = message.content;
		const size = contentSize(content);
		const known = entries.get(message);
		if (known && known.content === content && known.size === size && reusable(known.value, ...extra)) {
			return known.value;
		}
		const value = compute(message, ...extra);
		entries.set(message, { content, size, value });
		return value;
	};
}

function contentSize(content: unknown): number {
	if (typeof content === "string") return content.length;
	if (!Array.isArray(content)) return -1;
	let size = content.length;
	for (const block of content as readonly Partial<Record<"text" | "thinking" | "data", unknown>>[]) {
		size += textLength(block?.text) + textLength(block?.thinking) + textLength(block?.data);
	}
	return size;
}

function textLength(value: unknown): number {
	return typeof value === "string" ? value.length : 0;
}

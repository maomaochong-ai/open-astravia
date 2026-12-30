/**
 * 让新数据尽量沿用旧数据里没变的部分：内容相同的对象、数组返回原引用，只有真正变化的那条路径换成新对象。
 *
 * 主进程推来的整份状态每次都是全新的对象，直接放进 store 会让所有 memo 和选择器失效。
 * 只处理 IPC 能传的普通数据（对象、数组、原始值）。
 */
export function shareStructure<Value>(
	previous: Value | undefined,
	next: Value,
	/** 这些键的值不参与深比较（例如整棵文件树的快照内容），直接取新值。 */
	opaqueKeys?: ReadonlySet<string>,
): Value {
	return share(previous, next, opaqueKeys) as Value;
}

function share(previous: unknown, next: unknown, opaqueKeys?: ReadonlySet<string>): unknown {
	if (Object.is(previous, next)) return previous;
	if (Array.isArray(previous) && Array.isArray(next)) {
		let same = previous.length === next.length;
		const shared = next.map((item: unknown, index) => {
			const value = share(previous[index], item, opaqueKeys);
			if (value !== previous[index]) same = false;
			return value;
		});
		return same ? previous : shared;
	}
	if (!isPlainObject(previous) || !isPlainObject(next)) return next;
	const keys = Object.keys(next);
	let same = keys.length === Object.keys(previous).length;
	const shared: Record<string, unknown> = {};
	for (const key of keys) {
		const value = opaqueKeys?.has(key) ? next[key] : share(previous[key], next[key], opaqueKeys);
		if (value !== previous[key] || !Object.hasOwn(previous, key)) same = false;
		shared[key] = value;
	}
	return same ? previous : shared;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

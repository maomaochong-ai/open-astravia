/** 有界 LRU Map 写入：刷新最近使用顺序并在超限时淘汰最旧条目。 */
export function setBoundedLru<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
	map.delete(key);
	map.set(key, value);
	const max = Math.max(1, Math.floor(limit));
	while (map.size > max) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest);
	}
}

/** 读取并刷新最近使用顺序；不存在时返回 undefined。 */
export function touchBoundedLru<K, V>(map: Map<K, V>, key: K): V | undefined {
	const existing = map.get(key);
	if (existing === undefined) return undefined;
	map.delete(key);
	map.set(key, existing);
	return existing;
}

/** 有界 FIFO Set 写入，防止只增不减的进程级集合长期增长。 */
export function rememberBoundedSet<T>(set: Set<T>, value: T, limit: number): void {
	if (set.has(value)) return;
	set.add(value);
	const max = Math.max(1, Math.floor(limit));
	while (set.size > max) {
		const oldest = set.values().next().value;
		if (oldest === undefined) break;
		set.delete(oldest);
	}
}

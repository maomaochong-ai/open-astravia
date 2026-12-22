/**
 * 设计路径的等价判断。
 *
 * 同一份设计会以几种写法在插件里流转：宿主 fs 返回的 `C:\...\x.astd`、拼出来的
 * `C:\.../x.astd`、扫描结果统一成正斜杠的 `C:/.../x.astd`，Windows 上盘符大小写也
 * 可能不同。严格 `===` / `includes` 会把它们当成不同的设计，导致待打开的设计被丢弃、
 * 画布停在旧设计或空态。
 */
export function normalizeDesignPath(path: string): string {
	const unified = path.replaceAll("\\", "/").replace(/\/+$/, "");
	return /^[a-z]:\//i.test(unified) ? unified.toLowerCase() : unified;
}

export function sameDesignPath(left: string, right: string): boolean {
	return normalizeDesignPath(left) === normalizeDesignPath(right);
}

/** 在已知设计列表里找到与候选等价的规范条目；找不到返回 null。 */
export function matchDesignPath(paths: readonly string[], candidate: string | null | undefined): string | null {
	if (!candidate) return null;
	const wanted = normalizeDesignPath(candidate);
	return paths.find((path) => normalizeDesignPath(path) === wanted) ?? null;
}

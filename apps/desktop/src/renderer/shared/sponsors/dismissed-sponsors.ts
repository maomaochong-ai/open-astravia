/** 已经看过介绍的赞助商 ID；换了赞助商会重新出现一次。 */
export const DISMISSED_SPONSORS_KEY = "astravia-dismissed-sponsors";

export function readDismissedSponsors(): readonly string[] {
	try {
		const value: unknown = JSON.parse(localStorage.getItem(DISMISSED_SPONSORS_KEY) ?? "[]");
		return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
	} catch {
		return [];
	}
}

export function writeDismissedSponsors(ids: readonly string[]): void {
	try {
		localStorage.setItem(DISMISSED_SPONSORS_KEY, JSON.stringify(ids));
	} catch {
		// 忽略隐私模式或存储受限
	}
}

/** 会话存储随应用退出清空，正好对应「这次启动」。 */
const INTRODUCED_KEY = "astravia-sponsors-introduced";

/** 这次启动已经介绍过；一次放不下的留到下次启动，免得关掉一条又弹一条。 */
export function wereSponsorsIntroduced(): boolean {
	try {
		return sessionStorage.getItem(INTRODUCED_KEY) !== null;
	} catch {
		return false;
	}
}

export function markSponsorsIntroduced(): void {
	try {
		sessionStorage.setItem(INTRODUCED_KEY, "1");
	} catch {
		// 忽略隐私模式或存储受限
	}
}

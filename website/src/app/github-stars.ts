import { useEffect, useState } from "react";

const REPO = "maomaochong-ai/open-astravia";
const CACHE_KEY = "astravia-gh-stars";
const CACHE_TTL = 60 * 60 * 1000; // 1 小时

type Cached = { count: number; at: number };

function readCache(): number | null {
	try {
		const raw = localStorage.getItem(CACHE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Cached;
		if (typeof parsed.count !== "number") return null;
		if (Date.now() - parsed.at > CACHE_TTL) return null;
		return parsed.count;
	} catch {
		return null;
	}
}

function writeCache(count: number) {
	try {
		localStorage.setItem(CACHE_KEY, JSON.stringify({ count, at: Date.now() } satisfies Cached));
	} catch {
		// 隐私模式：不缓存也能显示
	}
}

/**
 * GitHub 星星数。
 *
 * 未认证的 REST API 每小时只有 60 次，所以先读 localStorage 缓存（1 小时），
 * 拿不到再请求；请求失败就保持 null，页头显示占位而不是 0——
 * 「0 颗星」是错误信息，「还不知道」才是真实状态。
 */
export function useGitHubStars(): number | null {
	const [count, setCount] = useState<number | null>(() => readCache());

	useEffect(() => {
		if (readCache() !== null) return;
		let alive = true;
		const controller = new AbortController();
		fetch(`https://api.github.com/repos/${REPO}`, {
			signal: controller.signal,
			headers: { Accept: "application/vnd.github+json" },
		})
			.then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
			.then((data: { stargazers_count?: number }) => {
				if (!alive || typeof data.stargazers_count !== "number") return;
				setCount(data.stargazers_count);
				writeCache(data.stargazers_count);
			})
			.catch(() => undefined);
		return () => {
			alive = false;
			controller.abort();
		};
	}, []);

	return count;
}

/** 1234 → 1.2k；只在四位以上做压缩，三位数保持原样更好读。 */
export function formatStars(count: number): string {
	if (count < 1000) return String(count);
	const k = count / 1000;
	return `${k >= 10 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k`;
}

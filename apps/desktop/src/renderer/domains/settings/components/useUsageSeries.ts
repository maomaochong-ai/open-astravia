import { fetchUsageSeries, type UsageSeriesPoint } from "@shared/lib/api";
import { authSignedInAtom } from "@shared/store/auth-atoms";
import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";

/** 序列跨度：图表按月刻度铺满一年，统计的「累计」也取同一份数据。 */
const USAGE_SERIES_DAYS = 365;

/**
 * 同一份 /usage/me/series 被活动图和用量统计同时消费，用单飞 promise 缓存
 * 保证两个组件同时挂载时只发一次请求；登出后清空，避免下一个账号看到旧数据。
 */
let inflight: Promise<UsageSeriesPoint[]> | null = null;

function loadSeries(): Promise<UsageSeriesPoint[]> {
	if (inflight) return inflight;
	const pending = fetchUsageSeries(USAGE_SERIES_DAYS)
		.then((series) => series.points ?? [])
		.catch(() => [] as UsageSeriesPoint[]);
	inflight = pending;
	return pending;
}

export interface UsageSeriesState {
	loading: boolean;
	points: UsageSeriesPoint[];
}

export function useUsageSeries(): UsageSeriesState & { signedIn: boolean } {
	const signedIn = useAtomValue(authSignedInAtom);
	const [points, setPoints] = useState<UsageSeriesPoint[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		if (!signedIn) {
			inflight = null;
			setPoints([]);
			return;
		}
		let stale = false;
		setLoading(true);
		void loadSeries()
			.then((next) => {
				if (!stale) setPoints(next);
			})
			.finally(() => {
				if (!stale) setLoading(false);
			});
		return () => {
			stale = true;
		};
	}, [signedIn]);

	return { loading, points, signedIn };
}

import { useTranslation } from "@astravia-org/plugin-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { diffStat } from "../git/run";
import { onRefreshSignal } from "../git/runtime";
import { LineCounts } from "./LineCounts";

const EMPTY = { additions: 0, deletions: 0, untrackedTruncated: false };

/**
 * 工作区的增删行数（`+251 −127`）。
 *
 * 它描述的是「这个面板里全部未提交内容」的总量，跟在文件数后面，未跟踪文件也算在内。
 */
export function DiffStat({ root }: { root: string }): JSX.Element | null {
	const { t } = useTranslation();
	const [stat, setStat] = useState(EMPTY);
	// 重载会重叠且乱序返回，只让最新一次写状态。
	const idRef = useRef(0);

	const reload = useCallback(() => {
		const id = ++idRef.current;
		void diffStat(root)
			.then((value) => {
				if (id === idRef.current) setStat(value);
			})
			.catch(() => {});
	}, [root]);

	useEffect(() => {
		reload();
		return onRefreshSignal(reload);
	}, [reload]);

	return (
		<LineCounts
			additions={stat.additions}
			deletions={stat.deletions}
			approximate={stat.untrackedTruncated}
			title={stat.untrackedTruncated ? t("stat.untrackedTruncated") : undefined}
		/>
	);
}

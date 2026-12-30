import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { dismissToast, type ShowToastInput, showToast } from "../store/toast-atoms";
import {
	markSponsorsIntroduced,
	readDismissedSponsors,
	wereSponsorsIntroduced,
	writeDismissedSponsors,
} from "./dismissed-sponsors";
import { type SponsorItem, useSponsors } from "./useSponsors";

/** 一条提示最多并列几家，再多就没人看了。 */
const MAX_SPONSORS = 3;

/** 随机排序，不让同一家总在最上面；同一次启动里保持不变，免得重新渲染时跳动。 */
const ranks = new Map<string, number>();
function rank(id: string): number {
	const known = ranks.get(id);
	if (known !== undefined) return known;
	const next = Math.random();
	ranks.set(id, next);
	return next;
}

/**
 * 新会话页的赞助介绍，用全局提示展示：没看过的几家并列在一条里，让每家都能在第一次露出。
 * 每家只介绍一次，已经配置过它的用户不再看到。离开页面时收起，但只有用户关掉或点开才算看过。
 */
export function SponsorWelcomeToast(): null {
	const { t } = useTranslation("common");
	const sponsors = useSponsors("welcome");
	const [introduced, setIntroduced] = useState(wereSponsorsIntroduced);
	const shown = useMemo(() => {
		if (introduced) return [];
		const dismissed = readDismissedSponsors();
		return sponsors
			.filter((item) => !item.configured && !dismissed.includes(item.id))
			.sort((a, b) => rank(a.id) - rank(b.id))
			.slice(0, MAX_SPONSORS);
	}, [introduced, sponsors]);

	useEffect(() => {
		const [first] = shown;
		if (!first) return;
		const markSeen = (): void => {
			writeDismissedSponsors([...readDismissedSponsors(), ...shown.map((item) => item.id)]);
			markSponsorsIntroduced();
			setIntroduced(true);
		};
		const content =
			shown.length > 1 ? listContent(shown, first.badge) : singleContent(first, t("sponsor.learnMore"), markSeen);
		const id = showToast({ ...content, key: "sponsors", durationMs: 0, onClose: markSeen });
		return () => dismissToast(id);
	}, [shown, t]);

	return null;
}

function singleContent(sponsor: SponsorItem, actionLabel: string, markSeen: () => void): ShowToastInput {
	return {
		icon: sponsor.icon,
		title: `${sponsor.name} · ${sponsor.badge}`,
		message: sponsor.tagline,
		action: {
			label: actionLabel,
			onClick: () => {
				sponsor.onOpen();
				markSeen();
			},
		},
	};
}

function listContent(sponsors: readonly SponsorItem[], badge: string): ShowToastInput {
	return {
		title: badge,
		message: "",
		links: sponsors.map((sponsor) => ({
			id: sponsor.id,
			icon: sponsor.icon,
			title: sponsor.name,
			description: sponsor.tagline,
			onOpen: sponsor.onOpen,
		})),
	};
}

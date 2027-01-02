import { useTr } from "../../app/i18n";
import { TESTFLIGHT_URL } from "../../lib/testflight";
import "./testflight.css";

/** 首屏、手机端与收尾共用的 TestFlight 入口；拿到邀请链接后自动变成可点击外链。 */
export function TestFlightCta() {
	const t = useTr();
	const label = TESTFLIGHT_URL ? t("加入 TestFlight 公测") : t("TestFlight 公测即将开放");

	if (TESTFLIGHT_URL) {
		return (
			<a className="tf-cta" href={TESTFLIGHT_URL} target="_blank" rel="noopener noreferrer">
				<img className="tf-cta__glyph" src="/icons/testflight.webp" width="24" height="24" alt="" />
				<span>{label}</span>
			</a>
		);
	}

	return (
		<button className="tf-cta is-disabled" type="button" disabled aria-disabled="true">
			<img className="tf-cta__glyph" src="/icons/testflight.webp" width="24" height="24" alt="" />
			<span>{label}</span>
		</button>
	);
}


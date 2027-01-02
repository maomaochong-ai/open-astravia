import { useHeroOrnament } from "@shared/hooks/useHeroOrnament";

const SNOW_URL = "./new-session/winter-snow.webp";
const FROST_DARK_URL = "./new-session/winter-frost-dark.webp";
const FROST_LIGHT_URL = "./new-session/winter-frost-light.webp";

/** 冰霜贴图朝右上角生长；左下角复用同一张，转 180° 并缩小。 */
const FROST_CORNERS = ["right-0 top-0 w-[260px]", "bottom-0 left-0 w-[150px] rotate-180"] as const;

/**
 * 冬季 MaoMao（毛毛虫）在输入框卡片上的部分：顶边一层积雪，右上与左下两角结霜。
 *
 * 积雪只在允许显示时绘制；已有会话只保留两角冰霜（玻璃破损），不再叠顶边积雪。
 * 挂在卡片内部而不是跟着装饰件从 hero 往下偏移，是因为积雪和冰霜必须贴死卡片的边角，
 * 卡片长高、位移时也要跟着走。全部是静态图，不带动画、滤镜或 will-change，画完一次就不再重绘。
 */
export function WinterComposerDecor({
	topConnected,
	showSnow = true,
}: {
	readonly topConnected: boolean;
	readonly showSnow?: boolean;
}): JSX.Element | null {
	const { ornament } = useHeroOrnament();
	// 命令区从卡片顶边往上长出来时，卡片与面板连成一块：积雪会横在接缝上，冰霜也只剩半截，整套都不画。
	if (topConnected) return null;
	if (ornament.kind !== "builtin" || ornament.id !== "maomao-winter") return null;

	return (
		<div
			aria-hidden="true"
			className="pointer-events-none absolute inset-0 z-[2] select-none rounded-[inherit]"
			data-testid="winter-composer-decor"
		>
			{showSnow ? (
				<img
					alt=""
					// 图高 18px，雪底在 14px 处，余下 4px 是两端顺着 20px 圆角垂下去的尖；左右各外扩 1px 盖住边框。
					className="absolute -left-px bottom-[calc(100%-4px)] h-[18px] w-[calc(100%+2px)] max-w-none"
					data-testid="winter-snow"
					draggable={false}
					src={SNOW_URL}
				/>
			) : null}
			<div className="absolute inset-0 overflow-hidden rounded-[inherit]">
				{FROST_CORNERS.map((corner) => (
					<div key={corner} className={`absolute ${corner}`} data-testid="winter-frost">
						<img
							alt=""
							className="block h-auto w-full dark:hidden"
							data-testid="winter-frost-light"
							draggable={false}
							src={FROST_LIGHT_URL}
						/>
						<img
							alt=""
							className="hidden h-auto w-full dark:block"
							data-testid="winter-frost-dark"
							draggable={false}
							src={FROST_DARK_URL}
						/>
					</div>
				))}
			</div>
		</div>
	);
}

/** 已有会话输入框只保留两角冰霜，不叠顶边积雪；新会话仍用 {@link WinterComposerDecor} 的完整装饰。 */
export function ConversationWinterComposerDecor({
	topConnected,
}: {
	readonly topConnected: boolean;
}): JSX.Element | null {
	return <WinterComposerDecor topConnected={topConnected} showSnow={false} />;
}

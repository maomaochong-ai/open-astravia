/** 新内容平均落后视口底边这么多：约一行，正好从底部留白与渐隐里升上来，不会藏得更深。 */
const TARGET_LAG_PX = 24;
/** 平滑时间的上下限（秒）：慢速出字时连成一片，快速出字时不掉队。 */
const MAX_SMOOTH_S = 0.5;
const MIN_SMOOTH_S = 0.08;
/** 匀速上升只用于持续出字；零星多出的一行（首个工具行、几个字的总结）和回复收尾按这个时间利落到位。 */
const BRIEF_SMOOTH_S = 0.09;
/** 内容连续增长这么久才完全按匀速走；两次增长隔得更久就重新算。 */
const SUSTAINED_S = 1.5;
const SUSTAINED_GAP_MS = 1500;
/** 超过这个距离的部分按追赶处理，越远收得越快。 */
const NEAR_PX = 40;
const CATCH_UP_PER_S = 4;
/** 到达速率的两级低通：行是一格一格来的，滤掉格子才得到平均速度。 */
const RATE_TAU_S = 0.6;
const RATE_SMOOTH_TAU_S = 0.3;
/** 循环刚启动或停顿后，首帧按这个步长算。 */
const DEFAULT_STEP_S = 1 / 60;
const MAX_STEP_S = 0.1;
const SETTLED_PX = 0.25;
const SETTLED_SPEED = 4;

export interface TailClimb {
	/** 从当前位置重新起步（位置被别处改动过时用）。 */
	readonly moveTo: (position: number) => void;
	readonly position: () => number;
	/** 推进一帧，返回是否已停稳。`now` 为毫秒时间戳；`ending` 表示不会再有新内容，尽快收尾。 */
	readonly step: (now: number, target: number, ending?: boolean) => boolean;
	/** 循环停下：下次起步不把停顿算进步长；到达速率保留。 */
	readonly rest: () => void;
}

/**
 * 像片尾字幕一样跟随底部：内容按行到达，视口按「平均到达速度」持续上升，而不是每多一行就冲一下再停。
 * 位移是临界阻尼弹簧的精确解，速度连续、与帧率无关；平滑时间随到达速率调整，使落后量保持在一行左右。
 */
export function createTailClimb(start = 0): TailClimb {
	let position = start;
	let speed = 0;
	let rawRate = 0;
	let rate = 0;
	let lastTarget: number | null = null;
	let lastSeenAt: number | null = null;
	let moving = false;
	/** 这一段连续增长的起止时间。 */
	let growthStartedAt = 0;
	let lastGrowthAt: number | null = null;

	return {
		moveTo(next) {
			position = next;
		},
		position: () => position,
		rest() {
			moving = false;
			speed = 0;
		},
		step(now, target, ending = false) {
			const sinceSeen = lastSeenAt === null ? 0 : Math.max(0, (now - lastSeenAt) / 1000);
			const dt = moving ? Math.min(MAX_STEP_S, sinceSeen) : DEFAULT_STEP_S;
			lastSeenAt = now;
			moving = true;

			rawRate *= Math.exp(-sinceSeen / RATE_TAU_S);
			if (lastTarget !== null && target > lastTarget) {
				rawRate += (target - lastTarget) / RATE_TAU_S;
				if (lastGrowthAt === null || now - lastGrowthAt > SUSTAINED_GAP_MS) growthStartedAt = now;
				lastGrowthAt = now;
			} else if (lastTarget !== null && target < lastTarget) {
				// 变矮说明是折叠在换行，不是在出字。
				lastGrowthAt = null;
			}
			lastTarget = target;
			rate += (rawRate - rate) * (1 - Math.exp(-sinceSeen / RATE_SMOOTH_TAU_S));

			const remaining = target - position;
			const demand = rate + Math.max(0, remaining - NEAR_PX) * CATCH_UP_PER_S;
			const sustained =
				ending || lastGrowthAt === null ? 0 : Math.min(1, (lastGrowthAt - growthStartedAt) / 1000 / SUSTAINED_S);
			const longest = BRIEF_SMOOTH_S + (MAX_SMOOTH_S - BRIEF_SMOOTH_S) * sustained;
			const smooth = Math.min(longest, Math.max(MIN_SMOOTH_S, TARGET_LAG_PX / Math.max(demand, 1)));
			const omega = 2 / smooth;
			const decay = Math.exp(-omega * dt);
			const pull = (speed - omega * remaining) * dt;
			position = target + (pull - remaining) * decay;
			speed = (speed - omega * pull) * decay;

			if (position >= target || (target - position < SETTLED_PX && speed < SETTLED_SPEED)) {
				position = target;
				speed = 0;
				return true;
			}
			return false;
		},
	};
}

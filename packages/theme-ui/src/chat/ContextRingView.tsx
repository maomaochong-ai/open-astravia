import type { JSX } from "react";

const SIZE = 16;
const STROKE = 3;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const SPIN_ARC = CIRCUMFERENCE * 0.25;

/**
 * 空着那段（轨道）的颜色与浓度。
 *
 * 不用 --secondary：它在多数主题里与输入栏底色只差几级（深色约 1.0~1.1:1），再乘 50%
 * 铺上去等于没画，用户看不出圈里还剩多少。--muted-foreground 是各主题都保证与表面拉得
 * 开的文字级灰，取 35% 后深浅两套配色与全部内置主题都稳定落在 1.6~2.0:1——是一道看得
 * 见的槽，又压不过 --primary 画的进度弧。透明度留在属性上而不是写进 color-mix，是为了
 * 让半透明输入栏、插件浮层下面透出的东西都照常参与合成。
 */
const TRACK_STROKE = "var(--muted-foreground, #888)";
const TRACK_OPACITY = 0.35;

/** 悬停卡片的内容，文案由宿主按语言拼好。 */
export interface ContextRingHint {
  /** 小标题，例如「上下文」。 */
  readonly title: string;
  /** 右上角的大号读数，例如「22%」；用量未知时不给。 */
  readonly value?: string;
  /** 读数下面的一行，例如「234k / 1.0M tokens」或「正在压缩…」。 */
  readonly detail: string;
  /** 底部的操作提示，例如「点击查看构成」。 */
  readonly action?: string;
  /** 进度条的比例 0–100；不给就不画进度条（用量未知、压缩中）。 */
  readonly percent?: number;
  /** 接近上限：读数与进度条换成警示色。 */
  readonly critical?: boolean;
}

export interface ContextRingViewProps {
  /** Progress 0–100; ignored while compacting. */
  percent: number;
  /** Precomputed dashoffset for progress arc. */
  offset: number;
  /** Progress arc stroke color. */
  color: string;
  isCompacting: boolean;
  /** 一句话的用量说明：读屏名称；没有 `hint` 时也是悬停提示的内容。 */
  tooltip: string;
  /** 悬停卡片；给了就代替 `tooltip` 那一行字。 */
  hint?: ContextRingHint;
  /** 点卡片底部的操作提示（例如打开构成弹层）；不给时那一行只是文字。 */
  onHintAction?: () => void;
  /** 暂时不弹悬停提示（例如圈自己的弹层正开着）。 */
  tooltipDisabled?: boolean;
  className?: string;
}

/**
 * 悬停提示用通用 `Tooltip`（气泡挂到 body，不在圈内做绝对定位）。
 *
 * 输入栏所在的列带 `isolate` 与 `overflow-clip`（见 DefaultChatView 的 layout 注释），
 * 圈内绝对定位的元素既会被那圈裁掉、也压不过右邻的活动面板，靠提 z-index 救不回来；
 * 挂出文档流后两端都不成立。
 */
export function ContextRingView({
  percent: _percent,
  offset,
  color,
  isCompacting,
  tooltip,
  hint,
  onHintAction,
  tooltipDisabled = false,
  className,
}: ContextRingViewProps): JSX.Element {
  // 环只负责显示，点击由外层按钮接管并直接打开构成舞台——不再挂悬停提示。
  //
  // 悬停卡在这里有两个解决不掉的问题：指针停在圈上时它会一直盖在舞台上（看起来像「残留」），
  // 而它挂到 body 之后又要和内联进输入栏的那层 isolate 抢层级。点开是唯一入口，读数在舞台里
  // 看得更全，所以环本身只留一个读屏名称。
  return (
    <div
      className={`relative flex items-center cursor-pointer${className ? ` ${className}` : ""}`}
      aria-label={tooltip}
      role="img"
    >
            <svg
              width={SIZE}
              height={SIZE}
              className={isCompacting ? "" : "rotate-[-90deg]"}
              style={
                isCompacting
                  ? { animation: "context-ring-spin 1s linear infinite" }
                  : undefined
              }
            >
              <circle
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke={TRACK_STROKE}
                strokeWidth={STROKE}
                opacity={TRACK_OPACITY}
              />
              {isCompacting ? (
                <circle
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  r={RADIUS}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={STROKE}
                  strokeDasharray={`${SPIN_ARC} ${CIRCUMFERENCE - SPIN_ARC}`}
                  strokeLinecap="round"
                />
              ) : (
                <circle
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  r={RADIUS}
                  fill="none"
                  stroke={color}
                  strokeWidth={STROKE}
                  strokeDasharray={CIRCUMFERENCE}
                  strokeDashoffset={offset}
                  strokeLinecap="round"
                  style={{
                    transition: "stroke-dashoffset 0.4s ease, stroke 0.3s ease",
                  }}
                />
              )}
            </svg>
    </div>
  );
}

export { CIRCUMFERENCE };

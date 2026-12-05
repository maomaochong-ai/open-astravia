import { cn } from "@astravia-org/ui/utils";
import type { JSX } from "react";

export interface StorageBarSegment {
	readonly id: string;
	readonly bytes: number;
	/** 只用主题变量拼出来的颜色。 */
	readonly color: string;
	/** 用斜线纹理代替实色，表示这部分可以腾出来。 */
	readonly hatched?: boolean;
}

/** 斜线纹理：color 为线条色，底色由调用方决定。 */
export const hatch = (color: string): string =>
	`repeating-linear-gradient(135deg, ${color} 0 2px, transparent 2px 7px)`;

/**
 * 分段占用条：一段一类，宽度按体积分配。纯示意图，信息与键盘操作都在图例里。
 * 清理后各段按比例回缩，右侧用浅底露出空出来的部分。
 */
export function StorageBar({
	segments,
	capacityBytes,
	activeId,
	onActiveChange,
}: {
	readonly segments: readonly StorageBarSegment[];
	/** 整条代表的体积；比各段之和大时，右侧露出空的部分。 */
	readonly capacityBytes: number;
	readonly activeId: string | null;
	readonly onActiveChange: (id: string | null) => void;
}): JSX.Element {
	const visible = capacityBytes > 0 ? segments.filter((segment) => segment.bytes > 0) : [];
	const used = visible.reduce((sum, segment) => sum + segment.bytes, 0);
	const free = visible.length === 0 ? 1 : Math.max(0, 1 - used / capacityBytes);
	return (
		<div aria-hidden="true" className="flex h-5 w-full" onMouseLeave={() => onActiveChange(null)}>
			{visible.map((segment) => (
				// 间隙算在段内，指针从一段移到另一段时不会落空。
				<div
					key={segment.id}
					className="min-w-2.5 basis-0 pr-1 transition-[flex-grow] duration-500 ease-out last:pr-0 motion-reduce:transition-none"
					style={{ flexGrow: (segment.bytes / capacityBytes) * 1000 }}
					onMouseEnter={() => onActiveChange(segment.id)}
				>
					<div
						className={cn(
							"h-full rounded-md transition-opacity duration-200",
							activeId !== null && activeId !== segment.id && "opacity-35",
						)}
						style={
							segment.hatched
								? {
										backgroundColor: `color-mix(in srgb, ${segment.color} 22%, transparent)`,
										backgroundImage: hatch(segment.color),
									}
								: { backgroundColor: segment.color }
						}
					/>
				</div>
			))}
			{free > 0.001 && (
				<div className="basis-0 rounded-md bg-muted-foreground/12" style={{ flexGrow: free * 1000 }} />
			)}
		</div>
	);
}

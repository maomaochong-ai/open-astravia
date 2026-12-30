import { swarmSkillBee } from "@shared/lib/swarm-skill-bee";
import { PixelBee } from "@astravia-org/theme-ui/swarm";
import { useTranslation } from "react-i18next";
import type { SkillAbility } from "../../types";
import { AbilityOperationStatus } from "../AbilityOperationStatus";
import { AbilityStatusBadges } from "../AbilityBadges";

/**
 * 蜂巢技能一行：静态像素蜜蜂（内置是蜂后）+ 名字 + 说明。
 * 自己的和内置的点开是蜂巢技能舞台，插件的点开是能力详情。
 */
export function SwarmSkillCard({ item, onOpen }: { item: SkillAbility; onOpen: () => void }): JSX.Element {
	const { t } = useTranslation("abilities");
	const bee = swarmSkillBee({ source: item.isBuiltin ? "builtin" : "user", swarmColor: item.swarmColor });
	return (
		<div
			role="button"
			tabIndex={0}
			onClick={onOpen}
			onKeyDown={(event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					onOpen();
				}
			}}
			className="group relative flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left outline-none transition-colors duration-200 hover:bg-accent/60 focus-visible:bg-accent/60 dark:hover:bg-accent/35"
		>
			<span className="flex h-9 w-9 shrink-0 items-center justify-center">
				{bee ? <PixelBee kind={bee.kind} color={bee.color} size={32} /> : null}
			</span>
			<div className="min-w-0 flex-1">
				<div className="flex min-w-0 flex-wrap items-center gap-1.5">
					<h3 className="truncate text-[13px] font-semibold text-foreground">{item.title}</h3>
					<AbilityStatusBadges item={item} />
				</div>
				{item.busy ? (
					<span className="mt-0.5 block min-w-0 overflow-hidden text-[11px] leading-relaxed text-muted-foreground">
						<AbilityOperationStatus
							operation={item.operation}
							progress={item.operationProgress}
							className="max-w-full"
						/>
					</span>
				) : (
					<span className="mt-0.5 line-clamp-2 break-words text-[11.5px] leading-relaxed text-muted-foreground/70">
						{item.description || t("card.noDescription")}
					</span>
				)}
			</div>
		</div>
	);
}

import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@astravia-org/ui";
import { useTranslation } from "react-i18next";

export interface SwarmSwitcherEntry {
	readonly swarmId: string;
	readonly startedAt: number;
}

export interface SwarmSwitcherProps {
	readonly latestId: string;
	readonly latestStartedAt: number;
	readonly earlier: readonly SwarmSwitcherEntry[];
	/** 正在回看的更早蜂巢；null 表示最新一次。 */
	readonly value: string | null;
	readonly onChange: (swarmId: string | null) => void;
}

/** 选择活动栏要查看本会话哪一次蜂巢；会话只跑过一次时不出现。 */
export function SwarmSwitcher({ latestId, latestStartedAt, earlier, value, onChange }: SwarmSwitcherProps): JSX.Element | null {
	const { t, i18n } = useTranslation("agent-swarm");
	if (earlier.length === 0) return null;
	const time = (at: number) =>
		new Date(at).toLocaleString(i18n.language, { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
	const options = [
		{ id: latestId, label: (t as unknown as (key: string, options: object) => string)("switcher.latest", { time: time(latestStartedAt) }) },
		...[...earlier].reverse().map((swarm, index) => ({
			id: swarm.swarmId,
			label: (t as unknown as (key: string, options: object) => string)("switcher.earlier", {
				index: earlier.length - index,
				time: time(swarm.startedAt),
			}),
		})),
	];
	const selected = value ?? latestId;
	const label = (t as unknown as (key: string) => string)("switcher.label");
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					aria-label={label}
					title={label}
					className="flex max-w-full items-center gap-1 py-0.5 text-[12px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground"
				>
					<span className="truncate">{options.find((option) => option.id === selected)?.label}</span>
					<span className="icon-[solar--alt-arrow-down-linear] h-3 w-3 shrink-0 opacity-60" aria-hidden />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start">
				<DropdownMenuRadioGroup
					value={selected}
					onValueChange={(swarmId) => onChange(swarmId === latestId ? null : swarmId)}
				>
					{options.map((option) => (
						<DropdownMenuRadioItem key={option.id} value={option.id}>
							{option.label}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

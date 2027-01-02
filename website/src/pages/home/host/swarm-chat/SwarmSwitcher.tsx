import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useTr } from "../../../../app/i18n";
import { useLang } from "../../../../app/lang";
import "./swarm-chat.css";

export interface SwarmSwitcherEntry {
	readonly swarmId: string;
	/** 该次蜂巢开始的时间戳（毫秒）。 */
	readonly startedAt: number;
}

export interface SwarmSwitcherProps {
	readonly latestId: string;
	readonly latestStartedAt: number;
	/** 早于最新一次的蜂巢，按时间从旧到新排列。 */
	readonly earlier: readonly SwarmSwitcherEntry[];
	/** 正在回看的更早蜂巢；null 表示最新一次。 */
	readonly value: string | null;
	readonly onChange: (swarmId: string | null) => void;
	readonly className?: string;
}

/** 选择本会话要查看哪一次蜂巢；会话只跑过一次时不渲染。 */
export function SwarmSwitcher({
	latestId,
	latestStartedAt,
	earlier,
	value,
	onChange,
	className,
}: SwarmSwitcherProps) {
	const t = useTr();
	const { lang } = useLang();
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("keydown", onKeyDown, true);
		};
	}, [open]);

	if (earlier.length === 0) return null;

	const locale = lang === "zh" ? "zh-CN" : "en-US";
	const formatTime = (at: number): string =>
		new Date(at).toLocaleString(locale, {
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "2-digit",
		});
	const options = [
		{
			id: latestId,
			label: t("最新 · {time}").replace("{time}", formatTime(latestStartedAt)),
		},
		...[...earlier].reverse().map((swarm, index) => ({
			id: swarm.swarmId,
			label: t("更早 {index} · {time}")
				.replace("{index}", String(earlier.length - index))
				.replace("{time}", formatTime(swarm.startedAt)),
		})),
	];
	const selected = value ?? latestId;
	const selectedLabel = options.find((option) => option.id === selected)?.label ?? options[0]?.label ?? "";
	const label = t("切换蜂巢");

	return (
		<div
			ref={rootRef}
			className={className ? `host-swarm-switcher ${className}` : "host-swarm-switcher"}
		>
			<button
				className="host-swarm-switcher__trigger"
				type="button"
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-label={label}
				title={label}
				onClick={() => setOpen((current) => !current)}
			>
				<span className="host-swarm-switcher__value">{selectedLabel}</span>
				<ChevronDown size={12} aria-hidden="true" />
			</button>
			{open ? (
				<ul className="host-swarm-switcher__menu" role="listbox" aria-label={label}>
					{options.map((option) => {
						const active = option.id === selected;
						return (
							<li key={option.id}>
								<button
									className={
										active
											? "host-swarm-switcher__option is-active"
											: "host-swarm-switcher__option"
									}
									type="button"
									role="option"
									aria-selected={active}
									onClick={() => {
										onChange(option.id === latestId ? null : option.id);
										setOpen(false);
									}}
								>
									<span>{option.label}</span>
									{active ? <Check size={12} aria-hidden="true" /> : null}
								</button>
							</li>
						);
					})}
				</ul>
			) : null}
		</div>
	);
}

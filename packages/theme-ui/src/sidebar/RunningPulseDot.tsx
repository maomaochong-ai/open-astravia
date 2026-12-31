import type { JSX } from "react";

export function RunningPulseDot(): JSX.Element {
	return (
		<span className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-2 w-2 items-center justify-center">
			<span className="project-running-ping astravia-live-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-0" />
			<span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
		</span>
	);
}

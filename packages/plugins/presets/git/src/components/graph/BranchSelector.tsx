import { useTranslation } from "@astravia-org/plugin-sdk";
import { Button, DropdownMenu, DropdownMenuTrigger } from "@astravia-org/ui";
import type { BranchRef, GraphScope, GraphSelection } from "../../git/types";
import { BranchMenuContent, branchValue } from "../BranchMenu";
import { BranchIcon, ChevronIcon } from "../icons";

/** What the graph shows: every branch of a scope, or a single one. */
export function BranchSelector({
	selection,
	branches,
	onChange,
}: {
	selection: GraphSelection;
	branches: Record<GraphScope, readonly BranchRef[]>;
	onChange: (next: GraphSelection) => void;
}): JSX.Element {
	const { t } = useTranslation();
	const allLabels = { local: t("branch.all"), remote: t("branch.allRemote") };

	return (
		<div className="flex h-9 shrink-0 items-center px-1.5">
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button type="button" variant="ghost" size="xs" title={t("branch.placeholder")} className="min-w-0 max-w-full shrink gap-1.5 px-1.5">
						<BranchIcon className="size-3.5" />
						<span className="truncate">{selection.branch ?? allLabels[selection.scope]}</span>
						<ChevronIcon className="size-3" />
					</Button>
				</DropdownMenuTrigger>
				<BranchMenuContent
					value={branchValue(selection.scope, selection.branch)}
					branches={branches}
					allLabels={allLabels}
					onPick={(scope, branch) => onChange({ scope, branch })}
				/>
			</DropdownMenu>
		</div>
	);
}

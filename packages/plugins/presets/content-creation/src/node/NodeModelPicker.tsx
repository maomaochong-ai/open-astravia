import { ModelPicker, type PluginModelPickerProps } from "@astravia-org/plugin-sdk";
import { CONTENT_GENERATION_TRIGGER_CLASS } from "./content-generation-control-styles";

type NodeModelPickerProps = Pick<
	PluginModelPickerProps,
	| "value"
	| "onChange"
	| "placeholder"
	| "ariaLabel"
	| "autoSelectDefault"
	| "disabled"
	| "menuSide"
	| "defaultModelKey"
	| "emptyOption"
	| "reasoning"
> & {
	className?: string;
};

/**
 * Shared node model selector: the host ModelPicker catalogue with the same muted trigger
 * chrome as the generation-node option menus, so every node dock shows one selector style.
 */
export function NodeModelPicker({ className, ...props }: NodeModelPickerProps) {
	return (
		<ModelPicker
			{...props}
			variant="field"
			className={`${CONTENT_GENERATION_TRIGGER_CLASS}${className ? ` ${className}` : ""}`}
			menuClassName="z-[110]"
		/>
	);
}

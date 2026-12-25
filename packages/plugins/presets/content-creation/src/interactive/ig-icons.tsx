import type { CSSProperties } from "react";

interface IconProps {
	size?: number | string;
	className?: string;
	style?: CSSProperties;
	"aria-hidden"?: boolean;
}

function makeIcon(className: string) {
	return function Icon({ size = 16, className: extra, style, ...rest }: IconProps) {
		const dimension = typeof size === "number" ? `${size}px` : size;
		return (
			<span
				{...rest}
				className={`${className} inline-block shrink-0 align-middle${extra ? ` ${extra}` : ""}`}
				style={{ width: dimension, height: dimension, ...style }}
				aria-hidden={rest["aria-hidden"] ?? true}
			/>
		);
	};
}

export const RiAddLine = makeIcon("icon-[lucide--plus]");
export const RiArrowDownLine = makeIcon("icon-[lucide--arrow-down]");
export const RiArrowDownSLine = makeIcon("icon-[lucide--chevron-down]");
export const RiArrowGoBackLine = makeIcon("icon-[lucide--undo-2]");
export const RiArrowLeftLine = makeIcon("icon-[lucide--arrow-left]");
export const RiArrowLeftSLine = makeIcon("icon-[lucide--chevron-left]");
export const RiArrowRightSLine = makeIcon("icon-[lucide--chevron-right]");
export const RiArrowRightLine = makeIcon("icon-[lucide--arrow-right]");
export const RiArrowUpLine = makeIcon("icon-[lucide--arrow-up]");
export const RiAspectRatioLine = makeIcon("icon-[lucide--ratio]");
export const RiBugLine = makeIcon("icon-[lucide--bug]");
export const RiCheckLine = makeIcon("icon-[lucide--check]");
export const RiClapperboardLine = makeIcon("icon-[lucide--clapperboard]");
export const RiCloseLine = makeIcon("icon-[lucide--x]");
export const RiCrosshairLine = makeIcon("icon-[lucide--crosshair]");
export const RiCupLine = makeIcon("icon-[lucide--coffee]");
export const RiDeleteBinLine = makeIcon("icon-[lucide--trash-2]");
export const RiDoorOpenLine = makeIcon("icon-[lucide--door-open]");
export const RiDownloadLine = makeIcon("icon-[lucide--download]");
export const RiEditLine = makeIcon("icon-[lucide--pencil]");
export const RiExpandDiagonalLine = makeIcon("icon-[lucide--maximize-2]");
export const RiFileCopyLine = makeIcon("icon-[lucide--copy]");
export const RiFileTextLine = makeIcon("icon-[lucide--file-text]");
export const RiFilmLine = makeIcon("icon-[lucide--film]");
export const RiFlagLine = makeIcon("icon-[lucide--flag]");
export const RiGitBranchLine = makeIcon("icon-[lucide--git-branch]");
export const RiHomeLine = makeIcon("icon-[lucide--home]");
export const RiImageAddLine = makeIcon("icon-[lucide--image-plus]");
export const RiImageLine = makeIcon("icon-[lucide--image]");
export const RiKeyLine = makeIcon("icon-[lucide--key-round]");
export const RiLayoutGridLine = makeIcon("icon-[lucide--layout-grid]");
export const RiLink = makeIcon("icon-[lucide--link]");
export const RiLockLine = makeIcon("icon-[lucide--lock]");
export const RiMoreLine = makeIcon("icon-[lucide--ellipsis]");
export const RiPauseFill = makeIcon("icon-[lucide--pause]");
export const RiPencilLine = makeIcon("icon-[lucide--pencil]");
export const RiPlayFill = makeIcon("icon-[lucide--play]");
export const RiPlayLine = makeIcon("icon-[lucide--play]");
export const RiRadarLine = makeIcon("icon-[lucide--radar]");
export const RiRefreshLine = makeIcon("icon-[lucide--refresh-cw]");
export const RiSaveLine = makeIcon("icon-[lucide--save]");
export const RiSparklingLine = makeIcon("icon-[lucide--sparkles]");
export const RiSubtractLine = makeIcon("icon-[lucide--minus]");
export const RiSwordLine = makeIcon("icon-[lucide--sword]");
export const RiUploadLine = makeIcon("icon-[lucide--upload]");
export const RiUserLine = makeIcon("icon-[lucide--user]");
export const RiVideoAddLine = makeIcon("icon-[lucide--video]");
export const RiVolumeMuteFill = makeIcon("icon-[lucide--volume-x]");
export const RiVolumeUpFill = makeIcon("icon-[lucide--volume-2]");
export const RiExternalLinkLine = makeIcon("icon-[lucide--external-link]");

export const RiFullscreenLine = makeIcon("icon-[lucide--maximize]");
export const RiFullscreenExitLine = makeIcon("icon-[lucide--minimize]");
export const RiPictureInPicture2Line = makeIcon("icon-[lucide--picture-in-picture-2]");
export const RiVolumeMuteLine = makeIcon("icon-[lucide--volume-x]");
export const RiVolumeUpLine = makeIcon("icon-[lucide--volume-2]");
export const RiShareLine = makeIcon("icon-[lucide--share-2]");
export const RiMore2Line = makeIcon("icon-[lucide--ellipsis]");
export const RiSearchLine = makeIcon("icon-[lucide--search]");
export const RiFolderInputLine = makeIcon("icon-[lucide--folder-input]");
export const RiStackLine = makeIcon("icon-[lucide--layers]");
export const RiMusic2Line = makeIcon("icon-[lucide--music]");
export const RiSubtitlesLine = makeIcon("icon-[lucide--subtitles]");
export const RiArrowRightUpLine = makeIcon("icon-[lucide--arrow-up-right]");
export const RiGamepad2Line = makeIcon("icon-[lucide--gamepad-2]");
export const RiFolderLine = makeIcon("icon-[lucide--folder]");
export const RiImagesLine = makeIcon("icon-[lucide--images]");
export const RiLayoutTemplateLine = makeIcon("icon-[lucide--layout-template]");
export const RiListTreeLine = makeIcon("icon-[lucide--list-tree]");
export const RiShapesLine = makeIcon("icon-[lucide--shapes]");
export const RiSquarePlusLine = makeIcon("icon-[lucide--square-plus]");
export const RiBoxLine = makeIcon("icon-[lucide--box]");
export const RiSettingsLine = makeIcon("icon-[lucide--settings]");
export const RiKeyboardLine = makeIcon("icon-[lucide--keyboard]");
export const RiCircleHelpLine = makeIcon("icon-[lucide--circle-help]");
export const RiClockLine = makeIcon("icon-[lucide--clock]");
export const RiRepeat2Line = makeIcon("icon-[lucide--repeat-2]");
export const RiPenLine = makeIcon("icon-[lucide--pen-line]");
export const RiUserRoundLine = makeIcon("icon-[lucide--user-round]");

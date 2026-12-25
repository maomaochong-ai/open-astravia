import { useState, type DragEvent, type ReactNode } from "react";
import { Button } from "../interactive/ig-ui";

export interface VideoProbe {
	durationSec: number;
	ratio: number;
	poster?: string;
}

/**
 * Measure a video blob's duration and aspect ratio, and capture a poster frame.
 * Resolves null when the browser cannot decode the file (e.g. an unsupported
 * container), so the caller can keep the measured metadata out of the UI.
 */
export function probeVideo(url: string): Promise<VideoProbe | null> {
	return new Promise((resolve) => {
		const video = document.createElement("video");
		video.muted = true;
		let metadata: VideoProbe | null = null;
		const finish = () => {
			window.clearTimeout(timer);
			video.onloadedmetadata = video.onloadeddata = video.onerror = null;
			video.removeAttribute("src");
			video.load();
			resolve(metadata);
		};
		const timer = window.setTimeout(finish, 8000);
		video.onloadedmetadata = () => {
			if (Number.isFinite(video.duration) && video.videoWidth > 0 && video.videoHeight > 0) {
				metadata = { durationSec: video.duration, ratio: video.videoWidth / video.videoHeight };
			} else {
				finish();
			}
		};
		video.onloadeddata = () => {
			try {
				if (!metadata) return;
				const canvas = document.createElement("canvas");
				const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
				canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
				canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
				const ctx = canvas.getContext("2d");
				if (!ctx) return;
				ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
				metadata.poster = canvas.toDataURL("image/jpeg", 0.8);
			} catch {
				// Keep the measured duration even if the frame cannot be drawn.
			} finally {
				finish();
			}
		};
		video.onerror = finish;
		video.src = url;
	});
}

export interface DropzoneProps {
	icon: ReactNode;
	title: string;
	dropTitle: string;
	hint: string;
	compact?: boolean;
	disabled?: boolean;
	testId?: string;
	onOpen: () => void;
	onFile: (file: File) => void;
}

export function Dropzone({
	icon,
	title,
	dropTitle,
	hint,
	compact = false,
	disabled = false,
	testId,
	onOpen,
	onFile,
}: DropzoneProps) {
	const [dragging, setDragging] = useState(false);

	const handleDragOver = (event: DragEvent<HTMLButtonElement>) => {
		event.preventDefault();
		if (!disabled) setDragging(true);
	};

	return (
		<Button
			type="button"
			variant="plain"
			className={`rmk-drop${compact ? " rmk-drop-compact" : ""}`}
			data-dragging={dragging}
			data-testid={testId}
			disabled={disabled}
			onClick={onOpen}
			onDragEnter={handleDragOver}
			onDragOver={handleDragOver}
			onDragLeave={(event) => {
				// Moving across the label spans fires dragleave on the button itself.
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
			}}
			onDrop={(event) => {
				event.preventDefault();
				setDragging(false);
				const file = event.dataTransfer.files?.[0];
				if (file && !disabled) onFile(file);
			}}
		>
			<span className="rmk-drop-icon" aria-hidden="true">
				{icon}
			</span>
			<span className="rmk-drop-title">{dragging ? dropTitle : title}</span>
			<span className="rmk-drop-hint">{hint}</span>
		</Button>
	);
}

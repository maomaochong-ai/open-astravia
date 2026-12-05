import { BrowserCaptureDialog } from "@shared/components/BrowserCaptureDialog";
import { toAstraviaFileUrl } from "@shared/lib/utils";
import { useRef, useState } from "react";
import type { BrowserCapture } from "../../../../../shared/browser-capture";
import { MessageThumbnail } from "./MessageThumbnail";

/**
 * 已发送消息里的一张浏览器截图：和图片附件同一排、同一种缩略图，角标用网页图标区分，
 * 写过说明的再多一个笔形图标。来源和说明不在气泡外另画卡片，点开看大图时一起展示。
 */
export function MessageBrowserCapture({ capture }: { capture: BrowserCapture }) {
	const [open, setOpen] = useState(false);
	const thumbnailRef = useRef<HTMLButtonElement>(null);
	const name = capture.title || capture.url;
	return (
		<>
			<MessageThumbnail
				openRef={thumbnailRef}
				src={toAstraviaFileUrl(capture.imagePath)}
				alt={name}
				title={capture.note ? `${name}\n${capture.note}` : name}
				onOpen={() => setOpen(true)}
				badge={
					<>
						<span aria-hidden="true" className="icon-[mdi--web] size-2.5" />
						{capture.note ? <span aria-hidden="true" className="icon-[solar--pen-2-linear] size-2.5" /> : null}
					</>
				}
			/>
			{open ? (
				<BrowserCaptureDialog
					capture={capture}
					// 浮层不是由 Dialog.Trigger 打开的，关闭后要手动把焦点还给缩略图。
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						thumbnailRef.current?.focus();
					}}
					onCancel={() => setOpen(false)}
				/>
			) : null}
		</>
	);
}

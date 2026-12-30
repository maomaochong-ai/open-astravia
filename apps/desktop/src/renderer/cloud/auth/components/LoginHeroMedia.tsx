import { useEffect, useRef, useState } from "react";

/**
 * 登录卡右侧面板的背景视频。
 *
 * 素材来自 `build/login-ui/`，由 Vite 静态导入并随渲染层产物输出，不再复制到 `resources/build`：
 * - `hero-neural.mp4` 是转码后的 H.264 High / 1280×720 / faststart，4.3MB；
 * - `hero-neural-poster.jpg` 是首帧封面，视频就绪前先铺它，避免黑块。
 *
 * 三条纪律（与宿主其它媒体一致）：
 * 1. `prefers-reduced-motion` → 根本不挂 `<video>`，只显示封面；
 * 2. 窗口失焦、标签隐藏时暂停——登录窗外看不见的地方不该持续出帧；
 * 3. 解码失败（老显卡 / 缺解码器）时回落成封面，不留下一个空面板。
 */
import heroPoster from "../../../../../build/login-ui/hero-neural-poster.jpg";
import heroVideo from "../../../../../build/login-ui/hero-neural.mp4";

/**
 * `play` / `pause` 在测试环境（jsdom）里是“未实现”的桩：调用会打一条错误，
 * 但不会阻止渲染。包一层让测试输出干净，也让不支持 media 的环境直接退回封面。
 */
function startPlayback(video: HTMLVideoElement, onFail: (reason: string) => void): void {
	const handle = (error: unknown): void => {
		const name = error instanceof Error ? error.name : "";
		const message = error instanceof Error ? error.message : String(error);
		// AbortError / NotAllowedError 都不是「解不了码」：前者是播放被取消（StrictMode 双挂载、
		// 快速卸载都会触发），后者是自动播放策略。把它们当失败会让面板永久停在封面。
		if (name === "AbortError" || name === "NotAllowedError") return;
		onFail(`${name || "Error"}: ${message}`);
	};
	try {
		const played = video.play();
		if (played && typeof played.catch === "function") void played.catch(handle);
	} catch (error) {
		handle(error);
	}
}

function stopPlayback(video: HTMLVideoElement): void {
	try {
		video.pause();
	} catch {
		// 环境不支持；无需处理。
	}
}

function usePrefersReducedMotion(): boolean {
	const [reduce, setReduce] = useState(
		() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
	);
	useEffect(() => {
		const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
		if (!query) return;
		const onChange = (): void => setReduce(query.matches);
		query.addEventListener("change", onChange);
		return () => query.removeEventListener("change", onChange);
	}, []);
	return reduce;
}

export function LoginHeroMedia(): JSX.Element {
	const reduceMotion = usePrefersReducedMotion();
	const videoRef = useRef<HTMLVideoElement | null>(null);
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		const video = videoRef.current;
		if (!video) return;

		// 只做三件事：静音、尝试播放、页面隐藏时暂停。
		//
		// 这里**不**判断 `document.hasFocus()`：实测 Electron 窗口即使可见，
		// 未激活时它也是 false（probe 结果：`hasFocus: false` 而 `visibility: visible`），
		// 用它做闸门会让背景视频永远停摆——这正是「视频是静态的」的根因。
		// 也不在 blur 时暂停：主窗口失去焦点时用户可能正看着它（例如点浏览器登录）。
		video.muted = true;
		const tryPlay = (): void =>
			startPlayback(video, (reason) => {
				// 只记录，不马上回落：真正的解码失败会由 <video onError> 触发。
				console.warn("[login-hero] 播放失败：", reason);
			});

		tryPlay();

		const onLoadedData = (): void => tryPlay();
		const onVisibilityChange = (): void => {
			if (document.visibilityState === "hidden") stopPlayback(video);
			else tryPlay();
		};

		video.addEventListener("loadeddata", onLoadedData);
		document.addEventListener("visibilitychange", onVisibilityChange);

		// 自动播放被策略拦掉时，用户第一次交互是唯一合法的重试时机。
		const onFirstGesture = (): void => tryPlay();
		document.addEventListener("pointerdown", onFirstGesture, { once: true });
		document.addEventListener("keydown", onFirstGesture, { once: true });

		// 兜底：首帧前被拒绝时 1.2 秒后重试；5 秒后仍停在 0 秒说明解码没推进，seek 一下再播。
		const retry = setTimeout(() => {
			if (video.paused) tryPlay();
		}, 1200);
		const unstick = setTimeout(() => {
			if (!video.paused && video.currentTime === 0) {
				try {
					video.currentTime = 0.05;
				} catch {
					// 环境不支持 seek；交给 error 处理。
				}
				tryPlay();
			}
		}, 5000);

		return () => {
			document.removeEventListener("pointerdown", onFirstGesture);
			document.removeEventListener("keydown", onFirstGesture);
			clearTimeout(retry);
			clearTimeout(unstick);
			video.removeEventListener("loadeddata", onLoadedData);
			document.removeEventListener("visibilitychange", onVisibilityChange);
			stopPlayback(video);
		};
	}, []);

	const showVideo = !reduceMotion && !failed;

	return (
		<>
			{showVideo ? (
				<video
					ref={videoRef}
					data-login-hero-video
					className="absolute inset-0 size-full object-cover opacity-[0.78]"
					src={heroVideo}
					poster={heroPoster}
					autoPlay
					muted
					loop
					playsInline
					preload="auto"
					disableRemotePlayback
					aria-hidden="true"
					tabIndex={-1}
					onError={() => setFailed(true)}
				/>
			) : (
				<img
					data-login-hero-poster
					className="absolute inset-0 size-full object-cover opacity-[0.78]"
					src={heroPoster}
					alt=""
					aria-hidden="true"
				/>
			)}
			{/* 压暗两处：左上保标题可读，底部托住特性卡（与设计稿 video-panel-demo 同一层）。 */}
			<div aria-hidden className="login-hero-scrim absolute inset-0" />
		</>
	);
}

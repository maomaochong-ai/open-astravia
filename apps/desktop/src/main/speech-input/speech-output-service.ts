import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";

const MAX_SPEAK_CHARS = 1_000;

export interface SpeechOutputChild {
	once(event: "error", listener: (error: Error) => void): this;
	once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
	kill(signal?: NodeJS.Signals | number): boolean;
}

export type SpeechOutputSpawner = (
	command: string,
	args: readonly string[],
	options: { env: NodeJS.ProcessEnv; windowsHide: boolean; stdio: "ignore" },
) => SpeechOutputChild;

const defaultSpawner: SpeechOutputSpawner = (command, args, options) =>
	spawn(command, [...args], options) as unknown as ChildProcess;

function windowsScript(): string {
	return [
		"Add-Type -AssemblyName System.Speech",
		"$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
		"$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:ASTRAVIA_TTS_TEXT_B64))",
		"$lang = [string]$env:ASTRAVIA_TTS_LANG",
		"if ($lang) {",
		"  $prefix = $lang.Substring(0, [Math]::Min(2, $lang.Length)).ToLowerInvariant()",
		"  $voice = $s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo } | Where-Object { $_.Culture.Name.ToLowerInvariant().StartsWith($prefix) } | Select-Object -First 1",
		"  if ($voice) { $s.SelectVoice($voice.Name) }",
		"}",
		"$s.Rate = 1",
		"$s.Speak($text)",
	].join("; ");
}

function detectLanguage(text: string): string {
	if (/[\u3400-\u9fff]/.test(text)) return "zh-CN";
	if (/[\u3040-\u30ff]/.test(text)) return "ja-JP";
	if (/[\uac00-\ud7af]/.test(text)) return "ko-KR";
	return "en-US";
}

/**
 * 宿主系统语音播报：Windows 使用 .NET System.Speech，macOS 使用 say，Linux 使用 spd-say/espeak。
 * 只启动短生命周期子进程，不把文本拼进命令行，避免注入和编码问题；新播报会打断旧播报。
 */
export class SpeechOutputService {
	private current: SpeechOutputChild | null = null;

	constructor(
		private readonly spawnProcess: SpeechOutputSpawner = defaultSpawner,
		private readonly platform: NodeJS.Platform = process.platform,
	) {}

	speak(rawText: string): Promise<void> {
		const text = rawText.replace(/\s+/g, " ").trim().slice(0, MAX_SPEAK_CHARS);
		if (!text) return Promise.resolve();
		this.cancel();
		const lang = detectLanguage(text);
		try {
			if (this.platform === "win32") {
				const child = this.spawnProcess(
					"powershell.exe",
					["-NoLogo", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", windowsScript()],
					{
						env: {
							...process.env,
							ASTRAVIA_TTS_TEXT_B64: Buffer.from(text, "utf8").toString("base64"),
							ASTRAVIA_TTS_LANG: lang,
						},
						windowsHide: true,
						stdio: "ignore",
					},
				);
				this.track(child);
				return Promise.resolve();
			}
			if (this.platform === "darwin") {
				this.track(
					this.spawnProcess("say", ["-v", lang.startsWith("zh") ? "Tingting" : "Samantha", text], {
						env: process.env,
						windowsHide: true,
						stdio: "ignore",
					}),
				);
				return Promise.resolve();
			}
			const command = this.firstAvailableCommand();
			if (!command) return Promise.reject(new Error("没有可用的系统语音播报程序"));
			this.track(
				this.spawnProcess(command, [text], {
					env: process.env,
					windowsHide: true,
					stdio: "ignore",
				}),
			);
			return Promise.resolve();
		} catch (error) {
			return Promise.reject(error instanceof Error ? error : new Error(String(error)));
		}
	}

	cancel(): void {
		const child = this.current;
		this.current = null;
		if (!child) return;
		try {
			child.kill();
		} catch {
			// 进程可能已经自然退出。
		}
	}

	dispose(): void {
		this.cancel();
	}

	private track(child: SpeechOutputChild): void {
		this.current = child;
		const clear = (): void => {
			if (this.current === child) this.current = null;
		};
		child.once("exit", clear);
		child.once("error", clear);
	}

	private firstAvailableCommand(): string | null {
		const candidates = ["/usr/bin/spd-say", "/usr/local/bin/spd-say", "/usr/bin/espeak-ng", "/usr/bin/espeak"];
		for (const candidate of candidates) {
			if (existsSync(candidate)) return candidate;
		}
		return null;
	}
}

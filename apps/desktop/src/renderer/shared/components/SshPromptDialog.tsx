import type { SshPromptRequestEvent } from "@/shared/ssh-prompt-ipc";
import { Button } from "@shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@astravia-org/ui/dialog";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * 回答 OpenSSH 的交互提示：远端账号口令、私钥密码、一次性验证码、首次主机指纹确认。
 *
 * 挂在全局浮层而不是设置页：提示可能由后台的一次工具调用触发，那时用户根本不在设置页。
 */
export function SshPromptDialog(): JSX.Element | null {
	const { t } = useTranslation("settings");
	// 用队列承接多条并发 askpass 提示：覆盖前一条会让被覆盖的 ssh 进程在主进程一直挂到超时。
	const [queue, setQueue] = useState<readonly SshPromptRequestEvent[]>([]);
	const [value, setValue] = useState("");
	const [remember, setRemember] = useState(false);
	const request = queue[0] ?? null;

	useEffect(() => {
		const offRequest = window.astravia.ssh.onPromptRequest((event) => {
			setQueue((current) => {
				if (current.some((item) => item.id === event.id)) return current;
				if (current.length === 0) {
					setValue("");
					setRemember(false);
				}
				return [...current, event];
			});
		});
		// 连接被取消或超时后主进程会收回提示；不关掉的话用户会对着一个答了也没用的框。
		const offCancel = window.astravia.ssh.onPromptCancelled((id) => {
			setQueue((current) => {
				const index = current.findIndex((item) => item.id === id);
				if (index < 0) return current;
				if (index === 0) {
					setValue("");
					setRemember(false);
				}
				return current.filter((item) => item.id !== id);
			});
		});
		return () => {
			offRequest();
			offCancel();
		};
	}, []);

	const respond = useCallback(
		(ok: boolean) => {
			if (!request) return;
			/*
			 * 非确认类提示必须有值。表单里只有一个输入框，浏览器会在回车时直接提交表单，
			 * 绕开「提交」按钮的 disabled —— 空口令就这样被送给 OpenSSH，表现是
			 * 「Permission denied, please try again.」连来两次，看起来像密码错了。
			 * 这里把空值挡在本地，让用户继续输入。
			 */
			if (ok && request.kind !== "confirm" && value.length === 0) return;
			window.astravia.ssh.respondToPrompt({
				id: request.id,
				ok,
				...(ok && request.kind !== "confirm" ? { value } : {}),
				...(ok && request.rememberable && remember ? { remember: true } : {}),
			});
			setQueue((current) => current.filter((item) => item.id !== request.id));
			setValue("");
			setRemember(false);
		},
		[remember, request, value],
	);

	if (!request) return null;

	const isConfirm = request.kind === "confirm";
	return (
		<Dialog open onOpenChange={(open) => !open && respond(false)}>
			<DialogContent className="max-w-[480px]">
				<DialogHeader>
					<DialogTitle>{t(isConfirm ? "sshPromptConfirmTitle" : "sshPromptSecretTitle")}</DialogTitle>
					<DialogDescription>{t("sshPromptHost", { host: request.hostLabel })}</DialogDescription>
				</DialogHeader>

				{/* 原样展示 OpenSSH 的提示：主机名、密钥路径和指纹都在里面，改写就没法核对了。 */}
				<pre className="max-h-40 overflow-auto rounded-lg bg-muted px-3 py-2 text-[12px] whitespace-pre-wrap text-foreground">
					{request.prompt}
				</pre>

				{!isConfirm && (
					<form
						onSubmit={(event) => {
							event.preventDefault();
							// 空值由 respond 统一挡下，那里是唯一出口。
							respond(true);
						}}
					>
						<label className="flex flex-col gap-1.5">
							<span className="text-[12px] font-medium text-foreground">
								{t(request.kind === "verification-code" ? "sshPromptCodeLabel" : "sshPromptSecretLabel")}
							</span>
							<input
								type="password"
								value={value}
								onChange={(event) => setValue(event.target.value)}
								// biome-ignore lint/a11y/noAutofocus: 对话框唯一的输入，弹出即可输入是这里的预期
								autoFocus
								className="h-8 w-full rounded-lg border border-border bg-input px-2.5 text-[13px] text-foreground outline-none focus-visible:border-ring"
							/>
						</label>
						{request.rememberable && (
							<label className="mt-2 flex items-center gap-2">
								<input
									type="checkbox"
									checked={remember}
									onChange={(event) => setRemember(event.target.checked)}
									className="size-3.5"
								/>
								<span className="text-[12px] text-muted-foreground">{t("sshPromptRemember")}</span>
							</label>
						)}
					</form>
				)}

				<DialogFooter>
					<Button variant="outline" onClick={() => respond(false)}>
						{t(isConfirm ? "sshPromptReject" : "cancel")}
					</Button>
					<Button
						variant="primary"
						disabled={!isConfirm && value.length === 0}
						onClick={() => respond(true)}
					>
						{t(isConfirm ? "sshPromptAccept" : "sshPromptSubmit")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

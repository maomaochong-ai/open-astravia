/** Electron 会给 IPC 错误套一层「Error invoking remote method …: XxxError:」，用户只需要看原因。 */
export function ipcErrorMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
}

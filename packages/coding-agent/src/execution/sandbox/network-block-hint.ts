/**
 * 沙箱断网时命令失败的典型报错（ADR-0178）。只收在 macOS Seatbelt 下实测过、或只可能来自
 * 网络被拦的特征；`Connection refused`、`Failed to connect` 这类本机服务没起也会出现的报错不收——
 * 宁可漏判，也不要让模型为本来就不是网络的问题申请提权。
 */
const NETWORK_BLOCK_SIGNATURES: readonly RegExp[] = [
	// 域名解析：沙箱里 mDNSResponder 连不上，所有域名都解析失败。
	/Could not resolve host/i, // curl、git
	/getaddrinfo (ENOTFOUND|EAI_AGAIN)/, // Node
	/nodename nor servname provided/, // Python、Ruby 等 BSD libc 调用方
	/dial tcp: lookup \S+.*no such host/, // Go
	/Failed to resolve '/, // pip / urllib3
	// 连接被 Seatbelt 拒绝。
	/connect EPERM/, // Node
	/bind: Operation not permitted/, // dig、nslookup
	/ConnectionRefused downloading/, // bun install
	/Is the computer able to access the url\?/, // bun fetch
	/error connecting to \S+\s+check your internet connection/, // gh
	// Windows 沙箱 Offline 身份下的套接字拒绝（WSAEACCES）。
	/forbidden by its access permissions/,
];

export function looksLikeBlockedNetwork(output: string): boolean {
	return NETWORK_BLOCK_SIGNATURES.some((signature) => signature.test(output));
}

export const NETWORK_BLOCK_HINT =
	'<sandbox-hint reason="network-blocked">This sandbox blocks network access, which is the likely cause of this failure. ' +
	'If the command needs the network, run it again with sandbox_permissions: "network" and a one-sentence justification; ' +
	"the user will be asked to approve.</sandbox-hint>";

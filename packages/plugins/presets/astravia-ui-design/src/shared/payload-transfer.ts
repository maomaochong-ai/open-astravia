import type { PluginContext } from "@astravia-org/plugin-sdk";
import { routeOf } from "../history/machine";
import { bytesToBase64 } from "./binary";

/**
 * 把一大块内容写到目标机器上的一个文件里，分块传输。
 *
 * 插件只能通过 `command.run` 往目标机器送数据，而命令行参数与环境变量都有硬上限：
 * Linux 上单个字符串最多 128 KB（`MAX_ARG_STRLEN`），Windows 上单个环境变量上限
 * 32,767 字符，超了直接 E2BIG；远程项目还要多过一层 shell 命令串，限制一样。
 *
 * 每次 `node -e` 打包最多 8 个环境变量（每块 24,000 字符 = 192,000 base64 字符 / 进程，
 * 且 24,000 是 4 的倍数保证 base64 边界完整），把原本十几次进程启动压成 1–2 次。
 */
const CHUNK_CHARS = 24_000;
const CHUNKS_PER_RUN = 12;

const APPEND_SCRIPT = [
	"const fs=require('fs'),p=require('path');",
	"const target=process.env.ASTRAVIA_DESIGN_PAYLOAD_TARGET;",
	"if(!target)throw new Error('ASTRAVIA_DESIGN_PAYLOAD_TARGET missing');",
	"fs.mkdirSync(p.dirname(target),{recursive:true});",
	"if(process.env.ASTRAVIA_DESIGN_PAYLOAD_FIRST==='1'&&fs.existsSync(target))fs.rmSync(target);",
	"const count=Number(process.env.ASTRAVIA_DESIGN_PAYLOAD_CHUNKS||'0');",
	"const bufs=[];",
	"for(let i=0;i<count;i++)bufs.push(Buffer.from(process.env['ASTRAVIA_DESIGN_PAYLOAD_C'+i]??'','base64'));",
	"if(bufs.length>0)fs.appendFileSync(target,Buffer.concat(bufs));",
	"process.stdout.write('ok');",
].join("");

export interface TransferPayloadOptions {
	/** 决定发到哪台机器，以及命令的工作目录——必须是一个已经存在的目录。 */
	readonly route: string;
	/** 目标机器上的绝对路径。中间目录会被创建。 */
	readonly target: string;
	/** base64 编码后的内容。 */
	readonly payload: string;
	readonly label: string;
}

export async function transferPayload(ctx: PluginContext, options: TransferPayloadOptions): Promise<void> {
	const { payload } = options;
	const batchStride = CHUNK_CHARS * CHUNKS_PER_RUN;
	for (let batchOffset = 0, batchIndex = 0; batchOffset < payload.length; batchOffset += batchStride, batchIndex++) {
		const env: Record<string, string> = {
			ASTRAVIA_DESIGN_PAYLOAD_TARGET: options.target,
			ASTRAVIA_DESIGN_PAYLOAD_FIRST: batchIndex === 0 ? "1" : "0",
		};
		let count = 0;
		for (; count < CHUNKS_PER_RUN; count++) {
			const start = batchOffset + count * CHUNK_CHARS;
			if (start >= payload.length) break;
			env[`ASTRAVIA_DESIGN_PAYLOAD_C${count}`] = payload.slice(start, start + CHUNK_CHARS);
		}
		env.ASTRAVIA_DESIGN_PAYLOAD_CHUNKS = String(count);
		const result = await ctx.command.run("node", ["-e", APPEND_SCRIPT], {
			cwd: routeOf(options.route),
			env,
			timeoutMs: 30_000,
		});
		if (result.exitCode !== 0) {
			throw new Error(`${options.label} write failed: ${result.stderr || result.stdout}`);
		}
	}
}

/** 文本 → base64，供 {@link transferPayload} 使用。 */
export function base64FromText(text: string): string {
	return bytesToBase64(new TextEncoder().encode(text));
}

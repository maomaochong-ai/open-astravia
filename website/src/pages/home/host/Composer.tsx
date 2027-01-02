import { useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Gauge, Palette, Paperclip, Sparkles, X } from "lucide-react";
import { useTr } from "../../../app/i18n";
import { Icon } from "../../../app/ui";
import { BeeAvatar } from "./BeeAvatar";
import { ownerColor } from "./TaskList";
import {
	applyMention,
	filterMentionMembers,
	findMentionQuery,
	type ComposerMentionMember,
	type MentionQuery,
} from "./swarm-chat/mentions";
import "./swarm-chat/swarm-chat.css";

const MODELS = ["DeepSeek V4.1 Flash", "Kimi K2", "GPT-5", "Claude Sonnet"];

export function Composer({
	onSend,
	placeholder,
	mentionMembers,
}: {
	onSend?: (text: string) => void;
	placeholder?: string;
	/** 可被 @ 提及的蜂巢成员；不传时输入框保持普通行为。 */
	mentionMembers?: readonly ComposerMentionMember[];
}) {
	const t = useTr();
	const [text, setText] = useState("");
	const [model, setModel] = useState(MODELS[0]);
	const [menuOpen, setMenuOpen] = useState(false);
	const [files, setFiles] = useState<string[]>([]);
	const [mention, setMention] = useState<MentionQuery | null>(null);
	const [mentionIndex, setMentionIndex] = useState(0);
	const [caretRequest, setCaretRequest] = useState<number | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const members = mentionMembers ?? [];
	const mentionOptions = mention ? filterMentionMembers(members, mention.query) : [];
	const mentionOpen = mention !== null && mentionOptions.length > 0;
	const activeMentionIndex = mentionOpen
		? Math.min(Math.max(0, mentionIndex), mentionOptions.length - 1)
		: 0;

	useEffect(() => {
		if (caretRequest === null) return;
		const input = inputRef.current;
		if (input) {
			input.focus();
			input.setSelectionRange(caretRequest, caretRequest);
		}
		setCaretRequest(null);
	}, [caretRequest, text]);

	const syncMention = (value: string, caret: number) => {
		if (members.length === 0) {
			setMention(null);
			return;
		}
		const next = findMentionQuery(value, caret);
		setMention(next);
		setMentionIndex(0);
	};

	const pickMention = (member: ComposerMentionMember) => {
		const active = mention ?? findMentionQuery(text, text.length);
		if (!active) return;
		const next = applyMention(text, active, member.name);
		setText(next.text);
		setMention(null);
		setMentionIndex(0);
		setCaretRequest(next.caret);
	};

	const submit = () => {
		const value = text.trim();
		if (!value) return;
		onSend?.(value);
		setText("");
		setFiles([]);
		setMention(null);
		setMentionIndex(0);
	};

	return (
		<div className="host-composer">
			<div className="host-composer__box">
				<div className="host-composer__main">
					{files.length > 0 ? (
						<span className="host-composer__files">
							{files.map((file) => (
								<span className="host-chip host-chip--file" key={file}>
									{file}
									<button
										type="button"
										aria-label={t("移除附件")}
										onClick={() => setFiles((prev) => prev.filter((item) => item !== file))}
									>
										<X size={10} aria-hidden="true" />
									</button>
								</span>
							))}
						</span>
					) : null}
					<input
						ref={inputRef}
						className="host-composer__input"
						value={text}
						aria-label={t("给 Astravia 发消息…")}
						placeholder={placeholder ?? t("Tab ⇥  做到哪一步了？")}
						aria-autocomplete={mentionOpen ? "list" : undefined}
						aria-expanded={mentionOpen}
						onChange={(event) => {
							const value = event.target.value;
							const caret = event.target.selectionStart ?? value.length;
							setText(value);
							syncMention(value, caret);
						}}
						onClick={(event) => {
							const input = event.currentTarget;
							syncMention(input.value, input.selectionStart ?? input.value.length);
						}}
						onKeyDown={(event) => {
							if (mentionOpen) {
								if (event.key === "ArrowDown") {
									event.preventDefault();
									setMentionIndex((activeMentionIndex + 1) % mentionOptions.length);
									return;
								}
								if (event.key === "ArrowUp") {
									event.preventDefault();
									setMentionIndex(
										(activeMentionIndex - 1 + mentionOptions.length) % mentionOptions.length,
									);
									return;
								}
								if (event.key === "Enter" || event.key === "Tab") {
									event.preventDefault();
									const picked = mentionOptions[activeMentionIndex];
									if (picked) pickMention(picked);
									return;
								}
								if (event.key === "Escape") {
									event.preventDefault();
									setMention(null);
									return;
								}
							}
							if (event.key === "Enter" && !event.shiftKey) {
								event.preventDefault();
								submit();
							}
						}}
					/>
				</div>
				{mentionOpen ? (
					<ul className="host-composer__mentions" role="listbox" aria-label={t("成员")}>
						{mentionOptions.map((member, index) => {
							const active = index === activeMentionIndex;
							const color = ownerColor(member.name);
							return (
								<li key={member.name}>
									<button
										className={
											active
												? "host-composer__mention is-active"
												: "host-composer__mention"
										}
										type="button"
										role="option"
										aria-selected={active}
										onMouseDown={(event) => event.preventDefault()}
										onClick={() => pickMention(member)}
									>
										<BeeAvatar color={color} size={22} state="idle" />
										<span className="host-composer__mention-name">{`@${member.name}`}</span>
										{member.task ? (
											<span className="host-composer__mention-task">{t(member.task)}</span>
										) : null}
									</button>
								</li>
							);
						})}
					</ul>
				) : null}
				<div className="host-composer__toolbar">
					<div className="host-composer__leading">
						<button
							className="host-composer__icon-btn"
							type="button"
							aria-label={t("添加附件")}
							title={t("添加附件")}
							onClick={() =>
								setFiles((prev) => (prev.includes(t("截图.png")) ? prev : [...prev, t("截图.png")]))
							}
						>
							<Paperclip size={15} aria-hidden="true" />
							{files.length > 0 ? (
								<span className="host-composer__badge" aria-hidden="true">
									{files.length}
								</span>
							) : null}
						</button>
						<span className="host-composer__divider" aria-hidden="true" />
						<span className="host-composer__plugins">
							<span className="host-composer__plugin-stack" aria-hidden="true">
								<i>
									<Icon.GitHub size={10} />
								</i>
								<i>
									<Palette size={10} />
								</i>
								<i>
									<Gauge size={10} />
								</i>
							</span>
							<span className="host-composer__plugins-label">{t("3 个插件")}</span>
						</span>
					</div>
					<div className="host-composer__trailing">
						<div className="host-composer__model">
							<button
								className="host-composer__model-btn"
								type="button"
								aria-haspopup="listbox"
								aria-expanded={menuOpen}
								onClick={() => setMenuOpen((open) => !open)}
							>
								<Sparkles size={12} aria-hidden="true" />
								<span>{model}</span>
								<em className="host-composer__model-tag">{t("高")}</em>
								<ChevronDown size={10} aria-hidden="true" />
							</button>
							{menuOpen ? (
								<ul className="host-composer__menu" role="listbox" aria-label={t("选择模型")}>
									{MODELS.map((item) => (
										<li key={item}>
											<button
												className={item === model ? "is-active" : undefined}
												type="button"
												role="option"
												aria-selected={item === model}
												onClick={() => {
													setModel(item);
													setMenuOpen(false);
												}}
											>
												{item}
											</button>
										</li>
									))}
								</ul>
							) : null}
						</div>
						<span className="host-composer__ring" aria-hidden="true">
							<svg width="16" height="16" viewBox="0 0 16 16">
								<circle className="host-composer__ring-track" cx="8" cy="8" r="6.5" />
								<circle
									className="host-composer__ring-value"
									cx="8"
									cy="8"
									r="6.5"
									strokeDasharray="40.84"
									strokeDashoffset="33.49"
								/>
							</svg>
						</span>
						<button
							className="host-composer__send"
							type="button"
							aria-label={t("发送")}
							title={t("发送")}
							disabled={!text.trim()}
							onClick={submit}
						>
							<ArrowUp size={14} aria-hidden="true" />
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}

import type { RemakePlan } from "../remake/remake-plan";
import { STUDIO_SAMPLES } from "../studio/sample-workflows";

export interface ContentWorkflowTemplateSummary {
	readonly id: string;
	readonly title: string;
	readonly subtitle: string;
	readonly category: string;
	readonly aspectRatio: string;
	readonly durationLabel: string;
	readonly sourceSummary: string;
}

export interface ContentWorkflowTemplate extends ContentWorkflowTemplateSummary {
	readonly plan: RemakePlan;
}

export const CONTENT_WORKFLOW_TEMPLATES: readonly ContentWorkflowTemplate[] = STUDIO_SAMPLES.map((sample) => ({
	id: sample.id,
	title: sample.title,
	subtitle: sample.subtitle,
	category: sample.kind,
	aspectRatio: sample.aspectRatio,
	durationLabel: sample.durationLabel,
	sourceSummary: sample.sourceSummary,
	plan: sample.plan,
}));

export function listContentWorkflowTemplates(category?: string): ContentWorkflowTemplateSummary[] {
	const needle = category?.trim().toLowerCase();
	return CONTENT_WORKFLOW_TEMPLATES.filter(
		(template) =>
			!needle ||
			template.category.toLowerCase().includes(needle) ||
			template.id.toLowerCase().includes(needle) ||
			template.title.toLowerCase().includes(needle),
	).map(({ plan: _plan, ...summary }) => summary);
}

export function findContentWorkflowTemplate(templateId: string): ContentWorkflowTemplate | undefined {
	const id = templateId.trim();
	return CONTENT_WORKFLOW_TEMPLATES.find((template) => template.id === id);
}

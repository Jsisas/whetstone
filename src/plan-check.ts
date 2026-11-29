import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { logEvent } from "./log.ts";
import { askJson } from "./quiz.ts";
import type { Deps, TaskState } from "./types.ts";

export const APPROVE = "— Approve and start";
export const BACK = "— Back to plan";

function planListing(task: TaskState): string {
	return [
		`Task summary: ${task.summary}`,
		"Steps:",
		...task.steps.map((s, i) => `${i + 1}. ${s.owner} ${s.title}\n   why: ${s.why}\n   done: ${s.done}`),
	].join("\n");
}

/**
 * One question on how the plan fits together, asked when the operator approves.
 * It teaches and never refuses: a wrong, empty or ungradable answer still lets them start.
 */
export async function runPlanCheck(deps: Deps, ctx: ExtensionContext, task: TaskState): Promise<"start" | "back"> {
	const plan = planListing(task);
	const choose = async (title: string, result: string) => {
		const pick = await ctx.ui.select(title, [APPROVE, BACK]);
		await logEvent(deps, ctx, "plan_check", { result });
		return pick === APPROVE ? "start" : "back";
	};
	const unavailable = () =>
		choose(`Before you start, why each step exists:\n${task.steps.map((s, i) => `${i + 1}. ${s.title}: ${s.why}`).join("\n")}`, "unavailable");

	const asked = await askJson(
		ctx,
		[
			"A developer is about to approve this plan and then write the ME steps themselves.",
			plan,
			"",
			"Write exactly one question that tests whether they understand how the plan fits together:",
			"why the steps come in this order, a dependency between steps, or what breaks without a step.",
			"It must be answerable in a sentence or two. Never ask trivia (titles, file names, counts).",
			'Reply with JSON only: {"question":"..."}',
		].join("\n"),
		v => {
			const q = (v as { question?: unknown } | null)?.question;
			return typeof q === "string" && q.trim() !== "" ? q.trim() : null;
		},
	);
	if (asked.value === null) return unavailable();
	const question = asked.value;

	// dialogs draw the title's first line as a one-line heading; later lines wrap, so long text goes there
	const answer = ((await ctx.ui.editor(`Plan check\n${question}`, "")) ?? "").trim();

	const graded = await askJson(
		ctx,
		[
			"Grade a developer's answer to a question about this plan.",
			plan,
			"",
			`Q: ${question}`,
			`A: ${answer || "(no answer)"}`,
			"",
			"The answer is correct when it shows real understanding; wording does not matter. An empty answer is wrong.",
			"The explanation is one or two sentences that teach the missing point, or confirm the right one.",
			'Reply with JSON only: {"correct":true,"explanation":"..."}',
		].join("\n"),
		v => {
			const g = v as { correct?: unknown; explanation?: unknown } | null;
			return typeof g?.correct === "boolean" && typeof g.explanation === "string" ? { correct: g.correct, explanation: g.explanation } : null;
		},
	);
	if (graded.value === null) return unavailable();

	if (graded.value.correct) {
		ctx.ui.notify(`Whetstone: ${graded.value.explanation}`, "info");
		await logEvent(deps, ctx, "plan_check", { result: "correct" });
		return "start";
	}
	return choose(`Not quite\n${graded.value.explanation}`, answer ? "wrong" : "empty");
}

import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { TaskState } from "./types.ts";

export const WIDGET_KEY = "whetstone-step";

/** The step card's lines for the task's current state; undefined when there is nothing to show. */
export function cardLines(task: TaskState | null): string[] | undefined {
	if (!task || task.phase === "planning") return undefined;
	if (task.phase === "approval") {
		return [
			`PLAN · ${task.summary}`,
			...task.steps.map((s, i) => `${i + 1}. ${s.owner === "ME" ? "YOURS" : "AI'S"} ${s.title}${s.why.trim() ? ` — ${s.why}` : ""}`),
		];
	}
	const cur = task.current;
	const step = cur ? task.steps[cur.index] : undefined;
	if (!cur || !step) return undefined;
	const lines = [`STEP ${cur.index + 1}/${task.steps.length} · ${step.owner === "ME" ? "YOURS" : "AI'S"} · ${step.title}`];
	if (step.why.trim()) lines.push(`Why:   ${step.why}`);
	if (step.done.trim()) lines.push(`Done:  ${step.done}`);
	if (task.phase === "debug") lines.push("Found the cause? /whet found <cause>");
	else if (task.phase === "review" || task.phase === "quiz") lines.push("Stage what you accept, then /whet next");
	else if (step.owner === "AI") lines.push("Review when it finishes: /whet next");
	else {
		if (step.firstQuestion.trim()) lines.push(`First: ${step.firstQuestion}`);
		lines.push("Stuck? /whet hint   Finished? /whet done");
	}
	return lines;
}

/** Show, update or remove the step card above the editor. */
export function syncCard(ui: ExtensionContext["ui"], task: TaskState | null): void {
	ui.setWidget?.(WIDGET_KEY, cardLines(task), { placement: "aboveEditor" });
}

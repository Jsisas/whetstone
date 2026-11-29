import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { currentStep, getTask, persist } from "./state.ts";

/** While the operator has not answered yet, a ME step's first question replaces the agent's text. */
export function openingQuestion(): string | null {
	const task = getTask();
	const step = currentStep();
	if (task?.phase !== "step" || step?.owner !== "ME" || task.current?.awaitingOperator !== true) return null;
	return step.firstQuestion.trim() !== "" ? step.firstQuestion : null;
}

/** Interactive operator input (including /whet commands) ends the opening. */
export function onInput(pi: ExtensionAPI, event: { source: string }): void {
	const cur = getTask()?.current;
	if (event.source !== "interactive" || !cur?.awaitingOperator) return;
	cur.awaitingOperator = false;
	persist(pi);
}

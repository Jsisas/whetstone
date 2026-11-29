import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { currentStep, getTask, persist } from "./state.ts";

/** While the operator has not answered yet, a ME step's first question replaces the agent's text. */
export function openingQuestion(): string | null {
	const task = getTask();
	const step = currentStep();
	if (task?.phase !== "step" || step?.owner !== "ME" || task.current?.awaitingOperator !== true) return null;
	return step.firstQuestion.trim() !== "" ? step.firstQuestion : null;
}

/** The operator answered (interactive input, including /whet commands, or an ask dialog): show the agent's own text again. */
export function endOpening(pi: ExtensionAPI): void {
	const cur = getTask()?.current;
	if (!cur?.awaitingOperator) return;
	cur.awaitingOperator = false;
	persist(pi);
}

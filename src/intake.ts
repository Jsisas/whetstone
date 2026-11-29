import type { ExtensionAPI, ExtensionContext, InputEvent } from "@oh-my-pi/pi-coding-agent";
import { startPlanning } from "./commands.ts";
import { endOpening } from "./opening.ts";
import { getTask, isArmed, persist, setArmed } from "./state.ts";
import type { Deps } from "./types.ts";

export const IMAGE_ONLY_TASK = "(task from pasted image)";
/** Input omp handles itself and never sends to the model: slash commands, `!` shell, `$`/`$$` Python. */
const NOT_FOR_MODEL = /^(\/|!|\${1,2}\s)/;

/** One operator reply during planning: counts toward config.planning.minQuestions. */
export function countAnswer(pi: ExtensionAPI): void {
	const task = getTask();
	if (task?.phase !== "planning") return;
	task.planningAnswers++;
	persist(pi);
}

/** Input hook: start an armed task from the operator's message; count planning answers. Never consumes the message. */
export async function onInput(deps: Deps, event: InputEvent, ctx: ExtensionContext): Promise<undefined> {
	if (event.source !== "interactive") return undefined;
	endOpening(deps.pi);
	const text = event.text.trim();
	if (NOT_FOR_MODEL.test(text) || (!text && !event.images?.length)) return undefined;
	if (isArmed()) {
		// the message itself goes to the model unchanged; the brief rides along as a nextTurn message
		if (!(await startPlanning(deps, ctx, text || IMAGE_ONLY_TASK, true))) setArmed(false);
		return undefined;
	}
	countAnswer(deps.pi);
	return undefined;
}

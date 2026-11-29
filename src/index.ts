import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { syncCard } from "./card.ts";
import { registerCommands } from "./commands.ts";
import { refreshConfig } from "./config.ts";
import { onBashResult } from "./debug.ts";
import { onBeforeAgentStart } from "./explain.ts";
import * as git from "./git.ts";
import { countAnswer, onInput } from "./intake.ts";
import { addText, getIndex, stripBlocks } from "./ladder.ts";
import { endOpening, openingQuestion } from "./opening.ts";
import { registerPlanTool } from "./plan-tool.ts";
import { gate, toolsFor } from "./policy.ts";
import { restoreRenderer } from "./render-setting.ts";
import { applyTools, currentStep, getTask, isEnabled, restore, setArmed, setPersistListener } from "./state.ts";
import { prepareMeStep, registerFinishTool } from "./steps.ts";
import type { Deps } from "./types.ts";

/** Hint-ladder level while the operator owns the step (step or debug phase), else null. */
function ladderLevel(): 0 | 1 | 2 | 3 | null {
	const task = getTask();
	if (!task?.current || (task.phase !== "step" && task.phase !== "debug")) return null;
	return currentStep()?.owner === "ME" ? task.current.hintLevel : null;
}

export default function whetstone(pi: ExtensionAPI): void {
	const agentDir = pi.pi?.getAgentDir?.() ?? join(homedir(), ".omp", "agent");
	const deps: Deps = { pi, agentDir, dataDir: join(agentDir, "whetstone"), now: () => Date.now() };

	registerPlanTool(deps);
	registerFinishTool(deps);
	registerCommands(deps);

	const resume = async (_event: unknown, ctx: ExtensionContext) => {
		if (ctx.agent.kind !== "main") return;
		setPersistListener(() => syncCard(ctx.ui, isEnabled() ? getTask() : null));
		const notify = (w: string) => ctx.ui.notify(w, "warning");
		const previous = getTask();
		restore(ctx.sessionManager.getBranch());
		// an arming belongs to the session it was made in
		setArmed(false);
		await refreshConfig(await git.repoRoot(pi, ctx.cwd), agentDir, notify);
		const task = getTask();
		if (!task) {
			if (previous) {
				await applyTools(pi, previous.savedTools);
				await restoreRenderer(pi);
			}
			syncCard(ctx.ui, null);
			return;
		}
		const config = await refreshConfig(task.repoRoot, agentDir, notify);
		await applyTools(pi, toolsFor(task, config));
		const step = currentStep();
		if (step?.owner === "ME" && (task.phase === "step" || task.phase === "debug")) await prepareMeStep(deps, ctx, task, step);
		const where = task.current ? ` at step ${task.current.index + 1}` : "";
		ctx.ui.notify(`Whetstone: resumed task "${task.description}"${where} (${task.phase}).`, "info");
		syncCard(ctx.ui, task);
	};
	pi.on("session_start", resume);
	pi.on("session_switch", resume);

	pi.on("tool_call", (event, ctx) => gate({ toolName: event.toolName, input: event.input as Record<string, unknown> }, ctx, deps));

	pi.on("tool_result", async (event, ctx) => {
		// an answer given through the ask dialog is the operator's reply too
		if (event.toolName === "ask") {
			endOpening(pi);
			// a form omp refused to show, or one the deadline submitted, holds no answer from the operator
			const details = event.details as { answers?: unknown[]; timedOut?: boolean } | undefined;
			if (!event.isError && (details?.answers?.length ?? 0) > 0 && !details?.timedOut) countAnswer(pi);
		}
		if (event.toolName === "read" && ladderLevel() !== null) {
			for (const block of event.content) if (block.type === "text") addText(getIndex(), block.text);
		}
		return onBashResult(event, ctx, deps);
	});

	pi.on("assistant_message", event => {
		const q = openingQuestion();
		if (q !== null) {
			// keep block count and order: the first text block carries the question, later ones are emptied
			let first = true;
			return {
				content: event.message.content.map(b => {
					if (b.type !== "text") return b;
					const text = first ? q : "";
					first = false;
					return { ...b, text };
				}),
			};
		}
		const level = ladderLevel();
		if (level === null) return undefined;
		return {
			content: event.message.content.map(b => (b.type === "text" ? { ...b, text: stripBlocks(b.text, level, getIndex()) } : b)),
		};
	});

	pi.on("before_agent_start", event => onBeforeAgentStart(event));

	pi.on("input", (event, ctx) => onInput(deps, event, ctx));

	pi.registerAssistantTextRenderer(({ text, message }) => {
		// only replies written since the step began: a transcript rebuild must not turn older replies into the question
		const q = openingQuestion();
		if (q !== null && message.timestamp >= getTask()!.current!.startedAt) return q;
		const level = ladderLevel();
		return level === null ? undefined : stripBlocks(text, level, getIndex());
	});
}

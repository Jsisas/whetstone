import { expect, test } from "bun:test";
import { cardLines, WIDGET_KEY } from "../src/card.ts";
import { getTask } from "../src/state.ts";
import type { Phase, PlanStep, TaskState } from "../src/types.ts";
import { makeRepo, makeStub } from "./stub.ts";

const APPROVE = "— Approve and start";

const step = (over: Partial<PlanStep> = {}): PlanStep => ({
	title: "Parse the flag",
	owner: "ME",
	files: ["src/a.ts"],
	estimatedLines: 10,
	verify: "bun test",
	why: "The CLI needs to know the flag was given.",
	done: "--verbose sets verbose to true.",
	firstQuestion: "Where does argv get read today?",
	...over,
});

function task(phase: Phase, steps: PlanStep[], index: number | null = 0): TaskState {
	return {
		id: "t1",
		description: "d",
		summary: "add a verbose flag",
		phase,
		repoRoot: "/r",
		repoKey: "local:r",
		steps,
		current:
			index === null
				? null
				: {
						index,
						startedAt: 0,
						testsLocked: false,
						hintLevel: 0,
						debugger: null,
						hintCount: 0,
						showCount: 0,
						solveCount: 0,
						debugStartedAt: null,
						hintsAtDebugStart: 0,
						baseTree: null,
						awaitingOperator: false,
					},
		returnPhase: null,
		quizResult: null,
		savedTools: [],
		planningAnswers: 0,
	};
}

test("no task or a task still planning has no card", () => {
	expect(cardLines(null)).toBeUndefined();
	expect(cardLines(task("planning", [], null))).toBeUndefined();
});

test("approval lists the plan with each step's why", () => {
	const steps = [step({ title: "A", why: "Because A." }), step({ title: "B", owner: "AI", why: "" })];
	expect(cardLines(task("approval", steps, null))).toEqual(["PLAN · add a verbose flag", "1. YOURS A — Because A.", "2. AI'S B"]);
});

test("a ME step shows why, done, the first question and the next commands", () => {
	expect(cardLines(task("step", [step(), step({ owner: "AI" })], 0))).toEqual([
		"STEP 1/2 · YOURS · Parse the flag",
		"Why:   The CLI needs to know the flag was given.",
		"Done:  --verbose sets verbose to true.",
		"First: Where does argv get read today?",
		"Stuck? /whet hint   Finished? /whet done",
	]);
});

test("an AI step tells the operator to review when it finishes", () => {
	expect(cardLines(task("step", [step(), step({ owner: "AI", title: "Print" })], 1))).toEqual([
		"STEP 2/2 · AI'S · Print",
		"Why:   The CLI needs to know the flag was given.",
		"Done:  --verbose sets verbose to true.",
		"Review when it finishes: /whet next",
	]);
});

test("debug asks for the cause", () => {
	expect(cardLines(task("debug", [step()], 0))).toEqual([
		"STEP 1/1 · YOURS · Parse the flag",
		"Why:   The CLI needs to know the flag was given.",
		"Done:  --verbose sets verbose to true.",
		"Found the cause? /whet found <cause>",
	]);
});

test("review and quiz ask the operator to stage, then move on", () => {
	const expected = [
		"STEP 1/1 · AI'S · Parse the flag",
		"Why:   The CLI needs to know the flag was given.",
		"Done:  --verbose sets verbose to true.",
		"Stage what you accept, then /whet next",
	];
	expect(cardLines(task("review", [step({ owner: "AI" })], 0))).toEqual(expected);
	expect(cardLines(task("quiz", [step({ owner: "AI" })], 0))).toEqual(expected);
});

test("blank fields are left out", () => {
	expect(cardLines(task("step", [step({ title: "T", why: "", done: " ", firstQuestion: "" })], 0))).toEqual([
		"STEP 1/1 · YOURS · T",
		"Stuck? /whet hint   Finished? /whet done",
	]);
});

async function approvedMeStep(withWidgets = true) {
	const s = makeStub({ cwd: makeRepo(), ui: [APPROVE, APPROVE] });
	if (!withWidgets) delete s.ctx.ui.setWidget;
	await s.fire("session_start", {});
	await s.command("task tweak a");
	await s.tool("whet_submit_plan", { summary: "s", steps: [step({ title: "T" })] });
	expect(getTask()!.phase).toBe("step");
	return s;
}

test("approving a plan puts the step card above the editor", async () => {
	const s = await approvedMeStep();
	expect(s.widgets.get(WIDGET_KEY)![0]).toBe("STEP 1/1 · YOURS · T");
});

test("/whet off removes the card", async () => {
	const s = await approvedMeStep();
	await s.command("off");
	expect(s.widgets.has(WIDGET_KEY)).toBe(true);
	expect(s.widgets.get(WIDGET_KEY)).toBeUndefined();
});

test("without widget support the card is shown as a note on step entry", async () => {
	const s = await approvedMeStep(false);
	expect(s.notes.some(n => n.msg.startsWith("STEP 1/1"))).toBe(true);
});

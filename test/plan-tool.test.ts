import { expect, test } from "bun:test";
import { DEFAULTS } from "../src/config.ts";
import { planningBrief } from "../src/plan-tool.ts";
import { getTask } from "../src/state.ts";
import { INITIAL_ACTIVE, makeRepo, makeStub, writeFile } from "./stub.ts";

const step = (over: Record<string, unknown> = {}) => ({
	title: "Add the flag",
	owner: "AI",
	files: ["src/a.ts"],
	estimatedLines: 20,
	verify: "bun test",
	why: "w",
	done: "d",
	firstQuestion: "q?",
	...over,
});

async function planning(ui: unknown[] = [], setup?: (repo: string) => void) {
	const repo = makeRepo();
	setup?.(repo);
	const s = makeStub({ cwd: repo, ui });
	await s.command("task add a --verbose flag");
	return s;
}

test("/whet task starts planning with a read-only tool set and the brief", async () => {
	const s = await planning();
	expect(getTask()!.phase).toBe("planning");
	expect(s.active).toContain("whet_submit_plan");
	expect(s.active).not.toContain("edit");
	const brief = s.messages.at(-1);
	expect(brief.content).toStartWith("WHETSTONE PLANNING MODE.");
	expect(brief.content).toEndWith("Task: add a --verbose flag");
	expect(brief.options).toEqual({ deliverAs: "nextTurn", triggerTurn: true });
});

test("a step over the line budget is rejected", async () => {
	const s = await planning();
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step({ estimatedLines: 400 })] });
	expect(r.isError).toBe(true);
	expect(r.text).toBe("WHETSTONE_PLAN_REJECTED: step 1 estimates 400 lines, budget is 150. Fix it and call whet_submit_plan again.");
	expect(getTask()!.phase).toBe("planning");
});

test("an absolute path is rejected as outside the repository", async () => {
	const s = await planning();
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step({ files: ["/etc/passwd"] })] });
	expect(r.text).toStartWith('WHETSTONE_PLAN_REJECTED: step 1: "/etc/passwd" is outside the repository.');
});

for (const field of ["why", "done", "firstQuestion"]) {
	test(`a step with a blank ${field} is rejected`, async () => {
		const s = await planning();
		const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step({ [field]: "  " })] });
		expect(r.isError).toBe(true);
		expect(r.text).toBe(`WHETSTONE_PLAN_REJECTED: step 1 needs a non-empty ${field}. Fix it and call whet_submit_plan again.`);
		expect(getTask()!.phase).toBe("planning");
	});
}

test("the planning brief asks for why, done and firstQuestion", async () => {
	const s = await planning();
	const brief: string = s.messages.at(-1).content;
	expect(brief).toContain("why");
	expect(brief).toContain("done");
	expect(brief).toContain("firstQuestion");
});

test("an AI step touching core paths is flipped to ME", async () => {
	const s = await planning(["— Approve and start", "— Approve and start"], repo => writeFile(repo, ".omp/whetstone.yml", 'corePaths: ["src/core/**"]\n'));
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step({ files: ["src/core/engine.ts"] })] });
	expect(r.isError).toBe(false);
	expect(r.text).toContain("Step 1 is now ME: it touches core paths.");
	expect(getTask()!.steps[0]!.owner).toBe("ME");
});

test("approving starts step 1 and returns its brief", async () => {
	const s = await planning(["— Approve and start", "— Approve and start"]);
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step()] });
	expect(r.text).toStartWith("Plan approved.");
	expect(r.text).toContain("WHETSTONE — STEP 1/1 IS YOURS: Add the flag");
	expect(getTask()!.phase).toBe("step");
	expect(s.active).toContain("edit");
	expect(s.active).toContain("whet_finish_step");
});

test("flipping an owner in the picker changes the step", async () => {
	const s = await planning(["1. AI  Add the flag  (src/a.ts)", "— Approve and start", "— Approve and start"]);
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step()] });
	expect(r.text).toContain("Operator set step 1 to ME.");
	expect(r.text).toContain("IS THE OPERATOR'S");
});

test("cancelling ends the task and restores the operator's tools", async () => {
	const s = await planning(["— Cancel task"]);
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step()] });
	expect(r.text).toBe("WHETSTONE: task cancelled by the operator. Stop working on it.");
	expect(getTask()).toBeNull();
	expect(s.active).toEqual(INITIAL_ACTIVE);
});

test("dismissing the picker sends the plan back to planning instead of cancelling", async () => {
	const s = await planning([undefined]);
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step()] });
	expect(r.isError).toBe(true);
	expect(r.text).toStartWith("WHETSTONE_PLAN_REJECTED: the operator closed the plan picker");
	expect(getTask()!.phase).toBe("planning");
});

const floor = (repo: string) => writeFile(repo, ".omp/whetstone.yml", "planning:\n  minQuestions: 2\n");
const answer = (text: string) => ({ type: "input", text, source: "interactive" });
const ANSWERED = { answers: [{ question: "q", answer: "a" }] };
const askResult = (isError: boolean, details: Record<string, unknown> = ANSWERED) => ({
	toolName: "ask",
	input: {},
	content: [{ type: "text", text: "a" }],
	details,
	isError,
});

test("a plan before the minimum number of answers is rejected", async () => {
	const s = await planning([], floor);
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step()] });
	expect(r.isError).toBe(true);
	expect(r.text).toBe(
		"WHETSTONE_PLAN_REJECTED: the operator has answered 0 of the 2 questions required before a plan; keep interviewing them, one question at a time. Fix it and call whet_submit_plan again.",
	);
	expect(getTask()!.phase).toBe("planning");
});

test("chat replies and ask answers both count toward the minimum", async () => {
	const s = await planning(["— Approve and start", "— Approve and start"], floor);
	await s.fire("input", answer("only on 5xx"));
	await s.fire("tool_result", askResult(false));
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step()] });
	expect(r.isError).toBe(false);
	expect(getTask()!.phase).toBe("step");
});

test("a failed ask does not count as an answer", async () => {
	const s = await planning([], floor);
	await s.fire("input", answer("only on 5xx"));
	await s.fire("tool_result", askResult(true));
	const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step()] });
	expect(r.text).toStartWith("WHETSTONE_PLAN_REJECTED: the operator has answered 1 of the 2 questions");
});

for (const [name, details] of [
	["with no answers", { answers: [] }],
	["that timed out", { ...ANSWERED, timedOut: true }],
] as const) {
	test(`an ask result ${name} does not count as an answer`, async () => {
		const s = await planning([], floor);
		await s.fire("input", answer("only on 5xx"));
		await s.fire("tool_result", askResult(false, details));
		const r = await s.tool("whet_submit_plan", { summary: "s", steps: [step()] });
		expect(r.text).toStartWith("WHETSTONE_PLAN_REJECTED: the operator has answered 1 of the 2 questions");
	});
}

test("the planning brief sets the interview rules and the floor", () => {
	const brief = planningBrief("x", DEFAULTS);
	expect(brief).toContain("one question at a time");
	expect(brief).toContain("answered 5 questions");
	expect(planningBrief("x", { ...DEFAULTS, planning: { minQuestions: 0 } })).not.toContain("rejected until");
});

test("a brief without a description points at the operator's message", () => {
	expect(planningBrief(null, DEFAULTS)).toEndWith("Task: the operator's message below, including any images it carries.");
});

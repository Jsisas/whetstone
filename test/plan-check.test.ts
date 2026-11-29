import { expect, test } from "bun:test";
import { join } from "node:path";
import { readLog } from "../src/log.ts";
import { getTask } from "../src/state.ts";
import { makeRepo, makeStub } from "./stub.ts";

const APPROVE = "— Approve and start";
const BACK = "— Back to plan";
const WHY = "The parser must exist before the output can use it.";
const QUESTION = JSON.stringify({ question: "Why first?" });
const CORRECT = JSON.stringify({ correct: true, explanation: "Yes, it unblocks step 2." });
const WRONG = JSON.stringify({ correct: false, explanation: "No." });

async function submit(ui: unknown[], ephemeral: string[] | null) {
	const s = makeStub({ cwd: makeRepo(), ui, ephemeral });
	await s.fire("session_start", {});
	await s.command("task add a verbose flag");
	const r = await s.tool("whet_submit_plan", {
		summary: "s",
		steps: [{ title: "Parse", owner: "ME", files: ["src/a.ts"], estimatedLines: 5, verify: "true", why: WHY, done: "d", firstQuestion: "q?" }],
	});
	const checks = (await readLog(join(s.agentDir, "whetstone"))).filter(r => r.event === "plan_check").map(r => r.result);
	return { s, r, checks };
}

test("a correct answer teaches and starts the step", async () => {
	const { s, checks } = await submit([APPROVE, "because"], [QUESTION, CORRECT]);
	expect(getTask()!.phase).toBe("step");
	expect(s.notes.map(n => n.msg)).toContain("Whetstone: Yes, it unblocks step 2.");
	expect(s.prompts[0]).toContain(WHY);
	expect(checks).toEqual(["correct"]);
});

test("a wrong answer explains and lets the operator go back to the plan", async () => {
	const { checks } = await submit([APPROVE, "dunno", BACK, "— Cancel task"], [QUESTION, WRONG]);
	expect(getTask()).toBeNull();
	expect(checks).toEqual(["wrong"]);
});

test("the question and explanation sit below the dialog heading so long text wraps instead of being cut off", async () => {
	const { s } = await submit([APPROVE, "dunno", BACK, "— Cancel task"], [QUESTION, WRONG]);
	expect(s.dialogs[1]).toBe("Plan check\nWhy first?");
	expect(s.dialogs[2]).toBe("Not quite\nNo.");
});

test("going back and approving again asks a fresh question", async () => {
	const { s, checks } = await submit([APPROVE, "x", BACK, APPROVE, "y"], [QUESTION, WRONG, QUESTION, CORRECT]);
	expect(getTask()!.phase).toBe("step");
	expect(s.prompts.filter(p => p.includes('{"question":"..."}'))).toHaveLength(2);
	expect(checks).toEqual(["wrong", "correct"]);
});

test("an empty answer is graded as no answer and never blocks approval", async () => {
	const { s, checks } = await submit([APPROVE, "", APPROVE], [QUESTION, WRONG]);
	expect(getTask()!.phase).toBe("step");
	expect(s.prompts[1]).toContain("(no answer)");
	expect(checks).toEqual(["empty"]);
});

test("without side turns the operator sees each step's why before starting", async () => {
	const { checks } = await submit([APPROVE, APPROVE], null);
	expect(getTask()!.phase).toBe("step");
	expect(checks).toEqual(["unavailable"]);
});

test("unparsable replies fall back to the why list", async () => {
	const { checks } = await submit([APPROVE, APPROVE], ["not json", "still not json"]);
	expect(getTask()!.phase).toBe("step");
	expect(checks).toEqual(["unavailable"]);
});

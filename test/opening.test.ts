import { expect, test } from "bun:test";
import { openingQuestion } from "../src/opening.ts";
import { __resetForTests, getTask, restore } from "../src/state.ts";
import { makeRepo, makeStub } from "./stub.ts";

const APPROVE = "— Approve and start";
const Q = "What does become do?";

async function approved(owner: "ME" | "AI", ui: unknown[] = [APPROVE, APPROVE]) {
	const s = makeStub({ cwd: makeRepo(), ui });
	await s.fire("session_start", {});
	await s.command("task tweak a");
	const r = await s.tool("whet_submit_plan", {
		summary: "s",
		steps: [{ title: "T", owner, files: ["src/a.ts"], estimatedLines: 1, verify: "true", why: "w", done: "d", firstQuestion: Q }],
	});
	expect(getTask()!.phase).toBe("step");
	return { s, r };
}

const reply = (...content: unknown[]) => ({ message: { content } });

test("a ME step's first reply is replaced by its first question, on screen too", async () => {
	const { s } = await approved("ME");
	expect(await s.fire("assistant_message", reply({ type: "text", text: "Replace X with Y" }))).toEqual({ content: [{ type: "text", text: Q }] });
	expect(s.renderer!({ text: "Replace X with Y", message: { timestamp: Date.now() } })).toBe(Q);
});

test("replies written before the step started keep their text on screen", async () => {
	const { s } = await approved("ME");
	const before = getTask()!.current!.startedAt - 1;
	expect(s.renderer!({ text: "Here is the plan.", message: { timestamp: before } })).toBe("Here is the plan.");
});

test("an answer given through the ask tool ends the opening", async () => {
	const { s } = await approved("ME");
	await s.fire("tool_result", { toolName: "ask", input: {}, content: [{ type: "text", text: "only line 2" }], isError: false });
	expect(getTask()!.current!.awaitingOperator).toBe(false);
	expect(openingQuestion()).toBeNull();
});

test("the replacement keeps block count, order and non-text blocks", async () => {
	const { s } = await approved("ME");
	const call = { type: "toolCall", id: "c1", name: "read", arguments: { path: "src/a.ts" } };
	const r = await s.fire("assistant_message", reply({ type: "text", text: "a" }, call, { type: "text", text: "b" }));
	expect(r.content).toHaveLength(3);
	expect(r.content[0]).toEqual({ type: "text", text: Q });
	expect(r.content[1]).toBe(call);
	expect(r.content[2]).toEqual({ type: "text", text: "" });
});

test("only interactive operator input ends the opening", async () => {
	const { s } = await approved("ME");
	await s.fire("input", { type: "input", text: "x", source: "rpc" });
	expect(getTask()!.current!.awaitingOperator).toBe(true);
	await s.fire("input", { type: "input", text: "x", source: "interactive" });
	expect(getTask()!.current!.awaitingOperator).toBe(false);
	const r = await s.fire("assistant_message", reply({ type: "text", text: "You are right that it rebinds the name." }));
	expect(r.content[0].text).toBe("You are right that it rebinds the name.");
});

test("an AI step is not replaced", async () => {
	const { s } = await approved("AI");
	expect(getTask()!.current!.awaitingOperator).toBe(false);
	expect(await s.fire("assistant_message", reply({ type: "text", text: "Editing src/a.ts" }))).toBeUndefined();
	expect(openingQuestion()).toBeNull();
});

test("an AI step flipped to ME in the picker opens with its question", async () => {
	await approved("AI", ["1. AI  T  (src/a.ts)", APPROVE, APPROVE]);
	expect(openingQuestion()).toBe(Q);
});

test("the opening survives a session restore", async () => {
	const { s } = await approved("ME");
	const saved = [...s.entries];
	__resetForTests();
	restore(saved);
	expect(openingQuestion()).toBe(Q);
});

test("the ME brief tells the agent to end its turn with only the first question", async () => {
	const { r } = await approved("ME");
	expect(r.text).toContain(`End your turn with only this question: ${Q}`);
});

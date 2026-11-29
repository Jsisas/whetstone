import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WIDGET_KEY } from "../src/card.ts";
import { readLog } from "../src/log.ts";
import { getTask, isArmed, isEnabled } from "../src/state.ts";
import { makeRepo, makeStub } from "./stub.ts";

const ARM_TEXT = "Whetstone on. Send your task as your next message: type it, or paste text or pictures.";
const ARM_WIDGET = ["WHETSTONE · Send your task as your next message: type it, or paste text or pictures."];
const img = { type: "image", data: "aGk=", mimeType: "image/png" };
const input = (text: string, over: Record<string, unknown> = {}) => ({ type: "input", text, source: "interactive", ...over });

async function armed() {
	const s = makeStub({ cwd: makeRepo() });
	await s.fire("session_start", {});
	await s.command("");
	return s;
}

test("bare /whet arms the next message and shows the arming line", async () => {
	const s = await armed();
	expect(s.lastNote()).toBe(ARM_TEXT);
	expect(s.widgets.get(WIDGET_KEY)).toEqual(ARM_WIDGET);
	expect(isArmed()).toBe(true);
	expect(getTask()).toBeNull();
});

test("bare /whet turns a disabled Whetstone back on", async () => {
	const s = makeStub({ cwd: makeRepo() });
	await s.command("off");
	await s.command("");
	expect(isEnabled()).toBe(true);
	expect(isArmed()).toBe(true);
	const events = (await readLog(join(s.agentDir, "whetstone"))).map(r => r.event);
	expect(events).toContain("whet_on");
});

test("bare /whet with an active task shows the status and does not arm", async () => {
	const s = makeStub({ cwd: makeRepo() });
	await s.command("task x");
	await s.command("");
	expect(s.lastNote()).toEndWith("Run /whet help for the workflow.");
	expect(isArmed()).toBe(false);
});

test("bare /whet outside a git repository errors and does not arm", async () => {
	const s = makeStub({ cwd: mkdtempSync(join(tmpdir(), "whet-nogit-")) });
	await s.command("");
	expect(s.lastNote()).toBe("WHETSTONE: not inside a git repository.");
	expect(isArmed()).toBe(false);
});

test("the next interactive message starts the task and keeps its text and images", async () => {
	const s = await armed();
	expect(await s.fire("input", input("add retry", { images: [img] }))).toBeUndefined();
	const task = getTask()!;
	expect(task.description).toBe("add retry");
	expect(task.phase).toBe("planning");
	expect(task.planningAnswers).toBe(0);
	const brief = s.messages.at(-1);
	expect(brief.options).toEqual({ deliverAs: "nextTurn" });
	expect(brief.content).toEndWith("Task: the operator's message below, including any images it carries.");
	expect(s.widgets.get(WIDGET_KEY)).toBeUndefined();
	expect(isArmed()).toBe(false);
});

test("a slash command while armed passes through and keeps the arming", async () => {
	const s = await armed();
	await s.fire("input", input("/whet status"));
	expect(getTask()).toBeNull();
	expect(isArmed()).toBe(true);
});

test("an empty message while armed starts nothing and keeps the arming", async () => {
	const s = await armed();
	await s.fire("input", input("   "));
	expect(getTask()).toBeNull();
	expect(isArmed()).toBe(true);
});

test("a message of only pasted images starts a task with a placeholder description", async () => {
	const s = await armed();
	await s.fire("input", input("", { images: [img] }));
	expect(getTask()!.description).toBe("(task from pasted image)");
});

test("after the task starts, the next message is an answer, not a new task", async () => {
	const s = await armed();
	await s.fire("input", input("add retry"));
	const id = getTask()!.id;
	await s.fire("input", input("only on 5xx"));
	expect(getTask()!.id).toBe(id);
	expect(getTask()!.planningAnswers).toBe(1);
});

test("non-interactive input neither starts nor answers", async () => {
	const s = await armed();
	await s.fire("input", input("add retry", { source: "rpc" }));
	expect(getTask()).toBeNull();
	expect(isArmed()).toBe(true);
	await s.fire("input", input("add retry"));
	await s.fire("input", input("only on 5xx", { source: "extension" }));
	expect(getTask()!.planningAnswers).toBe(0);
});

test("a start that fails disarms so later chat is not swallowed", async () => {
	const s = await armed();
	s.ctx.mode = "rpc";
	await s.fire("input", input("add retry"));
	expect(getTask()).toBeNull();
	expect(s.lastNote()).toBe("WHETSTONE: Whetstone needs the interactive TUI.");
	expect(isArmed()).toBe(false);
});

test("/whet task <desc> still triggers its own turn", async () => {
	const s = makeStub({ cwd: makeRepo() });
	await s.command("task add retry");
	expect(s.messages.at(-1).options).toEqual({ deliverAs: "nextTurn", triggerTurn: true });
});

test("/whet off clears the arming", async () => {
	const s = await armed();
	await s.command("off");
	expect(isArmed()).toBe(false);
	expect(s.widgets.get(WIDGET_KEY)).toBeUndefined();
});

for (const text of ["!git log", "!!ls", "$ print(1)", "$$ x = 2"]) {
	test(`local execution input "${text}" neither starts nor answers`, async () => {
		const s = await armed();
		await s.fire("input", input(text));
		expect(getTask()).toBeNull();
		expect(isArmed()).toBe(true);
		await s.fire("input", input("add retry"));
		await s.fire("input", input(text));
		expect(getTask()!.planningAnswers).toBe(0);
	});
}

test("switching sessions drops the arming", async () => {
	const s = await armed();
	await s.fire("session_switch", {});
	expect(isArmed()).toBe(false);
	await s.fire("input", input("hello"));
	expect(getTask()).toBeNull();
});

import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toRepoRel } from "../src/policy.ts";
import { getTask, startStep, startTask } from "../src/state.ts";
import { DEFAULTS } from "../src/config.ts";
import { makeRepo, makeStub, writeFile } from "./stub.ts";

/** A repo reached through a symlink: `real` is what git reports, `link` is the cwd a host may hand over. */
function linkedRepo(files?: Record<string, string>) {
	const real = realpathSync(makeRepo(files));
	const link = join(realpathSync(mkdtempSync(join(tmpdir(), "whet-link-"))), "repo");
	symlinkSync(real, link);
	return { real, link };
}

test("a path under a symlinked cwd is inside the repository git reports", () => {
	const { real, link } = linkedRepo();
	expect(toRepoRel(real, link, "src/a.ts")).toBe("src/a.ts");
	expect(toRepoRel(real, link, `${link}/src/a.ts`)).toBe("src/a.ts");
	expect(toRepoRel(link, real, `${real}/src/a.ts`)).toBe("src/a.ts");
});

test("a new file in a new directory under a symlinked cwd is inside the repository", () => {
	const { real, link } = linkedRepo();
	expect(toRepoRel(real, link, "src/new/deep/x.ts")).toBe("src/new/deep/x.ts");
});

test("a path outside the repository stays outside through a symlinked cwd", () => {
	const { real, link } = linkedRepo();
	expect(toRepoRel(real, link, "../elsewhere.ts")).toBeNull();
	expect(toRepoRel(real, link, "/etc/passwd")).toBeNull();
	expect(toRepoRel(real, link, ".")).toBeNull();
});

test("alwaysOn blocks a protected path when the cwd is a symlink to the repo", async () => {
	const { real, link } = linkedRepo();
	writeFile(real, ".omp/whetstone.yml", "alwaysOn: true\n");
	const s = makeStub({ cwd: link });
	expect(await s.fire("tool_call", { toolName: "write", input: { path: ".github/workflows/ci.yml" } })).toEqual({
		block: true,
		reason: "WHETSTONE: .github/workflows/ci.yml is protected. Edit it yourself.",
	});
});

test("an AI step may write and finish its declared file when the cwd is a symlink to the repo", async () => {
	const { real, link } = linkedRepo();
	const s = makeStub({ cwd: link });
	startTask({ id: "t1", description: "d", repoRoot: real, repoKey: "local:r", savedTools: [] });
	getTask()!.steps = [{ title: "t", owner: "AI", files: ["src/a.ts"], estimatedLines: 5, verify: "true", why: "w", done: "d", firstQuestion: "q?" }];
	startStep(0, DEFAULTS, Date.now());
	expect(await s.fire("tool_call", { toolName: "write", input: { path: "src/a.ts" } })).toBeUndefined();
	writeFile(real, "src/a.ts", "export const a = 2;\n");
	const r = await s.tool("whet_finish_step", { summary: "s", filesChanged: ["src/a.ts"] });
	expect(r.text).toBe("Step finished. Stop here; the operator reviews and stages now.");
});

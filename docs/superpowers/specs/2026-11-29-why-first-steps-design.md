# Why-first steps: make Whetstone give the operator the reason before the work

## Intent

The operator uses AI to write code but loses understanding and control of what lands: edits arrive faster than they can be absorbed, and results get accepted without being understood. Whetstone exists to prevent that, but in both real tasks so far (2026-11-26 ground-control, 2026-11-29 ground-station-provisioning) the operator stopped at step 1 and never reached a quiz. In their words: "I did not understand what I needed to do. The AI just told me to replace X with Y. I was not sure why I should do it." They also did not understand the plan when they approved it.

Root causes in the current code:

- `whet_submit_plan` (`src/plan-tool.ts`) records per step only `title`, `owner`, `files`, `estimatedLines`, `verify`. No step says why it exists or what done looks like in plain words.
- The approval picker shows one line per step (`1. ME title (files)`), so the operator approves a plan whose reasoning they never see.
- `meBrief` (`src/steps.ts`) and the `me` addendum (`src/explain.ts`) ask the agent to "ask what they plan to do first". That is advice only; on 2026-11-29 the agent opened step 1 with a table of lines to change.
- Nothing on screen says where the operator is or what to do next; once the brief scrolls away, only `/whet status` recovers it.
- Understanding is checked only at the end of a step (`runQuiz`), which neither task reached.

## Goals

- The operator understands the plan before approving it.
- Every step, at its start, shows the operator why it exists, what done looks like, and the first concrete thing to do.
- In an operator-owned (ME) step, the operator thinks before being told: the agent's opening is a question, not instructions.
- Where the operator is in the task stays visible without a command.

## Non-goals

- A new plugin. The earlier design discussion arrived at "explain-back gate plus small steps", which is Whetstone's existing design; the fix belongs here.
- Changing the end-of-step quiz, budgets, the hint ladder, debug mode, policy or git handling.
- The `/whet done` untracked/git-ignored files bug from 2026-11-26: already fixed in `8e29779`.

## Anti-goals

- Walls of text: the card and the plan check must stay short.
- More commands to remember: no new `/whet` commands.
- Blocking the operator on a wrong answer: the plan check teaches, it never refuses approval.

## Constraints

- omp extension API as used today: `ctx.ui.select`, `ctx.ui.editor`, `ctx.ui.notify`, `ctx.runEphemeralTurn`, `pi.on("assistant_message")`, `pi.registerAssistantTextRenderer`, `pi.on("input")`, and `ctx.ui.setWidget(key, lines, { placement: "aboveEditor" })` (string arrays show up to 10 lines; `undefined` removes it).
- Hosts without side turns or widgets must still work (fallbacks below), as `runQuiz` already does.
- Task state persists in the session (`persist`/`restore` in `src/state.ts`); sessions saved before this change must still resume.

## Approaches

1. **New plugin (explain-back gate + small steps).** Rejected: duplicates Whetstone's plan, budgets, quiz and hint ladder.
2. **Prompt-only fix in Whetstone.** Tell the agent harder to explain why and ask first. Rejected: that is what failed; the agent ignored the existing instruction.
3. **Structural fix in Whetstone (chosen by the operator).** The plan carries the reasons as data; Whetstone, not the agent, shows them; and the opening of a ME step is enforced by the same mechanism that already withholds code in ME steps.

## Design

### 1. Plan schema: every step carries its reason

`whet_submit_plan` step objects gain three required strings:

| Field | Meaning | Example |
| --- | --- | --- |
| `why` | One or two sentences: why this step exists, in terms of the task's goal | "Seven tasks repeat `become: true`; one play-level setting says 'this play runs as root' in one place." |
| `done` | What is observably true when the step is finished, in plain words (distinct from the `verify` command) | "ansible-lint passes and the emulated deploy still works." |
| `firstQuestion` | The question that opens the step if the operator owns it: makes them look at the code and think, answerable in a sentence | "Open ground-control.yml lines 6–10. What does `become` do?" |

`firstQuestion` is required on every step, not only ME steps, because the operator can flip owners in the picker and `corePaths` can flip AI steps to ME.

`validatePlan` rejects a step with an empty `why`, `done` or `firstQuestion`. `planningBrief` gains one rule describing the three fields. `PlanStep` in `src/types.ts` gains the fields; `restore` tolerates their absence in sessions saved before this change (the card omits missing lines).

### 2. Approval shows the reasons and checks the plan was understood

- While the approval picker is open, a widget above the editor shows the summary and each step as `N. OWNER title — why`. The picker rows stay as they are (owner flipping unchanged). The widget is removed when the picker closes. *Designer's call:* whether an open `select` leaves the widget visible is not documented; the TUI end-to-end test checks it. If the widget is hidden, show the same lines in a `ctx.ui.custom` view the operator dismisses before the picker opens.
- Choosing **Approve and start** runs a plan check before the task starts:
  1. A side turn writes one question about the plan's structure (ordering, dependency, or what breaks without a step), answerable in a sentence or two, from the summary and the steps' `why`/`done`.
  2. The operator answers in an editor prompt (`ctx.ui.editor`). An empty answer counts as "don't know".
  3. A side turn grades it and writes one or two sentences of explanation.
  4. Correct: a short `notify` and the task starts. Wrong or empty: the explanation is shown in a select with **Approve and start** and **Back to plan**; Back returns to the picker (owners can be flipped, the plan rejected).
- Without side turns, or when the question or grading side turn fails (throws, or `askJson` still gets no usable reply after its retry): no question or grade is used; the select shows the steps' `why` lines with **Approve and start** / **Back to plan**. Approval never gets stuck on a model failure.
- Each **Approve and start** attempt generates a fresh question; going Back and approving again does not reuse the old one.
- Logged as a new `plan_check` event: `{ result: "correct" | "wrong" | "empty" | "unavailable" }`, where `unavailable` covers both no side turns and a failed side turn.
- The check reuses `askJson`/`parseJsonReply` from `src/quiz.ts` (export what is needed) rather than a second JSON-over-side-turn implementation.

### 3. Step card, pinned above the editor

At step entry (`enterStep`) and on resume, Whetstone sets a widget (key `whetstone-step`):

```text
STEP 1/3 · YOURS · Set become once in ground-control.yml
Why:   Seven tasks repeat become: true; one play-level setting says this play runs as root
Done:  ansible-lint passes and the emulated deploy still works
First: Open ground-control.yml lines 6–10. What does become do?
Stuck? /whet hint   Finished? /whet done
```

- `YOURS` for ME steps, `AI'S` for AI steps. AI steps omit `First:`; their last line is `Review when it finishes: /whet next`.
- In debug and review/quiz phases the last line names that phase's next command (`/whet found <cause>`, `/whet next`).
- The card is cleared when the task ends, is cancelled, or `/whet off` runs.
- The card is built by a pure function `stepCard(task): string[]` so it can be unit-tested.
- Without widget support the card is sent once as a `notify` at step entry.

### 4. A ME step opens with the question, enforced

- Entering a ME step sets `current.awaitingOperator = true` (persisted in `StepState`).
- While it is true, assistant text in that step is replaced by the step's `firstQuestion`: the `assistant_message` hook rewrites history and the assistant text renderer rewrites the streaming display. This is the same pair of hooks the hint ladder already uses in `src/index.ts`, applied before ladder stripping.
- The ME brief returned from the plan tool and from `/whet next` tells the agent to end its turn with only the first question, so the replacement is normally a no-op; the hook is the guarantee for history and the next provider request.
- On screen the guarantee is best-effort, as for the hint ladder today: it depends on the assistant text renderer. When `enableRenderer` fails, Whetstone warns and continues (the existing `prepareMeStep` precedent) rather than blocking the step.
- The flag clears on the operator's next submission in the main session (`input` event, `source: "interactive"`), including `/whet` commands, since asking for a hint is engaging with the step. The `.`/`c` continue shortcuts bypass `input` and do not clear it: continuing without answering just gets the question again.
- The `me` addendum in `src/explain.ts` is updated: after the operator answers, respond to their answer first (what was right, what was missing), then explain the why and point at files and lines; never hand over a list of edits.

## Testing

- Unit (bun test, existing `test/stub.ts`):
  - `validatePlan` rejects missing or empty `why`/`done`/`firstQuestion`.
  - `stepCard` output for ME, AI, debug and review phases, and for a pre-change step without the new fields.
  - Plan check: correct, wrong then Back, wrong then Approve, empty, and no-side-turn paths.
  - `awaitingOperator`: text replaced while set, cleared by an interactive `input`, untouched for AI steps.
  - State restore of a session saved without the new fields.
- `bun run check` passes.
- End to end in the real TUI with the `whetstone-tui-e2e` skill: the card is visible after approval, and the agent's first ME-step message is exactly the first question.

## Left to the builder

- Exact widget wording and truncation of long `why` lines to the 10-line cap.
- Side-turn prompt wording for the plan question and grading, following `questionPrompt`/`gradePrompt` style.
- README updates: the workflow section and the plan field descriptions.

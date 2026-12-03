# Tool dependency graph: Google Super + GitHub

**Open `out/graph.html`** in a browser. Pick any tool to see each input it needs and where that input can come from, up to 3 hops back. "Show whole graph" draws everything.

## Run it

```bash
bun install
bun run src/fetch.ts          # raw tool catalogs -> data/
bun run src/fetch_missing.ts  # GitHub has ~1,300 tools; the SDK listing stops at 1,000
bun run src/build.ts          # -> out/graph.json
bun run src/eval.ts           # -> out/eval.md
bun run src/viz.ts            # -> out/graph.html
```

## What it produces

1,660 non-deprecated tools (541 Google Super, 1,119 GitHub) and 2,734 edges. Every edge records the
input it fills, the exact output field that fills it (e.g. `data.threads[].id`) and a score.

Each required input gets one of four labels:

| Label | Meaning | Count |
|---|---|---|
| resolvable | another tool's output can supply it, so the agent should call that tool first | 962 |
| context | needed by a large share of the toolkit (GitHub `owner`, `repo`, `org`): ask the user once instead of drawing an edge into half the graph | 1,390 |
| user | content only the user can give (message body, title, a start time) | 782 |
| unresolved | looks like an id, but no tool in these two toolkits outputs it | 187 |

## How edges are found

1. **One vocabulary for inputs and outputs.** Input names and flattened output paths are both reduced to an
   `entity_attribute` key: `thread_id`, `threadId` and `data.threads[].id` all become `thread_id`;
   `issue_number` matches `data.issues[].number`. Aliases cover the cases where names differ but the thing is
   the same: a Sheets `spreadsheet_id` is a Drive file id, a git `ref`/`branch` is a branch name, a
   `commit_id` is a commit sha, a `recipient_email` comes from Contacts.
2. **Score each candidate producer** and keep the top 3:
   - list / search / find tools rank above get, and get above create
   - **an id buried inside another entity's list is penalised** (PR numbers inside workflow runs: nobody
     queries CI to find a PR)
   - **the field must belong to the same entity** (a codespace's `git_status.ref` is not how you find a branch)
   - same-subtype bonus and cross-subtype penalty for Drive files (a folder search doesn't give you a spreadsheet)
   - producers that need fewer ids themselves rank higher
   - a tool that needs the same value it would produce is dropped (circular), and cross-toolkit matches are
     dropped (GitHub issue "events" are not Calendar events)
3. **Untyped outputs.** 45 edges come from tools whose output schema is empty (e.g. Contacts' search
   people). For those the producer is inferred from the tool name and the edge is marked `inferred` so it
   can be checked separately.
4. Optional inputs with a default (Gmail `user_id = "me"`) are not dependencies. Optional id-like inputs
   (an email's `recipient_email`) are kept at lower weight, because the README's own example depends on one.

## Eval

`eval/ground_truth.json` is a hand-labelled set of 31 checks, written to include the traps rather than only
the easy cases:

- **must include** (20): e.g. reply-to-thread gets `thread_id` from list threads; send-email gets
  `recipient_email` from Contacts; comment-on-issue gets `issue_number` from list issues; merge-PR gets
  `pull_number` from list PRs; branch-protection gets `branch` from list branches
- **must not include** (6): PR numbers from workflow runs, spreadsheets from folder search, branches from
  codespaces, file owners or attendees as a way to look up a person, cross-toolkit name collisions
- **classification** (5): `owner`/`repo` are context, a comment `body` is user input, Gmail `user_id` is not a dependency

**Result: 31/31 pass, 0 cross-toolkit edges, 0 self-loops** (`out/eval.md`). Several rules above were added
because an earlier run failed a check or showed up wrong in a random sample of edges (codespace refs,
"branches" singularised to "branche", task-list naming).

## Known limits / next steps

- **Scores are heuristic.** The eval covers the patterns I expect to matter most, not every edge. Next step: an
  LLM judge over the top edge per input (does this producer realistically give you this value?), scored
  against the same ground truth so it has to beat the deterministic baseline.
- **187 unresolved inputs** are mostly ids no listed tool returns (Copilot space numbers, custom image ids,
  migration ids). Some may be fixable with more aliases; some genuinely need the user.
- Context values (`owner`, `repo`) have suggested resolvers (list the user's repos and orgs) shown in the
  viewer but not drawn as edges.

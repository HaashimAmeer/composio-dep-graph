# Tool dependency graph: Google Super + GitHub

**Open `out/graph.html`** in a browser (built from the Claude-reviewed graph, `out/graph.judged.json`). Pick any tool to see each input it needs and where that input can come from, up to 3 hops back. "Show whole graph" draws everything.

## Run it

```bash
bun install
bun run src/fetch.ts          # raw tool catalogs -> data/
bun run src/fetch_missing.ts  # GitHub has ~1,300 tools; the SDK listing stops at 1,000
bun run src/build.ts          # -> out/graph.json
bun run src/eval.ts           # -> out/eval.md
bun run src/judge.ts          # Claude review -> out/graph.judged.json (needs Claude Code logged in)
bun run src/eval.ts out/graph.judged.json
bun run src/viz.ts out/graph.judged.json   # -> out/graph.html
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

## Second pass: Claude as a judge

Name matching can't tell a real dependency from a coincidence, so `src/judge.ts` sends every input that has
candidate producers (1,076) to Claude (Opus 4.5 via Claude Code headless, 20 per call) and asks which
candidates an agent would realistically call. **Claude can only drop or reorder candidates, never add one**,
so every remaining edge still points at a concrete output field.

| | Rules only | Rules + Claude |
|---|---|---|
| Edges | 2,734 | 1,825 |
| Eval checks | 31/31 | 31/31 |
| Required inputs with a producer | 962 | 873 |

Cuts it made that the rules couldn't: REST numeric user ids offered for a GraphQL `userId`; secret-encryption
public keys offered as deploy keys; Drive labels offered for Gmail labels; a "create" tool offered as the way
to find something you're about to delete; Contacts `resourceName` offered for a Google Ads resource. 109
inputs lost all their candidates and are now marked unresolved, which is more honest than a wrong edge.
Each input keeps Claude's one-line reason, shown in the viewer.

## Known limits / next steps

- **The eval covers the patterns I expect to matter most, not every edge.** Both passes score 31/31, so the set
  doesn't yet separate them; the next step is labelling a random sample of judged-out edges to measure how
  often Claude's cuts are right.
- **187 unresolved inputs** are mostly ids no listed tool returns (Copilot space numbers, custom image ids,
  migration ids). Some may be fixable with more aliases; some genuinely need the user.
- Context values (`owner`, `repo`) have suggested resolvers (list the user's repos and orgs) shown in the
  viewer but not drawn as edges.

# Tool dependency graph - Google Super + GitHub

Open `out/graph.html`. It starts on the whole web - every tool with a dependency, colored by app, with the biggest "first step" tools listed. Click any dot (or search, or hit an example button) and the web stays put: everything else fades, that action's chain of prerequisites lights up, and the side panel shows the plan. The layout is computed at build time so the page loads instantly; app names in the legend toggle apps on and off, and "Zoom to fit" brings the whole web back. It shows the plan an agent would follow - what to ask the user, which tools to run first - next to the graph, and **Play the plan** walks through it step by step.

**Heads up:** the OpenRouter key from `scaffold.sh` didn't work for me. The key endpoint returned "Invalid API key" for my Composio key - and for a made-up one too, so I couldn't tell which side the problem was on. Rather than skip the LLM part, I used my own Claude (Opus 4.5 through my Claude Code login) for the judge pass below.

## The short version

Before an agent runs an action, every input it needs falls into one of four buckets:

- **Another action can fetch it.** Reply-to-thread needs a `thread_id`, and list-threads gives you one.
- **It's context you ask for once.** GitHub's `owner`, `repo` and `org` show up in about half of GitHub's tools. Drawing an edge for them everywhere just buries the edges that matter, so I treat them as "ask the user once."
- **Only the user can give it** - an email body, an event's start time.
- **Nothing in these two toolkits produces it.** I'd rather say that than draw a wrong edge.

Across 1,660 tools (541 Google Super, 1,119 GitHub) that's 873 inputs another tool can fetch, 1,390 context, 782 user-supplied and 276 with no source. The final graph has 1,825 edges, and every one points at the exact output field it comes from (e.g. `data.threads[].id`).

## How I built it

I built this the way I normally work: I set the approach and what "good" meant, AI agents wrote the code, and I reviewed the output and pushed back where edges looked wrong.

**Pass 1 is plain rules.** I turned input names and output fields into the same vocabulary, so `thread_id`, `threadId` and `data.threads[].id` all mean the same thing. Then I scored each possible producer: list and search tools beat get, get beats create, and simpler tools beat ones that need a bunch of ids themselves. A few rules came straight from looking at bad edges:

- an id buried inside some other object's list doesn't count. GitHub CI runs contain PR numbers, but nobody looks up CI runs to find a PR
- the field has to belong to the right thing - a codespace's git ref isn't how you find a branch, and a folder search doesn't give you a spreadsheet
- no edges across toolkits. GitHub "events" aren't calendar events
- a `recipient_email` comes from Contacts, which is the README's own example

That got 2,734 edges.

**Pass 2 is Claude as a judge.** Name matching can't tell a real dependency from a coincidence, so I had Claude review every input that had candidates and keep only the ones an agent would actually call. It can drop or reorder candidates but can't add new ones, so every edge still traces back to a real output field. It cut the graph to 1,825 edges and caught things my rules didn't - REST user ids offered for a GraphQL `userId`, secret-encryption keys offered as deploy keys, Drive labels mixed up with Gmail labels. 109 inputs lost all their candidates, and I left those marked as no source instead of keeping a wrong edge.

## From graph to plan

The readme's real question is "what do I get from the user, or what do I run first?" So `src/plan.ts` turns the graph into a plan for any tool:

```
bun run src/plan.ts GOOGLESUPER_SEND_EMAIL

Ask the user: what to search for (for SEARCH_PEOPLE)
1. Run SEARCH_PEOPLE (or GET_PEOPLE) -> recipient_email for SEND_EMAIL
2. Run SEND_EMAIL
```

That's the readme's own "send an email to a name" example. Two planning rules I added after reading the first plans:
- if a candidate can search by what the user said (a name, a title), use it first - searching contacts for "Sarah" beats listing every contact
- optional inputs only get planned when nothing is required. Otherwise merging a PR would start with a side quest to search commits

`out/plans.md` has six worked examples (send email, reply to thread, merge a PR, comment on an issue, add a sheet tab, delete a task).

## How I checked it

`eval/ground_truth.json` has 31 targeted checks, written with AI and reviewed by me. They're built from the README's own examples plus the traps I expected, not just the easy wins:

- 20 edges that have to exist (reply-to-thread gets `thread_id` from list-threads, merge-PR gets `pull_number` from list-PRs, send-email gets a recipient from Contacts, ...)
- 6 edges that must not exist (PR numbers from CI runs, spreadsheets from folder search, branches from codespaces, ...)
- 5 classification checks (`owner` and `repo` are context, a comment `body` comes from the user)

Both passes score 31/31, with 0 cross-toolkit edges and 0 self-loops. Some of the rules above exist because an earlier run failed a check - my pluralizer once turned "branches" into "branche," which quietly broke every branch edge.

## What I'd do next

- The 31 checks don't separate the two passes yet. Next I'd hand-label a random sample of the edges Claude cut and measure how often it was right.
- A lot of the 276 no-source inputs are ids no listed tool returns (Copilot space numbers, custom image ids). Some might be fixable with more aliases, some really do need the user.
- `owner`/`repo` have suggested lookups (list my repos, list my orgs) in the viewer, but I didn't draw them as edges.

## Run it

```bash
bun install
bun run src/fetch.ts          # raw tool lists -> data/
bun run src/fetch_missing.ts  # GitHub has ~1,300 tools and the SDK stops at 1,000
bun run src/build.ts          # pass 1 -> out/graph.json
bun run src/judge.ts          # pass 2 (needs Claude Code logged in) -> out/graph.judged.json
bun run src/eval.ts out/graph.judged.json
bun run src/plan.ts           # -> out/plans.md (or pass a tool slug)
bun run src/viz.ts out/graph.judged.json   # -> out/graph.html
```

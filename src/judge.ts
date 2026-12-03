// LLM judge pass over the rule-based graph, using Claude Code in headless mode (`claude -p`).
//
// The rules find candidates by matching names, which can't tell a real dependency from a coincidence.
// Claude reviews each input's candidate producers and keeps only the ones an agent would actually call
// to get that value, best first. It can only drop or reorder candidates, never invent new edges, so
// every edge in the final graph still traces back to a concrete output field.
//
// Run: bun run src/judge.ts   (resumes from out/judge_cache.json if interrupted)
// Then: bun run src/eval.ts out/graph.judged.json && bun run src/viz.ts out/graph.judged.json

import { readFile, writeFile } from "fs/promises";
import { existsSync } from "fs";

const MODEL = process.env.JUDGE_MODEL ?? ""; // empty = whatever model the logged-in Claude Code account defaults to
const BATCH = 20;
const CONCURRENCY = 5;

const g = JSON.parse(await readFile("out/graph.json", "utf-8"));
const tools = new Map<string, any>();
for (const tk of ["googlesuper", "github"]) for (const t of JSON.parse(await readFile(`data/${tk}_tools.json`, "utf-8"))) tools.set(t.slug, t);
const clip = (s: string, n: number) => (s ?? "").replace(/\s+/g, " ").slice(0, n);

// One item per (tool, input) that has candidate producers.
const items: any[] = [];
for (const n of g.nodes) for (const i of n.inputs) {
  if (i.kind !== "resolvable" || !i.producers?.length) continue;
  const t = tools.get(n.id);
  items.push({
    id: `${n.id}.${i.name}`,
    tool: n.id, tool_does: clip(t?.description, 220),
    input: i.name, input_means: clip(t?.inputParameters?.properties?.[i.name]?.description, 200),
    candidates: i.producers.map((p: string) => ({
      tool: p, does: clip(tools.get(p)?.description, 160),
      field: g.edges.find((e: any) => e.from === p && e.to === n.id && e.param === i.name)?.via,
    })),
  });
}

const cachePath = process.env.JUDGE_DRY ? "/tmp/judge_dry_cache.json" : "out/judge_cache.json";
const cache: Record<string, { keep: string[]; reason: string }> = existsSync(cachePath) ? JSON.parse(await readFile(cachePath, "utf-8")) : {};
const todo = items.filter((it) => !cache[it.id]);
console.log(`${items.length} inputs to judge, ${items.length - todo.length} cached, model ${MODEL || "account default"}`);

const PROMPT = `You are reviewing a dependency graph for AI agent tools (Composio: Google Workspace + GitHub).
For each item, an agent wants to call "tool" and needs a value for "input". The candidates are other tools
whose output contains a field that matched by name ("field"). Name matches include coincidences.

For each item, keep ONLY candidates an agent would realistically call to obtain this value for this tool,
ordered best first. Drop candidates where the field is the same name but a different thing (e.g. GitHub
issue "events" vs calendar events, a PR number embedded in a CI run, an attendee's email when you need a
contact's email, a folder when you need a spreadsheet). Keep create-style tools only if creating the thing
is a sensible way to get it. If none are realistic, return an empty list.

Reply with ONLY a JSON array, no prose: [{"id": "...", "keep": ["TOOL_SLUG", ...], "reason": "<12 words max>"}]

Items:
`;

async function judgeBatch(batch: any[]) {
  if (process.env.JUDGE_DRY) { for (const b of batch) cache[b.id] = { keep: b.candidates.slice(0, 1).map((c: any) => c.tool), reason: "dry run" }; return; }
  const proc = Bun.spawn(["claude", "-p", ...(MODEL ? ["--model", MODEL] : []), "--output-format", "text"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  proc.stdin.write(PROMPT + JSON.stringify(batch, null, 0));
  proc.stdin.end();
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  const m = out.match(/\[[\s\S]*\]/);
  if (!m) throw new Error("no JSON in reply: " + out.slice(0, 200));
  for (const r of JSON.parse(m[0])) {
    const item = batch.find((b) => b.id === r.id);
    if (!item) continue;
    const allowed = new Set(item.candidates.map((c: any) => c.tool));
    cache[r.id] = { keep: (r.keep ?? []).filter((k: string) => allowed.has(k)), reason: r.reason ?? "" }; // can't invent edges
  }
  await writeFile(cachePath, JSON.stringify(cache, null, 1));
}

const batches: any[][] = [];
for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
let done = 0;
async function worker() {
  while (batches.length) {
    const b = batches.shift()!;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try { await judgeBatch(b); break; } catch (e: any) { if (attempt === 2) console.error("batch failed:", e.message); }
    }
    done++;
    process.stdout.write(`\rjudged ${Object.keys(cache).length}/${items.length}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log("");

// Apply: keep only judged-in edges, re-ordered by Claude's preference. Unjudged inputs keep the rule-based edges.
const judged = structuredClone(g);
judged.judge = { model: MODEL || "Claude Code default", judged: Object.keys(cache).length, of: items.length };
const keepOrder = new Map<string, number>();
judged.edges = g.edges.filter((e: any) => {
  const c = cache[`${e.to}.${e.param}`];
  if (!c) return true;
  const idx = c.keep.indexOf(e.from);
  if (idx < 0) return false;
  keepOrder.set(`${e.to}.${e.param}.${e.from}`, idx);
  e.judged = true;
  return true;
});
for (const n of judged.nodes) for (const i of n.inputs) {
  const c = cache[`${n.id}.${i.name}`];
  if (!c || i.kind !== "resolvable") continue;
  i.producers = c.keep;
  i.judge_reason = c.reason;
  if (!c.keep.length) i.kind = i.required ? "unresolved" : "user";
}
await writeFile("out/graph.judged.json", JSON.stringify(judged, null, 1));
const dropped = g.edges.length - judged.edges.length;
console.log(`edges: ${g.edges.length} rule-based -> ${judged.edges.length} after judge (${dropped} dropped)`);

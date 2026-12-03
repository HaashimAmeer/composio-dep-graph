// Prints an execution plan for a tool: bun run src/plan.ts GOOGLESUPER_REPLY_TO_THREAD
// With no argument, writes out/plans.md with worked examples.
import { readFile, writeFile } from "fs/promises";
import { existsSync } from "fs";
const { planFor } = require("./plan-core.js");

const file = existsSync("out/graph.judged.json") ? "out/graph.judged.json" : "out/graph.json";
const g = JSON.parse(await readFile(file, "utf-8"));
const edges = g.edges.map((e: any) => [e.from, e.to, e.param, e.score, e.via]);
const short = (s: string) => s.replace(/^(GOOGLESUPER|GITHUB)_/, "");

function render(slug: string) {
  const p = planFor(g.nodes, edges, slug, 3);
  const out: string[] = [`### ${short(slug)}`, ""];
  if (p.askOnce.length) out.push(`Ask once (session context): ${p.askOnce.map((a: any) => `\`${a.text}\``).join(", ")}`, "");
  if (p.askUser.length) out.push(`Ask the user: ${p.askUser.map((a: any) => `\`${a.text}\``).join(", ")}`, "");
  p.steps.forEach((s: any, i: number) => {
    if (s.final) { out.push(`${i + 1}. **Run ${short(s.tool)}**`); return; }
    const feeds = s.feeds.map((f: any) => `\`${f.gives}\`${f.optional ? " (optional)" : ""} for ${short(f.to)} from \`${f.field}\``).join("; ");
    const alt = s.feeds[0].alternatives?.length ? ` (or ${s.feeds[0].alternatives.map(short).join(", ")})` : "";
    out.push(`${i + 1}. Run ${short(s.tool)}${alt} → ${feeds}`);
  });
  return out.join("\n");
}

const arg = process.argv[2];
if (arg) { console.log(render(arg)); }
else {
  const examples = ["GOOGLESUPER_SEND_EMAIL", "GOOGLESUPER_REPLY_TO_THREAD", "GITHUB_MERGE_A_PULL_REQUEST", "GITHUB_CREATE_AN_ISSUE_COMMENT", "GOOGLESUPER_ADD_SHEET", "GOOGLESUPER_DELETE_TASK"];
  const md = ["# Example execution plans", "", `Generated from \`${file}\` by \`bun run src/plan.ts\`. Each plan answers the readme's question: what to get from the user, and which actions to run first.`, "", ...examples.map(render).flatMap((r) => [r, ""])];
  await writeFile("out/plans.md", md.join("\n"));
  console.log(md.join("\n"));
}

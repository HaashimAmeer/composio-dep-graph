// Scores out/graph.json against eval/ground_truth.json and writes out/eval.md.
import { readFile, writeFile } from "fs/promises";
const file = process.argv[2] ?? "out/graph.json";
const g = JSON.parse(await readFile(file, "utf-8"));
const gt = JSON.parse(await readFile("eval/ground_truth.json", "utf-8"));
const N = new Map<string, any>(g.nodes.map((n: any) => [n.id, n]));
const inputsFor = (c: string, p: string) => (N.get(c)?.inputs ?? []).filter((i: any) => p === "*" ? i.kind === "resolvable" : i.name === p);
const lines: string[] = [`# Eval: ${file}${g.judge ? ` (Claude judge: ${g.judge.model}, ${g.judge.judged}/${g.judge.of} inputs)` : " (rules only)"}`, "", `Edges: ${g.edges.length}`, "", "| check | consumer.param | expected | got | result |", "|---|---|---|---|---|"];
let pass = 0, total = 0;
const row = (t: string, cp: string, exp: string, got: string, ok: boolean | null) => { lines.push(`| ${t} | ${cp} | ${exp} | ${got} | ${ok === null ? "SKIP (tool missing)" : ok ? "PASS" : "FAIL"} |`); if (ok !== null) { total++; if (ok) pass++; } };
for (const c of gt.must_include) {
  if (!N.has(c.consumer)) { row("include", `${c.consumer}.${c.param}`, c.expect, "-", null); continue; }
  const prods = inputsFor(c.consumer, c.param).flatMap((i: any) => i.producers ?? []);
  row("include", `${c.consumer}.${c.param}`, c.expect, prods.join(", ") || "none", prods.some((p: string) => new RegExp(c.expect).test(p)));
}
for (const c of gt.must_not) {
  if (!N.has(c.consumer)) { row("exclude", `${c.consumer}.${c.param}`, `not ${c.forbid}`, "-", null); continue; }
  const prods = inputsFor(c.consumer, c.param).flatMap((i: any) => i.producers ?? []);
  row("exclude", `${c.consumer}.${c.param}`, `not /${c.forbid}/`, prods.join(", ") || "none", !prods.some((p: string) => new RegExp(c.forbid).test(p)));
}
for (const c of gt.kind) {
  if (!N.has(c.consumer)) { row("kind", `${c.consumer}.${c.param}`, c.kind, "-", null); continue; }
  const i = inputsFor(c.consumer, c.param)[0];
  const got = i ? i.kind : "absent";
  row("kind", `${c.consumer}.${c.param}`, c.kind, got, got === c.kind);
}
const cross = g.edges.filter((e: any) => e.from.split("_")[0] !== e.to.split("_")[0]).length;
const self = g.edges.filter((e: any) => e.from === e.to).length;
lines.push("", `Structural: cross-toolkit edges = ${cross}, self-loops = ${self}.`, "", `**${pass}/${total} checks pass.**`);
await writeFile(file.includes("judged") ? "out/eval.judged.md" : "out/eval.md", lines.join("\n"));
console.log(lines.join("\n"));

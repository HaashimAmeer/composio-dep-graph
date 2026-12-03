// Builds a tool dependency graph for Composio's Google Super + GitHub toolkits.
//
// For every tool input we decide one of three things:
//   resolvable -> another tool's OUTPUT can supply it (we emit an edge producer -> consumer)
//   context    -> ambient info nearly every call needs (GitHub owner/repo/org); ask once, don't graph it
//   user       -> content only the user can give (message body, title, enum choices)
//
// Matching is deterministic and explainable: input names and output field paths are both reduced
// to (entity, attribute) keys, e.g. `thread_id` and `data.threads[].id` both become `thread_id`.
// Every edge carries the matched output path and a score so it can be audited.

import { readFile, writeFile, mkdir } from "fs/promises";

type Json = any;
type Tool = { slug: string; name: string; description: string; inputParameters: Json; outputParameters: Json; toolkit: Json; isDeprecated?: boolean };

const TOOLKITS = ["googlesuper", "github"];

// ---------- name normalisation ----------
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_").toLowerCase().replace(/^_|_$/g, "");
const singular = (w: string) =>
  w.endsWith("ies") ? w.slice(0, -3) + "y"
  : /(ch|sh|x|ss|us)es$/.test(w) ? w.slice(0, -2) // branches, statuses, boxes
  : w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") ? w.slice(0, -1)
  : w;

// Different names for the same thing. Drive owns sheets/docs/slides/folders, so their ids are file ids.
const ENTITY_ALIAS: Record<string, string> = {
  spreadsheet: "file", document: "file", presentation: "file", folder: "file", doc: "file", drive_file: "file", parent: "file",
  pull: "pull_request", pr: "pull_request", workflow_run: "run", repository: "repo",
  person: "contact", people: "contact", connection: "contact", other_contact: "contact",
  calendar_list: "calendar", item: "", value: "", result: "",
};
const ATTRS = ["id", "ids", "number", "slug", "sha", "name", "key", "email", "login", "node_id"];
// Underscores are dropped so `task_list` and `tasklist` land on the same key.
const canonEntity = (e: string) => { const s = singular(snake(e)); return (ENTITY_ALIAS[s] ?? s).replace(/_/g, ""); };

// Bare names that are really ids. "branch" means a branch name, "ref" is a git ref, etc.
const BARE: Record<string, string> = {
  branch: "branch_name", ref: "branch_name", commit_id: "commit_sha", commit: "commit_sha", base: "branch_name", head: "branch_name", sha: "commit_sha", commit_sha: "commit_sha",
  recipient_email: "email", to: "email", email: "email", email_address: "email", attendee_email: "email", user_email: "email", send_as_email: "email",
  resource_name: "contact_resource_name", username: "user_login",
};

/** Reduce an input param to a canonical key like `thread_id`, or null if it isn't id-like. */
function paramKey(raw: string): string | null {
  if (raw.includes("__")) return null; // flattened sub-objects like author__name are content, not ids
  const p = snake(raw);
  if (/^(display|first|last|full|given|family|nick|sender|from)_(name|email)$/.test(p)) return null; // what to call something, not which thing
  if (BARE[p]) return BARE[p];
  if (p.endsWith("_email") || p.endsWith("_emails")) return "email";
  for (const a of ATTRS) {
    for (const suf of [`_${a}`, `_${a}s`]) {
      if (p.endsWith(suf) && p.length > suf.length) {
        const ent = canonEntity(p.slice(0, -suf.length));
        if (!ent) return null;
        return `${ent}_${a === "ids" ? "id" : a}`;
      }
    }
  }
  return null;
}

// ---------- schema walking ----------
type Field = { path: string; key: string; depthInArrays: number; ownerEntity: string };

/** Flatten an output schema into leaf fields, each reduced to the same canonical keys as inputs. */
function outputFields(tool: Tool, primary: string): Field[] {
  const root = tool.outputParameters ?? {};
  const defs = root.$defs ?? {};
  const out: Field[] = [];
  const walk = (s: Json, path: string, entity: string, arrays: number, depth: number, seen: Set<string>) => {
    if (!s || typeof s !== "object" || depth > 8) return;
    if (s.$ref) { const r = s.$ref.split("/").pop(); if (seen.has(r)) return; return walk(defs[r], path, entity, arrays, depth + 1, new Set([...seen, r])); }
    for (const k of ["anyOf", "oneOf", "allOf"]) for (const sub of s[k] ?? []) walk(sub, path, entity, arrays, depth + 1, seen);
    if (s.items) walk(s.items, path + "[]", entity, arrays + 1, depth + 1, seen);
    for (const [k, v] of Object.entries<Json>(s.properties ?? {})) {
      const kp = snake(k);
      const p = `${path}.${k}`;
      const childEntity = ["data", "response_data", "response", "result", "results", "items"].includes(kp) ? entity : canonEntity(kp) || entity;
      const leafKeys = new Set<string>();
      const direct = paramKey(k);
      if (direct) leafKeys.add(direct);
      if (ATTRS.includes(kp) && entity) leafKeys.add(`${entity}_${kp === "ids" ? "id" : kp}`);
      if (/email|^value$/.test(kp) && /email/.test(path.toLowerCase())) leafKeys.add("email");
      if (kp === "resource_name" && entity === "contact") leafKeys.add("contact_resource_name");
      for (const key of leafKeys) out.push({ path: p, key, depthInArrays: arrays, ownerEntity: entity });
      walk(v, p, childEntity, arrays, depth + 1, seen);
    }
  };
  walk(root.properties?.data ?? root, "data", primary, 0, 0, new Set());
  return out;
}

// ---------- tool metadata ----------
const VERB_WEIGHT: Record<string, number> = { LIST: 1, SEARCH: 1, FIND: 1, GET: 0.85, FETCH: 0.85, CREATE: 0.7, INSERT: 0.7, ADD: 0.6, UPLOAD: 0.7, COPY: 0.6 };
function verbOf(slug: string) { return slug.split("_")[1] ?? ""; }
function primaryEntity(slug: string) {
  const toks = slug.split("_").slice(2).map((t) => t.toLowerCase()).filter((t) => !["for", "the", "a", "an", "of", "in", "by", "authenticated", "user", "repository", "org", "organization"].includes(t));
  const last = toks[toks.length - 1] ?? "";
  // LIST_TASK_LISTS -> "tasklist", not "list"
  if (["list", "lists"].includes(last) && toks.length > 1) return canonEntity(toks[toks.length - 2] + "list");
  return canonEntity(last);
}

// Words in a param description that mark it as something only the user can say.
const USER_HINT = /\b(content|body|text|message|subject|title|description|summary|query|search|note|comment body|prompt|markdown|html)\b/i;

async function main() {
  const tools: Tool[] = [];
  for (const tk of TOOLKITS) {
    const list: Tool[] = JSON.parse(await readFile(`data/${tk}_tools.json`, "utf-8"));
    tools.push(...list.filter((t) => !t.isDeprecated));
  }
  const bySlug = new Map(tools.map((t) => [t.slug, t]));
  const tkOf = (t: Tool) => (t.toolkit?.slug ?? t.slug.split("_")[0]).toLowerCase();

  // Context params: required by a large share of a toolkit's tools (GitHub owner/repo/org). Graphing
  // them would add an edge into half the graph and say nothing, so they're asked once instead.
  const context = new Map<string, Set<string>>();
  for (const tk of TOOLKITS) {
    const ts = tools.filter((t) => tkOf(t) === tk);
    const counts = new Map<string, number>();
    for (const t of ts) for (const r of t.inputParameters?.required ?? []) counts.set(r, (counts.get(r) ?? 0) + 1);
    context.set(tk, new Set([...counts].filter(([, c]) => c / ts.length > 0.2).map(([r]) => r)));
  }

  // Index every output field by canonical key.
  const producers = new Map<string, { tool: Tool; field: Field }[]>();
  const fieldCache = new Map<string, Field[]>();
  for (const t of tools) {
    const fs = outputFields(t, primaryEntity(t.slug));
    fieldCache.set(t.slug, fs);
    for (const f of fs) { if (!producers.has(f.key)) producers.set(f.key, []); producers.get(f.key)!.push({ tool: t, field: f }); }
  }

  const requiredKeys = (t: Tool) => (t.inputParameters?.required ?? []).map((r: string) => paramKey(r)).filter(Boolean) as string[];

  type Edge = { from: string; to: string; param: string; key: string; via: string; score: number; required: boolean; inferred?: boolean };
  const edges: Edge[] = [];
  const nodes: Json[] = [];

  for (const t of tools) {
    const tk = tkOf(t);
    const props: Record<string, Json> = t.inputParameters?.properties ?? {};
    const required = new Set<string>(t.inputParameters?.required ?? []);
    const inputs: Json[] = [];
    for (const [name, spec] of Object.entries(props)) {
      const isReq = required.has(name);
      const key = paramKey(name);
      let kind: "context" | "resolvable" | "user" | "optional" = "user";
      if (context.get(tk)!.has(name)) kind = "context";
      else if (key && !(USER_HINT.test(name) && !/_id|_number/.test(snake(name)))) kind = "resolvable";
      else if (!isReq) kind = "optional";
      if (kind === "optional") continue; // optional free-form knobs (page size, filters) aren't dependencies
      if (!isReq && kind !== "resolvable") continue;
      if (!isReq && spec?.default !== undefined) continue; // has a default (e.g. Gmail user_id="me")
      if (snake(name) === "user_id" && /\bme\b/i.test(spec?.description ?? "")) kind = "context";
      const entry: Json = { name, kind, required: isReq, key };

      if (kind === "resolvable") {
        const cands = (producers.get(key!) ?? []).filter((c) => c.tool.slug !== t.slug);
        const scored = new Map<string, Edge>();
        for (const { tool: p, field } of cands) {
          if (requiredKeys(p).includes(key!)) continue; // circular: needs the very thing it would give us
          const verbW = VERB_WEIGHT[verbOf(p.slug)] ?? 0.4;
          const ent = key!.replace(/_(id|number|slug|sha|name|key|login|email|resource_name)$/, "");
          let s = verbW;
          if (field.depthInArrays > 1) s *= 0.45; // id buried inside another entity's list (e.g. PR numbers inside workflow runs)
          if (field.ownerEntity && ent && field.ownerEntity !== ent && !(key === "email")) s *= 0.4; // e.g. a codespace's git ref is not how you find a branch
          if (primaryEntity(p.slug) === ent) s *= 1.15;
          if (tkOf(p) !== tk) continue; // cross-toolkit matches (GitHub "events" for Calendar events) are name collisions
          const sub = snake(name).replace(/_?(id|ids)$/, "");
          const pRaw = singular((p.slug.split("_").slice(2).pop() ?? "").toLowerCase());
          const FILE_SUBTYPES = ["spreadsheet", "document", "presentation", "folder"];
          if (FILE_SUBTYPES.includes(sub)) {
            if (FILE_SUBTYPES.includes(pRaw) && pRaw !== sub) s *= 0.3; // a folder search doesn't give you a spreadsheet
            if (pRaw === sub || p.slug.includes(sub.toUpperCase())) s *= 1.3;
          }
          if (key === "email") { const pe = primaryEntity(p.slug); s *= pe === "contact" ? 1.6 : ["member", "user", "participant", "attendee"].includes(pe) ? 0.9 : 0.5; }
          const unresolved = requiredKeys(p).filter((k) => !context.get(tkOf(p))!.size || true).length;
          s *= Math.pow(0.85, unresolved); // simpler producers first
          if (!isReq) s *= 0.8;
          const prev = scored.get(p.slug);
          if (!prev || prev.score < s) scored.set(p.slug, { from: p.slug, to: t.slug, param: name, key: key!, via: field.path, score: +s.toFixed(3), required: isReq });
        }
        // Tools with untyped outputs: fall back to the tool's name (LIST_/SEARCH_ + same entity), flagged as inferred.
        const ent = key!.replace(/_(id|number|slug|sha|name|key|login|email|resource_name)$/, "");
        for (const p of tools) {
          if (p.slug === t.slug || scored.has(p.slug) || tkOf(p) !== tk) continue;
          if ((fieldCache.get(p.slug) ?? []).length > 0) continue;
          const v = verbOf(p.slug);
          const pe = primaryEntity(p.slug);
          const match = pe === ent || (key === "email" && pe === "contact");
          const boost = key === "email" && pe === "contact" ? 2.6 : 1;
          if (match && ["LIST", "SEARCH", "FIND", ...(key === "email" ? ["GET"] : [])].includes(v) && !requiredKeys(p).includes(key!))
            scored.set(p.slug, { from: p.slug, to: t.slug, param: name, key: key!, via: "(untyped output; inferred from tool name)", score: +(0.5 * boost * (isReq ? 1 : 0.8)).toFixed(3), required: isReq, inferred: true });
        }
        const top = [...scored.values()].filter((e) => e.score >= 0.45).sort((a, b) => b.score - a.score).slice(0, isReq ? 3 : 2);
        edges.push(...top);
        entry.producers = top.map((e) => e.from);
        if (!top.length) entry.kind = isReq ? "unresolved" : "user";
      }
      inputs.push(entry);
    }
    nodes.push({ id: t.slug, toolkit: tk, verb: verbOf(t.slug), name: t.name, inputs });
  }

  // Suggested resolvers for context params (shown in the UI, not drawn as edges).
  const contextResolvers: Record<string, string[]> = {
    owner: ["GITHUB_GET_THE_AUTHENTICATED_USER", "GITHUB_LIST_ORGANIZATIONS_FOR_THE_AUTHENTICATED_USER"],
    repo: ["GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER"],
    org: ["GITHUB_LIST_ORGANIZATIONS_FOR_THE_AUTHENTICATED_USER"],
  };
  for (const k of Object.keys(contextResolvers)) contextResolvers[k] = contextResolvers[k].filter((s) => bySlug.has(s));

  await mkdir("out", { recursive: true });
  const graph = { generatedAt: new Date().toISOString(), toolkits: TOOLKITS, context: Object.fromEntries([...context].map(([k, v]) => [k, [...v]])), contextResolvers, nodes, edges };
  await writeFile("out/graph.json", JSON.stringify(graph, null, 1));

  const inputsAll = nodes.flatMap((n) => n.inputs.filter((i: Json) => i.required));
  const by = (k: string) => inputsAll.filter((i: Json) => i.kind === k).length;
  console.log(`tools ${nodes.length} | edges ${edges.length} | required inputs ${inputsAll.length}: resolvable ${by("resolvable")}, context ${by("context")}, user ${by("user")}, unresolved ${by("unresolved")}`);
}

await main();

// The SDK caps a toolkit listing at 1000; GitHub has ~1300. Page the REST listing for slugs, then fetch the rest by slug.
import { Composio } from "@composio/core";
import { readFile, writeFile } from "fs/promises";
const composio = new Composio();
const key = process.env.COMPOSIO_API_KEY!;
const have = JSON.parse(await readFile("data/github_tools.json", "utf-8"));
const haveSet = new Set(have.map((t: any) => t.slug));
let cursor: string | undefined; const slugs: string[] = [];
do {
  const u = `https://backend.composio.dev/api/v3/tools?toolkit_slug=github&limit=500${cursor ? `&cursor=${cursor}` : ""}`;
  const d: any = await (await fetch(u, { headers: { "x-api-key": key } })).json();
  slugs.push(...d.items.map((i: any) => i.slug)); cursor = d.next_cursor;
  if (!d.items.length) break;
} while (cursor);
const missing = [...new Set(slugs)].filter((s) => !haveSet.has(s));
for (let i = 0; i < missing.length; i += 50) {
  const batch = await composio.tools.getRawComposioTools({ tools: missing.slice(i, i + 50) });
  have.push(...batch);
}
await writeFile("data/github_tools.json", JSON.stringify(have, null, 2));
console.log("github total", have.length, "added", missing.length);

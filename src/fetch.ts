import { Composio } from "@composio/core";
import { writeFile, mkdir } from "fs/promises";
const composio = new Composio();
await mkdir("data", { recursive: true });
for (const tk of ["googlesuper", "github"]) {
  const tools = await composio.tools.getRawComposioTools({ toolkits: [tk], limit: 5000 });
  await writeFile(`data/${tk}_tools.json`, JSON.stringify(tools, null, 2));
  console.log(tk, tools.length);
}

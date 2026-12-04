// Turns the graph into an execution plan for one tool: what to ask the user, and which tools to run first.
// Plain JS (no types) so the exact same function is embedded in the HTML viewer.
function planFor(nodes, edges, target, maxDepth) {
  maxDepth = maxDepth || 3;
  var byId = {};
  nodes.forEach(function (n) { byId[n.id] = n; });
  var via = {};
  edges.forEach(function (e) { via[e[1] + "|" + e[2] + "|" + e[0]] = e[4]; });

  var steps = [];      // tools to run, in order
  var askOnce = [];    // context, asked once per session (GitHub owner/repo)
  var askUser = [];    // things only the user can say
  var seen = {};

  function short(s) { var t = (s || "").replace(/^(GOOGLESUPER|GITHUB)_/, "").replace(/_/g, " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); }
  function addUnique(list, item) { if (!list.some(function (x) { return x.text === item.text; })) list.push(item); }

  function visit(id, depth, isRoot) {
    var n = byId[id];
    if (!n) return;
    seen[id] = true;
    // Optional inputs only matter when nothing is required (send-email: the recipient is optional in the schema
    // but it's the whole point). Otherwise they'd pull in side quests like searching commits to merge a PR.
    var hasRequiredFetch = n.inputs.some(function (i) { return i.required && i.kind === "resolvable"; });
    n.inputs.forEach(function (inp) {
      if (!inp.required && !(isRoot && !hasRequiredFetch && inp.kind === "resolvable")) return;
      if (inp.kind === "context") { addUnique(askOnce, { text: inp.name }); return; }
      if (inp.kind === "user") { addUnique(askUser, { text: (/^(query|q)$/.test(inp.name) ? "what to search for" : inp.name) + (isRoot ? "" : " (for " + short(id) + ")") }); return; }
      if (inp.kind === "unresolved" || !inp.producers || !inp.producers.length) {
        addUnique(askUser, { text: inp.name + " (no tool returns this, so ask)" + (isRoot ? "" : " (for " + short(id) + ")") });
        return;
      }
      // Prefer a tool that can search by what the user says (a name, a title) over one that lists everything.
      var p = inp.producers.find(function (c) { var cn = byId[c]; return cn && cn.inputs.some(function (i) { return i.required && /^(query|q|search|search_query)$/.test(i.name); }); }) || inp.producers[0];
      if (!seen[p] && depth < maxDepth) visit(p, depth + 1, false);
      steps.push({ tool: p, gives: inp.name, to: id, field: via[id + "|" + inp.name + "|" + p] || "", optional: !inp.required, alternatives: inp.producers.filter(function (c) { return c !== p; }) });
    });
  }
  visit(target, 0, true);

  // Collapse duplicate producer runs (one LIST call can feed several inputs).
  var order = [];
  steps.forEach(function (s) {
    var hit = order.find(function (o) { return o.tool === s.tool; });
    if (hit) hit.feeds.push(s); else order.push({ tool: s.tool, feeds: [s] });
  });
  order.push({ tool: target, feeds: [], final: true });
  return { target: target, askOnce: askOnce, askUser: askUser, steps: order };
}

if (typeof module !== "undefined") module.exports = { planFor: planFor };

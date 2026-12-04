// Writes out/graph.html: a self-contained explorer. Pick what you want an agent to do, and it shows the plan
// (what to ask, what to run first) next to the graph, with a "play" button that walks through the steps.
import { readFile, writeFile } from "fs/promises";

const g = JSON.parse(await readFile(process.argv[2] ?? "out/graph.json", "utf-8"));
const planCore = (await readFile("src/plan-core.js", "utf-8")).replace(/if \(typeof module[\s\S]*$/, "");
const tools = new Map<string, any>();
for (const tk of ["googlesuper", "github"]) for (const t of JSON.parse(await readFile(`data/${tk}_tools.json`, "utf-8"))) tools.set(t.slug, t);

const data = {
  nodes: g.nodes.map((n: any) => ({ id: n.id, tk: n.toolkit, inputs: n.inputs, d: (tools.get(n.id)?.description ?? "").replace(/\s+/g, " ").slice(0, 180) })),
  edges: g.edges.map((e: any) => [e.from, e.to, e.param, e.score, e.via]),
  contextResolvers: g.contextResolvers,
  judged: !!g.judge,
};

const html = `<!doctype html><html><head><meta charset="utf-8"><title>What does an agent need first? · Composio dependency graph</title>
<script src="https://unpkg.com/vis-network@9.1.9/standalone/umd/vis-network.min.js"></script>
<style>
*{box-sizing:border-box}body{margin:0;font:14px/1.45 -apple-system,system-ui,sans-serif;color:#1d1d1f;display:flex;height:100vh;background:#fafafa}
#side{width:420px;display:flex;flex-direction:column;border-right:1px solid #e5e5e5;background:#fff}
#top{padding:16px 18px 10px;border-bottom:1px solid #eee}
h1{font-size:18px;margin:0 0 2px}.sub{color:#777;font-size:12px}
#searchwrap{position:relative;margin-top:10px}#q{width:100%;padding:9px 12px;border:1px solid #ddd;border-radius:10px;font:inherit}
#results{position:absolute;top:42px;left:0;right:0;background:#fff;border:1px solid #ddd;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.08);z-index:5;display:none;max-height:320px;overflow:auto}
#results div{padding:7px 12px;cursor:pointer;display:flex;gap:8px;align-items:center}#results div:hover,#results .sel{background:#f2f6ff}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.chip{border:1px solid #ddd;background:#fff;border-radius:999px;padding:4px 10px;font-size:12px;cursor:pointer}.chip:hover{border-color:#1a73e8;color:#1a73e8}
#body{flex:1;overflow:auto;padding:14px 18px}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block;flex:none}
.title{font-size:17px;font-weight:600;display:flex;gap:8px;align-items:center}.desc{color:#666;font-size:12.5px;margin:4px 0 12px}
.card{border:1px solid #eee;border-radius:12px;padding:10px 12px;margin:8px 0;background:#fff}
.card h4{margin:0 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#888}
.pill{display:inline-block;background:#f1f1f1;border-radius:6px;padding:1px 7px;margin:2px 3px 2px 0;font-size:12.5px}
.step{display:flex;gap:10px;padding:8px 6px;border-radius:10px;transition:background .3s}.step.on{background:#fff4d6}
.num{width:22px;height:22px;border-radius:50%;background:#eef2f7;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;flex:none}
.step b,details b{cursor:pointer}.field{font:11px ui-monospace,monospace;color:#888}.alt{font-size:11.5px;color:#999}
.why{font-size:11.5px;color:#7a6a3a;font-style:italic}
button.back{background:none;border:0;color:#1a73e8;font:inherit;font-size:13px;padding:0;margin-bottom:10px;cursor:pointer}
.hub{display:flex;gap:8px;align-items:center;padding:5px 4px;border-radius:8px;cursor:pointer}.hub:hover{background:#f2f6ff}.hub .n{margin-left:auto;color:#888;font-size:12px}
button.play{background:#1a73e8;color:#fff;border:0;border-radius:8px;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer}
details{margin-top:10px}summary{cursor:pointer;color:#555;font-size:13px}
.kind{font-size:11px;border-radius:6px;padding:0 6px;color:#fff}.k-resolvable{background:#2b7a3d}.k-context{background:#8a6a33}.k-user{background:#666}.k-unresolved{background:#b3261e}
#main{flex:1;position:relative}#net{position:absolute;inset:0}#legend{position:absolute;right:12px;bottom:12px;background:rgba(255,255,255,.95);border:1px solid #eee;border-radius:10px;padding:8px 10px;font-size:12px;max-width:520px;z-index:2}
#legend span{display:inline-flex;align-items:center;gap:5px;margin-right:10px}
</style></head><body>
<div id="side">
 <div id="top">
  <h1>What does an agent need first?</h1>
  <div class="sub">${data.nodes.length.toLocaleString()} Google Super + GitHub tools · ${data.edges.length.toLocaleString()} dependencies${data.judged ? " · reviewed by Claude" : ""}</div>
  <div id="searchwrap"><input id="q" placeholder="Search an action, e.g. reply to email, merge pull request" autocomplete="off"><div id="results"></div></div>
  <div class="chips" id="chips"></div>
 </div>
 <div id="body"></div>
</div>
<div id="main"><div id="net"></div><div id="legend"></div></div>
<script>
const D=${JSON.stringify(data)};
${planCore}
const N=new Map(D.nodes.map(n=>[n.id,n]));const into=new Map();D.edges.forEach(e=>{if(!into.has(e[1]))into.set(e[1],[]);into.get(e[1]).push(e)});
const APPS=[["Gmail","#d93025",/THREAD|EMAIL|DRAFT|MESSAGE|FILTER|SEND_AS|GMAIL|VACATION|FORWARD/],["Calendar","#1a73e8",/EVENT|CALENDAR|FREE_BUSY|ACL/],["Sheets","#188038",/SHEET|SPREADSHEET|DIMENSION|ROW|COLUMN|CELL|CHART|PIVOT|RANGE/],["Docs","#4285f4",/DOCUMENT|FOOTER|HEADER|PARAGRAPH|TABLE|DOC_/],["Slides","#f9ab00",/PRESENTATION|SLIDE/],["Contacts","#9334e6",/PEOPLE|CONTACT/],["Tasks","#0b8043",/TASK/],["Meet","#00897b",/MEET|CONFERENCE|SPACE|RECORDING|TRANSCRIPT|PARTICIPANT/],["Drive","#0f9d58",/FILE|FOLDER|DRIVE|PERMISSION|COMMENT|REVISION|CHANGE|REPLY|SHORTCUT|LABEL/]];
function app(id){if(id.startsWith("GITHUB_"))return["GitHub","#24292f"];for(const a of APPS)if(a[2].test(id))return[a[0],a[1]];return["Google","#5f6368"]}
const human=id=>{const s=id.replace(/^(GOOGLESUPER|GITHUB)_/,"").replace(/_/g," ").toLowerCase();return s.charAt(0).toUpperCase()+s.slice(1)};
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;"}[c]));
const EX=[["Email someone by name","GOOGLESUPER_SEND_EMAIL"],["Reply to an email","GOOGLESUPER_REPLY_TO_THREAD"],["Merge a pull request","GITHUB_MERGE_A_PULL_REQUEST"],["Comment on an issue","GITHUB_CREATE_AN_ISSUE_COMMENT"],["Add a tab to a sheet","GOOGLESUPER_ADD_SHEET"],["Move an event","GOOGLESUPER_UPDATE_EVENT"],["Cancel a CI run","GITHUB_CANCEL_WORKFLOW_RUN"]];
document.getElementById("chips").innerHTML=EX.filter(e=>N.has(e[1])).map(e=>'<span class="chip" data-id="'+e[1]+'">'+e[0]+'</span>').join("")+'<span class="chip" id="rnd">Surprise me</span>';
document.getElementById("chips").onclick=e=>{const t=e.target;if(t.id==="rnd"){const pool=D.nodes.filter(n=>n.inputs.some(i=>i.kind==="resolvable"));open(pool[Math.floor(Math.random()*pool.length)].id)}else if(t.dataset.id)open(t.dataset.id)};
const apps=[["GitHub","#24292f"],...APPS.map(a=>[a[0],a[1]])];
document.getElementById("legend").innerHTML=apps.map(a=>'<span><i class="dot" style="background:'+a[1]+'"></i>'+a[0]+'</span>').join("")+'<div style="margin-top:4px;color:#888">Arrows go from the tool that provides a value to the tool that needs it. Bold outline = in the plan.</div>';
const idx=D.nodes.map(n=>({id:n.id,h:human(n.id).toLowerCase(),t:(human(n.id)+" "+n.d).toLowerCase()}));const q=document.getElementById("q"),R=document.getElementById("results");let sel=0;
function search(){const words=q.value.toLowerCase().split(/\\s+/).filter(Boolean);if(!words.length){R.style.display="none";return}
const hits=idx.map(x=>({id:x.id,s:words.reduce((a,w)=>a+(x.h.includes(w)?3:x.t.includes(w)?1:-5),0)})).filter(x=>x.s>0).sort((a,b)=>b.s-a.s||a.id.length-b.id.length).slice(0,10);
sel=0;R.innerHTML=hits.map((h,i)=>'<div class="'+(i===0?"sel":"")+'" data-id="'+h.id+'"><i class="dot" style="background:'+app(h.id)[1]+'"></i>'+human(h.id)+'</div>').join("")||'<div style="color:#999">No matches</div>';R.style.display="block"}
q.oninput=search;q.onkeydown=e=>{const items=R.querySelectorAll("div[data-id]");if(!items.length)return;if(e.key==="ArrowDown"||e.key==="ArrowUp"){sel=(sel+(e.key==="ArrowDown"?1:-1)+items.length)%items.length;items.forEach((d,i)=>d.classList.toggle("sel",i===sel));e.preventDefault()}if(e.key==="Enter")open(items[sel].dataset.id);if(e.key==="Escape")R.style.display="none"};
R.onclick=e=>{const d=e.target.closest("div[data-id]");if(d)open(d.dataset.id)};
let net,ns,es,plan,playing=null;
function open(id){R.style.display="none";q.value="";const n=N.get(id);if(!n)return;if(playing){clearInterval(playing);playing=null}plan=planFor(D.nodes,D.edges,id,3);render(n);draw(id);try{history.replaceState(null,"","#"+id)}catch(e){}}
function render(n){const a=app(n.id);let h='<button class="back" id="back">&larr; Back to the web</button><div class="title"><i class="dot" style="background:'+a[1]+'"></i>'+human(n.id)+'</div><div class="desc">'+a[0]+' · '+esc(n.d)+'</div>';
const pre=plan.steps.length-1;
h+='<div style="display:flex;gap:8px;align-items:center"><button class="play" id="play">&#9654; Play the plan</button><span class="sub">'+(pre?pre+' step'+(pre===1?"":"s")+' before the call':'nothing to fetch first')+'</span></div>';
if(plan.askOnce.length)h+='<div class="card"><h4>Ask once per session</h4>'+plan.askOnce.map(x=>'<span class="pill">'+esc(x.text)+'</span>').join("")+'</div>';
if(plan.askUser.length)h+='<div class="card"><h4>Ask the user</h4>'+plan.askUser.map(x=>'<span class="pill">'+esc(x.text)+'</span>').join("")+'</div>';
h+='<div class="card"><h4>Then run</h4>'+plan.steps.map((s,i)=>'<div class="step" id="s'+i+'"><div class="num">'+(i+1)+'</div><div><b data-id="'+s.tool+'">'+human(s.tool)+'</b>'+(s.final?' <span class="sub">(the action you asked for)</span>':s.feeds.map(f=>'<div class="sub">gives <code>'+esc(f.gives)+'</code>'+(f.optional?" (optional)":"")+(f.to!==n.id?" for "+human(f.to):"")+'</div><div class="field">'+esc(f.field)+'</div>').join("")+(s.feeds[0]&&s.feeds[0].alternatives.length?'<div class="alt">or: '+s.feeds[0].alternatives.map(human).join(", ")+'</div>':""))+'</div></div>').join("")+'</div>';
h+='<details><summary>Every input this tool takes ('+n.inputs.length+')</summary>'+n.inputs.map(i=>'<div style="margin:6px 0"><b>'+esc(i.name)+'</b> <span class="kind k-'+i.kind+'">'+i.kind+'</span>'+(i.required?"":' <span class="sub">optional</span>')+(i.judge_reason?'<div class="why">Claude: '+esc(i.judge_reason)+'</div>':"")+(i.producers&&i.producers.length?'<div class="sub">from '+i.producers.map(p=>'<b data-id="'+p+'">'+human(p)+'</b>').join(", ")+'</div>':"")+'</div>').join("")+'</details>';
const B=document.getElementById("body");B.innerHTML=h;B.querySelectorAll("b[data-id]").forEach(b=>b.onclick=()=>open(b.dataset.id));document.getElementById("play").onclick=play;document.getElementById("back").onclick=web}
function draw(focus){const keep=new Set([focus]);const E=[];let frontier=[focus];for(let d=0;d<2;d++){const nx=[];frontier.forEach(t=>(into.get(t)||[]).forEach(e=>{E.push(e);if(!keep.has(e[0])){keep.add(e[0]);nx.push(e[0])}}));frontier=nx}
const inPlan=new Set(plan.steps.map(s=>s.tool));
ns=new vis.DataSet([...keep].map(id=>{const c=app(id)[1];const p=inPlan.has(id);return{id,label:human(id),color:{background:id===focus?"#fbbc04":c,border:p?"#000":c,highlight:{background:"#fbbc04",border:"#000"}},borderWidth:p?2.5:1,font:{color:id===focus?"#000":"#fff",size:14},shape:"box",margin:9,opacity:p?1:.55}}));
es=new vis.DataSet(E.map((e,i)=>({id:i,from:e[0],to:e[1],label:e[2],arrows:"to",color:{color:"#b9bec7",highlight:"#fbbc04"},width:1.5,font:{size:11,align:"middle",background:"#fafafa"},title:e[4]})));
net&&net.destroy();net=new vis.Network(document.getElementById("net"),{nodes:ns,edges:es},{layout:{hierarchical:{direction:"LR",sortMethod:"directed",levelSeparation:280,nodeSpacing:90}},physics:false,interaction:{hover:true}});
net.on("click",p=>{if(p.nodes[0]&&p.nodes[0]!==focus)open(p.nodes[0])})}

function web(){if(playing){clearInterval(playing);playing=null}try{history.replaceState(null,"",location.pathname)}catch(e){}
const ids=new Set();D.edges.forEach(e=>{ids.add(e[0]);ids.add(e[1])});const out=new Map();D.edges.forEach(e=>out.set(e[0],(out.get(e[0])||0)+1));
const hubs=[...out.entries()].sort((a,b)=>b[1]-a[1]).slice(0,10);
const byApp=new Map();ids.forEach(id=>{const a=app(id)[0];byApp.set(a,(byApp.get(a)||0)+1)});
document.getElementById("body").innerHTML='<div class="title">The whole web</div><div class="desc">Every dot is a tool, every arrow means "this tool can supply an input that tool needs." '+ids.size+' of '+D.nodes.length+' tools have at least one dependency; the rest only need context or things the user types. Scroll to zoom in for names, click any dot to see its plan.</div>'+
'<div class="card"><h4>Biggest first steps</h4>'+hubs.map(h=>'<div class="hub" data-id="'+h[0]+'"><i class="dot" style="background:'+app(h[0])[1]+'"></i>'+human(h[0])+'<span class="n">feeds '+h[1]+'</span></div>').join("")+'</div>'+
'<div class="card"><h4>Tools by app</h4>'+[...byApp.entries()].sort((a,b)=>b[1]-a[1]).map(x=>'<span class="pill"><i class="dot" style="background:'+(apps.find(a=>a[0]===x[0])||["","#5f6368"])[1]+'"></i> '+x[0]+' '+x[1]+'</span>').join("")+'</div>';
document.querySelectorAll(".hub").forEach(d=>d.onclick=()=>open(d.dataset.id));
ns=new vis.DataSet([...ids].map(id=>({id,label:human(id),title:human(id)+" ("+app(id)[0]+")",shape:"dot",size:5+Math.sqrt(out.get(id)||0)*3,color:{background:app(id)[1],border:app(id)[1],highlight:{background:"#fbbc04",border:"#000"}},font:{size:14,color:"#333"}})));
es=new vis.DataSet(D.edges.map((e,i)=>({id:i,from:e[0],to:e[1],arrows:{to:{enabled:true,scaleFactor:.4}},color:{color:"rgba(120,130,145,.25)",highlight:"#fbbc04"},width:.6,title:e[2]+" ← "+e[4]})));
net&&net.destroy();net=new vis.Network(document.getElementById("net"),{nodes:ns,edges:es},{nodes:{scaling:{label:{enabled:true,min:12,max:22,drawThreshold:9,maxVisible:22}}},layout:{improvedLayout:false},physics:{solver:"forceAtlas2Based",forceAtlas2Based:{gravitationalConstant:-40,springLength:60,avoidOverlap:.3},stabilization:{iterations:250,fit:true}},interaction:{hover:true,tooltipDelay:80,hideEdgesOnDrag:true}});
net.once("stabilizationIterationsDone",()=>net.setOptions({physics:false}));
net.on("click",p=>{if(p.nodes[0])open(p.nodes[0])});
net.on("hoverNode",p=>{const c=net.getConnectedEdges(p.node);net.selectEdges(c)});net.on("blurNode",()=>net.unselectAll())}
function play(){if(playing)clearInterval(playing);let i=0;const steps=plan.steps;
const tick=()=>{document.querySelectorAll(".step").forEach(s=>s.classList.remove("on"));if(i>=steps.length){clearInterval(playing);playing=null;net.unselectAll();net.fit({animation:{duration:500}});return}
document.getElementById("s"+i).classList.add("on");const t=steps[i].tool;net.selectNodes([t]);net.focus(t,{scale:1.15,animation:{duration:500}});
net.selectEdges(es.get().filter(e=>e.from===t&&steps.slice(i+1).some(s=>s.tool===e.to)).map(e=>e.id));i++};tick();playing=setInterval(tick,1400)}
const start=decodeURIComponent(location.hash.slice(1));if(N.has(start))open(start);else web();
</script></body></html>`;
await writeFile("out/graph.html", html);
console.log("wrote out/graph.html", (html.length / 1e6).toFixed(1), "MB");

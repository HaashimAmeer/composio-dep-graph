// Writes out/graph.html: one interactive web of every tool dependency.
// The layout is computed here at build time, so the page draws instantly instead of simulating in the browser.
// Click a tool and the web stays put: everything fades except that tool's chain of prerequisites, the camera
// glides in, and the side panel shows the plan (what to ask, what to run first). "Play" walks the chain.
import { readFile, writeFile } from "fs/promises";

const g = JSON.parse(await readFile(process.argv[2] ?? "out/graph.json", "utf-8"));
const planCore = (await readFile("src/plan-core.js", "utf-8")).replace(/if \(typeof module[\s\S]*$/, "");
const tools = new Map<string, any>();
for (const tk of ["googlesuper", "github"]) for (const t of JSON.parse(await readFile(`data/${tk}_tools.json`, "utf-8"))) tools.set(t.slug, t);

// ---- app grouping (same rules the page uses for colors) ----
const APPS: [string, string, RegExp][] = [
  ["Gmail", "#d93025", /THREAD|EMAIL|DRAFT|MESSAGE|FILTER|SEND_AS|GMAIL|VACATION|FORWARD/],
  ["Calendar", "#1a73e8", /EVENT|CALENDAR|FREE_BUSY|ACL/],
  ["Sheets", "#188038", /SHEET|SPREADSHEET|DIMENSION|ROW|COLUMN|CELL|CHART|PIVOT|RANGE/],
  ["Docs", "#4285f4", /DOCUMENT|FOOTER|HEADER|PARAGRAPH|TABLE|DOC_/],
  ["Slides", "#f9ab00", /PRESENTATION|SLIDE/],
  ["Contacts", "#9334e6", /PEOPLE|CONTACT/],
  ["Tasks", "#0b8043", /TASK/],
  ["Meet", "#00897b", /MEET|CONFERENCE|SPACE|RECORDING|TRANSCRIPT|PARTICIPANT/],
  ["Drive", "#0f9d58", /FILE|FOLDER|DRIVE|PERMISSION|COMMENT|REVISION|CHANGE|REPLY|SHORTCUT|LABEL/],
];
const appOf = (id: string) => (id.startsWith("GITHUB_") ? "GitHub" : APPS.find((a) => a[2].test(id))?.[0] ?? "Google");

// ---- force layout (Fruchterman-Reingold style), seeded so the picture is stable between builds ----
const ids = [...new Set(g.edges.flatMap((e: any) => [e.from, e.to]))] as string[];
const ix = new Map(ids.map((id, i) => [id, i]));
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const appNames = ["GitHub", "Google", ...APPS.map((a) => a[0])];
const n = ids.length, X = new Float64Array(n), Y = new Float64Array(n), DX = new Float64Array(n), DY = new Float64Array(n);
ids.forEach((id, i) => { // start each app in its own region so clusters read as apps
  const a = appNames.indexOf(appOf(id)), ang = (a / appNames.length) * Math.PI * 2, r = appOf(id) === "GitHub" ? 250 : 900;
  X[i] = Math.cos(ang) * r + (rnd() - 0.5) * 500; Y[i] = Math.sin(ang) * r + (rnd() - 0.5) * 500;
});
const E = g.edges.map((e: any) => [ix.get(e.from)!, ix.get(e.to)!]);
const K = 55; let temp = 120;
for (let it = 0; it < 320; it++) {
  DX.fill(0); DY.fill(0);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    let dx = X[i] - X[j], dy = Y[i] - Y[j]; let d2 = dx * dx + dy * dy + 0.01;
    if (d2 > 250000) continue; // ignore far pairs: keeps it fast and lets clusters breathe
    const f = (K * K) / d2; DX[i] += dx * f; DY[i] += dy * f; DX[j] -= dx * f; DY[j] -= dy * f;
  }
  for (const [a, b] of E) { const dx = X[a] - X[b], dy = Y[a] - Y[b], d = Math.sqrt(dx * dx + dy * dy) + 0.01, f = d / K; DX[a] -= dx * f * 0.5; DY[a] -= dy * f * 0.5; DX[b] += dx * f * 0.5; DY[b] += dy * f * 0.5; }
  for (let i = 0; i < n; i++) { DX[i] -= X[i] * 0.01; DY[i] -= Y[i] * 0.01; const m = Math.sqrt(DX[i] ** 2 + DY[i] ** 2) + 0.01; X[i] += (DX[i] / m) * Math.min(m, temp); Y[i] += (DY[i] / m) * Math.min(m, temp); }
  temp *= 0.985;
}
const pos: Record<string, [number, number]> = {};
ids.forEach((id, i) => (pos[id] = [Math.round(X[i]), Math.round(Y[i])]));

const data = {
  nodes: g.nodes.map((n: any) => ({ id: n.id, inputs: n.inputs, d: (() => { const t = (tools.get(n.id)?.description ?? "").replace(/\s+/g, " "); if (t.length <= 200) return t; const cut = t.slice(0, 200); const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(" ")); return cut.slice(0, cut.lastIndexOf(". ") > 80 ? cut.lastIndexOf(". ") + 1 : end) + (cut.lastIndexOf(". ") > 80 ? "" : "…"); })() })),
  edges: g.edges.map((e: any) => [e.from, e.to, e.param, e.score, e.via]),
  pos, judged: !!g.judge,
};

const html = `<!doctype html><html><head><meta charset="utf-8"><title>What does an agent need first? · Composio dependency graph</title>
<script src="https://unpkg.com/vis-network@9.1.9/standalone/umd/vis-network.min.js"></script>
<style>
*{box-sizing:border-box}body{margin:0;font:14px/1.45 -apple-system,system-ui,sans-serif;color:#1d1d1f;display:flex;height:100vh;background:#fbfbfc;overflow:hidden}
#side{width:410px;display:flex;flex-direction:column;border-right:1px solid #e8e8ea;background:#fff;z-index:3}
#top{padding:16px 18px 12px;border-bottom:1px solid #f0f0f2}
h1{font-size:18px;margin:0 0 2px}.sub{color:#777;font-size:12px}
#searchwrap{position:relative;margin-top:10px}#q{width:100%;padding:9px 12px;border:1px solid #ddd;border-radius:10px;font:inherit;outline:none}#q:focus{border-color:#1a73e8;box-shadow:0 0 0 3px rgba(26,115,232,.12)}
#results{position:absolute;top:42px;left:0;right:0;background:#fff;border:1px solid #ddd;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.08);z-index:5;display:none;max-height:330px;overflow:auto}
#results div{padding:7px 12px;cursor:pointer;display:flex;gap:8px;align-items:center}#results div:hover,#results .sel{background:#f2f6ff}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.chip{border:1px solid #e1e1e5;background:#fff;border-radius:999px;padding:4px 10px;font-size:12px;cursor:pointer;transition:all .15s}.chip:hover{border-color:#1a73e8;color:#1a73e8;transform:translateY(-1px)}
#body{flex:1;overflow:auto;padding:14px 18px;animation:fade .25s}
@keyframes fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block;flex:none}
.title{font-size:17px;font-weight:600;display:flex;gap:8px;align-items:center}.desc{color:#666;font-size:12.5px;margin:4px 0 12px}
.card{border:1px solid #f0f0f2;border-radius:12px;padding:10px 12px;margin:8px 0;background:#fff}
.card h4{margin:0 0 6px;font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:#999}
.pill{display:inline-flex;gap:5px;align-items:center;background:#f4f4f6;border-radius:6px;padding:1px 7px;margin:2px 3px 2px 0;font-size:12.5px}
.step{display:flex;gap:10px;padding:8px 6px;border-radius:10px;transition:background .3s}.step.on{background:#fff4d6}
.num{width:22px;height:22px;border-radius:50%;background:#eef2f7;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;flex:none}
.step b,details b,.hub{cursor:pointer}.field{font:11px ui-monospace,monospace;color:#999}.alt{font-size:11.5px;color:#999}
.why{font-size:11.5px;color:#7a6a3a;font-style:italic}
button.play{background:#1a73e8;color:#fff;border:0;border-radius:8px;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer}button.play:hover{background:#1765cc}
button.back{background:none;border:0;color:#1a73e8;font:inherit;font-size:13px;padding:0;margin-bottom:10px;cursor:pointer}
.hub{display:flex;gap:8px;align-items:center;padding:5px 4px;border-radius:8px}.hub:hover{background:#f2f6ff}.hub .n{margin-left:auto;color:#999;font-size:12px}
details{margin-top:10px}summary{cursor:pointer;color:#555;font-size:13px}
.kind{font-size:11px;border-radius:6px;padding:0 6px;color:#fff}.k-resolvable{background:#2b7a3d}.k-context{background:#8a6a33}.k-user{background:#666}.k-unresolved{background:#b3261e}
#main{flex:1;position:relative}#net{position:absolute;inset:0}
#legend{position:absolute;right:14px;bottom:14px;background:rgba(255,255,255,.96);border:1px solid #eee;border-radius:12px;padding:8px 10px;font-size:12px;max-width:470px;z-index:2;box-shadow:0 4px 16px rgba(0,0,0,.05)}
#legend .tog{display:inline-flex;align-items:center;gap:5px;margin:2px 8px 2px 0;cursor:pointer;user-select:none;transition:opacity .15s}#legend .tog.off{opacity:.3}
#fit{position:absolute;right:14px;top:14px;z-index:2;background:#fff;border:1px solid #ddd;border-radius:10px;padding:6px 10px;font:inherit;font-size:12.5px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.05)}#fit:hover{border-color:#1a73e8;color:#1a73e8}
#hint{position:absolute;left:14px;top:14px;background:rgba(255,255,255,.96);border:1px solid #eee;border-radius:10px;padding:6px 10px;font-size:12px;color:#666;z-index:2}
</style></head><body>
<div id="side">
 <div id="top">
  <h1>What does an agent need first?</h1>
  <div class="sub">${data.nodes.length.toLocaleString()} Google Super + GitHub tools · ${data.edges.length.toLocaleString()} dependencies${data.judged ? " · reviewed by Claude" : ""}</div>
  <div id="searchwrap"><input id="q" placeholder="Search an action, e.g. reply to email, merge pull request   ( / )" autocomplete="off"><div id="results"></div></div>
  <div class="chips" id="chips"></div>
 </div>
 <div id="body"></div>
</div>
<div id="main"><div id="net"></div><button id="fit" title="Zoom out to everything">&#x2922; Zoom to fit</button><div id="hint">Hover a dot for names · click to trace: <b style="color:#f29900">orange</b> = what it needs first, <b style="color:#1a73e8">blue</b> = what it feeds · Esc to go back</div><div id="legend"></div></div>
<script>
const D=${JSON.stringify(data)};
${planCore}
const APPS=${JSON.stringify(APPS.map((a) => [a[0], a[1], a[2].source]))}.map(a=>[a[0],a[1],new RegExp(a[2])]);
const COLOR=Object.fromEntries([["GitHub","#24292f"],["Google","#5f6368"],...APPS.map(a=>[a[0],a[1]])]);
const appOf=id=>id.startsWith("GITHUB_")?"GitHub":(APPS.find(a=>a[2].test(id))||["Google"])[0];
const N=new Map(D.nodes.map(n=>[n.id,n]));const into=new Map(),outof=new Map();
D.edges.forEach((e,i)=>{(into.get(e[1])||into.set(e[1],[]).get(e[1])).push(i);(outof.get(e[0])||outof.set(e[0],[]).get(e[0])).push(i)});
const human=id=>{const s=id.replace(/^(GOOGLESUPER|GITHUB)_/,"").replace(/_/g," ").toLowerCase();return s.charAt(0).toUpperCase()+s.slice(1)};
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;"}[c]));
const hexA=(h,a)=>{const n=parseInt(h.slice(1),16);return"rgba("+(n>>16)+","+((n>>8)&255)+","+(n&255)+","+a+")"};
const feeds=id=>(outof.get(id)||[]).length;
// ---- one network, positions precomputed ----
const webIds=Object.keys(D.pos);const hidden=new Set();
const base=id=>({id,x:D.pos[id][0],y:D.pos[id][1],shape:"dot",size:4+Math.sqrt(feeds(id))*2.6,label:feeds(id)>=20?human(id):"",title:human(id)+" · "+appOf(id)+(feeds(id)?" · feeds "+feeds(id):""),
  color:{background:COLOR[appOf(id)],border:COLOR[appOf(id)],highlight:{background:"#fbbc04",border:"#000"},hover:{background:"#fbbc04",border:"#000"}},font:{size:15,color:"#222",strokeWidth:4,strokeColor:"#fff"},hidden:hidden.has(appOf(id))});
const ebase=(e,i)=>({id:i,from:e[0],to:e[1],arrows:{to:{enabled:true,scaleFactor:.35}},color:{color:"rgba(110,120,135,.18)",highlight:"#f29900",hover:"#f29900"},width:.6,title:human(e[0])+" gives "+e[2]+" to "+human(e[1])+" (from "+e[4]+")",label:"",smooth:false});
const ns=new vis.DataSet(webIds.map(base)),es=new vis.DataSet(D.edges.map(ebase));
const net=new vis.Network(document.getElementById("net"),{nodes:ns,edges:es},{physics:false,layout:{improvedLayout:false},nodes:{scaling:{label:{enabled:true,min:11,max:20,drawThreshold:8,maxVisible:24}}},interaction:{hover:true,tooltipDelay:60,hideEdgesOnDrag:true,hideEdgesOnZoom:true,zoomSpeed:.7}});
let mode="web",focusId=null,plan=null,playing=null;
// ---- web panel ----
function webPanel(){const hubs=webIds.filter(id=>feeds(id)).sort((a,b)=>feeds(b)-feeds(a)).slice(0,8);const byApp={};webIds.forEach(id=>byApp[appOf(id)]=(byApp[appOf(id)]||0)+1);
return '<div class="title">The whole web</div><div class="desc">Each dot is a tool. Each arrow means "this tool can supply something that tool needs." '+webIds.length+' of '+D.nodes.length+' tools have at least one dependency; the rest only need things the user says. Bigger dots feed more tools.</div>'+
'<div class="card"><h4>Most-used first steps</h4>'+hubs.map(h=>'<div class="hub" data-id="'+h+'"><i class="dot" style="background:'+COLOR[appOf(h)]+'"></i>'+human(h)+'<span class="n">feeds '+feeds(h)+'</span></div>').join("")+'</div>'}
function bindPanel(){const B=document.getElementById("body");B.querySelectorAll("[data-id]").forEach(b=>b.onclick=()=>trace(b.dataset.id));const p=document.getElementById("play");if(p)p.onclick=play;const bk=document.getElementById("back");if(bk)bk.onclick=web}
function setBody(h){const B=document.getElementById("body");B.style.animation="none";B.offsetHeight;B.style.animation="";B.innerHTML=h;bindPanel()}
function web(){stop();restore();mode="web";focusId=null;ns.update(webIds.map(base));es.update(D.edges.map(ebase));net.unselectAll();setBody(webPanel());try{history.replaceState(null,"",location.pathname)}catch(e){}}

// ---- declutter: in a trace, nudge only the named dots apart so labels don't collide; slide back on exit ----
const moved=new Map();let tween=null;
function animateTo(targets){if(tween)cancelAnimationFrame(tween);const from=new Map(targets.map(([id])=>{const p=net.getPositions([id])[id];return[id,p]}));const t0=performance.now();
const step=t=>{const k=Math.min(1,(t-t0)/320),e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;ns.update(targets.map(([id,x,y])=>{const f=from.get(id);return{id,x:f.x+(x-f.x)*e,y:f.y+(y-f.y)*e}}));if(k<1)tween=requestAnimationFrame(step)};tween=requestAnimationFrame(step)}
function restore(){if(!moved.size)return;const back=[...moved.keys()].map(id=>[id,D.pos[id][0],D.pos[id][1]]);moved.clear();animateTo(back)}
function declutter(ids,fontOf,sizeOf,anchor){const B=ids.filter(id=>D.pos[id]).map(id=>{const f=fontOf(id),r=sizeOf(id);return{id,x:D.pos[id][0],y:D.pos[id][1],w:Math.max(human(id).length*f*.56,r*2)+10,h:r*2+f*1.5,dy:f*.75}});
for(let it=0;it<120;it++){let hit=false;for(let i=0;i<B.length;i++)for(let j=i+1;j<B.length;j++){const a=B[i],b=B[j];const dx=b.x-a.x,dy=(b.y+b.dy)-(a.y+a.dy);const ox=(a.w+b.w)/2-Math.abs(dx),oy=(a.h+b.h)/2-Math.abs(dy);if(ox<=0||oy<=0)continue;hit=true;
const wa=a.id===anchor?0:b.id===anchor?1:.5,wb=1-wa;if(oy<ox){const m=(oy+2)*(dy>=0?1:-1);a.y-=m*wa;b.y+=m*wb}else{const m=(ox+2)*(dx>=0?1:-1);a.x-=m*wa;b.x+=m*wb}}if(!hit)break}
const out=B.filter(b=>Math.abs(b.x-D.pos[b.id][0])>.5||Math.abs(b.y-D.pos[b.id][1])>.5);out.forEach(b=>moved.set(b.id,1));if(out.length)animateTo(out.map(b=>[b.id,b.x,b.y]))}
// ---- trace: keep the web, light up the chain ----
function chain(id,pl){const P=pl||planFor(D.nodes,D.edges,id,3);const S=new Set([id,...P.steps.map(x=>x.tool)]);(into.get(id)||[]).forEach(i=>S.add(D.edges[i][0]));
const EI=new Set();S.forEach(t=>(into.get(t)||[]).forEach(i=>{if(S.has(D.edges[i][0]))EI.add(i)}));return{S,EI}}
function trace(id){stop();const n=N.get(id);if(!n)return;if(moved.size){[...moved.keys()].forEach(m=>ns.update({id:m,x:D.pos[m][0],y:D.pos[m][1]}));moved.clear()}mode="trace";focusId=id;hovered=[];plan=planFor(D.nodes,D.edges,id,3);const {S,EI}=chain(id,plan);const inPlan=new Set(plan.steps.map(s=>s.tool));
const OUT=new Set(outof.get(id)||[]);const DOWN=new Set([...OUT].map(i=>D.edges[i][1]));const DLAB=new Set([...DOWN].slice(0,12));
ns.update(webIds.map(w=>{const up=S.has(w),dn=DOWN.has(w)&&!up,on=up||dn,c=COLOR[appOf(w)],lab=up||(dn&&DLAB.has(w));return{id:w,label:lab?human(w):"",color:{background:w===id?"#fbbc04":on?c:hexA(c,.1),border:inPlan.has(w)?"#111":dn?"#1a73e8":on?c:hexA(c,.1)},borderWidth:inPlan.has(w)?2.5:dn?2:1,font:{size:w===id?19:inPlan.has(w)?16:up?13:dn?12:14,color:dn?"#174ea6":"#222",strokeWidth:5,strokeColor:"#fff"},size:on?(w===id?16:inPlan.has(w)?12:up?8:7):3}}));
es.update(D.edges.map((e,i)=>OUT.has(i)&&!EI.has(i)?{id:i,color:{color:"rgba(26,115,232,.55)"},width:1.2,label:""}:EI.has(i)?{id:i,color:{color:inPlan.has(e[0])&&(inPlan.has(e[1])||e[1]===id)?"#f29900":"rgba(90,100,115,.55)"},width:inPlan.has(e[0])&&(inPlan.has(e[1])||e[1]===id)?2.4:.8,label:inPlan.has(e[0])&&(inPlan.has(e[1])||e[1]===id)?e[2]:"",font:{size:12,color:"#7a4f00",strokeWidth:4,strokeColor:"#fff"}}:{id:i,color:{color:"rgba(110,120,135,.05)"},width:.4,label:""}));
const named=webIds.filter(w=>S.has(w)||(DOWN.has(w)&&DLAB.has(w)));declutter(named,w=>w===id?19:inPlan.has(w)?16:S.has(w)?13:12,w=>w===id?16:inPlan.has(w)?12:S.has(w)?8:7,id);
const vis_=[...S,...DOWN].filter(s=>D.pos[s]);if(vis_.length)setTimeout(()=>{if(focusId===id)net.fit({nodes:vis_,animation:{duration:650,easingFunction:"easeInOutQuad"}})},moved.size?340:0);
renderPlan(n);try{history.replaceState(null,"","#"+id)}catch(e){}}
function renderPlan(n){const a=appOf(n.id);const pre=plan.steps.length-1;let h='<button class="back" id="back">&larr; Back to the whole web</button><div class="title"><i class="dot" style="background:'+COLOR[a]+'"></i>'+human(n.id)+'</div><div class="desc">'+a+' · '+esc(n.d)+'</div>';
h+='<div class="sub" style="margin:-4px 0 10px">Tip: click any named dot on the map, or any tool name below, to trace it next.</div><div style="display:flex;gap:8px;align-items:center">'+(pre?'<button class="play" id="play">&#9654; Play the plan</button>':'')+'<span class="sub">'+(pre?pre+' step'+(pre===1?"":"s")+' before the call':'Nothing to fetch first. Just ask the user and run it.')+'</span></div>';
if(!D.pos[n.id])h+='<div class="card sub">This tool has no dependencies in the graph, so it isn\\'t on the web.</div>';
if(plan.askOnce.length)h+='<div class="card"><h4>Ask once per session</h4>'+plan.askOnce.map(x=>'<span class="pill">'+esc(x.text)+'</span>').join("")+'</div>';
if(plan.askUser.length)h+='<div class="card"><h4>Ask the user</h4>'+plan.askUser.map(x=>'<span class="pill">'+esc(x.text)+'</span>').join("")+'</div>';
h+='<div class="card"><h4>Then run</h4>'+plan.steps.map((s,i)=>'<div class="step" id="s'+i+'"><div class="num">'+(i+1)+'</div><div><b data-id="'+s.tool+'">'+human(s.tool)+'</b>'+(s.final?' <span class="sub">(the action you asked for)</span>':s.feeds.map(f=>'<div class="sub">gives <code>'+esc(f.gives)+'</code>'+(f.optional?" (optional)":"")+(f.to!==n.id?" for "+human(f.to):"")+'</div><div class="field">'+(/untyped/.test(f.field)?'matched by tool name (this tool has no typed output)':'from '+esc(f.field))+'</div>').join("")+(s.feeds[0]&&s.feeds[0].alternatives.length?'<div class="alt">or: '+s.feeds[0].alternatives.map(human).join(", ")+'</div>':""))+'</div></div>').join("")+'</div>';
if(feeds(n.id))h+='<div class="card"><h4>This tool also feeds '+feeds(n.id)+' others</h4>'+[...new Set(outof.get(n.id).map(i=>D.edges[i][1]))].slice(0,8).map(t=>'<span class="pill" style="cursor:pointer" data-id="'+t+'">'+human(t)+'</span>').join("")+(feeds(n.id)>8?' <span class="sub">…</span>':'')+'</div>';
h+='<details><summary>Every input this tool takes ('+n.inputs.length+')</summary>'+n.inputs.map(i=>'<div style="margin:6px 0"><b>'+esc(i.name)+'</b> <span class="kind k-'+i.kind+'">'+i.kind+'</span>'+(i.required?"":' <span class="sub">optional</span>')+(i.judge_reason?'<div class="why">Claude: '+esc(i.judge_reason)+'</div>':"")+(i.producers&&i.producers.length?'<div class="sub">from '+i.producers.map(p=>'<b data-id="'+p+'">'+human(p)+'</b>').join(", ")+'</div>':"")+'</div>').join("")+'</details>';
setBody(h)}
function stop(){if(playing){clearInterval(playing);playing=null}document.querySelectorAll(".step").forEach(s=>s.classList.remove("on"))}
function play(){stop();let i=0;const steps=plan.steps;const tick=()=>{document.querySelectorAll(".step").forEach(s=>s.classList.remove("on"));
if(i>=steps.length){stop();net.unselectAll();const {S}=chain(focusId,plan);net.fit({nodes:[...S].filter(s=>D.pos[s]),animation:{duration:600}});return}
const el=document.getElementById("s"+i);el.classList.add("on");el.scrollIntoView({block:"nearest",behavior:"smooth"});const t=steps[i].tool;
if(D.pos[t]){net.selectNodes([t]);net.focus(t,{scale:1.4,animation:{duration:600,easingFunction:"easeInOutQuad"}})}i++};tick();playing=setInterval(tick,1500)}
// ---- hover preview: light a node's direct neighbours ----
let hovered=[];
net.on("hoverNode",p=>{if(mode!=="web"){const cur=ns.get(p.node);if(cur&&!cur.label){hovered=[p.node];ns.update({id:p.node,label:human(p.node),font:{size:13,color:"#111",strokeWidth:4,strokeColor:"#fff"}})}return}const nb=[p.node,...net.getConnectedNodes(p.node)];hovered=nb;ns.update(nb.map(id=>({id,label:human(id),font:{size:id===p.node?18:13,color:"#111",strokeWidth:4,strokeColor:"#fff"}})));net.selectEdges(net.getConnectedEdges(p.node))});
net.on("blurNode",()=>{if(mode!=="web"){if(hovered.length){ns.update(hovered.map(id=>({id,label:""})));hovered=[]}return}ns.update(hovered.map(id=>({id,label:feeds(id)>=20?human(id):"",font:{size:15,color:"#222",strokeWidth:4,strokeColor:"#fff"}})));hovered=[];net.unselectAll()});
net.on("click",p=>{if(p.nodes[0])trace(p.nodes[0])});
net.on("hoverNode",()=>{document.getElementById("net").style.cursor="pointer"});net.on("blurNode",()=>{document.getElementById("net").style.cursor="default"});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&document.activeElement!==q&&mode==="trace")web();if(e.key==="/"&&document.activeElement!==q){e.preventDefault();q.focus()}});
// ---- legend = app toggles ----
document.getElementById("fit").onclick=()=>net.fit({animation:{duration:600,easingFunction:"easeInOutQuad"}});
const L=document.getElementById("legend");function legend(){L.innerHTML=Object.entries(COLOR).map(([a,c])=>'<span class="tog'+(hidden.has(a)?" off":"")+'" data-app="'+a+'"><i class="dot" style="background:'+c+'"></i>'+a+'</span>').join("")+'<div class="sub" style="margin-top:3px">Click an app to hide or show it</div>'}
L.onclick=e=>{const t=e.target.closest(".tog");if(!t)return;const a=t.dataset.app;hidden.has(a)?hidden.delete(a):hidden.add(a);ns.update(webIds.map(id=>({id,hidden:hidden.has(appOf(id))})));legend()};legend();
// ---- search + examples ----
const EX=[["Email someone by name","GOOGLESUPER_SEND_EMAIL"],["Reply to an email","GOOGLESUPER_REPLY_TO_THREAD"],["Merge a pull request","GITHUB_MERGE_A_PULL_REQUEST"],["Comment on an issue","GITHUB_CREATE_AN_ISSUE_COMMENT"],["Add a tab to a sheet","GOOGLESUPER_ADD_SHEET"],["Move an event","GOOGLESUPER_UPDATE_EVENT"],["Cancel a CI run","GITHUB_CANCEL_WORKFLOW_RUN"]];
document.getElementById("chips").innerHTML=EX.filter(e=>N.has(e[1])).map(e=>'<span class="chip" data-x="'+e[1]+'">'+e[0]+'</span>').join("")+'<span class="chip" data-x="rnd">Surprise me</span>';
document.getElementById("chips").onclick=e=>{const x=e.target.dataset.x;if(!x)return;if(x==="rnd"){const pool=webIds.filter(id=>(into.get(id)||[]).length);trace(pool[Math.floor(Math.random()*pool.length)])}else trace(x)};
const idx=D.nodes.map(n=>({id:n.id,h:human(n.id).toLowerCase(),t:(human(n.id)+" "+n.d).toLowerCase()}));const q=document.getElementById("q"),R=document.getElementById("results");let sel=0;
q.oninput=()=>{const w=q.value.toLowerCase().split(/\\s+/).filter(Boolean);if(!w.length){R.style.display="none";return}
const hits=idx.map(x=>({id:x.id,s:w.reduce((a,k)=>a+(x.h.includes(k)?3:x.t.includes(k)?1:-5),0)})).filter(x=>x.s>0).sort((a,b)=>b.s-a.s||a.id.length-b.id.length).slice(0,10);
sel=0;R.innerHTML=hits.map((h,i)=>'<div class="'+(i?"":"sel")+'" data-id="'+h.id+'"><i class="dot" style="background:'+COLOR[appOf(h.id)]+'"></i>'+human(h.id)+'</div>').join("")||'<div style="color:#999">No matches</div>';R.style.display="block"};
q.onkeydown=e=>{const it=R.querySelectorAll("div[data-id]");if(e.key==="Escape"){R.style.display="none";q.blur();return}if(!it.length)return;if(e.key==="ArrowDown"||e.key==="ArrowUp"){sel=(sel+(e.key==="ArrowDown"?1:-1)+it.length)%it.length;it.forEach((d,i)=>d.classList.toggle("sel",i===sel));e.preventDefault()}if(e.key==="Enter"){R.style.display="none";q.value="";trace(it[sel].dataset.id)}};
R.onclick=e=>{const d=e.target.closest("div[data-id]");if(d){R.style.display="none";q.value="";trace(d.dataset.id)}};
const start=decodeURIComponent(location.hash.slice(1));if(N.has(start))trace(start);else{setBody(webPanel());net.fit()}
</script></body></html>`;
await writeFile("out/graph.html", html);
console.log("wrote out/graph.html", (html.length / 1e6).toFixed(1), "MB,", ids.length, "nodes laid out");

// Writes out/graph.html: a self-contained viewer. Pick a tool to see what it needs and where each input comes from.
import { readFile, writeFile } from "fs/promises";
const g = JSON.parse(await readFile(process.argv[2] ?? "out/graph.json", "utf-8"));
const data = { nodes: g.nodes.map((n: any) => ({ id: n.id, tk: n.toolkit, verb: n.verb, inputs: n.inputs })), edges: g.edges.map((e: any) => [e.from, e.to, e.param, e.score, e.via]), contextResolvers: g.contextResolvers };
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Composio tool dependency graph</title>
<script src="https://unpkg.com/vis-network@9.1.9/standalone/umd/vis-network.min.js"></script>
<style>body{margin:0;font:13px system-ui;display:flex;height:100vh}#side{width:380px;overflow:auto;padding:12px;border-right:1px solid #ddd}#net{flex:1}
input,select,button{font:inherit;padding:4px;margin:2px 0}.k{display:inline-block;padding:0 6px;border-radius:8px;font-size:11px;color:#fff}
.resolvable{background:#2b7a3d}.context{background:#7a5a2b}.user{background:#555}.unresolved{background:#a33}li{margin:6px 0}code{font-size:11px;color:#555}</style></head><body>
<div id="side"><h3 style="margin:4px 0">Tool dependency graph</h3>
<div>Google Super + GitHub · <span id="stats"></span>${g.judge ? " · reviewed by Claude (" + g.judge.model + ")" : ""}</div>
<input id="q" list="tools" placeholder="Search a tool, e.g. GOOGLESUPER_REPLY_TO_THREAD" style="width:100%">
<datalist id="tools"></datalist>
<div>Depth <select id="d"><option>1</option><option selected>2</option><option>3</option></select>
<button id="full">Show whole graph</button></div>
<div style="font-size:11px;color:#666">Arrows point from the tool that <b>provides</b> a value to the tool that <b>needs</b> it. Green = fetched by another tool, brown = ask once (context), grey = user supplies, red = no producer found.</div>
<div id="detail"></div></div><div id="net"></div>
<script>const D=${JSON.stringify(data)};
const N=new Map(D.nodes.map(n=>[n.id,n]));const into=new Map();for(const e of D.edges){if(!into.has(e[1]))into.set(e[1],[]);into.get(e[1]).push(e)}
document.getElementById('stats').textContent=D.nodes.length+' tools, '+D.edges.length+' edges';
document.getElementById('tools').innerHTML=D.nodes.map(n=>'<option value="'+n.id+'">').join('');
const color=tk=>tk==='github'?'#24292f':'#1a73e8';let net;
function draw(nodes,edges,focus){const ns=new vis.DataSet(nodes.map(id=>({id,label:id.replace(/^(GOOGLESUPER|GITHUB)_/,'').replace(/_/g,' ').toLowerCase(),color:{background:id===focus?'#f4b400':color(N.get(id)?.tk),border:'#000'},font:{color:id===focus?'#000':'#fff'},shape:'box'})));
const es=new vis.DataSet(edges.map((e,i)=>({id:i,from:e[0],to:e[1],label:e[2],arrows:'to',font:{size:10,align:'middle'},title:e[4]+' (score '+e[3]+')'})));
net&&net.destroy();net=new vis.Network(document.getElementById('net'),{nodes:ns,edges:es},{layout:{hierarchical:focus?{direction:'LR',sortMethod:'directed',levelSeparation:260}:false,improvedLayout:false},physics:focus?false:{stabilization:{iterations:150},barnesHut:{gravitationalConstant:-3000}}});
net.on('click',p=>{if(p.nodes[0])show(p.nodes[0])});}
function show(id){const n=N.get(id);if(!n)return;const depth=+document.getElementById('d').value;const keep=new Set([id]);const es=[];let frontier=[id];
for(let i=0;i<depth;i++){const next=[];for(const t of frontier)for(const e of into.get(t)||[]){es.push(e);if(!keep.has(e[0])){keep.add(e[0]);next.push(e[0])}}frontier=next}
draw([...keep],es,id);
document.getElementById('detail').innerHTML='<h4>'+id+'</h4><ul>'+n.inputs.map(i=>'<li><b>'+i.name+'</b> <span class="k '+i.kind+'">'+i.kind+'</span>'+(i.required?'':' <i>(optional)</i>')+
(i.judge_reason?'<br><i style=\"color:#666\">Claude: '+i.judge_reason+'</i>':'')+(i.producers&&i.producers.length?'<br>from: '+i.producers.map(p=>'<a href="#" onclick="show(\\''+p+'\\');return false">'+p+'</a> <code>'+((into.get(id)||[]).find(e=>e[0]===p&&e[2]===i.name)||[])[4]+'</code>').join('<br>'):'')+
(i.kind==='context'&&D.contextResolvers[i.name]&&D.contextResolvers[i.name].length?'<br><code>ask once, or resolve via '+D.contextResolvers[i.name].join(', ')+'</code>':'')+'</li>').join('')+'</ul>';}
document.getElementById('q').addEventListener('change',e=>show(e.target.value.trim()));
document.getElementById('d').addEventListener('change',()=>show(document.getElementById('q').value.trim()||'GOOGLESUPER_REPLY_TO_THREAD'));
document.getElementById('full').onclick=()=>{const ids=new Set();D.edges.forEach(e=>{ids.add(e[0]);ids.add(e[1])});draw([...ids],D.edges,null)};
document.getElementById('q').value='GOOGLESUPER_REPLY_TO_THREAD';show('GOOGLESUPER_REPLY_TO_THREAD');</script></body></html>`;
await writeFile("out/graph.html", html);
console.log("wrote out/graph.html", (html.length / 1e6).toFixed(1), "MB");

/* OzTeen Crew — before and after photos to show customers at the door. */
(function(){
const SETS=[["Paths & drainage",[["Stepping-stone side path","01"],["Drainage trench to finished path","02"]]],["Garden beds",[["Front garden with retaining wall","03"],["Garden bed under the window","04"],["Planting and mulch","05"],["Pool garden bed","06"]]],["Hedges",[["Hedge cut back and squared off","07"],["Side hedge trim","08"]]],["Rubbish removal",[["Rubble and rock pile","09"],["Garage clear-out","10"],["Renovation waste","11"],["Green waste","12"]]],["Clearing & levelling",[["Rubble and broken tiles, levelled flat","13"],["Beside the pool","14"]]],["Pressure washing",[["Tiles up close","15"],["Terrace","16"],["Roof","17"]]]];
const V="?v=1";
const el=(tag,cls,text)=>{ const e=document.createElement(tag); if(cls) e.className=cls; if(text!=null) e.textContent=text; return e; };
let box=null, topic=0;
const src=f=>"photos/"+f+".jpg"+V;
function figure(file,label){
  const f=el("figure"), i=el("img"); i.src=src(file); i.alt=label; i.loading="lazy";
  f.append(i,el("figcaption",label==="After"?"after":"",label)); return f;
}
function pair(title,id,big){
  const card=el(big?"div":"button","pcard"); if(!big) card.type="button";
  const two=el("div","ptwo"); two.append(figure(id+"b","Before"),figure(id+"a","After"));
  card.append(two,el("b","",title)); if(!big) card.onclick=()=>zoom(title,id);
  return card;
}
function zoom(title,id){
  const z=el("div","pzoom"), back=el("button","btn","‹ Back"); back.type="button"; back.onclick=()=>z.remove();
  z.append(back,pair(title,id,true)); box.append(z);
}
function paint(){
  const tabs=box.querySelector(".ptabs"), grid=box.querySelector(".pgrid");
  tabs.replaceChildren(...SETS.map(([name],n)=>{ const b=el("button","chipt",name); b.type="button"; b.setAttribute("aria-pressed",n===topic); b.onclick=()=>{ topic=n; paint(); grid.scrollTop=0; }; return b; }));
  grid.replaceChildren(...SETS[topic][1].map(([t,id])=>pair(t,id)));
}
function close(){ if(box){ box.remove(); box=null; document.body.style.overflow=""; } }
function open(){
  if(box) return;
  box=el("div","photos"); box.setAttribute("role","dialog"); box.setAttribute("aria-label","Our work");
  const head=el("div","phead"), x=el("button","btn","Close"); x.type="button"; x.onclick=close;
  head.append(el("h2","","Our work"),x);
  box.append(head,el("div","ptabs chips"),el("div","pgrid"));
  document.body.append(box); document.body.style.overflow="hidden"; paint();
}
document.getElementById("photosBtn").onclick=open;
})();

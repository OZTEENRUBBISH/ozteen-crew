/* OzTeen Crew — Notes: "next time" notes on clients and jobs.
   A note shows up on every job for that client until someone ticks it done. */
"use strict";
(function(){
const N = { notes:[], filter:"open", adding:false, missing:false };
const lc = s => String(s||"").trim().toLowerCase();
const when = t => new Date(t).toLocaleDateString("en-AU",{day:"numeric",month:"short"});

async function load(){
  const {data,error}=await sb.from("notes").select("*").order("created_at",{ascending:false}).limit(1000);
  if(error){ N.missing=/does not exist|schema cache/i.test(error.message); N.notes=[]; return; }
  N.missing=false; N.notes=data||[];
}
function knownClients(){
  const set=new Set();
  S.jobs.forEach(j=>j.client&&set.add(j.client));
  if(window.BIZ&&BIZ.clientNames) BIZ.clientNames().forEach(n=>set.add(n));
  if(window.MAINT&&MAINT.clientNames) MAINT.clientNames().forEach(n=>set.add(n));
  return [...set].sort((a,b)=>a.localeCompare(b));
}
const openFor = (client, jobId) => N.notes.filter(n=>!n.done && ((client && lc(n.client_name)===lc(client)) || (jobId && n.job_id===jobId)));

async function add(body, client, jobId){
  body=String(body||"").trim(); if(!body) return toast("Write the note first.");
  const {error}=await sb.from("notes").insert({body, client_name:String(client||"").trim(), job_id:jobId||null, created_by:S.uid});
  if(error) return toast("Couldn't save the note: "+error.message);
  toast("Note saved"); await load(); renderAllNotes();
}
async function setDone(n, done){
  const {error}=await sb.from("notes").update({done, done_at:done?new Date().toISOString():null}).eq("id",n.id);
  if(error) return toast("Couldn't update: "+error.message);
  await load(); renderAllNotes();
}
async function remove(n){
  const {error}=await sb.from("notes").delete().eq("id",n.id);
  if(error) return toast("Couldn't delete: "+error.message);
  toast("Note deleted"); await load(); renderAllNotes();
}
function renderAllNotes(){ render(); if(S.openJob) renderCards(); if(window.HOME) HOME.render(); }

function noteRow(n, compact){
  const canDelete = n.created_by===S.uid || isOwner();
  return el("div",{class:"noterow"+(n.done?" isdone":"")},
    el("button",{type:"button",class:"tick"+(n.done?" on":""),"aria-label":n.done?"Mark as not done":"Mark as done",onclick:()=>setDone(n,!n.done)},
      svgIcon('<path d="M5 12l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>')),
    el("div",{class:"notebody"},
      el("p",{text:n.body}),
      el("small",{text:[n.client_name||(compact?null:"General"), (S.profiles[n.created_by]?pname(n.created_by):null), when(n.created_at)].filter(Boolean).join(" · ")})),
    !compact&&canDelete?el("button",{type:"button",class:"binbtn","aria-label":"Delete note",onclick:e=>confirmTwice(e.currentTarget,()=>remove(n))},binIcon()):null);
}
function binIcon(){ return svgIcon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'); }

function addForm(presetClient, jobId, onDone){
  const ta=el("textarea",{id:"nn-body"+(jobId||""),rows:"2",placeholder:"e.g. Side gate sticks, bring the long hedge trimmer"});
  const ci=el("input",{id:"nn-client"+(jobId||""),value:presetClient||"",list:"nn-clients",placeholder:"Client (optional)",autocomplete:"off"});
  const f=el("form",{class:"noteform"},
    el("label",{for:ta.id},"Note",ta),
    presetClient?null:el("label",{for:ci.id},"Client it's about",ci),
    el("datalist",{id:"nn-clients"},knownClients().map(n=>el("option",{value:n}))),
    el("div",{class:"formacts"},
      el("button",{type:"submit",class:"btn",text:"Save note"}),
      onDone?el("button",{type:"button",class:"btn ghost",text:"Cancel",onclick:onDone}):null));
  f.addEventListener("submit",async e=>{ e.preventDefault(); await add(ta.value, presetClient||ci.value, jobId); if(onDone) onDone(); });
  return f;
}

function render(){
  const box=$("#notesPage"); if(!box) return;
  box.replaceChildren();
  box.append(el("div",{class:"pagehead"},
    el("div",{}, el("h2",{text:"Notes"}), el("p",{class:"muted nm",text:"Things to remember next time. A note on a client shows on every job for them until it's ticked."})),
    el("button",{type:"button",class:"btn",text:"+ Note",onclick:()=>{ N.adding=true; render(); setTimeout(()=>{ const t=$("#nn-body"); if(t) t.focus(); },30); }})));
  if(N.missing){ box.append(el("div",{class:"note",text:"Notes aren't switched on yet. An owner needs to run setup-v2.sql in Supabase."})); return; }
  if(N.adding) box.append(el("div",{class:"card"}, addForm("",null,()=>{ N.adding=false; render(); })));
  const segs=[["open","To do"],["done","Done"],["all","All"]];
  box.append(el("div",{class:"toolbar"},
    el("div",{class:"seg big",role:"group","aria-label":"Show"}, segs.map(([v,t])=>el("button",{type:"button","aria-pressed":N.filter===v?"true":"false",text:t+(v==="open"?" ("+N.notes.filter(n=>!n.done).length+")":""),onclick:()=>{ N.filter=v; render(); }})))));
  const list=N.notes.filter(n=>N.filter==="all"||(N.filter==="done"?n.done:!n.done));
  if(!list.length){ box.append(el("div",{class:"empty",text:N.filter==="open"?"Nothing to remember right now.":"No notes here yet."})); return; }
  // group by client
  const groups={}; list.forEach(n=>{ const k=n.client_name||"General"; (groups[k]=groups[k]||[]).push(n); });
  const wrap=el("div",{class:"notegroups"});
  Object.keys(groups).sort((a,b)=>a==="General"?1:b==="General"?-1:a.localeCompare(b)).forEach(k=>{
    wrap.append(el("div",{class:"card notegroup"}, el("h3",{text:k}), groups[k].map(n=>noteRow(n,false))));
  });
  box.append(wrap);
}

// Box shown inside a job's details
function forJobBox(j){
  const notes=openFor(j.client, j.id);
  const box=el("div",{class:"jobnotes"},
    el("div",{class:"jn-head"}, el("b",{text:notes.length?"Next time notes ("+notes.length+")":"Notes for next time"}),
      el("button",{type:"button",class:"btn ghost small",text:"+ Add",onclick:()=>{ box.querySelector(".jn-form").hidden=false; box.querySelector("textarea").focus(); }})),
    notes.map(n=>noteRow(n,true)),
    el("div",{class:"jn-form",hidden:true}, addForm(j.client, j.client?null:j.id, ()=>{ box.querySelector(".jn-form").hidden=true; })));
  if(!notes.length) box.classList.add("empty-notes");
  return box;
}

window.NOTES = {
  async start(){ await load(); render(); },
  async reload(){ await load(); renderAllNotes(); },
  render, forJobBox, openFor, knownClients,
  newNote(){ N.adding=true; render(); setTimeout(()=>{ const t=$("#nn-body"); if(t) t.focus(); },30); },
  todayNotes(clients){ const set=new Set(clients.map(lc)); return N.notes.filter(n=>!n.done && n.client_name && set.has(lc(n.client_name))); },
};
})();

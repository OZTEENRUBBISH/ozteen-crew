/* OzTeen Crew — Maintenance calendar.
   Regular clients (every N weeks / months). Visits come from each client's pattern; any visit can be
   moved, retimed, skipped or booked onto the job calendar by hand, and "Group visits" suggests moves so
   several clients are done on the same day. */
"use strict";
(function(){
const M = { plans:[], visits:[], start:null, weeks:4, editPlan:null, proposals:null, missing:false, dragKey:null };
const lc = s => String(s||"").trim().toLowerCase();
const addMonthsK = (k, n) => { const d=parse(k); const day=d.getDate(); const x=new Date(d.getFullYear(), d.getMonth()+n, 1); const last=new Date(x.getFullYear(), x.getMonth()+1, 0).getDate(); x.setDate(Math.min(day,last)); return key(x); };
const daysBetween = (a,b) => Math.round((parse(b)-parse(a))/86400000);
const shortDay = k => { const d=parse(k); return DOW[d.getDay()]+" "+d.getDate()+" "+MONTHS[d.getMonth()].slice(0,3); };
const freqText = p => p.every_unit==="week" ? (p.every_n===1?"Weekly":p.every_n===2?"Every 2 weeks":"Every "+p.every_n+" weeks") : (p.every_n===1?"Monthly":"Every "+p.every_n+" months");
const tolerance = p => p.every_unit==="month" ? 5 : (p.every_n===1 ? 1 : 3);   // how far a visit may move from its normal day
const canEdit = () => isOwner();

async function load(){
  const [p,v,pp]=await Promise.all([
    sb.from("maint_plans").select("*").order("client_name"),
    sb.from("maint_visits").select("*"),
    sb.from("maint_plan_prices").select("plan_id,price"),   // owners only: crew get no rows
  ]);
  if(p.error){ M.missing=/does not exist|schema cache/i.test(p.error.message); M.plans=[]; M.visits=[]; return; }
  const prices={}; if(!pp.error) (pp.data||[]).forEach(x=>prices[x.plan_id]=x.price);
  M.missing=false; M.visits=v.data||[];
  M.plans=(p.data||[]).map(r=>({...r, price: !isOwner() ? null : (prices[r.id]!==undefined ? prices[r.id] : r.price)}));
}

/* ---------- working out the visits ---------- */
function dueDates(plan, from, to){
  const out=[]; if(!plan.start_date) return out;
  const end = plan.end_date && plan.end_date<to ? plan.end_date : to;
  if(plan.every_unit==="week"){
    const step=7*plan.every_n; let k=plan.start_date;
    if(k<from){ const jumps=Math.floor(daysBetween(k,from)/step); k=key(addDays(parse(k),jumps*step)); }
    for(let i=0; k<=end && i<400; i++){ if(k>=from) out.push(k); k=key(addDays(parse(k),step)); }
  } else {
    for(let i=0;i<600;i++){ const k=addMonthsK(plan.start_date, i*plan.every_n); if(k>end) break; if(k>=from) out.push(k); }
  }
  return out;
}
function visitsBetween(from, to){
  const wideFrom=key(addDays(parse(from),-70)), wideTo=key(addDays(parse(to),70));
  const out=[], seen=new Set();
  const make=(plan, due, ov)=>{
    const job = ov&&ov.job_id ? S.jobs.find(j=>j.id===ov.job_id) : null;
    let status = ov ? ov.status : "planned";
    if(status==="booked" && ov && !ov.job_id) status="planned";      // the booked job was deleted
    if(job && job.done) status="done";
    return { key:plan.id+"|"+due, plan, due, date:ov?ov.visit_date:due, time:(ov&&ov.visit_time)||plan.start_time||null,
             status, ov, job, moved: !!ov && ov.visit_date!==due, extra: !!(ov&&ov.extra) };
  };
  M.plans.filter(p=>p.active).forEach(plan=>{
    dueDates(plan, wideFrom, wideTo).forEach(due=>{
      const ov=M.visits.find(v=>v.plan_id===plan.id && v.due_date===due);
      const v=make(plan,due,ov); seen.add(v.key);
      if(v.date>=from && v.date<=to) out.push(v);
    });
  });
  M.visits.filter(v=>v.extra && !seen.has(v.plan_id+"|"+v.due_date)).forEach(ov=>{
    const plan=M.plans.find(p=>p.id===ov.plan_id); if(!plan||!plan.active) return;
    const v=make(plan, ov.due_date, ov); if(v.date>=from && v.date<=to) out.push(v);
  });
  return out.sort((a,b)=>(a.date+(a.time||"99")).localeCompare(b.date+(b.time||"99")));
}
function nextVisit(plan){
  const t=key(today());
  const list=visitsBetween(t, key(addDays(today(),400))).filter(v=>v.plan.id===plan.id && v.status!=="skipped" && v.status!=="done");
  return list[0]||null;
}

/* ---------- changing visits ---------- */
async function saveVisit(v, patch, msg){
  const row={ plan_id:v.plan.id, due_date:v.due, visit_date:v.date, visit_time:v.time, status:v.status==="done"?"done":(v.ov?v.ov.status:"planned"),
              extra:v.extra, job_id:v.ov?v.ov.job_id:null, updated_at:new Date().toISOString(), ...patch };
  const {error}=await sb.from("maint_visits").upsert(row,{onConflict:"plan_id,due_date"});
  if(error){ toast("Couldn't save: "+error.message); return false; }
  if(msg) toast(msg);
  await load(); render(); if(window.HOME) HOME.render();
  return true;
}
async function moveVisit(v, date){
  if(date===v.date) return;
  if(v.job){
    const {error}=await sb.from("jobs").update({start_date:date,end_date:null}).eq("id",v.job.id);
    if(error) return toast("Couldn't move the booked job: "+error.message);
    await loadAll(); renderCal();
  }
  await saveVisit(v,{visit_date:date}, v.plan.client_name+" moved to "+shortDay(date));
}
async function resetVisit(v){
  if(!v.ov) return;
  if(v.job) return toast("This visit is booked as a job. Move or delete the job instead.");
  if(v.extra){ return toast("This is an extra visit. Use Remove instead."); }
  const {error}=await sb.from("maint_visits").delete().eq("id",v.ov.id);
  if(error) return toast("Couldn't reset: "+error.message);
  toast("Back to its normal date"); await load(); render();
}
async function removeExtra(v){
  const {error}=await sb.from("maint_visits").delete().eq("id",v.ov.id);
  if(error) return toast("Couldn't remove: "+error.message);
  toast("Extra visit removed"); await load(); render();
}
async function bookVisit(v){
  const p=v.plan;
  const end = p.start_time && p.duration_mins ? (()=>{ const [h,m]=String(v.time||p.start_time).slice(0,5).split(":").map(Number); const t=h*60+m+p.duration_mins; return String(Math.floor(t/60)%24).padStart(2,"0")+":"+String(t%60).padStart(2,"0"); })() : null;
  const {data,error}=await sb.from("jobs").insert({ title:p.title, service:p.service, start_date:v.date, start_time:v.time||p.start_time||null, end_time:end,
    address:p.address, suburb:p.suburb, client_name:p.client_name, price:p.price, crew:p.crew||[], notes:(p.notes?p.notes+"\n":"")+"Maintenance: "+freqText(p).toLowerCase()+".",
    created_by:S.uid, maint_visit_key:v.key, kind:"job" }).select().single();
  if(error) return toast("Couldn't book it: "+error.message);
  await saveVisit(v,{status:"booked", job_id:data.id}, "Booked onto the job calendar");
  await loadAll(); renderAll();
}
async function bookAll(list){
  const todo=list.filter(v=>v.status==="planned");
  if(!todo.length) return toast("Nothing to book in this view.");
  for(const v of todo) await bookVisit(v);
  toast(todo.length+" visit"+(todo.length===1?"":"s")+" booked onto the job calendar");
}

/* ---------- grouping suggestions ---------- */
function suggestGroups(){
  const from=key(M.start), to=key(addDays(M.start, M.weeks*7-1)), tk=key(today());
  const vs=visitsBetween(from,to).filter(v=>v.status!=="skipped");
  const byDay={}; vs.forEach(v=>{ (byDay[v.date]=byDay[v.date]||[]).push(v); });
  const props=[];
  vs.filter(v=>v.status==="planned" && v.date>=tk).sort((a,b)=>a.date.localeCompare(b.date)).forEach(v=>{
    if((byDay[v.date]||[]).length!==1) return;                    // already sharing a day
    const tol=tolerance(v.plan); let best=null;
    for(let d=-tol; d<=tol; d++){
      const c=key(addDays(parse(v.due),d));
      if(c===v.date || c<tk || c<from || c>to) continue;
      const others=(byDay[c]||[]).filter(o=>o.key!==v.key); if(!others.length) continue;
      const same=others.filter(o=>o.plan.suburb && lc(o.plan.suburb)===lc(v.plan.suburb)).length;
      const score=same*10 + others.length*2 - Math.abs(d);
      if(!best || score>best.score) best={c, score, others};
    }
    if(best){
      props.push({v, to:best.c, with:best.others.map(o=>o.plan.client_name+(o.plan.suburb?" ("+o.plan.suburb+")":""))});
      byDay[v.date]=[]; (byDay[best.c]=byDay[best.c]||[]).push(v);
    }
  });
  M.proposals=props; render();
  if(!props.length) toast("Already grouped as well as it can be within each client's window.");
}

/* ---------- visit sheet ---------- */
function visitSheet(v){
  const p=v.plan, loc=[p.address,p.suburb].filter(Boolean).join(", ");
  const items=[
    el("div",{class:"vs-info"},
      el("b",{text:p.client_name}), el("span",{text:p.title+" · "+freqText(p)+(isOwner()&&p.price!=null?" · "+fmtPrice(Number(p.price)):"")}),
      el("span",{class:"muted",text:shortDay(v.date)+(v.time?" · "+fmtTime(String(v.time).slice(0,5)):"")+(v.moved?" (normally "+shortDay(v.due)+")":"")}),
      loc?el("a",{class:"btn ghost small",href:wazeUrl(loc),target:"_blank",rel:"noopener",text:"Directions in Waze"}):null)];
  if(canEdit() && v.status!=="done"){
    const tol=tolerance(p), from=key(addDays(parse(v.due),-tol-4)), to=key(addDays(parse(v.due),tol+4));
    const near=visitsBetween(from,to).filter(o=>o.key!==v.key && o.status!=="skipped");
    const byDay={}; near.forEach(o=>{ (byDay[o.date]=byDay[o.date]||[]).push(o); });
    const sugg=Object.keys(byDay).filter(d=>d!==v.date && d>=key(today())).sort((a,b)=>Math.abs(daysBetween(v.due,a))-Math.abs(daysBetween(v.due,b))).slice(0,4);
    const dateIn=el("input",{type:"date",id:"vs-date",value:v.date});
    const timeIn=el("input",{type:"time",id:"vs-time",value:v.time?String(v.time).slice(0,5):""});
    items.push(
      sugg.length?el("div",{class:"vs-sugg"}, el("small",{class:"muted",text:"Move to a day you're already out:"}),
        sugg.map(d=>el("button",{type:"button",class:"chipbtn",onclick:()=>{ closeSheet(); moveVisit(v,d); }},
          shortDay(d)+" · "+byDay[d].map(o=>o.plan.client_name.split(" ")[0]).join(", ")))):null,
      el("div",{class:"row2"}, el("label",{for:"vs-date"},"Date",dateIn), el("label",{for:"vs-time"},"Time",timeIn)),
      el("div",{class:"formacts wrapacts"},
        el("button",{type:"button",class:"btn",text:"Save",onclick:async()=>{ const d=dateIn.value||v.date, t=timeIn.value||null; closeSheet();
          if(d!==v.date) await moveVisit(v,d); if(t!==(v.time?String(v.time).slice(0,5):null)) await saveVisit({...v,date:d},{visit_time:t},"Time updated"); }}),
        v.status==="planned"?el("button",{type:"button",class:"btn ghost",text:"Add to job calendar",onclick:()=>{ closeSheet(); bookVisit(v); }}):null,
        v.job?el("button",{type:"button",class:"btn ghost",text:"Open job",onclick:()=>{ closeSheet(); openDetails(v.job.id); }}):null,
        v.status!=="booked"?el("button",{type:"button",class:"btn ghost",text:v.status==="skipped"?"Don't skip":"Skip this visit",onclick:()=>{ closeSheet(); saveVisit(v,{status:v.status==="skipped"?"planned":"skipped"}, v.status==="skipped"?"Visit back on":"Visit skipped"); }}):null,
        v.moved&&!v.extra&&!v.job?el("button",{type:"button",class:"btn ghost",text:"Back to normal date",onclick:()=>{ closeSheet(); resetVisit(v); }}):null,
        v.extra&&!v.job?el("button",{type:"button",class:"btn danger",text:"Remove extra visit",onclick:()=>{ closeSheet(); removeExtra(v); }}):null));
  }
  openSheet(v.status==="done"?"Visit done":"Visit", items);
}

/* ---------- plan form ---------- */
function planForm(){
  const isNew=M.editPlan==="new";
  const p=isNew?{client_name:"",title:"Garden maintenance",service:"Gardens",address:"",suburb:"",every_n:2,every_unit:"week",start_date:key(today()),start_time:"08:00",duration_mins:120,price:"",crew:[],notes:"",active:true}
               :M.plans.find(x=>x.id===M.editPlan);
  if(!p){ M.editPlan=null; return null; }
  const names=window.NOTES?NOTES.knownClients():[];
  const f=el("form",{class:"card form"},
    el("div",{class:"formhead"}, el("h3",{text:isNew?"New maintenance client":"Edit "+p.client_name})),
    el("div",{class:"grid3"},
      el("label",{for:"mp-client"},"Client",el("input",{id:"mp-client",required:true,value:p.client_name,list:"mp-clients",autocomplete:"off",placeholder:"e.g. Sam Patel"})),
      el("label",{for:"mp-title"},"What we do",el("input",{id:"mp-title",value:p.title,placeholder:"e.g. Lawn mow, edges, blow"})),
      el("label",{for:"mp-service"},"Service",el("select",{id:"mp-service"},Object.entries(SERVICES).map(([v,t])=>el("option",{value:v,selected:p.service===v},t)))),
      el("label",{for:"mp-address"},"Address",el("input",{id:"mp-address",value:p.address||"",placeholder:"e.g. 22 Forest Way"})),
      el("label",{for:"mp-suburb"},"Suburb",el("input",{id:"mp-suburb",value:p.suburb||"",placeholder:"e.g. Frenchs Forest"})),
      el("label",{for:"mp-price"},"Price per visit ($)",el("input",{id:"mp-price",type:"number",step:"0.01",min:"0",inputmode:"decimal",value:p.price==null?"":String(p.price)}))),
    el("datalist",{id:"mp-clients"},names.map(n=>el("option",{value:n}))),
    el("div",{class:"grid4"},
      el("label",{for:"mp-n"},"How often",el("select",{id:"mp-n"},[1,2,3,4,5,6,8,10,12].map(n=>el("option",{value:String(n),selected:p.every_n===n},"Every "+n)))),
      el("label",{for:"mp-unit"},"Unit",el("select",{id:"mp-unit"},el("option",{value:"week",selected:p.every_unit==="week"},"week(s)"),el("option",{value:"month",selected:p.every_unit==="month"},"month(s)"))),
      el("label",{for:"mp-start"},"First visit",el("input",{id:"mp-start",type:"date",required:true,value:p.start_date})),
      el("label",{for:"mp-time"},"Usual time",el("input",{id:"mp-time",type:"time",value:p.start_time?String(p.start_time).slice(0,5):""}))),
    el("div",{class:"grid4"},
      el("label",{for:"mp-dur"},"Takes about (mins)",el("input",{id:"mp-dur",type:"number",min:"0",step:"15",value:p.duration_mins==null?"":String(p.duration_mins)})),
      el("label",{for:"mp-end"},"Stop after (optional)",el("input",{id:"mp-end",type:"date",value:p.end_date||""}))),
    el("label",{},"Usual crew"),
    el("div",{class:"crewpick"}, activeIds().map(id=>el("label",{}, el("input",{type:"checkbox",value:id,class:"mp-crew",checked:(p.crew||[]).includes(id)}), pname(id)))),
    el("label",{for:"mp-notes"},"Notes",el("textarea",{id:"mp-notes",rows:"2",placeholder:"Gate code, what to bring, extras they like…"},p.notes||"")),
    el("label",{for:"mp-active",class:"check"}, el("input",{type:"checkbox",id:"mp-active",checked:p.active!==false}), "Active (untick to pause their visits)"),
    el("div",{class:"formacts"},
      el("button",{class:"btn",type:"submit",id:"mp-save",text:isNew?"Add client":"Save"}),
      el("button",{class:"btn ghost",type:"button",text:"Cancel",onclick:()=>{ M.editPlan=null; render(); }}),
      !isNew?el("button",{class:"btn danger push",type:"button",text:"Delete",onclick:e=>confirmTwice(e.currentTarget,async()=>{
        const {error}=await sb.from("maint_plans").delete().eq("id",p.id); if(error) return toast("Couldn't delete: "+error.message);
        toast("Maintenance client deleted"); M.editPlan=null; await load(); render(); })}):null));
  f.addEventListener("submit",async e=>{
    e.preventDefault();
    const row={ client_name:$("#mp-client").value.trim(), title:$("#mp-title").value.trim()||"Maintenance", service:$("#mp-service").value,
      address:$("#mp-address").value.trim(), suburb:$("#mp-suburb").value.trim(), price:$("#mp-price").value===""?null:Math.round(parseFloat($("#mp-price").value)*100)/100,
      every_n:parseInt($("#mp-n").value,10), every_unit:$("#mp-unit").value, start_date:$("#mp-start").value, start_time:$("#mp-time").value||null,
      duration_mins:$("#mp-dur").value===""?null:parseInt($("#mp-dur").value,10), end_date:$("#mp-end").value||null,
      crew:$$(".mp-crew").filter(i=>i.checked).map(i=>i.value), notes:$("#mp-notes").value.trim(), active:$("#mp-active").checked, updated_at:new Date().toISOString() };
    busy($("#mp-save"),true,"Saving…");
    const res = isNew ? await sb.from("maint_plans").insert({...row, created_by:S.uid}) : await sb.from("maint_plans").update(row).eq("id",p.id);
    if(res.error){ busy($("#mp-save"),false,"Save"); return toast("Couldn't save: "+res.error.message); }
    if(!isNew && row.price===null) await sb.from("maint_plan_prices").delete().eq("plan_id",p.id);
    toast(isNew?"Maintenance client added":"Saved"); M.editPlan=null; await load(); render();
  });
  return f;
}

/* ---------- page ---------- */
function visitCard(v){
  const p=v.plan;
  const card=el("button",{type:"button",class:"mvisit s-"+p.service+" st-"+v.status+(v.moved?" moved":""),draggable:canEdit()&&v.status!=="done"?"true":"false",
    "aria-label":p.client_name+", "+shortDay(v.date), onclick:()=>visitSheet(v)},
    el("span",{class:"mv-top"}, el("b",{text:p.client_name}), isOwner()&&p.price!=null?el("span",{class:"mv-price",text:fmtPrice(Number(p.price))}):null),
    el("span",{class:"mv-sub",text:[v.time?fmtTime(String(v.time).slice(0,5)):null, p.suburb].filter(Boolean).join(" · ")||p.title}),
    el("span",{class:"mv-tags"},
      v.status==="booked"?el("span",{class:"mtag ok",text:"Booked"}):null,
      v.status==="done"?el("span",{class:"mtag ok",text:"✓ Done"}):null,
      v.status==="skipped"?el("span",{class:"mtag",text:"Skipped"}):null,
      v.moved?el("span",{class:"mtag warn",text:"Moved"}):null,
      v.extra?el("span",{class:"mtag",text:"Extra"}):null));
  card.addEventListener("dragstart",e=>{ M.dragKey=v.key; e.dataTransfer.setData("text/plain",v.key); e.dataTransfer.effectAllowed="move"; });
  return card;
}
function render(){
  const box=$("#maintPage"); if(!box) return;
  box.replaceChildren();
  if(!M.start) M.start=monday(today());
  box.append(el("div",{class:"pagehead"},
    el("div",{}, el("h2",{text:"Maintenance"}), el("p",{class:"muted nm",text:"Regular clients. Drag or move visits so you can do several on one day."})),
    canEdit()?el("div",{class:"btnrow"},
      el("button",{type:"button",class:"btn ghost",text:"Group visits",onclick:suggestGroups}),
      el("button",{type:"button",class:"btn",text:"+ Client",onclick:()=>{ M.editPlan="new"; render(); scrollTo0p("#maintPage .form"); }})):null));
  if(M.missing){ box.append(el("div",{class:"note",text:"The maintenance calendar isn't switched on yet. An owner needs to run setup-v2.sql in Supabase."})); return; }
  if(M.editPlan!==null){ const f=planForm(); if(f) box.append(f); }

  const from=key(M.start), to=key(addDays(M.start, M.weeks*7-1)), tk=key(today());
  const vs=visitsBetween(from,to);
  box.append(el("div",{class:"calbar"},
    el("h2",{class:"small",text:shortDay(from)+" – "+shortDay(to)}),
    el("button",{class:"icon",type:"button","aria-label":"Previous weeks",text:"‹",onclick:()=>{ M.start=addDays(M.start,-7*M.weeks); M.proposals=null; render(); }}),
    el("button",{class:"btn ghost",type:"button",text:"Today",onclick:()=>{ M.start=monday(today()); M.proposals=null; render(); }}),
    el("button",{class:"icon",type:"button","aria-label":"Next weeks",text:"›",onclick:()=>{ M.start=addDays(M.start,7*M.weeks); M.proposals=null; render(); }}),
    canEdit()?el("button",{class:"btn ghost",type:"button",text:"Book all on calendar",onclick:()=>bookAll(vs.filter(v=>v.date>=tk))}):null));

  if(M.proposals && M.proposals.length){
    const daysSaved=M.proposals.length;
    box.append(el("div",{class:"card proposals"},
      el("div",{class:"formhead"}, el("h3",{text:"Suggested moves · saves up to "+daysSaved+" day"+(daysSaved===1?"":"s")+" out"}),
        el("div",{class:"btnrow"},
          el("button",{type:"button",class:"btn small",text:"Move all",onclick:async()=>{ const ps=M.proposals; M.proposals=null; for(const p of ps) await moveVisit(p.v,p.to); }}),
          el("button",{type:"button",class:"btn ghost small",text:"Dismiss",onclick:()=>{ M.proposals=null; render(); }}))),
      M.proposals.map(pr=>el("div",{class:"proprow"},
        el("span",{}, el("b",{text:pr.v.plan.client_name}), " "+shortDay(pr.v.date)+" → ", el("b",{text:shortDay(pr.to)}), el("small",{class:"muted",text:" with "+pr.with.join(", ")})),
        el("button",{type:"button",class:"btn ghost small",text:"Move",onclick:async()=>{ M.proposals=M.proposals.filter(x=>x!==pr); await moveVisit(pr.v,pr.to); }})))));
  }

  for(let w=0; w<M.weeks; w++){
    const ws=addDays(M.start,w*7), wk=key(ws), we=key(addDays(ws,6));
    const wv=vs.filter(v=>v.date>=wk && v.date<=we);
    const workDays=new Set(wv.filter(v=>v.status!=="skipped").map(v=>v.date)).size;
    const week=el("div",{class:"mweek"},
      el("div",{class:"mweek-head"}, el("b",{text:"Week of "+shortDay(wk)}),
        el("span",{class:"muted",text:wv.filter(v=>v.status!=="skipped").length+" visit"+(wv.length===1?"":"s")+" · "+workDays+" day"+(workDays===1?"":"s")+" out"})));
    const grid=el("div",{class:"mgrid"});
    for(let i=0;i<7;i++){
      const dk=key(addDays(ws,i)), dv=wv.filter(v=>v.date===dk);
      const cell=el("div",{class:"mday"+(dk===tk?" today":"")+(dk<tk?" past":"")+(dv.length?"":" empty")},
        el("div",{class:"mday-head"}, el("span",{text:DOW[addDays(ws,i).getDay()]}), el("b",{text:addDays(ws,i).getDate()}),
          dv.filter(v=>v.status!=="skipped").length>1?el("span",{class:"mcount",text:dv.filter(v=>v.status!=="skipped").length+" jobs"}):null),
        dv.map(visitCard));
      if(canEdit()){
        cell.addEventListener("dragover",e=>{ e.preventDefault(); cell.classList.add("drop"); });
        cell.addEventListener("dragleave",()=>cell.classList.remove("drop"));
        cell.addEventListener("drop",e=>{ e.preventDefault(); cell.classList.remove("drop"); const k=e.dataTransfer.getData("text/plain")||M.dragKey; const v=vs.find(x=>x.key===k); if(v) moveVisit(v,dk); });
      }
      grid.append(cell);
    }
    week.append(grid); box.append(week);
  }

  // clients list
  const plans=M.plans.slice().sort((a,b)=>(b.active-a.active)||a.client_name.localeCompare(b.client_name));
  box.append(el("div",{class:"card mplans"},
    el("h3",{text:"Maintenance clients ("+plans.filter(p=>p.active).length+" active)"}),
    plans.length? plans.map(p=>{ const nv=p.active?nextVisit(p):null;
      return el("div",{class:"mplan"+(p.active?"":" paused")},
        el("span",{class:"dot s-"+p.service,"aria-hidden":"true"}),
        el("div",{class:"mp-main"}, el("b",{text:p.client_name}), el("small",{text:[p.title, freqText(p), p.suburb, isOwner()&&p.price!=null?fmtPrice(Number(p.price))+"/visit":null].filter(Boolean).join(" · ")})),
        el("span",{class:"mp-next",text:p.active?(nv?"Next: "+shortDay(nv.date):"No visits"):"Paused"}),
        canEdit()?el("div",{class:"btnrow"},
          el("button",{type:"button",class:"btn ghost small",text:"+ Visit",title:"Add an extra visit",onclick:()=>addExtra(p)}),
          el("button",{type:"button",class:"btn ghost small",text:"Edit",onclick:()=>{ M.editPlan=p.id; render(); scrollTo0p("#maintPage .form"); }})):null);
    }) : el("p",{class:"muted",style:"margin:0",text:canEdit()?"No maintenance clients yet. Tap “+ Client” to add your first regular.":"No maintenance clients yet."})));
}
function addExtra(p){
  const dateIn=el("input",{type:"date",id:"ex-date",value:key(today())});
  openSheet("Extra visit for "+p.client_name, [
    el("label",{for:"ex-date"},"Date",dateIn),
    el("div",{class:"formacts"}, el("button",{type:"button",class:"btn",text:"Add visit",onclick:async()=>{
      const d=dateIn.value; if(!d) return; closeSheet();
      const {error}=await sb.from("maint_visits").insert({plan_id:p.id,due_date:d,visit_date:d,extra:true,status:"planned"});
      if(error) return toast(/duplicate|unique/i.test(error.message)?"There's already a visit for them that day.":"Couldn't add: "+error.message);
      toast("Extra visit added"); await load(); render(); }}))]);
}
function scrollTo0p(sel){ requestAnimationFrame(()=>{ const n=$(sel); if(n) n.scrollIntoView({behavior:"smooth",block:"start"}); }); }

window.MAINT = {
  async start(){ await load(); render(); },
  async reload(){ await load(); render(); if(window.HOME) HOME.render(); },
  render, onShow(v){},
  newPlan(){ M.editPlan="new"; render(); scrollTo0p("#maintPage .form"); },
  clientNames(){ return M.plans.map(p=>p.client_name); },
  weekVisits(){ const ws=monday(today()); return visitsBetween(key(ws), key(addDays(ws,6))).filter(v=>v.status!=="skipped"); },
  todayVisits(){ const t=key(today()); return visitsBetween(t,t).filter(v=>v.status==="planned"); },
  openVisit: visitSheet,
};
})();

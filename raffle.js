/* OzTeen Crew — 2027 Maintenance Raffle entries (owners only).
   Entries come from the raffle form on ozteen.com, plus the Facebook/Instagram lead form
   (imported from Meta's leads download): win a free month of garden maintenance.
   Entries close 31 Jan 2027, the winner is drawn here from 1 Feb 2027. */
"use strict";
(function(){
const R = { rows:[], loaded:false, missing:false, q:"", how:"all" };
const DRAW_FROM = new Date("2027-02-01T00:00:00+11:00");
const when = t => new Date(t).toLocaleString("en-AU",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});
const regular = r => r.how_often==="Weekly"||r.how_often==="Fortnightly"||r.how_often==="Monthly";

async function load(){
  const {data,error}=await sb.from("raffle_entries").select("*").order("created_at",{ascending:false}).limit(5000);
  if(error){ R.missing=/does not exist|schema cache/i.test(error.message); R.rows=[]; if(!R.missing) toast("Couldn't load raffle entries: "+error.message); }
  else { R.missing=false; R.rows=data||[]; }
  R.loaded=true; render();
}
function filtered(){
  const q=R.q.trim().toLowerCase();
  return R.rows.filter(r=>(R.how==="all"||(R.how==="regular"?regular(r):(r.how_often||"Not answered")===R.how))
    && (!q || [r.name,r.phone,r.email,r.suburb].some(v=>String(v||"").toLowerCase().includes(q))));
}
function tile(label, value, sub){ return el("div",{class:"tile"}, el("span",{class:"tl",text:label}), el("span",{class:"tv",text:String(value)}), sub?el("span",{class:"ts",text:sub}):null); }

function render(){
  const box=$("#raffleBody"); if(!box||!isOwner()) return;
  if(!R.loaded){ box.replaceChildren(el("p",{class:"muted",text:"Loading…"})); return; }
  if(R.missing){ box.replaceChildren(el("p",{class:"muted",text:"The raffle list isn't set up yet. Run setup-v4-raffle.sql in Supabase."})); return; }
  const rows=filtered(), all=R.rows;
  const weekAgo=Date.now()-7*864e5;
  const winners=all.filter(r=>r.winner).sort((a,b)=>new Date(a.drawn_at)-new Date(b.drawn_at));
  const subs={}; all.forEach(r=>subs[r.suburb]=(subs[r.suburb]||0)+1);
  const top=Object.entries(subs).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([s,n])=>s+" "+n).join(", ");

  const tiles=el("div",{class:"tiles rtiles"},
    tile("Entries", all.length, all.length?"Newest "+when(all[0].created_at):"None yet"),
    tile("Want regular care", all.filter(regular).length, "Weekly, fortnightly or monthly"),
    tile("Fortnightly", all.filter(r=>r.how_often==="Fortnightly").length),
    tile("Monthly", all.filter(r=>r.how_often==="Monthly").length),
    tile("This week", all.filter(r=>new Date(r.created_at)>weekAgo).length));

  const winBox = winners.length ? el("div",{class:"rwin"},
    el("b",{text:winners.length>1?"Winners drawn (latest last)":"Winner"}),
    ...winners.map(w=>el("div",{class:"rwrow"}, el("span",{class:"rwname",text:w.name+" · "+w.suburb}),
      el("a",{href:"tel:"+w.phone.replace(/[^\d+]/g,""),text:w.phone}), el("a",{href:"mailto:"+w.email,text:w.email}),
      el("small",{text:"Drawn "+when(w.drawn_at)})))) : null;

  const howSel=el("select",{"aria-label":"How often they want garden care",onchange:e=>{R.how=e.target.value; render();}},
    [["all","Everyone"],["regular","Want regular care"],["Weekly","Weekly"],["Fortnightly","Fortnightly"],["Monthly","Monthly"],["Not sure yet","Not sure yet"],["Not answered","Didn't say"]]
      .map(([v,t])=>el("option",{value:v,selected:R.how===v},t)));
  const search=el("input",{type:"search",placeholder:"Search name, phone, email, suburb…","aria-label":"Search raffle entries",value:R.q,
    oninput:e=>{ R.q=e.target.value; const pos=e.target.selectionStart; render(); const s=$("#raffleBody input[type=search]"); if(s){ s.focus(); s.setSelectionRange(pos,pos); } }});

  const head=el("tr",{}, ["#","Entered","Name","Phone","Email","Suburb","After Feb","Contacted",""].map(h=>el("th",{text:h})));
  const body=rows.map(r=>el("tr",{class:r.winner?"rwinrow":null},
    el("td",{class:"mono",text:String(r.id)}),
    el("td",{class:"nowrap",text:when(r.created_at)}),
    el("td",{class:"b"}, r.name, r.winner?el("span",{class:"rbadge",text:"Winner"}):null,
      /^(Facebook|Instagram)/.test(r.source||"")?el("span",{class:"rsrc",title:"Entered on the "+r.source,text:r.source.startsWith("Instagram")?"IG":"FB"}):null),
    el("td",{class:"nowrap"}, el("a",{href:"tel:"+r.phone.replace(/[^\d+]/g,""),text:r.phone})),
    el("td",{}, el("a",{href:"mailto:"+r.email,text:r.email})),
    el("td",{text:r.suburb}),
    el("td",{class:"nowrap",text:r.how_often||"—"}),
    el("td",{class:"c"}, el("input",{type:"checkbox",checked:r.contacted,"aria-label":"Contacted "+r.name,onchange:e=>setContacted(r,e.target.checked,e.target)})),
    el("td",{class:"c"}, el("button",{type:"button",class:"binbtn rdel","aria-label":"Delete "+r.name+" from the list",title:"Delete",onclick:e=>confirmTwice(e.currentTarget,()=>removeEntry(r,e.currentTarget))},
      svgIcon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',18)))));
  const table=rows.length
    ? el("div",{class:"tscroll"}, el("table",{class:"ledger rtable"}, el("thead",{},head), el("tbody",{},body)))
    : el("div",{class:"empty",text:all.length?"No entries match.":"No entries yet. They'll appear here as people enter on ozteen.com."});

  box.replaceChildren(...[importPanel(), tiles, winBox, el("div",{class:"toolbar"}, search, howSel, el("span",{class:"muted nm",text:rows.length+" shown"+(top?" · Top suburbs: "+top:"")})), table].filter(Boolean));
}

async function setContacted(r, on, box){
  box.disabled=true;
  const {error}=await sb.from("raffle_entries").update({contacted:on}).eq("id",r.id);
  box.disabled=false;
  if(error){ box.checked=!on; return toast("Couldn't save: "+error.message); }
  r.contacted=on;
}

async function removeEntry(r, btn){
  btn.disabled=true;
  const {data,error}=await sb.from("raffle_entries").delete().eq("id",r.id).select("id");
  if(error||!data||!data.length){ btn.disabled=false; return toast("Couldn't delete: "+(error?error.message:"not allowed")); }
  R.rows=R.rows.filter(x=>x.id!==r.id); render(); toast(r.name+" deleted from the list");
}

async function draw(btn){
  if(new Date()<DRAW_FROM) return toast("The draw opens on 1 February 2027.");
  if(!R.rows.length) return toast("No entries to draw from.");
  btn.disabled=true;
  const {data,error}=await sb.rpc("draw_raffle_winner");
  btn.disabled=false;
  if(error) return toast(error.message);
  const w=(data||[])[0]; await load();
  if(w) toast("Winner: "+w.name+" ("+w.suburb+")");
}

/* ---------- Import entries from the Facebook / Instagram lead form ----------
   Download the leads file from Meta (Ads Manager > the raffle ad > Leads > Download, or
   Meta Business Suite > Leads Center > Download), then choose it with "Import from Facebook".
   Reads Meta's UTF-16 tab-separated downloads and ordinary comma CSVs. People already on
   the list (same email or phone) and Meta test leads are skipped. */
const HOW_MAP={weekly:"Weekly",fortnightly:"Fortnightly",monthly:"Monthly",not_sure_yet:"Not sure yet","not sure yet":"Not sure yet"};
const normEmail=e=>String(e||"").trim().toLowerCase();
const normPhone=p=>{ let d=String(p||"").replace(/\D/g,""); if(d.length===11&&d.startsWith("61")) d="0"+d.slice(2); return d; };
const fmtPhone=d=>/^04\d{8}$/.test(d)?d.slice(0,4)+" "+d.slice(4,7)+" "+d.slice(7):/^0[2378]\d{8}$/.test(d)?d.slice(0,2)+" "+d.slice(2,6)+" "+d.slice(6):d;
const titleCase=s=>s.toLowerCase().replace(/(^|[\s-])\p{L}/gu,m=>m.toUpperCase());

function decodeFile(buf){
  const b=new Uint8Array(buf);
  if(b[0]===0xFF&&b[1]===0xFE) return new TextDecoder("utf-16le").decode(b.subarray(2));
  if(b[0]===0xFE&&b[1]===0xFF) return new TextDecoder("utf-16be").decode(b.subarray(2));
  let zeros=0; const n=Math.min(b.length,4000);
  for(let i=1;i<n;i+=2) if(b[i]===0) zeros++;
  if(n>20&&zeros>n/4) return new TextDecoder("utf-16le").decode(b);
  return new TextDecoder("utf-8").decode(b).replace(/^\ufeff/,"");
}
function parseTable(text){
  const first=text.split(/\r?\n/,1)[0]||"";
  const d=first.split("\t").length>first.split(",").length?"\t":",";
  const rows=[]; let row=[], cell="", inQ=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(inQ){ if(c==='"'){ if(text[i+1]==='"'){ cell+='"'; i++; } else inQ=false; } else cell+=c; }
    else if(c==='"'&&cell==="") inQ=true;
    else if(c===d){ row.push(cell); cell=""; }
    else if(c==="\n"||c==="\r"){ if(c==="\r"&&text[i+1]==="\n") i++; row.push(cell); rows.push(row); row=[]; cell=""; }
    else cell+=c;
  }
  if(cell!==""||row.length){ row.push(cell); rows.push(row); }
  return rows.filter(r=>r.some(v=>String(v).trim()!==""));
}
function readLeads(text){
  const t=parseTable(text);
  if(t.length<2) return {error:"That file has no leads in it."};
  const h=t[0].map(x=>String(x).trim().toLowerCase().replace(/^\ufeff/,"").replace(/\s+/g,"_"));
  const col=(...names)=>{ for(const n of names){ const i=h.indexOf(n); if(i>=0) return i; } return -1; };
  const part=s=>h.findIndex(x=>x.includes(s));
  const C={ name:col("full_name","name"), first:col("first_name"), last:col("last_name"),
    phone:col("phone_number","phone","mobile"), email:col("email","email_address","work_email"),
    suburb:part("suburb")>=0?part("suburb"):col("city"), how:part("how_often"),
    created:col("created_time","created","date"), platform:col("platform") };
  if(C.email<0||C.phone<0) return {error:"That doesn't look like the raffle's Facebook leads file (it needs email and phone columns)."};
  const onListE=new Set(R.rows.map(r=>normEmail(r.email))), onListP=new Set(R.rows.map(r=>normPhone(r.phone)));
  const seenE=new Set(), seenP=new Set();
  const out={total:t.length-1, rows:[], onList:0, repeated:0, test:0, bad:[]};
  for(const r of t.slice(1)){
    const v=i=>i>=0?String(r[i]??"").trim():"";
    if(r.some(x=>/^<test lead/i.test(String(x).trim()))){ out.test++; continue; }
    const name=(v(C.name)||[v(C.first),v(C.last)].filter(Boolean).join(" ")).replace(/\s+/g," ").slice(0,80);
    const digits=normPhone(v(C.phone).replace(/^p:/i,""));
    const email=normEmail(v(C.email));
    let suburb=v(C.suburb).replace(/\s+/g," ").replace(/,?\s*(NSW)?\s*\d{4}$/i,"").replace(/,?\s*NSW$/i,"").trim();
    if(suburb===suburb.toLowerCase()||suburb===suburb.toUpperCase()) suburb=titleCase(suburb);
    suburb=(suburb.length>=2?suburb:"Not given").slice(0,40);
    const missing=[];
    if(name.length<2) missing.push("name");
    if(email.length>120||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) missing.push("email");
    if(digits.length<8||digits.length>12) missing.push("phone");
    if(missing.length){ out.bad.push((name||email||"A lead")+" (no valid "+missing.join(", ")+")"); continue; }
    if(onListE.has(email)||onListP.has(digits)){ out.onList++; continue; }
    if(seenE.has(email)||seenP.has(digits)){ out.repeated++; continue; }
    seenE.add(email); seenP.add(digits);
    const plat=v(C.platform).toLowerCase();
    const row={name, phone:fmtPhone(digits), email, suburb, how_often:HOW_MAP[v(C.how).toLowerCase()]||null, consent:true,
      source:plat==="ig"||plat==="instagram"?"Instagram lead form":"Facebook lead form"};
    const when=v(C.created)?new Date(v(C.created)):null;
    if(when&&!isNaN(when)) row.created_at=when.toISOString();
    out.rows.push(row);
  }
  return out;
}
async function chooseImport(file){
  if(!file) return;
  if(file.size>5e6) return toast("That file is too big to be a leads download.");
  let res;
  try{ res=readLeads(decodeFile(await file.arrayBuffer())); }catch(e){ return toast("Couldn't read that file."); }
  if(res.error) return toast(res.error);
  R.pending=Object.assign(res,{file:file.name}); render();
}
function importPanel(){
  const p=R.pending; if(!p) return null;
  const bits=[p.total+" lead"+(p.total===1?"":"s")+" in the file", p.rows.length+" new"];
  if(p.onList) bits.push(p.onList+" already on the list");
  if(p.repeated) bits.push(p.repeated+" repeated in the file");
  if(p.test) bits.push(p.test+" Meta test lead"+(p.test===1?"":"s")+" skipped");
  if(p.bad.length) bits.push(p.bad.length+" skipped");
  return el("div",{class:"rimport"},
    el("b",{text:"Import from Facebook"}),
    el("p",{class:"nm",text:bits.join(" · ")}),
    p.bad.length?el("p",{class:"muted nm",text:"Skipped: "+p.bad.slice(0,4).join("; ")+(p.bad.length>4?" and "+(p.bad.length-4)+" more":"")}):null,
    el("div",{class:"btnrow"},
      p.rows.length?el("button",{class:"btn",type:"button",onclick:e=>doImport(e.currentTarget)},"Add "+p.rows.length+" to the list"):null,
      el("button",{class:"btn ghost",type:"button",onclick:()=>{ R.pending=null; render(); }},p.rows.length?"Cancel":"Close")));
}
async function doImport(btn){
  const p=R.pending; if(!p) return;
  btn.disabled=true; btn.textContent="Adding…";
  let added=0, clash=0; const failed=[];
  for(let i=0;i<p.rows.length;i+=100){
    const chunk=p.rows.slice(i,i+100);
    const {error}=await sb.from("raffle_entries").insert(chunk);
    if(!error){ added+=chunk.length; continue; }
    for(const row of chunk){ // one at a time, so one clash doesn't stop the rest
      const r=await sb.from("raffle_entries").insert(row);
      if(!r.error) added++; else if(r.error.code==="23505") clash++; else failed.push(row.name+": "+r.error.message);
    }
  }
  R.pending=null; await load();
  toast("Added "+added+" from Facebook"+(clash?" · "+clash+" already on the list":"")+(failed.length?" · "+failed.length+" couldn't be added: "+failed[0]:""));
}

function exportCsv(){
  const esc=v=>{ const s=String(v??""); return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s; };
  const lines=[["Entry","Entered","Name","Phone","Email","Suburb","After February","Contacted","Winner","Entered from"].join(",")]
    .concat(filtered().map(r=>[r.id,new Date(r.created_at).toLocaleString("en-AU"),r.name,r.phone,r.email,r.suburb,r.how_often||"",r.contacted?"Yes":"No",r.winner?"Yes":"No",r.source||""].map(esc).join(",")));
  const blob=new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});
  const a=el("a",{href:URL.createObjectURL(blob),download:"ozteen-raffle-entries-"+key(today())+".csv"});
  document.body.append(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },500);
}

const drawBtn=$("#raffleDraw");
if(drawBtn){
  if(new Date()<DRAW_FROM){ drawBtn.disabled=true; drawBtn.title="Opens on 1 February 2027"; drawBtn.textContent="Draw winner (from 1 Feb)"; }
  drawBtn.addEventListener("click",e=>confirmTwice(e.currentTarget,()=>draw(drawBtn)));
}
$("#raffleCsv") && $("#raffleCsv").addEventListener("click",exportCsv);
const fileIn=$("#raffleFile");
if(fileIn){
  $("#raffleImport") && $("#raffleImport").addEventListener("click",()=>fileIn.click());
  fileIn.addEventListener("change",()=>{ const f=fileIn.files[0]; fileIn.value=""; chooseImport(f); });
}
$("#raffleRefresh") && $("#raffleRefresh").addEventListener("click",load);

window.RAFFLE = { onShow(v){ if(v==="raffle" && isOwner()) load(); }, render };
})();

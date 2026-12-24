/* OzTeen Crew — 2027 Maintenance Raffle entries (owners only).
   Entries come from the raffle form on ozteen.com: win a free month of garden maintenance.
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
    el("td",{class:"b"}, r.name, r.winner?el("span",{class:"rbadge",text:"Winner"}):null),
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

  box.replaceChildren(...[tiles, winBox, el("div",{class:"toolbar"}, search, howSel, el("span",{class:"muted nm",text:rows.length+" shown"+(top?" · Top suburbs: "+top:"")})), table].filter(Boolean));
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
$("#raffleRefresh") && $("#raffleRefresh").addEventListener("click",load);

window.RAFFLE = { onShow(v){ if(v==="raffle" && isOwner()) load(); }, render };
})();

/* OzTeen Crew board — Siri tab: personal Siri keys, shortcut links, and how to build the shortcuts.
   Uses helpers from app.js (sb, S, $, el, toast, busy, isOwner, PROJECT_URL, CFG, confirmTwice). */
"use strict";

(function(){
const R = { keys:[], settings:{}, newKey:null };
const ANON = (CFG.SUPABASE_ANON_KEY||"").trim();
const LEGACY_KEY = ANON.startsWith("eyJ");             // legacy anon keys also go in an Authorization header
const URLS = {
  add:      PROJECT_URL+"/rest/v1/rpc/siri_add_job",
  open:     PROJECT_URL+"/rest/v1/rpc/siri_open_jobs",
  complete: PROJECT_URL+"/rest/v1/rpc/siri_complete_job",
};

async function copy(text, btn){
  try{ await navigator.clipboard.writeText(text); const o=btn.textContent; btn.textContent="Copied"; setTimeout(()=>btn.textContent=o,1500); }
  catch(e){ toast("Couldn't copy. Press and hold the text to copy it."); }
}
const copyRow = (label, value) => el("div",{class:"copyrow"},
  label?el("span",{class:"muted",text:label}):null, el("code",{text:value}),
  el("button",{class:"btn ghost small",type:"button",text:"Copy",onclick:e=>copy(value,e.target)}));

async function load(){
  const [k,s]=await Promise.all([
    sb.from("siri_keys").select("id,hint,created_at,last_used").order("created_at",{ascending:false}),
    sb.from("app_settings").select("key,value"),
  ]);
  if(k.error && /does not exist|schema cache/i.test(k.error.message)){ R.missing=true; return; }
  R.missing=false;
  R.keys=k.data||[]; R.settings={}; (s.data||[]).forEach(r=>R.settings[r.key]=r.value);
}
const when = t => t ? new Date(t).toLocaleDateString("en-AU",{day:"numeric",month:"short",year:"numeric"}) : "never";

async function makeKey(btn){
  busy(btn,true,"Making key…");
  const {data,error}=await sb.rpc("create_siri_key");
  busy(btn,false,"Make my Siri key");
  if(error) return toast("Couldn't make a key: "+error.message);
  R.newKey=data; await load(); render();
}
async function turnOff(id){
  const {error}=await sb.from("siri_keys").delete().eq("id",id);
  if(error) return toast("Couldn't turn it off: "+error.message);
  toast("Siri key turned off"); await load(); render();
}
async function saveLink(name, input, btn){
  const v=input.value.trim();
  if(v && !/^https:\/\/www\.icloud\.com\/shortcuts\//.test(v)) return toast("That doesn't look like a shortcut link. It should start with https://www.icloud.com/shortcuts/");
  busy(btn,true,"Saving…");
  const {error}=await sb.from("app_settings").upsert({key:name,value:v,updated_at:new Date().toISOString()},{onConflict:"key"});
  busy(btn,false,"Save");
  if(error) return toast("Couldn't save: "+error.message);
  toast(v?"Link saved. The crew will now see an Add to iPhone button.":"Link removed"); await load(); render();
}

function headersBlock(){
  return el("div",{class:"kv"},
    el("span",{text:"apikey"}), el("span",{text:"(the long key below)"}),
    LEGACY_KEY?el("span",{text:"Authorization"}):null, LEGACY_KEY?el("span",{text:"Bearer, then a space, then the same key"}):null);
}
function bodyBlock(rows){
  return el("div",{class:"kv"}, rows.flatMap(([k,v])=>[el("span",{text:k}),el("span",{text:v})]));
}

function guideNewJob(){
  return el("details",{class:"guide"}, el("summary",{text:"How to build “New OzTeen job” (owners, about 10 minutes)"}),
    el("ol",{class:"steps"},
      el("li",{}, "Open the ", el("b",{text:"Shortcuts"}), " app, tap ", el("b",{text:"+"}), " and name the shortcut ", el("b",{text:"New OzTeen job"}), ". The name is what you say to Siri."),
      el("li",{}, "Add a ", el("b",{text:"Text"}), " action and paste your Siri key into it (from Step 1 above)."),
      el("li",{}, "Add these pairs: an ", el("b",{text:"Ask for Input"}), " action, then a ", el("b",{text:"Set Variable"}), " action that saves the answer.",
        el("div",{class:"kv"},
          el("span",{text:"Job"}), el("span",{text:"Ask for Text: “What's the job?”"}),
          el("span",{text:"Client"}), el("span",{text:"Ask for Text: “Who's the client?”"}),
          el("span",{text:"Suburb"}), el("span",{text:"Ask for Text: “Which suburb?”"}),
          el("span",{text:"Price"}), el("span",{text:"Ask for Number: “What's the quote price?”"}))),
      el("li",{}, el("b",{text:"Day: "}), "Ask for Input with input type ", el("b",{text:"Date"}), " (“What day?”), then ", el("b",{text:"Format Date"}), " with Date Format ", el("b",{text:"Custom"}), " and format string ", el("code",{text:"yyyy-MM-dd"}), ", then Set Variable ", el("b",{text:"Day"}), " to the Formatted Date."),
      el("li",{}, el("b",{text:"Time: "}), "Ask for Input with input type ", el("b",{text:"Time"}), " (“What time?”), then ", el("b",{text:"Format Date"}), " with Custom format ", el("code",{text:"HH:mm"}), ", then Set Variable ", el("b",{text:"Time"}), "."),
      el("li",{}, el("b",{text:"Service: "}), "add a ", el("b",{text:"List"}), " action with four items: Rubbish removal, Gardens and landscaping, Pressure washing, Stump grinding. Then ", el("b",{text:"Choose from List"}), " (prompt “Which service?”), then Set Variable ", el("b",{text:"Service"}), "."),
      el("li",{}, "Add ", el("b",{text:"Get Contents of URL"}), " and paste this URL:", copyRow("",URLS.add),
        el("span",{class:"sub",text:"Tap the arrow to show more. Method: POST. Headers:"}), headersBlock(), copyRow("Key:",ANON),
        el("span",{class:"sub",text:"Request Body: JSON. Add these fields (Text unless it says Number), each set to the variable named:"}),
        bodyBlock([["p_key","the Text from step 2"],["p_title","Job"],["p_client","Client"],["p_date","Day"],["p_time","Time"],["p_suburb","Suburb"],["p_price","Number → Price"],["p_service","Service"]])),
      el("li",{}, "Add ", el("b",{text:"Get Dictionary Value"}), ": Get ", el("b",{text:"Value"}), " for key ", el("code",{text:"message"}), " in ", el("b",{text:"Contents of URL"}), "."),
      el("li",{}, "Add ", el("b",{text:"Show Result"}), " with the Dictionary Value. Siri reads it back, e.g. “Added. Hedge trim for Sam Patel on Thursday 10 December at 9am, $465.”"),
      el("li",{}, "Test it: say ", el("b",{text:"“Hey Siri, New OzTeen job”"}), ". The job appears on the calendar straight away.")));
}
function guideComplete(){
  return el("details",{class:"guide"}, el("summary",{text:"How to build “Complete OzTeen job” (about 10 minutes)"}),
    el("ol",{class:"steps"},
      el("li",{}, "In ", el("b",{text:"Shortcuts"}), ", tap ", el("b",{text:"+"}), " and name it ", el("b",{text:"Complete OzTeen job"}), "."),
      el("li",{}, "Add a ", el("b",{text:"Text"}), " action and paste your Siri key into it."),
      el("li",{}, "Add ", el("b",{text:"Get Contents of URL"}), ":", copyRow("",URLS.open),
        el("span",{class:"sub",text:"Tap the arrow to show more. Method: POST. Headers:"}), headersBlock(), copyRow("Key:",ANON),
        el("span",{class:"sub",text:"Request Body: JSON, with one Text field:"}), bodyBlock([["p_key","the Text from step 2"]])),
      el("li",{}, el("b",{text:"Get Dictionary Value"}), " for key ", el("code",{text:"jobs"}), ", then ", el("b",{text:"Choose from List"}), " (prompt “Which job did you finish?”), then Set Variable ", el("b",{text:"Job"}), "."),
      el("li",{}, "Ask for Input + Set Variable pairs:",
        el("div",{class:"kv"},
          el("span",{text:"Price"}), el("span",{text:"Ask for Text: “Final price? Say same to keep the quote.”"}),
          el("span",{text:"Tip"}), el("span",{text:"Ask for Number: “How much were the tip fees?”"}),
          el("span",{text:"Other"}), el("span",{text:"Ask for Number: “Any other costs?”"}),
          el("span",{text:"Cash"}), el("span",{text:"Ask for Text: “Was it paid in cash?”"}))),
      el("li",{}, "Add ", el("b",{text:"Get Contents of URL"}), ":", copyRow("",URLS.complete),
        el("span",{class:"sub",text:"Method POST, the same two headers as step 3. Request Body: JSON:"}),
        bodyBlock([["p_key","the Text from step 2"],["p_job","Job"],["p_price","Price"],["p_tip","Number → Tip"],["p_other","Number → Other"],["p_cash","Cash"]])),
      el("li",{}, el("b",{text:"Get Dictionary Value"}), " for key ", el("code",{text:"message"}), ", then ", el("b",{text:"Show Result"}), "."),
      el("li",{}, "Test it: say ", el("b",{text:"“Hey Siri, Complete OzTeen job”"}), ". Siri lists today's and recent jobs, asks the questions, marks the job done and adds it to Accounts.")));
}
function shareGuide(){
  return el("details",{class:"guide"}, el("summary",{text:"How to share the shortcuts with the crew"}),
    el("ol",{class:"steps"},
      el("li",{}, "In Shortcuts, press and hold your finished shortcut and tap ", el("b",{text:"Duplicate"}), "."),
      el("li",{}, "Open the copy and ", el("b",{text:"delete your key"}), " from the Text action, so the box is empty. Never share a shortcut with your own key in it."),
      el("li",{}, "Tap the shortcut's name at the top → ", el("b",{text:"Details"}), " → ", el("b",{text:"Setup"}), " → ", el("b",{text:"Add Question"}), ", choose the empty Text, and set the question to “Paste your Siri key from crew.ozteen.com”.",
        el("span",{class:"sub",text:"Menu names move around between iOS versions. If you can't see Setup, look for Import Questions in the shortcut's settings."})),
      el("li",{}, "For “Complete OzTeen job”, also delete the Price, Tip, Other and Cash questions from the copy. Crew don't see or enter money: whatever they say there is ignored and Siri never reads amounts back to them."),
      el("li",{}, "Tap ", el("b",{text:"Share"}), " → ", el("b",{text:"Copy iCloud Link"}), ", paste the link into the box above and click Save. Then you can delete the copy."),
      el("li",{}, "Crew open this page on their iPhone, make their own key, tap ", el("b",{text:"Add to iPhone"}), " and paste the key when asked. Nick does the same for both shortcuts.")));
}

function render(){
  const box=$("#siriPage"); if(!box) return;
  box.replaceChildren();
  if(R.missing){
    box.append(el("div",{class:"note",text:"Siri isn't switched on yet. An owner needs to run setup-siri.sql in Supabase (see the README)."}));
    return;
  }
  const owner=isOwner();
  const links={add:R.settings.siri_add_link||"", complete:R.settings.siri_complete_link||""};

  // Intro
  box.append(el("div",{class:"card"},
    el("h3",{text:"Talk to the crew board"}),
    el("p",{class:"muted",style:"margin:0",text:owner
      ?"Add jobs and complete them by voice, without opening the website. When you complete a job it asks for tip fees, other costs and cash, then adds it to Accounts. When crew complete one, no money is asked or read out; check it in Accounts."
      :"Complete your jobs by voice, without opening the website. Siri asks a few quick questions and marks the job done."}),
    el("div",{class:"say"}, owner?el("span",{text:"“Hey Siri, New OzTeen job”"}):null, el("span",{text:"“Hey Siri, Complete OzTeen job”"})),
    el("p",{class:"hint",style:"margin:10px 0 0",text:"iPhone only (uses Apple's Shortcuts app)."})));

  // Step 1: key
  const keyCard=el("div",{class:"card"},
    el("h3",{text:"Step 1: Your Siri key"}),
    el("p",{class:"muted",style:"margin:0 0 10px",text:"Your key lets Siri act as you. Keep it to yourself, like a password. If it's ever shared or your phone is lost, turn it off and make a new one."}));
  if(R.newKey){
    keyCard.append(el("div",{class:"keybox"}, el("code",{text:R.newKey}),
      el("button",{class:"btn small",type:"button",text:"Copy key",onclick:e=>copy(R.newKey,e.target)})),
      el("p",{class:"hint",style:"margin:8px 0 0",text:"This key is only shown once. Copy it now and paste it into your shortcut."}));
  }
  keyCard.append(el("button",{class:R.newKey?"btn ghost":"btn",type:"button",style:"margin-top:10px",text:"Make my Siri key",onclick:e=>makeKey(e.target)}));
  if(R.keys.length) keyCard.append(el("div",{class:"keylist"}, R.keys.map(k=>el("div",{class:"keyrow"},
    el("span",{text:"Key ending …"+k.hint+" · made "+when(k.created_at)+" · last used "+when(k.last_used)}),
    el("button",{class:"btn danger small",type:"button",text:"Turn off",onclick:e=>confirmTwice(e.target,()=>turnOff(k.id))})))));
  box.append(keyCard);

  // Step 2: get the shortcuts
  const linkCard=el("div",{class:"card"}, el("h3",{text:"Step 2: Add the shortcuts to your iPhone"}));
  const linkLine=(name,label,url)=> url
    ? el("a",{class:"btn linkbtn",href:url,target:"_blank",rel:"noopener",text:"Add “"+label+"” to iPhone"})
    : el("span",{class:"muted",text:"“"+label+"”: "+(owner?"no link yet. Build it below, then share it.":"not ready yet. Ask Max or Nick to share it.")});
  linkCard.append(el("div",{class:"btnrow"},
    owner?linkLine("add","New OzTeen job",links.add):null,
    linkLine("complete","Complete OzTeen job",links.complete)));
  linkCard.append(el("p",{class:"hint",style:"margin:10px 0 0",text:"When you add it, paste your key from Step 1 when asked. Then try it: “Hey Siri, Complete OzTeen job”."}));
  box.append(linkCard);

  // Owners: build + share
  if(owner){
    const input=(name,ph)=>{ const i=el("input",{id:"lk-"+name,value:R.settings[name]||"",placeholder:ph}); return i; };
    const addIn=input("siri_add_link","https://www.icloud.com/shortcuts/…"), compIn=input("siri_complete_link","https://www.icloud.com/shortcuts/…");
    box.append(el("div",{class:"card"},
      el("h3",{text:"Owners: build and share the shortcuts"}),
      el("p",{class:"muted",style:"margin:0",text:"Build each shortcut once on your iPhone, then share it here so Nick and the crew can add it in one tap. Open this page on your iPhone so you can copy the web addresses straight into Shortcuts."}),
      guideNewJob(), guideComplete(), shareGuide(),
      el("div",{class:"grid2",style:"margin-top:14px"},
        el("label",{for:"lk-siri_add_link"},"“New OzTeen job” share link", addIn,
          el("button",{class:"btn ghost small",type:"button",text:"Save",style:"align-self:flex-start;margin-top:4px",onclick:e=>saveLink("siri_add_link",addIn,e.target)})),
        el("label",{for:"lk-siri_complete_link"},"“Complete OzTeen job” share link", compIn,
          el("button",{class:"btn ghost small",type:"button",text:"Save",style:"align-self:flex-start;margin-top:4px",onclick:e=>saveLink("siri_complete_link",compIn,e.target)})))));
  }
}

window.SIRI = {
  async start(){ await load(); render(); },
  render,
};
})();

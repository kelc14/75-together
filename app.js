"use strict";
const $ = id => document.getElementById(id);
const HABITS = [
  ["workout1","Workout 1","Movement that fits your day."],
  ["workout2","Workout 2","A walk, mobility or another suitable session."],
  ["outdoors","Outdoor movement","One of your workouts can count."],
  ["alcohol","No alcohol","An alcohol-free day."],
  ["nutrition","Healthy eating","Regular, nourishing meals."],
  ["water","Water goal","Meet your personal hydration goal."],
  ["reading","Read 10 pages","Make time for a few pages."]
];
const config = window.CHALLENGE_CONFIG || {};
const base = (config.supabaseUrl || "").replace(/\/$/,"");
const configured = /^https:\/\/[a-zA-Z0-9.-]+$/.test(base) && !!config.supabaseKey;
const storageKey = "75together-session-v1";
const demoKey = "75together-demo-v1";
let session=null, demo=false, me=null, members=[], logs=[], challenge=null, selected=null, calendarUser=null, busy=false, reading=false, timer=null, toastTimer=null, refreshPromise=null;
const dateString = d => new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
const today = () => dateString(new Date());
const utc = s => Date.parse(s+"T00:00:00Z");
const addDays = (s,n) => new Date(utc(s)+n*86400000).toISOString().slice(0,10);
const diff = (a,b) => Math.round((utc(a)-utc(b))/86400000);
const fmt = (s,opts={month:"short",day:"numeric"}) => new Intl.DateTimeFormat("en-US",{timeZone:"UTC",...opts}).format(new Date(utc(s)));
const clamp = (n,a,b) => Math.min(Math.max(n,a),b);
const getDay = () => clamp(diff(today(),challenge.start_date)+1,0,75);
const last = () => addDays(challenge.start_date,74);
const selectedToday = () => clampDate(today());
const clampDate = s => s < challenge.start_date ? challenge.start_date : s > last() ? last() : s;
const validDate = s => s>=challenge.start_date && s<=last() && s<=today();
const count = (uid,date) => HABITS.filter(([h])=>logs.some(r=>r.user_id===uid&&r.log_date===date&&r.habit===h)).length;
const checked = (uid,date,h) => logs.some(r=>r.user_id===uid&&r.log_date===date&&r.habit===h);
const doneDays = uid => Array.from({length:75},(_,i)=>addDays(challenge.start_date,i)).filter(d=>d<=today()&&count(uid,d)===HABITS.length).length;
function streak(uid){
  let d = selectedToday(), n=0;
  if(d===today() && count(uid,d)!==HABITS.length) d=addDays(d,-1);
  while(d>=challenge.start_date && d<=today() && count(uid,d)===HABITS.length){n++;d=addDays(d,-1);}
  return n;
}
function toast(msg){$("toast").textContent=msg;$("toast").hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").hidden=true,3500)}
function node(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x;}
function setText(id,text){$(id).textContent=text}
function setStatus(text){setText("sync-status",text)}
function storeSession(s){session=s; if(s)localStorage.setItem(storageKey,JSON.stringify(s));else localStorage.removeItem(storageKey);}
async function authRequest(grant,body){
 const r=await fetch(base+"/auth/v1/token?grant_type="+grant,{method:"POST",headers:{apikey:config.supabaseKey,"Content-Type":"application/json"},body:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw new Error(data.msg||data.error_description||data.message||"Unable to sign in");return data;
}
async function token(){
 if(!session)throw new Error("Please sign in again.");
 if(session.expires_at && session.expires_at>Date.now()/1000+60)return session.access_token;
 if(!refreshPromise)refreshPromise=authRequest("refresh_token",{refresh_token:session.refresh_token}).then(s=>{if(!session)throw new Error("Signed out");storeSession(s);return s.access_token}).finally(()=>refreshPromise=null);
 return refreshPromise;
}
async function api(path,method="GET",body,prefer){
 const access=await token();
 const headers={apikey:config.supabaseKey,Authorization:"Bearer "+access,"Content-Type":"application/json"};
 if(prefer)headers.Prefer=prefer;
 const response=await fetch(base+"/rest/v1/"+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store"});
 if(!response.ok){let message="Could not synchronize.";try{const e=await response.json();message=e.message||message;}catch{}throw new Error(message)}
 if(response.status===204)return null;
 const text=await response.text();return text?JSON.parse(text):null;
}
function demoSave(){localStorage.setItem(demoKey,JSON.stringify({challenge,logs}));}
async function load(){
 if(demo){const stored=JSON.parse(localStorage.getItem(demoKey)||"null");challenge=stored?.challenge||{id:1,start_date:today()}; logs=stored?.logs||[];members=[{user_id:"demo-me",name:"You",is_owner:true},{user_id:"demo-sister",name:"Sister",is_owner:false}];me=members[0];return;}
 const [c,p]=await Promise.all([api("challenge?id=eq.1&select=*"),api("participants?select=user_id,name,is_owner&order=is_owner.desc")]);
 const uid=session.user.id;
 if(!c.length||!p.some(x=>x.user_id===uid))throw new Error("Your account is not on the challenge participant list.");
 // Each participant can have up to 525 rows, within the default 1,000-row API limit.
 const l=(await Promise.all(p.map(person=>api("checkins?select=user_id,log_date,habit&user_id=eq."+encodeURIComponent(person.user_id))))).flat();
 challenge=c[0];members=p;logs=l;me=p.find(x=>x.user_id===uid);
}
function render(){
 if(!challenge||!me)return;
 selected=clampDate(selected||selectedToday());calendarUser=members.some(p=>p.user_id===calendarUser)?calendarUser:me.user_id;
 const day=getDay(), end=last(), actual=today(), selDay=diff(selected,challenge.start_date)+1;
 setText("hello","Hi, "+me.name+".");
 setText("date-range",fmt(challenge.start_date)+" – "+fmt(end,{month:"short",day:"numeric",year:"numeric"}));
 setText("day-number",day);
 $("journey-bar").style.width=(day/75*100)+"%";
 setText("journey-label",day===0?"Starts "+fmt(challenge.start_date):Math.max(0,75-day)+" days to go");
 setText("finish-label","Ends "+fmt(end));
 const people=$("people");people.replaceChildren();
 for(const p of members){
   const isMe=p.user_id===me.user_id, n=count(p.user_id,actual);
   const card=node("article","person"+(isMe?" me":""));const top=node("div","person-top");
   top.append(node("span","avatar",(p.name[0]||"?").toUpperCase()),node("span","person-name",p.name+(isMe?" · You":"")));
   const stats=node("div","person-stat",String(n));stats.append(node("small",null," / "+HABITS.length));
   const bar=node("div","mini-bar");for(let i=0;i<HABITS.length;i++)bar.append(node("i",i<n?"on":""));
   card.append(top,stats,bar,node("div","person-caption",doneDays(p.user_id)+" full days · "+streak(p.user_id)+" day streak"));
   people.append(card);
 }
 setText("selected-label",(selected===actual?"TODAY":"DAY "+selDay)+" · "+fmt(selected,{weekday:"short",month:"short",day:"numeric"}));
 $("prev-day").disabled=selected<=challenge.start_date||busy;
 $("next-day").disabled=selected>=last()||selected>=actual||busy;
 $("today").hidden=selected===selectedToday();
 const habitBox=$("habits");habitBox.replaceChildren();
 for(const [id,title,note] of HABITS){
  const button=node("button","habit");button.type="button";button.disabled=!validDate(selected)||busy;button.dataset.habit=id;
  button.setAttribute("aria-pressed",String(checked(me.user_id,selected,id)));
  const icon=node("span","check","✓");icon.setAttribute("aria-hidden","true");
  const label=node("span");label.append(node("span","habit-title",title),node("span","habit-note",note));button.append(icon,label);
  button.addEventListener("click",()=>toggle(id));habitBox.append(button);
 }
 const n=count(me.user_id,selected);
 setText("day-message",!validDate(selected)?"This day isn't available for check-ins yet.":n===HABITS.length?"All seven habits checked off.":n+" of "+HABITS.length+" complete. Recovery counts; no restart required.");
 const tabs=$("calendar-tabs");tabs.replaceChildren();
 for(const p of members){const b=node("button",null,p.name);b.type="button";b.setAttribute("aria-pressed",String(p.user_id===calendarUser));b.addEventListener("click",()=>{calendarUser=p.user_id;render()});tabs.append(b)}
 const grid=$("calendar-grid");grid.replaceChildren();
 for(let i=0;i<75;i++){const d=addDays(challenge.start_date,i),n=count(calendarUser,d);const b=node("button","day"+(d>actual?" future":n===HABITS.length?" full":n?" partial":"")+(d===selected?" selected":""),String(i+1));b.type="button";b.setAttribute("aria-label","Day "+(i+1)+", "+fmt(d)+", "+n+" of "+HABITS.length+" complete");b.setAttribute("aria-pressed",String(d===selected));b.addEventListener("click",()=>{selected=d;render();$("habits").scrollIntoView({block:"nearest",behavior:"smooth"})});grid.append(b)}
 const date=$("start-date");if(document.activeElement!==date)date.value=challenge.start_date;
 const canChange=me.is_owner&&!logs.length&&!busy;date.disabled=!canChange;$("start-form").querySelector("button").disabled=!canChange;
 setText("settings-help",logs.length?"Start date is locked after check-ins begin.":me.is_owner?"Set the shared start date before either person logs a habit.":"The challenge owner sets the date.");
}
async function sync(showToast=false){
 if(busy||reading||!me)return;reading=true;
 try{await load();render();setStatus(demo?"Local demo":"Synced just now");if(showToast)toast(demo?"Demo refreshed.":"Progress refreshed.")}
 catch(e){setStatus("Sync failed");if(showToast)toast(e.message);}
 finally{reading=false;}
}
async function toggle(h){
 if(busy||reading||!validDate(selected))return;
 busy=true;const date=selected, was=checked(me.user_id,date,h), row={user_id:me.user_id,log_date:date,habit:h};
 const previous=logs.slice();logs=was?logs.filter(r=>!(r.user_id===row.user_id&&r.log_date===date&&r.habit===h)):[...logs,row];render();setStatus("Saving…");
 try{
  if(demo)demoSave();
  else if(was)await api("checkins?user_id=eq."+me.user_id+"&log_date=eq."+date+"&habit=eq."+h,"DELETE");
  else await api("checkins?on_conflict=user_id,log_date,habit","POST",row,"resolution=ignore-duplicates,return=minimal");
  setStatus(demo?"Local demo":"Saved"); 
 }catch(e){logs=previous;setStatus("Not saved");toast("Could not save. "+e.message)}
 finally{busy=false;render();}
}
async function openDashboard(isDemo){
 demo=isDemo;selected=null;calendarUser=null;await load();$("login").hidden=true;$("dashboard").hidden=false;$("signout").hidden=false;$("demo-banner").hidden=!demo;setStatus(demo?"Local demo":"Synced just now");render();
 clearInterval(timer);timer=setInterval(()=>{if(!document.hidden)sync()},15000);
}
function showLogin(){clearInterval(timer);me=null;challenge=null;logs=[];members=[];demo=false;$("dashboard").hidden=true;$("signout").hidden=true;$("login").hidden=false;$("setup-note").hidden=configured;$("login-form").querySelector("button").disabled=!configured;}
$("login-form").addEventListener("submit",async e=>{
 e.preventDefault();if(!configured)return;const b=e.target.querySelector("button"),error=$("login-error");b.disabled=true;error.hidden=true;
 try{const d=new FormData(e.target);storeSession(await authRequest("password",{email:d.get("email").trim(),password:d.get("password")}));await openDashboard(false);e.target.reset();}
 catch(err){storeSession(null);error.textContent=err.message;error.hidden=false;showLogin();}
 finally{b.disabled=!configured}
});
$("demo").addEventListener("click",()=>openDashboard(true).catch(e=>toast(e.message)));
$("signout").addEventListener("click",async()=>{if(!demo&&session){try{await fetch(base+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:config.supabaseKey,Authorization:"Bearer "+session.access_token}})}catch{}storeSession(null)}showLogin()});
$("prev-day").addEventListener("click",()=>{selected=clampDate(addDays(selected,-1));render()});
$("next-day").addEventListener("click",()=>{selected=clampDate(addDays(selected,1));render()});
$("today").addEventListener("click",()=>{selected=selectedToday();render()});
$("refresh").addEventListener("click",()=>sync(true));
$("start-form").addEventListener("submit",async e=>{
 e.preventDefault();if(busy||reading||!me.is_owner||logs.length)return;
 const start=$("start-date").value;if(!start)return;busy=true;
 try{if(demo){challenge.start_date=start;demoSave()}else{const r=await api("challenge?id=eq.1","PATCH",{start_date:start},"return=representation");if(!r?.length)throw new Error("Start date is locked or you don't have permission.");challenge=r[0];}selected=selectedToday();toast("Start date saved.")}
 catch(err){toast(err.message)}finally{busy=false;render()}
});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)sync()});
window.addEventListener("online",()=>sync());
(async()=>{showLogin();if(configured){try{session=JSON.parse(localStorage.getItem(storageKey)||"null");if(session)await openDashboard(false)}catch(e){storeSession(null);showLogin();toast("Please sign in to continue.")}}})();
if("serviceWorker" in navigator&&location.protocol==="https:")navigator.serviceWorker.register("./sw.js").catch(()=>{});

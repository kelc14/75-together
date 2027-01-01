"use strict";
const $ = id => document.getElementById(id);
const HABITS = [
  ["workout1","Workout 1","20-minute goal."],
  ["workout2","Workout 2","20-minute goal."],
  ["outdoors","Outdoor movement","One of your workouts can count."],
  ["alcohol","No alcohol","An alcohol-free day."],
  ["nutrition","Healthy eating","Regular, nourishing meals."],
  ["water","Water goal","10 glasses."],
  ["reading","Read 10 pages","Make time for a few pages."]
];
const config = window.CHALLENGE_CONFIG || {};
const base = (config.supabaseUrl || "").replace(/\/$/,"");
const configured = /^https:\/\/[a-zA-Z0-9.-]+$/.test(base) && !!config.supabaseKey;
const storageKey = "75together-session-v1";
const demoKey = "75together-demo-v1";
let session=null, demo=false, me=null, members=[], logs=[], details=[], challenge=null, selected=null, calendarUser=null, busy=false, reading=false, timer=null, toastTimer=null, refreshPromise=null, activeView="daily";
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
const isWorkout = h => h==="workout1" || h==="workout2";
const detailRow = (uid,date,h) => details.find(r=>r.user_id===uid&&r.log_date===date&&r.habit===h);
const unitsFor = (uid,date,h) => detailRow(uid,date,h)?.units || 0;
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
function demoSave(){localStorage.setItem(demoKey,JSON.stringify({challenge,logs,details}));}
async function load(){
 if(demo){const stored=JSON.parse(localStorage.getItem(demoKey)||"null");challenge=stored?.challenge||{id:1,start_date:today()}; logs=stored?.logs||[];details=stored?.details||[];members=[{user_id:"demo-me",name:"You",is_owner:true},{user_id:"demo-sister",name:"Sister",is_owner:false}];me=members[0];return;}
 const [c,p]=await Promise.all([api("challenge?id=eq.1&select=*"),api("participants?select=user_id,name,is_owner&order=is_owner.desc")]);
 const uid=session.user.id;
 if(!c.length||!p.some(x=>x.user_id===uid))throw new Error("Your account is not on the challenge participant list.");
 // Each participant can have up to 525 rows, within the default 1,000-row API limit.
 const [l,d]=await Promise.all([
  Promise.all(p.map(person=>api("checkins?select=user_id,log_date,habit&user_id=eq."+encodeURIComponent(person.user_id)))),
  Promise.all(p.map(person=>api("daily_details?select=user_id,log_date,habit,units&user_id=eq."+encodeURIComponent(person.user_id))))
 ]);
 challenge=c[0];members=p;logs=l.flat();details=d.flat();me=p.find(x=>x.user_id===uid);
}
function renderDetail(id){
 const workout=isWorkout(id), units=unitsFor(me.user_id,selected,id), max=workout?12:10;
 const section=node("div","habit-detail "+(workout?"workout-detail":"water-detail"));
 const header=node("div","detail-head");
 const previous=!units && checked(me.user_id,selected,id);
 header.append(node("span","detail-total", workout ? (previous?"Goal checked · time not yet logged":units*5+" min logged") : (previous?"Goal checked · glasses not yet logged":units+" glass"+(units===1?"":"es")+" logged")));
 if((workout&&units>=4)||(!workout&&units===10)) header.append(node("span","detail-met","Goal met"));
 section.append(header);
 const grid=node("div","detail-grid");grid.setAttribute("role","group");grid.setAttribute("aria-label",workout?"Workout minutes, five-minute increments":"Glasses of water");
 for(let i=1;i<=max;i++){
   const b=node("button","detail-tick"+(i<=units?" active":"")+((workout&&i===4)||(!workout&&i===10)?" target":""),workout?String(i*5):String(i));
   b.type="button";b.disabled=busy||reading||!validDate(selected);
   b.setAttribute("aria-pressed",String(i<=units));
   b.setAttribute("aria-label",workout?"Log "+i*5+" total minutes"+(i===4?", goal":""):"Log "+i+" total glass"+(i===1?"":"es")+(i===10?", goal":""));
   b.addEventListener("click",()=>setDetail(id,i===units?i-1:i));
   grid.append(b);
 }
 section.append(grid);
 const help=node("div","detail-help",workout?"Tap your total minutes. 20 min completes the habit.":"Tap your total glasses. Ten completes the habit.");
 section.append(help);
 return section;
}
const elapsedDates = () => Array.from({length:getDay()},(_,i)=>addDays(challenge.start_date,i));
const minutesOn = (uid,d) => 5*(unitsFor(uid,d,"workout1")+unitsFor(uid,d,"workout2"));
const minutesBetween = (uid,start,end) => elapsedDates().filter(d=>d>=start&&d<=end).reduce((sum,d)=>sum+minutesOn(uid,d),0);
const alcoholDays = uid => elapsedDates().filter(d=>checked(uid,d,"alcohol")).length;
const completionPct = uid => {
 const days=elapsedDates();
 return days.length ? Math.round(100*days.reduce((sum,d)=>sum+count(uid,d),0)/(days.length*HABITS.length)) : 0;
};
const weekStart = () => addDays(today(),-((new Date(utc(today())).getUTCDay()+6)%7));
function habitStreak(uid,habit){
 const dates=elapsedDates();
 let best=0, run=0;
 for(const d of dates){run=checked(uid,d,habit)?run+1:0;best=Math.max(best,run);}
 const lastDate=dates[dates.length-1];
 if(lastDate===today()&&!checked(uid,lastDate,habit)){
  let k=dates.length-2;run=0;
  while(k>=0&&checked(uid,dates[k],habit)){run++;k--;}
 }
 return {current:run,longest:best};
}
function showView(view){
 activeView=view==="progress"?"progress":"daily";
 $("daily-view").hidden=activeView!=="daily";
 $("progress-view").hidden=activeView!=="progress";
 $("daily-tab").setAttribute("aria-pressed",String(activeView==="daily"));
 $("progress-tab").setAttribute("aria-pressed",String(activeView==="progress"));
 if(me&&activeView==="progress")renderProgress();
}
function renderProgress(){
 if(!me||!challenge)return;
 const start=weekStart(), end=addDays(start,6), days=Array.from({length:7},(_,i)=>addDays(start,i));
 setText("week-range",fmt(start)+" – "+fmt(end));
 const week=$("week-totals");week.replaceChildren();
 const overview=$("overall-totals");overview.replaceChildren();
 const ordered=members.slice().sort((a,b)=>Number(b.user_id===me.user_id)-Number(a.user_id===me.user_id));
 for(const [i,p] of ordered.entries()){
  const uid=p.user_id, tone=i===0?"lilac":"aqua", card=node("article","stat-card "+tone);
  card.append(node("div","stat-name",p.name),node("div","stat-big",minutesBetween(uid,start,end)+" min"),node("div","stat-unit","Exercise this week"));
  week.append(card);
  const overall=node("article","stat-card "+tone);
  overall.append(node("div","stat-name",p.name));
  const all=node("div","stat-value",minutesBetween(uid,challenge.start_date,last())+" min");
  overall.append(all,node("div","stat-unit","Total exercise"),node("div","stat-value",String(alcoholDays(uid))),node("div","stat-unit","Alcohol-free days"),node("div","stat-value",completionPct(uid)+"%"),node("div","stat-unit","Habit completion to date"));
  overview.append(overall);
 }
 const legend=$("week-legend");legend.replaceChildren();
 for(const [i,p] of ordered.entries()){const x=node("span","week-key");x.append(node("i",i===0?"lilac-key":"aqua-key"),node("span",null,p.name));legend.append(x);}
 const max=Math.max(20,...days.flatMap(d=>ordered.map(p=>d>=challenge.start_date&&d<=today()&&d<=last()?minutesOn(p.user_id,d):0)));
 const chart=$("week-chart");chart.replaceChildren();
 for(const d of days){
  const col=node("div","week-day");const bars=node("div","week-bars");
  for(const [i,p] of ordered.entries()){
   const n=d>=challenge.start_date&&d<=today()&&d<=last()?minutesOn(p.user_id,d):0;
   const b=node("div","week-bar "+(i===0?"lilac-bar":"aqua-bar"));b.style.height=n/max*100+"%";
   b.setAttribute("aria-label",p.name+" "+fmt(d)+": "+n+" minutes");b.setAttribute("title",p.name+": "+n+" min");bars.append(b);
  }
  const weekday=fmt(d,{weekday:"short"});col.append(bars,node("span","week-label",weekday));chart.append(col);
 }
 const head=$("streak-head");head.replaceChildren(node("span",null,"Habit"),...ordered.map(p=>node("span",null,p.name)));
 const grid=$("streak-grid");grid.replaceChildren();
 for(const [id,title] of HABITS){
  const row=node("div","streak-row");row.append(node("span","streak-title",title));
  for(const p of ordered){const st=habitStreak(p.user_id,id);const cell=node("div","streak-cell");cell.append(node("strong",null,String(st.current)),node("small",null,"Best "+st.longest));row.append(cell);}
  grid.append(row);
 }
}
function leadMessage(date){
 const scores=members.map(p=>({name:p.name,n:count(p.user_id,date)})).sort((a,b)=>b.n-a.n);
 if(scores.length<2||!validDate(date))return "Ready when you are.";
 if(scores[0].n===HABITS.length&&scores[1].n===HABITS.length)return "You both completed all seven habits today!";
 if(scores[0].n===scores[1].n)return scores[0].n===0?"A fresh start for both of you.":"You're tied today!";
 return scores[0].name==="You"?"You are in the LEAD today!":scores[0].name+" is in the LEAD today!";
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
 setText("lead-banner",leadMessage(actual));
 setText("selected-label",(selected===actual?"TODAY":"DAY "+selDay)+" · "+fmt(selected,{weekday:"short",month:"short",day:"numeric"}));
 $("prev-day").disabled=selected<=challenge.start_date||busy;
 $("next-day").disabled=selected>=last()||selected>=actual||busy;
 $("today").hidden=selected===selectedToday();
 const habitBox=$("habits");habitBox.replaceChildren();
 for(const [id,title,note] of HABITS){
  const button=node("button","habit");button.type="button";button.disabled=!validDate(selected)||busy||reading;button.dataset.habit=id;
  button.setAttribute("aria-pressed",String(checked(me.user_id,selected,id)));
  const icon=node("span","check","✓");icon.setAttribute("aria-hidden","true");
  const label=node("span");label.append(node("span","habit-title",title),node("span","habit-note",note));button.append(icon,label);
  button.addEventListener("click",()=>toggle(id));
  if(isWorkout(id)||id==="water"){
    const wrap=node("div","habit-group");wrap.append(button,renderDetail(id));habitBox.append(wrap);
  }else habitBox.append(button);
 }
 const n=count(me.user_id,selected);
 setText("day-message",!validDate(selected)?"This day isn't available for check-ins yet.":n+" of "+HABITS.length+" habits completed.");
 const tabs=$("calendar-tabs");tabs.replaceChildren();
 for(const p of members){const b=node("button",null,p.name);b.type="button";b.setAttribute("aria-pressed",String(p.user_id===calendarUser));b.addEventListener("click",()=>{calendarUser=p.user_id;render()});tabs.append(b)}
 const grid=$("calendar-grid");grid.replaceChildren();
 for(let i=0;i<75;i++){const d=addDays(challenge.start_date,i),n=count(calendarUser,d);const b=node("button","day"+(d>actual?" future":n===HABITS.length?" full":n?" partial":"")+(d===selected?" selected":""),String(i+1));b.type="button";b.setAttribute("aria-label","Day "+(i+1)+", "+fmt(d)+", "+n+" of "+HABITS.length+" complete");b.setAttribute("aria-pressed",String(d===selected));b.addEventListener("click",()=>{selected=d;render();$("habits").scrollIntoView({block:"nearest",behavior:"smooth"})});grid.append(b)}
 const date=$("start-date");if(document.activeElement!==date)date.value=challenge.start_date;
 const canChange=me.is_owner&&!logs.length&&!details.length&&!busy&&!reading;date.disabled=!canChange;$("start-form").querySelector("button").disabled=!canChange;
 setText("settings-help",(logs.length||details.length)?"Start date is locked after check-ins begin.":me.is_owner?"Set the shared start date before either person logs a habit.":"The challenge owner sets the date.");
 if(activeView==="progress")renderProgress();
}
async function sync(showToast=false){
 if(busy||reading||!me)return;reading=true;
 try{await load();setStatus(demo?"Local demo":"Synced just now");if(showToast)toast(demo?"Demo refreshed.":"Progress refreshed.")}
 catch(e){setStatus("Sync failed");if(showToast)toast(e.message);}
 finally{reading=false;render();}
}
async function toggle(h){
 if(busy||reading||!validDate(selected))return;
 if(isWorkout(h)||h==="water")return setDetail(h,checked(me.user_id,selected,h)?0:(h==="water"?10:4));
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
async function setDetail(h,units){
 if(busy||reading||!validDate(selected)||!(isWorkout(h)||h==="water")||!Number.isInteger(units)||units<0||units>(h==="water"?10:12))return;
 busy=true;
 const date=selected, uid=me.user_id, previousDetails=details.slice(), previousLogs=logs.slice();
 const matches=r=>r.user_id===uid&&r.log_date===date&&r.habit===h;
 const row={user_id:uid,log_date:date,habit:h};
 details=details.filter(r=>!matches(r));
 if(units>0)details.push({...row,units});
 logs=logs.filter(r=>!matches(r));
 if(units>=(h==="water"?10:4))logs.push(row);
 render();setStatus("Saving…");
 try{
   if(demo)demoSave();
   else await api("rpc/save_habit_detail","POST",{p_date:date,p_habit:h,p_units:units});
   setStatus(demo?"Local demo":"Saved");
 }catch(e){details=previousDetails;logs=previousLogs;setStatus("Not saved");toast("Could not save. "+e.message)}
 finally{busy=false;render()}
}
async function openDashboard(isDemo){
 demo=isDemo;selected=null;calendarUser=null;activeView="daily";await load();$("login").hidden=true;$("dashboard").hidden=false;$("signout").hidden=false;$("demo-banner").hidden=!demo;setStatus(demo?"Local demo":"Synced just now");render();showView("daily");
 clearInterval(timer);timer=setInterval(()=>{if(!document.hidden)sync()},15000);
}
function showLogin(){clearInterval(timer);me=null;challenge=null;logs=[];details=[];members=[];demo=false;$("dashboard").hidden=true;$("signout").hidden=true;$("login").hidden=false;$("setup-note").hidden=configured;$("login-form").querySelector("button").disabled=!configured;}
$("login-form").addEventListener("submit",async e=>{
 e.preventDefault();if(!configured)return;const b=e.target.querySelector("button"),error=$("login-error");b.disabled=true;error.hidden=true;
 try{const d=new FormData(e.target);storeSession(await authRequest("password",{email:d.get("email").trim(),password:d.get("password")}));await openDashboard(false);e.target.reset();}
 catch(err){storeSession(null);error.textContent=err.message;error.hidden=false;showLogin();}
 finally{b.disabled=!configured}
});
$("daily-tab").addEventListener("click",()=>showView("daily"));
$("progress-tab").addEventListener("click",()=>showView("progress"));
$("demo").addEventListener("click",()=>openDashboard(true).catch(e=>toast(e.message)));
$("signout").addEventListener("click",async()=>{if(!demo&&session){try{await fetch(base+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:config.supabaseKey,Authorization:"Bearer "+session.access_token}})}catch{}storeSession(null)}showLogin()});
$("prev-day").addEventListener("click",()=>{selected=clampDate(addDays(selected,-1));render()});
$("next-day").addEventListener("click",()=>{selected=clampDate(addDays(selected,1));render()});
$("today").addEventListener("click",()=>{selected=selectedToday();render()});
$("refresh").addEventListener("click",()=>sync(true));
$("start-form").addEventListener("submit",async e=>{
 e.preventDefault();if(busy||reading||!me.is_owner||logs.length||details.length)return;
 const start=$("start-date").value;if(!start)return;busy=true;
 try{if(demo){challenge.start_date=start;demoSave()}else{const r=await api("challenge?id=eq.1","PATCH",{start_date:start},"return=representation");if(!r?.length)throw new Error("Start date is locked or you don't have permission.");challenge=r[0];}selected=selectedToday();toast("Start date saved.")}
 catch(err){toast(err.message)}finally{busy=false;render()}
});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)sync()});
window.addEventListener("online",()=>sync());
(async()=>{showLogin();if(configured){try{session=JSON.parse(localStorage.getItem(storageKey)||"null");if(session)await openDashboard(false)}catch(e){storeSession(null);showLogin();toast("Please sign in to continue.")}}})();
if("serviceWorker" in navigator&&location.protocol==="https:")navigator.serviceWorker.register("./sw.js").catch(()=>{});

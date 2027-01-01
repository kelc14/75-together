"use strict";
const $ = id => document.getElementById(id);
const HABITS = [
  ["workout1","Workout 1",""],
  ["workout2","Workout 2",""],
  ["alcohol","No alcohol","An alcohol-free day."],
  ["nutrition","Healthy eating","Regular, nourishing meals."],
  ["water","Water goal","10 glasses."],
  ["reading","Read 10 pages","Make time for a few pages."]
];
const WORKOUT_TYPES = ["Treadmill run","Outdoor run","Yoga","Pilates","Weights","Fitness class","Indoor bike","Outdoor bike","Walk","Rollerblading","Swimming","Hiking","Mobility / stretching","Other"];
const DEFAULT_GOALS=[{effective_date:"2027-01-01",minutes:20},{effective_date:"2027-01-04",minutes:30}];
const TONES=["lilac","aqua","peach"];
const config = window.CHALLENGE_CONFIG || {};
const base = (config.supabaseUrl || "").replace(/\/$/,"");
const configured = /^https:\/\/[a-zA-Z0-9.-]+$/.test(base) && !!config.supabaseKey;
const storageKey = "75together-session-v1";
const demoKey = "75together-demo-v1";
let session=null, demo=false, me=null, members=[], logs=[], details=[], workoutTypes=[], goals=DEFAULT_GOALS.slice(), breakdownUser=null, breakdownPeriod="all", challenge=null, selected=null, calendarUser=null, busy=false, reading=false, timer=null, toastTimer=null, refreshPromise=null, activeView="daily";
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
const goalFor = date => goals.filter(g=>g.effective_date<=date).sort((a,b)=>b.effective_date.localeCompare(a.effective_date))[0]?.minutes||20;
const checked = (uid,date,h) => {
 const d=detailRow(uid,date,h);
 if(isWorkout(h)&&d)return d.units*5>=goalFor(date);
 if(h==="water"&&d)return d.units>=10;
 return logs.some(r=>r.user_id===uid&&r.log_date===date&&r.habit===h);
};
const count = (uid,date) => HABITS.filter(([h])=>checked(uid,date,h)).length;
const isWorkout = h => h==="workout1" || h==="workout2";
const detailRow = (uid,date,h) => details.find(r=>r.user_id===uid&&r.log_date===date&&r.habit===h);
const unitsFor = (uid,date,h) => detailRow(uid,date,h)?.units || 0;
const typeFor=(uid,date,h)=>workoutTypes.find(r=>r.user_id===uid&&r.log_date===date&&r.habit===h)?.workout_type||"";
const peopleOrdered=()=>members.slice().sort((a,b)=>Number(b.is_owner)-Number(a.is_owner)||a.name.localeCompare(b.name));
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
function demoSave(){localStorage.setItem(demoKey,JSON.stringify({challenge,logs,details,workoutTypes,goals}));}
async function load(){
 if(demo){const stored=JSON.parse(localStorage.getItem(demoKey)||"null");challenge=stored?.challenge||{id:1,start_date:today()}; logs=stored?.logs||[];details=stored?.details||[];workoutTypes=stored?.workoutTypes||[];goals=stored?.goals||DEFAULT_GOALS.slice();members=[{user_id:"demo-me",name:"You",is_owner:true},{user_id:"demo-sister",name:"Jenna",is_owner:false},{user_id:"demo-matt",name:"Matt",is_owner:false}];me=members[0];return;}
 const [c,p,g]=await Promise.all([api("challenge?id=eq.1&select=*"),api("participants?select=user_id,name,is_owner&order=is_owner.desc"),api("workout_goals?select=effective_date,minutes&order=effective_date.asc")]);
 const uid=session.user.id;
 if(!c.length||!p.some(x=>x.user_id===uid))throw new Error("Your account is not on the challenge participant list.");
 // Each participant can have up to 525 rows, within the default 1,000-row API limit.
 const [l,d,t]=await Promise.all([
  Promise.all(p.map(person=>api("checkins?select=user_id,log_date,habit&user_id=eq."+encodeURIComponent(person.user_id)))),
  Promise.all(p.map(person=>api("daily_details?select=user_id,log_date,habit,units&user_id=eq."+encodeURIComponent(person.user_id)))),
  Promise.all(p.map(person=>api("workout_types?select=user_id,log_date,habit,workout_type&user_id=eq."+encodeURIComponent(person.user_id))))
 ]);
 challenge=c[0];members=p;logs=l.flat();details=d.flat();workoutTypes=t.flat();goals=g.length?g:DEFAULT_GOALS.slice();me=p.find(x=>x.user_id===uid);
}
function renderDetail(id){
 const workout=isWorkout(id), units=unitsFor(me.user_id,selected,id), max=workout?12:10, goal=goalFor(selected)/5;
 const section=node("div","habit-detail "+(workout?"workout-detail":"water-detail"));
 const header=node("div","detail-head");
 const previous=!units && checked(me.user_id,selected,id);
 header.append(node("span","detail-total", workout ? (previous?"Goal checked · time not yet logged":units*5+" min logged") : (previous?"Goal checked · glasses not yet logged":units+" glass"+(units===1?"":"es")+" logged")));
 if((workout&&units>=goal)||(!workout&&units===10)) header.append(node("span","detail-met","Goal met"));
 section.append(header);
 const grid=node("div","detail-grid");grid.setAttribute("role","group");grid.setAttribute("aria-label",workout?"Workout minutes, five-minute increments":"Glasses of water");
 for(let i=1;i<=max;i++){
   const b=node("button","detail-tick"+(i<=units?" active":"")+((workout&&i===goal)||(!workout&&i===10)?" target":""),workout?String(i*5):String(i));
   b.type="button";b.disabled=busy||reading||!validDate(selected);
   b.setAttribute("aria-pressed",String(i<=units));
   b.setAttribute("aria-label",workout?"Log "+i*5+" total minutes"+(i===goal?", goal":""):"Log "+i+" total glass"+(i===1?"":"es")+(i===10?", goal":""));
   b.addEventListener("click",()=>setDetail(id,i===units?i-1:i));
   grid.append(b);
 }
 section.append(grid);
 const help=node("div","detail-help",workout?"Tap your total minutes. "+goalFor(selected)+" min completes the habit.":"Tap your total glasses. Ten completes the habit.");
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
 const ordered=peopleOrdered();
 for(const [i,p] of ordered.entries()){
  const uid=p.user_id, tone=TONES[i%TONES.length], card=node("article","stat-card "+tone);
  card.append(node("div","stat-name",p.name),node("div","stat-big",minutesBetween(uid,start,end)+" min"),node("div","stat-unit","Exercise this week"));
  week.append(card);
  const overall=node("article","stat-card "+tone);
  overall.append(node("div","stat-name",p.name));
  const all=node("div","stat-value",minutesBetween(uid,challenge.start_date,last())+" min");
  overall.append(all,node("div","stat-unit","Total exercise"),node("div","stat-value",String(alcoholDays(uid))),node("div","stat-unit","Alcohol-free days"),node("div","stat-value",completionPct(uid)+"%"),node("div","stat-unit","Habit completion to date"));
  overview.append(overall);
 }
 const legend=$("week-legend");legend.replaceChildren();
 for(const [i,p] of ordered.entries()){const x=node("span","week-key");x.append(node("i",TONES[i%TONES.length]+"-key"),node("span",null,p.name));legend.append(x);}
 const max=Math.max(20,...days.flatMap(d=>ordered.map(p=>d>=challenge.start_date&&d<=today()&&d<=last()?minutesOn(p.user_id,d):0)));
 const chart=$("week-chart");chart.replaceChildren();
 for(const d of days){
  const col=node("div","week-day");const bars=node("div","week-bars");
  for(const [i,p] of ordered.entries()){
   const n=d>=challenge.start_date&&d<=today()&&d<=last()?minutesOn(p.user_id,d):0;
   const b=node("div","week-bar "+TONES[i%TONES.length]+"-bar");b.style.height=n/max*100+"%";
   b.setAttribute("aria-label",p.name+" "+fmt(d)+": "+n+" minutes");b.setAttribute("title",p.name+": "+n+" min");bars.append(b);
  }
  const weekday=fmt(d,{weekday:"short"});col.append(bars,node("span","week-label",weekday));chart.append(col);
 }
 const head=$("streak-head");head.style.gridTemplateColumns="minmax(0,1.3fr) repeat("+ordered.length+",minmax(0,1fr))";head.replaceChildren(node("span",null,"Habit"),...ordered.map(p=>node("span",null,p.name)));
 const grid=$("streak-grid");grid.replaceChildren();
 for(const [id,title] of HABITS){
  const row=node("div","streak-row");row.style.gridTemplateColumns=head.style.gridTemplateColumns;row.append(node("span","streak-title",title));
  for(const p of ordered){const st=habitStreak(p.user_id,id);const cell=node("div","streak-cell");cell.append(node("strong",null,String(st.current)),node("small",null,"Best "+st.longest));row.append(cell);}
  grid.append(row);
 }
 renderBreakdown();
}
function leadMessage(date){
 const scores=members.map(p=>({name:p.name,n:count(p.user_id,date)})).sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name));
 if(scores.length<2||!validDate(date))return "Ready when you are.";
 if(scores.every(s=>s.n===HABITS.length))return scores.length===2?"You both completed all six habits today!":"Everyone completed all six habits today!";
 if(scores[0].n===0)return "A fresh start for everyone.";
 const leaders=scores.filter(p=>p.n===scores[0].n);
 if(leaders.length===scores.length)return "Everyone is tied today!";
 if(leaders.length>1)return leaders.map(p=>p.name).join(" & ")+" are tied for the LEAD today!";
 return leaders[0].name==="You"?"You are in the LEAD today!":leaders[0].name+" is in the LEAD today!";
}
function workoutBreakdown(uid,period){
 const start=period==="week"?weekStart():challenge.start_date;
 const end=period==="week"?addDays(start,6):last();
 const counts=new Map();let total=0,minutes=0;
 for(const d of elapsedDates().filter(d=>d>=start&&d<=end)){
   for(const h of ["workout1","workout2"]){
     minutes+=5*unitsFor(uid,d,h);
     if(!checked(uid,d,h))continue;
     const type=typeFor(uid,d,h)||"Unspecified";
     counts.set(type,(counts.get(type)||0)+1);total++;
   }
 }
 return {total,minutes,rows:[...counts].map(([name,n])=>({name,n})).sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name))};
}
function renderBreakdown(){
 const ordered=peopleOrdered();
 if(!ordered.some(p=>p.user_id===breakdownUser))breakdownUser=me.user_id;
 const tabs=$("breakdown-users");tabs.replaceChildren();
 for(const p of ordered){const b=node("button",null,p.name);b.type="button";b.setAttribute("aria-pressed",String(p.user_id===breakdownUser));b.addEventListener("click",()=>{breakdownUser=p.user_id;renderBreakdown()});tabs.append(b);}
 $("breakdown-week").setAttribute("aria-pressed",String(breakdownPeriod==="week"));
 $("breakdown-all").setAttribute("aria-pressed",String(breakdownPeriod==="all"));
 const data=workoutBreakdown(breakdownUser,breakdownPeriod);
 setText("breakdown-total",String(data.total));setText("breakdown-minutes",data.minutes+" min");
 const list=$("breakdown-list");list.replaceChildren();
 if(!data.rows.length){list.append(node("p","footnote","No completed workouts in this period yet."));return;}
 const max=Math.max(...data.rows.map(r=>r.n));
 for(const r of data.rows){const item=node("div","breakdown-row");const heading=node("div","breakdown-label");heading.append(node("span",null,r.name),node("strong",null,String(r.n)));const track=node("div","breakdown-track"),bar=node("div","breakdown-bar");bar.style.width=r.n/max*100+"%";track.append(bar);item.append(heading,track);list.append(item);}
}
function renderWorkoutType(h){
 const select=node("select","workout-select");select.setAttribute("aria-label",h==="workout1"?"Workout 1 type":"Workout 2 type");
 select.disabled=busy||reading||!validDate(selected);
 for(const t of ["",...WORKOUT_TYPES]){const o=node("option",null,t||"Workout type");o.value=t;select.append(o);}
 select.value=typeFor(me.user_id,selected,h);select.addEventListener("change",()=>saveType(h,select.value));return select;
}
async function saveType(h,type){
 if(busy||reading||!validDate(selected)||!isWorkout(h)||(type&&!WORKOUT_TYPES.includes(type)))return;
 busy=true;const date=selected,uid=me.user_id,previous=workoutTypes.slice();
 workoutTypes=workoutTypes.filter(r=>!(r.user_id===uid&&r.log_date===date&&r.habit===h));
 if(type)workoutTypes.push({user_id:uid,log_date:date,habit:h,workout_type:type});
 render();setStatus("Saving…");
 try{if(demo)demoSave();else await api("rpc/save_workout_type","POST",{p_date:date,p_habit:h,p_type:type||null});setStatus(demo?"Local demo":"Saved");}
 catch(e){workoutTypes=previous;setStatus("Not saved");toast("Could not save. "+e.message);}
 finally{busy=false;render();}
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
 for(const [i,p] of peopleOrdered().entries()){
   const isMe=p.user_id===me.user_id, n=count(p.user_id,actual);
   const card=node("article","person "+TONES[i%TONES.length]+(isMe?" me":""));const top=node("div","person-top");
   top.append(node("span","avatar",(p.name[0]||"?").toUpperCase()),node("span","person-name",p.name+(isMe&&p.name!=="You"?" •":"")));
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
  const label=node("span");label.append(node("span","habit-title",title),node("span","habit-note",isWorkout(id)?goalFor(selected)+"-minute goal.":note));button.append(icon,label);
  button.addEventListener("click",()=>toggle(id));
  if(isWorkout(id)||id==="water"){
    const wrap=node("div","habit-group");
    if(isWorkout(id)){const header=node("div","workout-row");header.append(button,renderWorkoutType(id));wrap.append(header);}
    else wrap.append(button);
    wrap.append(renderDetail(id));habitBox.append(wrap);
  }else habitBox.append(button);
 }
 const n=count(me.user_id,selected);
 setText("day-message",!validDate(selected)?"This day isn't available for check-ins yet.":n+" of "+HABITS.length+" habits completed.");
 const tabs=$("calendar-tabs");tabs.replaceChildren();
 for(const p of members){const b=node("button",null,p.name);b.type="button";b.setAttribute("aria-pressed",String(p.user_id===calendarUser));b.addEventListener("click",()=>{calendarUser=p.user_id;render()});tabs.append(b)}
 const grid=$("calendar-grid");grid.replaceChildren();
 for(let i=0;i<75;i++){const d=addDays(challenge.start_date,i),n=count(calendarUser,d);const b=node("button","day"+(d>actual?" future":n===HABITS.length?" full":n?" partial":"")+(d===selected?" selected":""),String(i+1));b.type="button";b.setAttribute("aria-label","Day "+(i+1)+", "+fmt(d)+", "+n+" of "+HABITS.length+" complete");b.setAttribute("aria-pressed",String(d===selected));b.addEventListener("click",()=>{selected=d;render();$("habits").scrollIntoView({block:"nearest",behavior:"smooth"})});grid.append(b)}
 const date=$("start-date");if(document.activeElement!==date)date.value=challenge.start_date;
 const canChange=me.is_owner&&!logs.length&&!details.length&&!workoutTypes.length&&!busy&&!reading;date.disabled=!canChange;$("start-form").querySelector("button").disabled=!canChange;
 setText("settings-help",(logs.length||details.length||workoutTypes.length)?"Start date is locked after check-ins begin.":me.is_owner?"Set the shared start date before anyone logs a habit.":"The challenge owner sets the date.");
 renderGoalSettings();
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
 if(isWorkout(h)||h==="water")return setDetail(h,checked(me.user_id,selected,h)?0:(h==="water"?10:goalFor(selected)/5));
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
 if(units>=(h==="water"?10:goalFor(selected)/5))logs.push(row);
 render();setStatus("Saving…");
 try{
   if(demo)demoSave();
   else await api("rpc/save_habit_detail","POST",{p_date:date,p_habit:h,p_units:units});
   setStatus(demo?"Local demo":"Saved");
 }catch(e){details=previousDetails;logs=previousLogs;setStatus("Not saved");toast("Could not save. "+e.message)}
 finally{busy=false;render()}
}
async function openDashboard(isDemo){
 demo=isDemo;selected=null;calendarUser=null;breakdownUser=null;breakdownPeriod="all";activeView="daily";await load();$("login").hidden=true;$("dashboard").hidden=false;$("signout").hidden=false;$("demo-banner").hidden=!demo;setStatus(demo?"Local demo":"Synced just now");render();showView("daily");
 clearInterval(timer);timer=setInterval(()=>{if(!document.hidden)sync()},15000);
}
function showLogin(){clearInterval(timer);me=null;challenge=null;logs=[];details=[];workoutTypes=[];members=[];demo=false;$("dashboard").hidden=true;$("signout").hidden=true;$("login").hidden=false;$("setup-note").hidden=configured;$("login-form").querySelector("button").disabled=!configured;}
$("login-form").addEventListener("submit",async e=>{
 e.preventDefault();if(!configured)return;const b=e.target.querySelector("button"),error=$("login-error");b.disabled=true;error.hidden=true;
 try{const d=new FormData(e.target);storeSession(await authRequest("password",{email:d.get("email").trim(),password:d.get("password")}));await openDashboard(false);e.target.reset();}
 catch(err){storeSession(null);error.textContent=err.message;error.hidden=false;showLogin();}
 finally{b.disabled=!configured}
});
$("breakdown-week").addEventListener("click",()=>{breakdownPeriod="week";renderBreakdown()});
$("breakdown-all").addEventListener("click",()=>{breakdownPeriod="all";renderBreakdown()});
function renderGoalSettings(){
 const list=$("goal-schedule");list.replaceChildren();
 for(const g of goals.slice().sort((a,b)=>a.effective_date.localeCompare(b.effective_date))){
  list.append(node("div","goal-line",fmt(g.effective_date)+" · "+g.minutes+" min per workout"));
 }
 $("goal-form").hidden=!me.is_owner||today()>=last();
 const date=$("goal-date");date.min=addDays(today(),1)>challenge.start_date?addDays(today(),1):challenge.start_date;date.max=last();
 if(!date.value||date.value<date.min||date.value>date.max)date.value=date.min;
 if(!$("goal-minutes").value)$("goal-minutes").value=String(goalFor(date.value));
 $("goal-form").querySelector("button").disabled=busy||reading;
}
$("goal-form").addEventListener("submit",async e=>{
 e.preventDefault();if(!me?.is_owner||busy||reading)return;
 const date=$("goal-date").value,n=Number($("goal-minutes").value);
 if(date<=today()||date<challenge.start_date||date>last()||n<5||n>60||n%5)return toast("Choose a future date and 5-minute increment.");
 busy=true;const previous=goals.slice();goals=goals.filter(g=>g.effective_date!==date);goals.push({effective_date:date,minutes:n});render();
 try{if(demo)demoSave();else await api("rpc/save_workout_goal","POST",{p_date:date,p_minutes:n});toast("Future workout goal saved.");}
 catch(e){goals=previous;toast("Could not save. "+e.message);}
 finally{busy=false;render();}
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
 e.preventDefault();if(busy||reading||!me.is_owner||logs.length||details.length||workoutTypes.length)return;
 const start=$("start-date").value;if(!start)return;busy=true;
 try{if(demo){challenge.start_date=start;demoSave()}else{const r=await api("challenge?id=eq.1","PATCH",{start_date:start},"return=representation");if(!r?.length)throw new Error("Start date is locked or you don't have permission.");challenge=r[0];}selected=selectedToday();toast("Start date saved.")}
 catch(err){toast(err.message)}finally{busy=false;render()}
});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)sync()});
window.addEventListener("online",()=>sync());
(async()=>{showLogin();if(configured){try{session=JSON.parse(localStorage.getItem(storageKey)||"null");if(session)await openDashboard(false)}catch(e){storeSession(null);showLogin();toast("Please sign in to continue.")}}})();
if("serviceWorker" in navigator&&location.protocol==="https:")navigator.serviceWorker.register("./sw.js").catch(()=>{});

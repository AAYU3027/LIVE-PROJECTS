import {hostPair} from "./pair.js";
import {newIdentity,openInvite} from "./crypto.js";
const get=id=>document.getElementById(id);
let active;
get("cancel").onclick=()=>active?.abort();
get("generate").onclick=async()=>{
 if(active)return;
 const run=active=new AbortController();
 get("generate").disabled=true; get("cancel").hidden=false;
 try{
  const token=get("native").value.trim().split("#").pop();
  await openInvite(token);
  get("native").value="";
  const approve=(groups,signal)=>new Promise(resolve=>{
   const finish=value=>{clearTimeout(timer);signal.removeEventListener("abort",stop);get("allow").hidden=get("deny").hidden=true;resolve(value)};
   const stop=()=>finish(false), timer=setTimeout(stop,55000);
   signal.addEventListener("abort",stop,{once:true});
   get("compare").textContent="Compare with the viewer: "+groups;
   get("allow").hidden=get("deny").hidden=false;get("allow").onclick=()=>finish(true);get("deny").onclick=stop;
  });
  await hostPair(await newIdentity(),location.origin+"/api/signal",run.signal,code=>{
   get("key").textContent=code;get("message").textContent="Enter this key in the viewer within five minutes.";
  },approve,token);
  get("message").textContent="Now compare the viewer’s device code in the portable host and approve there.";
 }catch(e){get("message").textContent=run.signal.aborted?"Key cancelled.":e.message}
 finally{get("key").textContent=get("compare").textContent="";get("generate").disabled=false;get("cancel").hidden=true;active=null}
};

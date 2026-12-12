import {newIdentity, signed, verified, randomId} from "./crypto.js";
import {hostPair} from "./pair.js";
import {Mailbox, pause} from "./transport.js";

const el = id => document.getElementById(id);
const android = window.ANishare;
const apple = window.webkit?.messageHandlers?.player;
const endpoint = location.origin + "/api/signal";
let session;
function send(type, sdp="") {
    if (android) android.postMessage(JSON.stringify({type,sdp}));
    else apple.postMessage({type,sdp});
}
function report(title, message) {
    el("state").textContent = title;
    el("message").textContent = message;
}
function finish(run, reason) {
    if (session !== run) return;
    session = null;
    run.abort();
    clearTimeout(run.timer);
    if (run.sent) send("stop");
    if (run.box) {
        const revoke = async () => run.box.exchange("hello",new AbortController().signal,await signed(run.identity,{v:1,type:"ended"}));
        void revoke().catch(()=>{});
    }
    el("approval").hidden = el("key").hidden = el("stop").hidden = true;
    el("verification").textContent = el("key").textContent = "";
    el("start").hidden = false;
    el("approve").onclick = el("deny").onclick = null;
    report("Session ended",reason);
}
function approve(run,code) {
    el("key").hidden = true;
    el("approval").hidden = false;
    el("verification").textContent = code;
    report("Compare the codes","Approve only if these four groups match the viewer you expect.");
    return new Promise(resolve => {
        const done = ok => {
            clearTimeout(timer);
            run.signal.removeEventListener("abort",cancel);
            el("approval").hidden = true;
            el("approve").onclick = el("deny").onclick = null;
            resolve(ok);
            if (!ok) finish(run,"Viewer declined or approval timed out.");
            else report("Preparing broadcast","Keep this app open. Wait for the system permission prompt.");
        };
        const cancel = () => done(false);
        const timer = setTimeout(cancel,55000);
        run.signal.addEventListener("abort",cancel,{once:true});
        el("approve").onclick = () => done(true);
        el("deny").onclick = cancel;
    });
}
async function start() {
    if (session) return;
    const run = session = new AbortController();
    const {signal} = run;
    el("start").hidden = true;
    el("stop").hidden = false;
    report("Preparing key","Keep this app open until the laptop displays your screen.");
    try {
        const identity = run.identity = await newIdentity();
        const {room,viewer} = await hostPair(identity,endpoint,signal,code=>{
            signal.throwIfAborted();
            el("key").textContent = code;
            el("key").hidden = false;
            report("Enter this key on your laptop","Open aayu-screen.vercel.app/Connect.html and enter this key within five minutes.");
        },code=>approve(run,code));
        signal.throwIfAborted();
        const box = run.box = new Mailbox(room,endpoint);
        const challenge = randomId();
        const hello = await signed(identity,{v:1,type:"ready",challenge,automatic:true,stun:"",nativePlayer:true});
        await box.exchange("hello",signal,hello);
        const until = Date.now()+65000;
        let offer;
        while (!offer && Date.now()<until) {
            const incoming = await box.exchange("offer/"+challenge,signal);
            if (incoming?.id === viewer) {
                const value = await verified(viewer,incoming.packet);
                if (value.type==="offer" && value.challenge===challenge && /^[\w-]{24}$/.test(value.attempt) &&
                    value.description?.type==="offer" && value.description.sdp?.startsWith("v=0")) offer=value;
            }
            if (!offer) await pause(850,signal);
        }
        signal.throwIfAborted();
        if (!offer) throw Error("Viewer timed out. Start again on both devices.");
        run.timer = setTimeout(()=>finish(run,"No video arrived. Check your Wi-Fi and try again."),80000);
        const sdp = await new Promise((resolve,reject)=>{
            run.answer = resolve;
            signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
            run.sent = true;
            report("Choose your screen","Select Entire screen to show other apps. Wait here for live confirmation.");
            send("offer",offer.description.sdp);
        });
        signal.throwIfAborted();
        const {attempt} = offer;
        const answer = await signed(identity,{challenge,attempt,viewer,type:"answer",description:{type:"answer",sdp}});
        await box.exchange("answer/"+challenge+"/"+attempt,signal,answer);
        if (session===run && !run.live) report("Connecting","Keep the app open until your laptop confirms video.");
    } catch(error) {
        if (session===run) finish(run,error.message || "Connection interrupted. Try again.");
    }
}
window.playerEvent = (type,value) => {
    const run = session;
    if (!run?.sent) return;
    if (type==="picker") report("Start broadcast","Tap the broadcast icon below, select ANishare player and confirm. Stay here until video is live.");
    if (type==="answer" && typeof value==="string" && value.startsWith("v=0")) run.answer(value);
    if (type==="live") {
        run.live=true;
        clearTimeout(run.timer);
        report("Screen live","Your viewer received video. You can switch apps. Stop from your phone’s sharing indicator when finished.");
    }
    if (type==="ended") finish(run,value || "Sharing stopped.");
};
if (android || apple) {
    document.body.classList.add("native");
    el("app").hidden=false;
    el("start").onclick=start;
    el("stop").onclick=()=>finish(session,"Screen sharing stopped.");
}

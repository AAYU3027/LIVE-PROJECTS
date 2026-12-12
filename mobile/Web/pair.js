import {encode, publicId, randomId, openInvite, signed, verified, deviceCode} from "./crypto.js";
import {Mailbox, pause} from "./transport.js";

const bytes = new TextEncoder();
const keyType = {name: "ECDH", namedCurve: "P-256"};
const life = 5 * 60 * 1000;
const publicPoint = "BGsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKWT-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU";
const makeKey = () => crypto.subtle.generateKey(keyType, false, ["deriveKey"]);
const fingerprint = async (host, viewer, nonce) => deviceCode(encode(await crypto.subtle.digest("SHA-256", bytes.encode([host,viewer,nonce].join("/")))));
const expired = () => new Error("This key expired or is unavailable. Ask the host for a fresh key.");
function digits() {
    const word = new Uint32Array(1);
    do { crypto.getRandomValues(word); } while (word[0] >= 4294000000);
    return String(word[0] % 1000000).padStart(6, "0");
}
async function directory(code, endpoint) {
    if (!/^\d{6}$/.test(code)) throw new Error("Enter all six digits shown on the host.");
    const locator = encode(await crypto.subtle.digest("SHA-256", bytes.encode("ANiSHARE directory v1/" + code)));
    return new Mailbox(await openInvite("v1." + locator + "." + publicPoint), endpoint);
}
async function sharedKey(secret, peer) {
    const raw = Uint8Array.from(atob(peer.replace(/-/g,"+").replace(/_/g,"/")), x => x.charCodeAt(0));
    const pub = await crypto.subtle.importKey("raw",raw,keyType,false,[]);
    return crypto.subtle.deriveKey({name:"ECDH",public:pub},secret,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
export async function hostPair(identity, endpoint, signal, show, approve, nativeToken = "") {
    const host = await publicId(identity), pair = await makeKey(), nonce = randomId();
    let box, code;
    for (let i=0; i<8; i++) {
        code=digits(); box=await directory(code,endpoint);
        const occupied=await box.exchange("slot",signal);
        if (!occupied || occupied.until < Date.now()) break;
        if (i===7) throw new Error("Could not reserve a key. Start sharing again.");
    }
    const until=Date.now()+life;
    const advert={host,nonce,until,exchange:await publicId(pair)};
    const slot={until,host,packet:await signed(identity,advert)};
    await box.exchange("slot",signal,slot);
    show(code);
    let refresh=Date.now()+25000;
    const seen=new Set();
    while(Date.now()<until) {
        if(Date.now()>=refresh) {
            const current=await box.exchange("slot",signal);
            if(current && current.packet?.sig!==slot.packet.sig) throw expired();
            await box.exchange("slot",signal,slot); refresh=Date.now()+25000;
        }
        const req=await box.exchange("join/"+nonce,signal);
        if(req && !seen.has(req.packet?.sig)) {
            let msg, token, key;
            try {
                msg=await verified(req.viewer,req.packet);
                if(msg.nonce!==nonce || msg.host!==host || !/^[\w-]{24}$/.test(msg.attempt)) throw expired();
                key=await sharedKey(pair.privateKey,msg.exchange);
                const data=Uint8Array.from(atob(msg.wrapped),c=>c.charCodeAt(0));
                const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:data.slice(0,12),additionalData:bytes.encode(nonce)},key,data.slice(12));
                if(plain.byteLength!==32) throw expired();
                token="v1."+encode(plain)+"."+host;
            } catch { msg=null; }
            if(msg) {
                seen.add(req.packet.sig);
                const ok=await approve(await fingerprint(host,req.viewer,nonce),signal);
                signal.throwIfAborted();
                const accepted=ok && Date.now()<until;
                const reply={accepted,nonce,attempt:msg.attempt};
                if(accepted && nativeToken) {
                    const iv=crypto.getRandomValues(new Uint8Array(12));
                    const sealed=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:bytes.encode(msg.attempt)},key,bytes.encode(nativeToken));
                    reply.native=btoa(String.fromCharCode(...iv,...new Uint8Array(sealed)));
                }
                await box.exchange("reply/"+msg.attempt,signal,await signed(identity,reply));
                if(accepted) return {room:await openInvite(token),viewer:req.viewer};
            }
        }
        await pause(1250,signal);
    }
    throw expired();
}
export async function viewerPair(code, identity, endpoint, signal, show) {
    const box=await directory(code,endpoint), slot=await box.exchange("slot",signal);
    if(!slot) throw expired();
    const advert=await verified(slot.host,slot.packet);
    if(advert.until<=Date.now() || advert.until>Date.now()+life+30000 || advert.host!==slot.host) throw expired();
    const {host,nonce}=advert, viewer=await publicId(identity), pair=await makeKey(), attempt=randomId();
    const key=await sharedKey(pair.privateKey,advert.exchange), iv=crypto.getRandomValues(new Uint8Array(12));
    const secret=crypto.getRandomValues(new Uint8Array(32));
    const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:bytes.encode(nonce)},key,secret);
    const wrapped=btoa(String.fromCharCode(...iv,...new Uint8Array(cipher)));
    const packet=await signed(identity,{host,nonce,attempt,exchange:await publicId(pair),wrapped});
    await box.exchange("join/"+nonce,signal,{viewer,packet});
    show(await fingerprint(host,viewer,nonce));
    const deadline=Math.min(advert.until,Date.now()+70000);
    while(Date.now()<deadline) {
        const reply=await box.exchange("reply/"+attempt,signal);
        if(reply) {
            const result=await verified(host,reply);
            if(result.nonce!==nonce || result.attempt!==attempt || result.accepted!==true) throw new Error("The host declined or the key expired.");
            if(result.native) {
                const data=Uint8Array.from(atob(result.native),c=>c.charCodeAt(0));
                const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:data.slice(0,12),additionalData:bytes.encode(attempt)},key,data.slice(12));
                show(await deviceCode(viewer));
                return openInvite(new TextDecoder().decode(plain));
            }
            return openInvite("v1."+encode(secret)+"."+host);
        }
        await pause(1250,signal);
    }
    throw new Error("The host did not approve in time. Check the key and try again.");
}

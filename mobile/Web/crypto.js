const utf8 = new TextEncoder();
const decoder = new TextDecoder("utf-8", {fatal: true});
const curve = {name: "ECDSA", namedCurve: "P-256"};
const signature = {name: "ECDSA", hash: "SHA-256"};
const domain = "AAYU SCREEN pairing v1";

export function encode(bytes) {
    return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decode(text) {
    if (typeof text !== "string" || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error("Invalid pairing data.");
    return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}

export const randomId = () => encode(crypto.getRandomValues(new Uint8Array(18)));
export const newIdentity = () => crypto.subtle.generateKey(curve, false, ["sign", "verify"]);
export const publicId = async key => encode(await crypto.subtle.exportKey("raw", key.publicKey));

export async function deviceCode(id) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", decode(id)));
    return Array.from(hash.slice(0, 8), byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase().match(/.{4}/g).join(" ");
}

export async function signed(identity, record) {
    const body = JSON.stringify(record);
    const sig = await crypto.subtle.sign(signature, identity.privateKey, utf8.encode(domain + "\n" + body));
    return {body, sig: encode(sig)};
}

export async function verified(id, packet) {
    if (!packet || typeof packet.body !== "string" || packet.body.length > 45000) throw new Error("Invalid pairing message.");
    const key = await crypto.subtle.importKey("raw", decode(id), curve, false, ["verify"]);
    if (!await crypto.subtle.verify(signature, key, decode(packet.sig), utf8.encode(domain + "\n" + packet.body))) {
        throw new Error("Device signature did not match.");
    }
    return JSON.parse(packet.body);
}

export async function newInvite(identity) {
    return "v1." + encode(crypto.getRandomValues(new Uint8Array(32))) + "." + await publicId(identity);
}

export async function openInvite(value) {
    if (!/^v1\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{87}$/.test(value)) throw new Error("Paste the full invitation made by your laptop.");
    const [, secret, hostId] = value.split(".");
    await crypto.subtle.importKey("raw", decode(hostId), curve, false, ["verify"]);
    const material = await crypto.subtle.importKey("raw", decode(secret), "HKDF", false, ["deriveKey"]);
    const derive = (label, algorithm, uses) => crypto.subtle.deriveKey({
        name: "HKDF", hash: "SHA-256", salt: utf8.encode(domain), info: utf8.encode(hostId + "/" + label)
    }, material, algorithm, false, uses);
    const [cipher, locator] = await Promise.all([
        derive("encryption", {name: "AES-GCM", length: 256}, ["encrypt", "decrypt"]),
        derive("addresses", {name: "HMAC", hash: "SHA-256", length: 256}, ["sign"])
    ]);
    const address = async label => encode(await crypto.subtle.sign("HMAC", locator, utf8.encode(label)));
    return {
        hostId, address,
        async seal(label, object) {
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const bytes = await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: utf8.encode(label)}, cipher, utf8.encode(JSON.stringify(object)));
            return encode(iv) + "." + encode(bytes);
        },
        async unseal(label, box) {
            const [nonce, payload] = box.split(".");
            const clear = await crypto.subtle.decrypt({name: "AES-GCM", iv: decode(nonce), additionalData: utf8.encode(label)}, cipher, decode(payload));
            return JSON.parse(decoder.decode(clear));
        }
    };
}

// The private signing key stays nonextractable in this browser profile. Add, rather
// than overwrite, so two tabs pairing for the first time choose the same identity.
export async function viewerIdentity() {
    const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("aayu-screen-identity", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("keys");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    const read = () => new Promise((resolve, reject) => {
        const req = db.transaction("keys").objectStore("keys").get("device");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    try {
        const existing = await read();
        if (existing) return existing;
        const keys = await newIdentity();
        const inserted = await new Promise((resolve, reject) => {
            const tx = db.transaction("keys", "readwrite");
            tx.objectStore("keys").add(keys, "device");
            tx.oncomplete = () => resolve(true);
            tx.onabort = () => tx.error?.name === "ConstraintError" ? resolve(false) : reject(tx.error);
        });
        return inserted ? keys : await read();
    } finally { db.close(); }
}


import {randomId, publicId, signed, verified} from "./crypto.js";

export function pause(ms, signal) {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const stop = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
        signal.addEventListener("abort", stop, {once: true});
    });
}

export function isStun(value) {
    return value === "" || /^stun:(?:[a-z0-9](?:[a-z0-9.-]{0,250}[a-z0-9])?|\[[0-9a-f:]+\])(?::(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5]))?$/i.test(value);
}

export class Mailbox {
    constructor(room, endpoint) { this.room = room; this.endpoint = endpoint; }
    async exchange(label, signal, packet) {
        const headers = {Authorization: "Bearer " + await this.room.address(label)};
        const options = {headers, signal, cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer"};
        if (packet !== undefined) {
            headers["Content-Type"] = "application/json";
            options.method = "POST";
            options.body = JSON.stringify({box: await this.room.seal(label, packet)});
        }
        // Reuse the same sealed packet on retry. Never retry rejected or invalid messages.
        for (let attempt = 0; ; attempt++) {
            signal.throwIfAborted();
            const deadline = new AbortController();
            const cancel = () => deadline.abort();
            signal.addEventListener("abort", cancel, {once: true});
            const timer = setTimeout(cancel, 10000);
            try {
                const response = await fetch(this.endpoint, {...options, signal: deadline.signal});
                if (response.status === 204) return null;
                if (response.ok) return this.room.unseal(label, (await response.json()).box);
                if (response.status < 500 && response.status !== 408)
                    throw new Error("Pairing service unavailable (" + response.status + ").");
            } catch (error) {
                signal.throwIfAborted();
                if (!deadline.signal.aborted && !(error instanceof TypeError)) throw error;
            } finally {
                clearTimeout(timer);
                signal.removeEventListener("abort", cancel);
            }
            if (attempt >= 2) throw new TemporaryConnectionError("Pairing service unavailable after three attempts. Check the network and try again.");
            await pause(350 * (attempt + 1), signal);
        }
    }
}

function peer(stun, automatic) {
    if (!isStun(stun)) throw new Error("Invalid address-discovery server.");
    const urls = automatic ? ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] : stun ? [stun] : [];
    return new RTCPeerConnection({iceServers:urls.map(url => ({urls:url})), bundlePolicy:"max-bundle"});
}

async function localDescription(pc, description, signal) {
    await pc.setLocalDescription(description);
    const until = performance.now() + 5500;
    while (pc.iceGatheringState !== "complete" && performance.now() < until) await pause(80, signal);
    signal.throwIfAborted();
    const {type, sdp} = pc.localDescription;
    return {type, sdp};
}

function watchPeer(pc, link, signal) {
    let grace;
    const close = () => link.close();
    const check = () => {
        clearTimeout(grace);
        if (["closed", "failed"].includes(pc.connectionState) || pc.iceConnectionState === "failed") close();
        else if (pc.connectionState === "disconnected" || pc.iceConnectionState === "disconnected") grace = setTimeout(() => {
            if (pc.iceConnectionState === "disconnected" || pc.connectionState === "disconnected") close();
        }, 45000);
    };
    pc.addEventListener("connectionstatechange", check);
    pc.addEventListener("iceconnectionstatechange", check);
    signal.addEventListener("abort", close, {once: true});
    return () => {
        clearTimeout(grace);
        signal.removeEventListener("abort", close);
        pc.removeEventListener("connectionstatechange", check);
        pc.removeEventListener("iceconnectionstatechange", check);
        link.close();
        pc.close();
    };
}

// No trickle ICE here. Keep trying if either side has a usable candidate.
function missingRoutes(offer, answer) {
    return [offer,answer].every(sdp => /^m=/m.test(sdp) && !/^a=candidate:/m.test(sdp));
}

function routeHelp(stun, automatic) {
    if (automatic) return "No direct connection through Google or Cloudflare STUN. Try the same Wi-Fi without guest isolation. A restricted network may require a TURN relay.";
    return stun ? "These networks could not open a direct connection. Try the same Wi-Fi or another network that allows peer-to-peer traffic." :
        "No direct route was found. For different networks, stop sharing on the laptop, choose an Internet discovery option and share the new key.";
}

export async function hostLoop({box, identity, stream, filesOnly = () => !stream, stun, automatic = false, signal, approve, ready, status, makeLink}) {
    let trusted;
    let published = false;
    let connectionHint = "";
    while (!signal.aborted) {
        status("Preparing invitation", published ? "Updating the invitation for the next connection…" : "Publishing your private invitation…");
        const challenge = randomId();
        const hello = await signed(identity, {v: 1, type: "ready", challenge, stun, automatic, dataOnly:filesOnly()});
        let nextHello = 0;
        const waitingSince = Date.now();
        let candidate;
        while (!candidate) {
            signal.throwIfAborted();
            let envelope;
            try {
                if (Date.now() >= nextHello) {
                    await box.exchange("hello", signal, hello);
                    nextHello = Date.now() + 40000;
                }
                envelope = await box.exchange("offer/" + challenge, signal);
            } catch {
                signal.throwIfAborted();
                status("Pairing unavailable", "The laptop cannot reach the pairing service. Check its internet connection. Sharing will keep retrying.");
                nextHello = 0;
                await pause(3500, signal);
                continue;
            }
            signal.throwIfAborted();
            if (!published) { ready(); published = true; }
            if (trusted) status("Waiting for paired viewer", connectionHint || "The approved viewer can reconnect while its tab is open. Keep the laptop awake and this page open.");
            else status("Waiting for viewer", "Approved. Keep this page open until both devices connect.");
            if (envelope && /^[A-Za-z0-9_-]{87}$/.test(envelope.id)) {
                try {
                    const offer = await verified(envelope.id, envelope.packet);
                    if (offer.type === "offer" && offer.challenge === challenge && /^[A-Za-z0-9_-]{24}$/.test(offer.attempt) &&
                        offer.description?.type === "offer" && typeof offer.description.sdp === "string") candidate = {offer, id: envelope.id};
                } catch { /* A malformed or stale packet cannot authorize a peer. */ }
            }
            if (!candidate) {
                const idle = Date.now() - waitingSince;
                await pause(idle < 60000 ? 1500 : idle < 300000 ? 4000 : 10000, signal);
            }
        }
        const {id, offer} = candidate;
        const label = "answer/" + challenge + "/" + offer.attempt;
        const reply = fields => signed(identity, {challenge, attempt: offer.attempt, viewer: id, ...fields});
        if ((trusted && trusted !== id) || (!trusted && !await approve(id, signal))) {
            await box.exchange(label, signal, await reply({type: "denied"})).catch(() => {});
            continue;
        }
        trusted = id;
        signal.throwIfAborted();
        status("Connecting", "Keep the sharing device on this page until the viewer shows the live screen.");
        const pc = peer(stun, automatic);
        const link = makeLink(pc, "host", filesOnly());
        const cleanup = watchPeer(pc, link, signal);
        try {
            const connecting = "Opening a direct, encrypted connection to the approved browser…";
            status("Connecting", connecting);
            connectionHint = "";
            const sender = filesOnly() ? null : pc.addTrack(stream.getVideoTracks()[0], stream);
            link.sender = sender;
            await pc.setRemoteDescription(offer.description);
            const answer = await localDescription(pc, await pc.createAnswer(), signal);
            if (sender) try {
                const params = sender.getParameters();
                params.degradationPreference = "balanced";
                await sender.setParameters(params);
            } catch { /* Optional encoder tuning is unavailable on some browsers. */ }
            const noRoutes = missingRoutes(offer.description.sdp, answer.sdp);
            const packet = await reply({type: "answer", description: answer});
            let nextWrite = 0;
            let answerSent = false;
            const deadline = Date.now() + 40000;
            while ((!answerSent || !link.open) && !link.closed && Date.now() < deadline) {
                if (Date.now() > nextWrite) {
                    try {
                        await box.exchange(label, signal, packet);
                        answerSent = true;
                        if (noRoutes) break;
                        status("Connecting", connecting);
                    } catch {
                        signal.throwIfAborted();
                        status("Pairing unavailable", "The pairing service could not deliver the answer. Retrying…");
                    }
                    nextWrite = Date.now() + 4000;
                }
                await pause(200, signal);
            }
            if (link.open) { status("Connected", "Connected · End-to-end encrypted"); await link.finished; }
            else connectionHint = answerSent ? routeHelp(stun, automatic) : "The pairing service could not deliver the last answer. Ask the approved browser to connect again.";
        } catch (error) {
            if (signal.aborted) throw error;
            connectionHint = "The connection was interrupted. Keep the approved viewer tab open to reconnect.";
        } finally { cleanup(); }
    }
}

export class TemporaryConnectionError extends Error {}

export async function connectViewer({box, identity, signal, makeLink, status}) {
    const looking = "Looking for the laptop that created this invitation…";
    const waiting = "Keep the sharing device on ANiSHARE until video appears. Approve any pending device request there.";
    const serviceRetry = "Cannot reach the pairing service. Check your internet connection. Retrying…";
    const serviceError = "Could not reach the pairing service. Check your internet connection and select Connect to laptop again.";
    status("Looking for host", looking);
    const id = await publicId(identity);
    let hello;
    let serviceFailed = false;
    const deadline = Date.now() + 20000;
    while (!hello && Date.now() < deadline) {
        let packet;
        try {
            packet = await box.exchange("hello", signal);
            serviceFailed = false;
            status("Looking for host", looking);
        } catch {
            signal.throwIfAborted();
            serviceFailed = true;
            status("Pairing unavailable", serviceRetry);
        }
        if (packet) {
            const value = await verified(box.room.hostId, packet);
            if (value.type === "ended") throw new Error("The laptop stopped sharing and revoked this invitation.");
            if (value.type === "ready" && value.v === 1 && /^[A-Za-z0-9_-]{24}$/.test(value.challenge) && isStun(value.stun)) hello = value;
        }
        if (!hello) await pause(1100, signal);
    }
    if (!hello) throw new TemporaryConnectionError(serviceFailed ? serviceError : "The host is offline or stopped sharing. Ask the host to start sharing again and check the current key.");
    signal.throwIfAborted();
    status("Preparing connection", "Laptop found. Preparing your connection request…");
    const viewerStun = hello.stun;
    signal.throwIfAborted();
    const pc = peer(viewerStun, hello.automatic === true);
    const link = makeLink(pc, "viewer", hello.dataOnly === true, hello.nativePlayer === true);
    const cleanup = watchPeer(pc, link, signal);
    try {
        if (hello.dataOnly !== true) pc.addTransceiver("video", {direction: "recvonly"});
        const attempt = randomId();
        const {challenge} = hello;
        const description = await localDescription(pc, await pc.createOffer(), signal);
        const packet = await signed(identity, {type: "offer", attempt, challenge, description});
        const offer = {id, packet};
        const end = Date.now() + 80000;
        let answer;
        let nextWrite = 0;
        while (!answer && Date.now() < end && !link.closed) {
            let payload;
            const publishing = Date.now() >= nextWrite;
            try {
                if (publishing) {
                    await box.exchange("offer/" + challenge, signal, offer);
                    nextWrite = Date.now() + 4500;
                }
                payload = await box.exchange("answer/" + challenge + "/" + attempt, signal);
                serviceFailed = false;
                status("Waiting for host", waiting);
            } catch {
                signal.throwIfAborted();
                serviceFailed = true;
                status("Pairing unavailable", serviceRetry);
            }
            if (payload) {
                const value = await verified(box.room.hostId, payload);
                if (value.attempt === attempt && value.challenge === challenge && value.viewer === id) {
                    if (value.type === "denied") throw new Error("The laptop declined this browser. Use the paired browser or create a new invitation.");
                    if (value.type === "answer" && value.description?.type === "answer") answer = value.description;
                }
            }
            if (!answer && publishing && !serviceFailed) {
                const latest = await box.exchange("hello", signal).catch(() => null);
                if (latest) {
                    const now = await verified(box.room.hostId, latest);
                    if (now.type === "ended") throw new Error("The laptop stopped sharing and revoked this invitation.");
                    if (now.type === "ready" && now.challenge !== challenge) return;
                }
            }
            if (!answer) await pause(900, signal);
        }
        if (!answer) throw new TemporaryConnectionError(serviceFailed ? serviceError : "The laptop did not answer in time. Check that its host panel is open and the browser request was approved, then reconnect.");
        status("Connecting", "The laptop approved this browser. Opening a direct, encrypted connection…");
        await pc.setRemoteDescription(answer);
        if (!link.open && missingRoutes(description.sdp, answer.sdp)) {
            throw new TemporaryConnectionError("Neither browser found a network route. Check Wi-Fi or mobile data and allow local network access if prompted.");
        }
        const until = Date.now() + 22000;
        while (!link.open && !link.closed && Date.now() < until) await pause(100, signal);
        if (!link.open && hello.nativePlayer === true) throw new Error("No direct route to the phone. Try the same trusted Wi-Fi and create a new player key.");
        if (!link.open) throw new TemporaryConnectionError(routeHelp(viewerStun, hello.automatic));
        status("Connected", "Connected · End-to-end encrypted");
        await link.finished;
        if (hello.nativePlayer === true) {
            signal.throwIfAborted();
            throw new Error("The phone broadcast ended. Create a new key in ANishare player to share again.");
        }
    } finally { cleanup(); }
}

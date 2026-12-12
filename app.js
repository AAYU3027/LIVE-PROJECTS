
import {hostPair, viewerPair} from "./pair.js";
import {newIdentity, publicId, deviceCode, newInvite, openInvite, viewerIdentity, randomId, signed} from "./crypto.js";
import {Mailbox, hostLoop, connectViewer, TemporaryConnectionError, isStun, pause} from "./transport.js";
import {FileExchange, cleanReceipts} from "./files.js";

const $ = id => document.getElementById(id);
const publicSite = "https://aayu-screen.vercel.app";
const fragment = location.hash.slice(1);
const localToken = location.hostname === "127.0.0.1" && /^local=[A-Za-z0-9_-]{43}$/.test(fragment) ? fragment.slice(6) : "";
if (fragment) history.replaceState(null, "", location.pathname + location.search);
const endpoint = (localToken ? publicSite : location.origin) + "/api/signal";
const video = $("video");
const selected = new Map();
let presenting = false, filesOnly = false, hostMode = false, active, link, capture, nativeReady = false, identityPromise, inbox;
const status = message => {
    if ($("status").textContent !== message) $("status").textContent = message;
};
const note = message => { $("file-status").textContent = message; };
const isMonitor = () => {
    const track = capture?.getVideoTracks()[0];
    return track?.readyState === "live" && !track.muted && track.getSettings().displaySurface === "monitor";
};
const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (mobile) $("surface-help").textContent = "Choose Entire screen if offered. If your phone stops capture when switching apps, return here to resume. For other apps, see ANishare player.";
const canControl = () => !!(localToken && nativeReady && isMonitor() && $("control").checked);

async function bridge(command, body = {}) {
    const response = await fetch("/native/" + command, {method: "POST", redirect: "error", cache: "no-store",
        credentials: "omit", headers: {Authorization: "Bearer " + localToken, "Content-Type": "application/json"}, body: JSON.stringify(body)});
    if (!response.ok) throw new Error("The Windows host is unavailable.");
    return response.json();
}

function sessionState(label, message) {
    if ($("session-state").textContent !== label) $("session-state").textContent = label;
    status(message);
}

function viewerPrompt() {
    if ($("invitation").value.trim()) sessionState("Key entered", "Select Connect to device to request access and see your device code.");
    else sessionState("No active session", "Enter the six-digit key shown on the sharing device.");
}

function showFileMode(enabled) {
    $("stage").hidden = enabled;
    document.querySelector(".screen-heading h2").textContent = enabled ? "Files" : "Screen";
}
function mode(host, files = false, phone = false) {
    if (active) return;
    presenting = phone;
    document.querySelector(".workarea").hidden = phone && mobile;
    $("phone-steps").hidden = !phone;
    $("present-mode").setAttribute("aria-pressed", String(phone));
    $("phone-step").hidden = !mobile;
    $("laptop-step").hidden = mobile;
    hostMode = host;
    filesOnly = files;
    showFileMode(files);
    $("file-mode").setAttribute("aria-pressed", String(files));
    $("file-help").hidden = !files;
    $("surface-help").hidden = files || phone;
    $("quality").hidden = files;
    document.querySelector('label[for="quality"]').hidden = files;
    $("start").textContent = phone ? "Preview receiver tab or window" : files ? "Create file sharing key" : "Choose screen & start";
    document.querySelector(".settings h1").textContent = phone ? "Phone presentation" : files ? "File sharing" : "Screen sharing";
    $("view-mode").setAttribute("aria-pressed", String(!host)); $("host-mode").setAttribute("aria-pressed", String(host && !files && !phone));
    $("viewer-settings").hidden = host; $("host-settings").hidden = !host || (phone && mobile);
    $("inbox-options").hidden = !host || phone || typeof window.showDirectoryPicker !== "function";
    $("inbox-note").hidden = $("inbox-options").hidden;
    $("inbox-note").textContent = "Optional. Choose a folder to accept uploads while you are away.";
    inbox = null; $("remove-inbox").hidden = true;
    const captureSupported = typeof navigator.mediaDevices?.getDisplayMedia === "function";
    $("start").disabled = !files && !captureSupported;
    $("capture-help").hidden = phone || files || (captureSupported && !mobile);
    if (phone) sessionState("Setup", mobile ? "Open ANishare player on your phone." : captureSupported ? "Select Connect to player for a phone key, or preview an existing window below." : "Use a desktop browser that can share a tab or window.");
    else if (files) sessionState("Ready", "No screen or camera permission needed.");
    else if (host) sessionState("Sharing stopped", captureSupported ? "Choose a screen to generate a six-digit key." : "This browser cannot capture this device’s screen. See the phone sharing options above.");
    else viewerPrompt();
}

function startRun(label, message) {
    const run = new AbortController();
    active = run;
    window.addEventListener("beforeunload", event => {
        if (active === run && (capture || link?.open)) {
            event.preventDefault();
            event.returnValue = true;
        }
    }, {signal:run.signal});
    run.report = (state, detail) => { if (active !== run || run.resumeUntil) return;
        if (state === "Connected" && link) link.showVideoState();
        else sessionState(state, detail); };
    run.report(label, message);
    for (const id of ["present-mode", "view-mode", "host-mode", "file-mode", "start", "connect", "quality", "discovery", "stun", "invitation"]) $(id).disabled = true;
    $("stop").textContent = hostMode ? "Stop sharing & revoke access" : "Disconnect";
    $("stop").hidden = false;
    return run;
}

function clearLocalFiles() {
    selected.clear();
    if (link?.files?.outgoing) {
        link.files.send({t: "unavailable", id: link.files.outgoing.id});
        link.files.outgoing = null;
    }
    $("files").value = $("folder").value = "";
    $("file-count").textContent = "No files selected.";
    $("clear-files").hidden = true;
    link?.files?.refresh();
}

function showInvitation(visible) {
    $("private-link").type = visible ? "text" : "password";
    $("toggle-invite").textContent = visible ? "Hide key" : "Show key";
}

function endRun(run, label, message) {
    if (active !== run) return;
    active = null;
    if (presenting) $("phone-steps").hidden = false;
    $("invite-preview").hidden = true;
    clearTimeout(run.expiry);
    $("resume-share").onclick = null;
    run.abort();
    $("resume-share").hidden = true;
    $("resume-share").disabled = false;
    video.style.visibility = "";
    $("placeholder").querySelector("p").textContent = "Your shared screen will appear here.";
    if (run.revoke) void run.revoke().catch(() => {});
    link?.close();
    for (const track of capture?.getTracks() || []) track.stop();
    capture = null; video.srcObject = null;
    inbox = null; $("remove-inbox").hidden = true; $("inbox-note").textContent = "Optional. Choose a folder to accept uploads while you are away.";
    clearLocalFiles();
    for (const id of ["stop", "approval", "share-invite", "control-label", "native-note", "identity", "input-tools"]) $(id).hidden = true;
    $("control").checked = false;
    $("private-link").value = "";
    showInvitation(false);
    $("copy-feedback").textContent = "";
    $("placeholder").hidden = false;
    $("stats").textContent = "";
    for (const id of ["present-mode", "view-mode", "host-mode", "file-mode", "start", "connect", "quality", "discovery", "stun", "invitation"]) $(id).disabled = false;
    $("keep-files").hidden = true;
    $("keep-files").onclick = null;
    $("keep-files").disabled = false;
    showFileMode(filesOnly);
    if (hostMode && !filesOnly && !navigator.mediaDevices?.getDisplayMedia) $("start").disabled = true;
    sessionState(label, message);
}

async function requestApproval(code, signal) {
    signal.throwIfAborted();
    return new Promise(resolve => {
        function finish(result) {
            clearTimeout(timer); signal.removeEventListener("abort", cancel);
            $("approve").onclick = $("deny").onclick = null; $("approval").hidden = true;
            $("host-code").textContent = "";
            resolve(result);
        }
        const timer = setTimeout(() => finish(false), 55000);
        const cancel = () => finish(false);
        signal.addEventListener("abort", cancel, {once: true});
        $("host-code").textContent = code; $("approval").hidden = false;
        $("approve").onclick = () => {
            if (active?.signal !== signal || signal.aborted) return;
            // Keep the pending handshake if iOS interrupts capture before the signed reply arrives.
            // Access still requires hostPair to finish and verify the approved viewer.
            active.approvalPending = true;
            sessionState("Finishing approval", filesOnly ? "Wait for both devices to connect." : "Wait for Screen live before switching apps.");
            finish(true);
        };
        $("deny").onclick = () => finish(false);
        sessionState("Approval needed", "A browser requested access. Compare all four groups of its device code before approving.");
    });
}

function renderFiles(files, more) {
    const list = $("remote-files");
    list.replaceChildren();
    for (const [id, file] of files) {
        const item = document.createElement("li"), name = document.createElement("span"), button = document.createElement("button");
        name.textContent = file.name + " · " + Math.ceil(file.size / 1024).toLocaleString() + " KiB";
        button.textContent = "Save"; button.setAttribute("aria-label", "Save " + file.name);
        button.onclick = () => link?.files?.receive(id);
        item.append(name, button); list.append(item);
    }
    $("more-files").hidden = !more;
}

class LiveLink {
    constructor(pc, role, dataOnly = false, player = false) {
        this.player = player;
        document.querySelector(".file-panel").hidden = player;
        this.dataOnly = dataOnly;
        showFileMode(dataOnly);
        this.pc = pc; this.host = role === "host"; this.open = false; this.closed = false;
        this.controlAllowed = false; this.inputQueue = []; this.lease = randomId();
        this.sequence = 0; this.lastPointer = -1;
        this.finished = new Promise(resolve => { this.finish = resolve; });
        this.channels = new Map();
        pc.ontrack = event => {
            if (!this.host && !this.closed && event.track.kind === "video") {
                this.remoteTrack = event.track;
                video.srcObject = new MediaStream([event.track]);
                event.track.onmute = () => {
                    this.frameSeen = false;
                    this.showVideoState();
                };
                event.track.onunmute = () => this.resumeVideo();
                this.resumeVideo();
            }
        };
        if (this.host) pc.ondatachannel = event => this.attach(event.channel);
        else {
            this.attach(pc.createDataChannel("session", {priority: "high"}));
            if (!player) this.attach(pc.createDataChannel("pointer", {ordered: false, maxRetransmits: 0, priority: "high"}));
            if (!player) this.attach(pc.createDataChannel("files", {priority: "very-low"}));
        }
    }
    showVideoState() {
        if (this.closed || !this.open || link !== this) return;
        if (this.dataOnly) {
            sessionState("Files connected", "Use Share files on either device. Select Save beside a received file. Keep both tabs open.");
            return;
        }
        if (this.host && active?.resumeUntil) return;
        if (this.sourceEnded) {
            sessionState("Waiting for host", "Capture stopped. The host can resume or continue with files only. Keep this tab open.");
        } else if (this.sourceMuted || this.remoteTrack?.muted || (this.host && capture?.getVideoTracks()[0]?.muted)) {
            sessionState("Sharing paused", "Return to ANiSHARE on the sharing device and keep it unlocked.");
        } else if (this.frameSeen) {
            sessionState("Screen live", this.player ? "ANishare player is broadcasting. Keep this viewer open." : "The viewer is receiving video. Keep both session tabs open.");
        } else {
            sessionState("Waiting for video", "Keep ANiSHARE open on the sharing device until the viewer shows the live screen.");
        }
    }
    async resumeVideo() {
        if (this.closed || this.host || this.dataOnly || this.sourceMuted || !this.remoteTrack || link !== this) return;
        const attempt = this.playAttempt = (this.playAttempt || 0) + 1;
        const current = () => !this.closed && !this.dataOnly && !this.sourceMuted &&
            link === this && this.playAttempt === attempt && video.srcObject === stream;
        const stream = video.srcObject;
        try {
            await video.play();
            if (!current()) return;
            $("play-screen").hidden = true;
            const received = () => {
                if (!current() || this.remoteTrack.muted || !video.videoWidth) return;
                this.frameSeen = true;
                this.send({t:"video-live"});
                this.showVideoState();
            };
            if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(received);
            else received();
        } catch {
            if (current()) $("play-screen").hidden = false;
        }
    }
    attach(channel) {
        if (this.closed || this.channels.has(channel.label) || !["session","pointer","files"].includes(channel.label)) { channel.close(); return; }
        this.channels.set(channel.label, channel);
        channel.onclose = () => this.close();
        channel.onerror = () => this.close();
        if (channel.label === "files") {
            this.files = new FileExchange(channel, selected, {list: renderFiles, note, inbox: () => this.host ? inbox : null, save: (url, name) => {
                const a = document.createElement("a"); a.href = url; a.download = name; a.textContent = "Save received file · " + name;
                $("receipts").append(a);
            }});
            return;
        }
        channel.onmessage = event => {
            if (this.closed || typeof event.data !== "string" || event.data.length > 4096) return;
            let m;
            try { m = JSON.parse(event.data); } catch { return; }
            if (!m || typeof m !== "object") return;
            if (channel.label === "session" && m.t === "video-live" && this.host) {
                this.frameSeen = true;
                this.showVideoState();
            }
            if (channel.label === "session" && m.t === "files-only" && !this.host) {
                this.dataOnly = true;
                $("play-screen").hidden = true;
                exitFloating();
                video.srcObject = null;
                showFileMode(true);
                this.showVideoState();
            }
            if (channel.label === "session" && m.t === "capture-state" && !this.host && !this.dataOnly) {
                this.sourceEnded = m.ended === true;
                this.sourceMuted = m.muted === true || this.sourceEnded;
                if (this.sourceMuted) {
                    this.playAttempt = (this.playAttempt || 0) + 1;
                    $("play-screen").hidden = true;
                    exitFloating();
                }
                syncFloating();
                video.style.visibility = this.sourceMuted ? "hidden" : "";
                $("placeholder").hidden = !this.sourceMuted;
                $("placeholder").querySelector("p").textContent = this.sourceEnded ? "Waiting for the host to resume sharing…" : this.sourceMuted ? "Screen sharing paused" : "Your shared screen will appear here.";
                this.frameSeen = false;
                this.showVideoState();
                if (!this.sourceMuted) void this.resumeVideo();
            }
            if (m.t === "ping" && channel.label === "session") this.send({t: "pong", n: m.n});
            if (m.t === "pong" && m.n === this.ping) this.rtt = Math.round(performance.now() - m.n);
            if (this.host && m.t === "input" && this.controlAllowed && canControl() && Number.isSafeInteger(m.n)) {
                if (m.event?.kind === "move" && m.n <= this.lastPointer) return;
                this.files?.prioritizeInput();
                this.lastPointer = Math.max(this.lastPointer, m.n);
                this.queueInput(m.event);
            }
            if (!this.host && m.t === "permissions" && channel.label === "session") {
                this.controlAllowed = m.control === true; $("input-tools").hidden = !this.controlAllowed;
                $("send-inbox").hidden = m.inbox !== true;
                video.classList.toggle("interactive", this.controlAllowed);
            }
        };
        if (channel.label === "session") {
            const ready = () => {
                if (this.open || this.closed) return;
                this.open = true;
                if (this.host) active?.publishCapture?.();
                if (!this.host && this.frameSeen) this.send({t:"video-live"});
                this.pulse();
                this.interval = setInterval(() => this.pulse(), 2000);
            };
            channel.onopen = ready;
            if (channel.readyState === "open") ready();
        }
    }
    send(message, label = "session") {
        const ch = this.channels.get(label);
        if (ch?.readyState === "open" && ch.bufferedAmount < 65536) ch.send(JSON.stringify(message));
    }
    async permissions() {
        if (!this.host || this.closed || this.permissionBusy) return;
        this.permissionBusy = true;
        try {
            const permitted = canControl();
            if (localToken && (permitted || this.controlAllowed)) {
                const result = await bridge(permitted ? "arm" : "end", {lease: this.lease});
                this.controlAllowed = permitted && result.allowed === true && canControl();
            } else this.controlAllowed = false;
            if (!this.closed) this.send({t: "permissions", control: this.controlAllowed, inbox: !!inbox});
        } catch { this.controlAllowed = false; this.send({t: "permissions", control: false, inbox: !!inbox}); }
        finally { this.permissionBusy = false; }
    }
    async pulse() {
        if (this.closed) return;
        this.ping = performance.now();
        this.send({t: "ping", n: this.ping});
        if (this.host) void this.permissions();
        const stats = await this.pc.getStats().catch(() => null);
        if (this.closed) return;
        const details = [];
        if (this.rtt != null) details.push(this.rtt + " ms RTT");
        stats?.forEach(s => {
            if (s.type === (this.host ? "outbound-rtp" : "inbound-rtp") && s.kind === "video") {
                if (s.frameWidth && s.frameHeight) details.push(s.frameWidth + " × " + s.frameHeight);
                if (s.framesPerSecond) details.push(Math.round(s.framesPerSecond) + " fps");
            }
        });
        $("stats").textContent = details.join(" · ");
    }
    async queueInput(event) {
        if (!event || typeof event !== "object") return;
        if (event.kind === "move" && this.inputQueue.at(-1)?.kind === "move") this.inputQueue.pop();
        if (this.inputQueue.length >= 64) { this.close(); return; }
        this.inputQueue.push(event);
        if (this.dispatching) return;
        this.dispatching = true;
        try {
            while (this.inputQueue.length && this.controlAllowed && canControl() && !this.closed) {
                const events = this.inputQueue.splice(0, 16);
                await bridge("input", {lease: this.lease, events});
            }
        } catch { this.controlAllowed = false; this.send({t: "permissions", control: false}); }
        finally { this.inputQueue.length = 0; this.dispatching = false; }
    }
    close() {
        if (this.closed) return;
        this.closed = true; this.open = false;
        clearInterval(this.interval);
        if (this.host && localToken) void bridge("end", {lease: this.lease}).catch(() => {});
        this.inputQueue.length = 0; this.controlAllowed = false;
        this.files?.close();
        for (const channel of this.channels.values()) { channel.onclose = null; channel.close(); }
        this.pc.close();
        if (link === this) {
            document.querySelector(".file-panel").hidden = false;
            exitFloating(); $("pip").hidden = true;
            link = null; video.classList.remove("interactive"); $("input-tools").hidden = true;
            $("send-inbox").hidden = true;
            $("stats").textContent = ""; renderFiles(new Map(), false); $("receipts").replaceChildren(); note("");
            $("play-screen").hidden = true;
            if (!this.host) { video.style.visibility = ""; $("placeholder").querySelector("p").textContent = "Your shared screen will appear here."; video.srcObject = null; $("placeholder").hidden = false; }
        }
        this.finish();
    }
}
const makeLink = (pc, role, dataOnly, player) => (link = new LiveLink(pc, role, dataOnly, player));

async function chooseDisplay() {
    const stream = await navigator.mediaDevices.getDisplayMedia(presenting
        ? {video:{displaySurface:"browser"}, audio:false, monitorTypeSurfaces:"exclude", selfBrowserSurface:"exclude", surfaceSwitching:"exclude"}
        : {video:{displaySurface:"monitor"}, audio:false});
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState === "ended") {
        stream.getTracks().forEach(t => t.stop());
        throw new Error("Capture ended before it started. Try the phone sharing guide.");
    }
    if (presenting && track.getSettings().displaySurface === "monitor") {
        stream.getTracks().forEach(t => t.stop());
        throw new Error("Choose only the receiver tab or window. Full desktop capture is disabled in presentation mode.");
    }
    const quality = $("quality").value, fps = quality === "motion" ? 60 : 30;
    track.applyConstraints?.({width:{ideal:quality === "detail" ? 3840 : 1920},frameRate:{ideal:fps,max:fps}}).catch(() => {});
    if ("contentHint" in track) track.contentHint = quality === "motion" ? "motion" : "detail";
    return stream;
}

function watchCapture(run, stream) {
    const current = () => stream.getVideoTracks()[0];
    const expire = () => {
        if (active !== run || !run.resumeUntil) return;
        if (link?.files?.incoming || link?.files?.outgoing) {
            run.expiry = setTimeout(expire, 3000);
            return;
        }
        endRun(run, "Sharing stopped", "The two-minute resume window expired. Start a new share to pair again.");
    };
    $("keep-files").onclick = () => {
        if (active !== run || !run.resumeUntil || $("resume-share").disabled) return;
        clearTimeout(run.expiry);
        run.resumeUntil = 0;
        run.dataOnly = true;
        $("keep-files").hidden = $("resume-share").hidden = true;
        showFileMode(true);
        if (link) {
            link.dataOnly = true;
            link.send({t:"files-only"});
        }
        sessionState("Files only", "Screen capture is off. Use Share files to select another file.");
    };
    let notifiedLink, lastMuted, lastEnded;
    const state = () => {
        if (active !== run) return;
        if (run.dataOnly) {
            if (link?.open) link.send({t:"files-only"});
            return;
        }
        const track = current();
        const ended = !track || track.readyState === "ended";
        if (ended && !run.resumeUntil) {
            $("capture-help").hidden = presenting;
            // Native control must end with capture. Web file transfers have independent consent.
            if ((!run.approved && !run.approvalPending) || localToken) {
                endRun(run, "Sharing stopped", presenting ? "The receiver preview ended. Select the receiver tab again." : "Screen capture ended. To show another phone app, use ANishare player.");
                return;
            }
            run.resumeUntil = Date.now() + 120000;
            run.expiry = setTimeout(expire, 120000);
            inbox = null;
            $("remove-inbox").hidden = true;
            $("inbox-note").textContent = "Laptop inbox disabled.";
            // Remove future download grants without interrupting a file already requested.
            selected.clear();
            $("files").value = $("folder").value = "";
            $("clear-files").hidden = true;
            $("file-count").textContent = "No files selected.";
            link?.files?.refresh();
            void link?.permissions();
            $("keep-files").hidden = false;
            video.srcObject = null;
            $("placeholder").hidden = false;
            $("resume-share").hidden = false;
            sessionState("Capture stopped", "Choose Resume sharing or Continue with files only within two minutes. An active file transfer can finish. Stop sharing revokes access.");
        }
        if (run.resumeUntil && Date.now() >= run.resumeUntil) return expire();
        const muted = ended || track.muted;
        if (!muted && !document.hidden) video.play().catch(() => {});
        // Switching apps can hide the tab while the captured display remains live.
        // Do not reset the viewer's first-frame confirmation for an unchanged track.
        if (link?.host && link.open && (notifiedLink !== link || lastMuted !== muted || lastEnded !== ended)) {
            notifiedLink = link;
            lastMuted = muted;
            lastEnded = ended;
            if (muted) link.frameSeen = false;
            link.send({t:"capture-state", muted, ended});
            link.showVideoState();
        }
    };
    run.publishCapture = state;
    const bind = track => {
        for (const event of ["ended","mute","unmute"]) track.addEventListener(event, state, {signal:run.signal});
        video.srcObject = stream;
        state();
    };
    document.addEventListener("visibilitychange", state, {signal:run.signal});
    document.addEventListener("resume", state, {signal:run.signal});
    window.addEventListener("pageshow", state, {signal:run.signal});
    bind(current());
    $("resume-share").onclick = async () => {
        if (active !== run || !run.resumeUntil) return;
        if (Date.now() >= run.resumeUntil) return expire();
        $("keep-files").disabled = $("resume-share").disabled = true;
        let replacement;
        try {
            const fresh = await chooseDisplay();
            replacement = fresh.getVideoTracks()[0];
            if (active !== run) return;
            if (Date.now() >= run.resumeUntil) return expire();
            const peer = link;
            if (peer?.sender) await peer.sender.replaceTrack(replacement);
            if (active !== run) return;
            if (Date.now() >= run.resumeUntil) return expire();
            if (replacement.readyState !== "live") throw new Error("Capture stopped");
            // Keep the same MediaStream for hostLoop when the peer reconnects.
            if (current()) stream.removeTrack(current());
            stream.addTrack(replacement);
            clearTimeout(run.expiry);
            run.resumeUntil = 0;
            $("keep-files").hidden = $("resume-share").hidden = true;
            sessionState("Resuming", "Waiting for video from the new screen.");
            if (link && peer !== link) link.close();
            bind(replacement);
            replacement = null;
        } catch {
            if (active === run) status("Capture was cancelled or unavailable. Tap Resume sharing to try again before the two-minute limit.");
        } finally {
            replacement?.stop();
            if (active === run) $("keep-files").disabled = $("resume-share").disabled = false;
        }
    };
}

$("start").onclick = async () => {
    const automatic = $("discovery").value === "auto";
    const stun = $("discovery").value === "public" ? "stun:stun.cloudflare.com:3478" : $("discovery").value === "custom" ? $("stun").value.trim() : "";
    if (!isStun(stun) || ($("discovery").value === "custom" && !stun)) return status("Enter a STUN address, such as stun:your-server.example:3478.");
    const run = filesOnly ? startRun("Preparing key", "Creating a file sharing session…") : startRun("Choose a screen", "Choose the screen, window or tab you want to share.");
    try {
        run.dataOnly = filesOnly;
        const stream = filesOnly ? null : await chooseDisplay();
        if (active !== run) { stream?.getTracks().forEach(t => t.stop()); return; }
        capture = stream;
        if (stream) watchCapture(run, stream);
        if (active !== run) return;
        if (presenting) {
            $("phone-steps").hidden = true;
            $("present-mode").scrollIntoView({block:"start"});
            run.report("Local preview", "Check the preview before inviting anyone. Stop the phone broadcast separately when finished.");
            $("stop").textContent = "Stop preview";
            $("invite-preview").hidden = false;
            await new Promise(resolve => {
                const finish = () => {
                    run.signal.removeEventListener("abort", finish);
                    $("invite-preview").onclick = null;
                    $("invite-preview").hidden = true;
                    resolve();
                };
                run.signal.addEventListener("abort", finish, {once:true});
                $("invite-preview").onclick = finish;
            });
            run.signal.throwIfAborted();
            $("stop").textContent = "Stop sharing & revoke access";
        }
        run.report("Preparing key", "Generating a temporary six-digit key…");
        const identity = await newIdentity();
        const {room,viewer} = await hostPair(identity, endpoint, run.signal, code => {
            $("private-link").value = code;
            showInvitation(true);
            $("share-invite").hidden = false;
            run.report("Waiting for viewer", "Enter this six-digit key on the other device within five minutes.");
        }, requestApproval);
        run.signal.throwIfAborted();
        run.approvalPending = false;
        run.approved = true;
        run.report("Approved", "Keep this page open until the other device connects.");
        $("share-invite").hidden = true;
        $("control-label").hidden = !(localToken && isMonitor());
        const box = new Mailbox(room, endpoint);
        run.revoke = async () => box.exchange("hello", new AbortController().signal, await signed(identity, {v:1,type:"ended"}));
        await hostLoop({box,identity,stream,filesOnly:()=>run.dataOnly,stun,automatic,signal:run.signal,approve:async id => id===viewer,ready:()=>{},status:run.report,makeLink});
    } catch (error) {
        if (error.name === "NotSupportedError") $("capture-help").hidden = false;
        endRun(run, "Sharing stopped", error.name === "NotSupportedError" ? "Screen capture is unavailable here. See the phone sharing options." : error.name === "NotAllowedError" ? "Screen sharing was cancelled or denied by the browser." : error.message);
    }
};
$("connect").onclick = async () => {
    const run = startRun("Checking key", "Checking the invitation and preparing your device code…");
    try {
        const value = $("invitation").value.trim();
        identityPromise ||= viewerIdentity().catch(() => {
            $("identity-note").textContent = "Compare this code on the laptop. This browser cannot store its key. Keep this tab open to reconnect.";
            return newIdentity();
        });
        const identity = await identityPromise;
        const showCode = code => {
            $("viewer-code").textContent = code;
            $("identity").hidden = false;
            run.report("Waiting for approval", "Compare these four groups with the host and approve on the host device.");
        };
        const legacy = /^v1\./.test(fragment) && value === "";
        let room;
        if (legacy) {
            room = await openInvite(fragment);
            showCode(await deviceCode(await publicId(identity)));
        } else {
            room = await viewerPair(value,identity,endpoint,run.signal,showCode);
        }
        run.signal.throwIfAborted();
        const box = new Mailbox(room, endpoint);
        let retries = 0;
        while (!run.signal.aborted) {
            let reason = "";
            try {
                await connectViewer({box, identity, signal: run.signal, makeLink, status: (state, detail) => {
                    if (state === "Connected") retries = 0;
                    run.report(state, detail);
                }});
            } catch (error) {
                run.signal.throwIfAborted();
                if (!(error instanceof TemporaryConnectionError) || retries >= 2) throw error;
                reason = error.message;
                retries++;
            }
            run.signal.throwIfAborted();
            run.report("Reconnecting", (reason ? reason + " " : "") + "Retrying the approved connection…");
            await pause(2300, run.signal);
        }
    } catch (error) { endRun(run, "Unable to connect", error.message); }
};
$("stop").onclick = () => {
    if (active && hostMode) endRun(active, "Sharing stopped", presenting ? "ANiSHARE stopped. Stop the separate broadcast on your phone too." : "Sharing stopped. All access through this invitation is revoked.");
    else if (active) endRun(active, "Disconnected", "Disconnected from the laptop.");
};
$("to-viewer").onclick = () => { if (!active) { mode(false); $("invitation").focus(); } };
$("present-mode").onclick = () => mode(true, false, true);
$("file-mode").onclick = () => mode(true, true);
$("view-mode").onclick = () => mode(false); $("host-mode").onclick = () => mode(true);
$("invitation").oninput = () => { if (!active && !hostMode) viewerPrompt(); };
$("toggle-invite").onclick = () => {
    showInvitation($("private-link").type === "password");
    $("copy-feedback").textContent = "";
};
$("copy").onclick = async () => {
    const run = active, field = $("private-link");
    if (!run || !field.value) return;
    try {
        await navigator.clipboard.writeText(field.value);
        if (active === run) $("copy-feedback").textContent = "Key copied. Send it privately to the person joining.";
    } catch {
        if (active !== run) return;
        showInvitation(true);
        field.focus(); field.select(); field.setSelectionRange(0, field.value.length);
        $("copy-feedback").textContent = "The key is selected. Use your device’s Copy command, then send it privately.";
    }
};
$("control").onchange = () => { if (link) void link.permissions(); };
$("discovery").onchange = () => {
    const choice = $("discovery").value;
    $("stun").hidden = choice !== "custom";
    $("discovery-note").textContent = choice === "auto" ? "Automatic tries direct routes and both Google and Cloudflare STUN servers together. Both receive your network address." : choice === "public" ? "Cloudflare STUN sees your network address during setup. Screen and files travel directly between devices." :
        choice === "custom" ? "Both browsers will use this server to discover their internet addresses." : "For another Wi-Fi network or mobile data, choose an Internet option before sharing.";
};
for (const id of ["files", "folder"]) $(id).onchange = event => {
    for (const file of event.target.files) {
        const key = crypto.randomUUID(); selected.set(key, {id: key, file});
    }
    event.target.value = "";
    $("file-count").textContent = selected.size + (selected.size === 1 ? " file shared." : " files shared.");
    $("clear-files").hidden = !selected.size; link?.files?.refresh();
};
$("clear-files").onclick = clearLocalFiles;
$("pick-inbox").onclick = async () => {
    try {
        const dir = await window.showDirectoryPicker({mode: "readwrite", id: "aayu-inbox"});
        if (!hostMode) return;
        inbox = dir; $("remove-inbox").hidden = false;
        $("inbox-note").textContent = "Your approved viewer can send files to " + dir.name + ".";
        if (link) void link.permissions();
    } catch (e) { if (e.name !== "AbortError") note(e.message); }
};
$("remove-inbox").onclick = () => {
    inbox = null; $("remove-inbox").hidden = true; $("inbox-note").textContent = "Laptop inbox disabled.";
    if (link?.files?.incoming?.partial) link.close();
    else if (link) void link.permissions();
};
$("deposit").onchange = e => {
    if (e.target.files[0] && !$("send-inbox").hidden) link?.files?.offerUpload(e.target.files[0]);
    e.target.value = "";
};
$("more-files").onclick = () => { if (link?.files) link.files.send({t: "list", page: link.files.page + 1}); };
$("play-screen").onclick = () => link?.resumeVideo();
document.addEventListener("visibilitychange", () => {
    if (!document.hidden && link) {
        if (!link.host && !link.dataOnly) void link.resumeVideo();
        link.files?.refresh();
    }
});
video.onloadeddata = () => { $("placeholder").hidden = !!video.videoWidth && !link?.sourceMuted; };

function position(e) {
    const r = video.getBoundingClientRect(), w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    const scale = Math.min(r.width / w, r.height / h);
    const x = (e.clientX - r.left - (r.width - w * scale) / 2) / (w * scale);
    const y = (e.clientY - r.top - (r.height - h * scale) / 2) / (h * scale);
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? {x, y} : null;
}
function input(event, channel) {
    if (!link?.controlAllowed || hostMode) return;
    link.files?.prioritizeInput();
    link.send({t: "input", n: ++link.sequence, event}, channel);
}
let pointer, pressedButton, point = {x: .5, y: .5}, pendingMove;
video.onpointerdown = e => {
    const p = position(e);
    if (!p || !link?.controlAllowed || hostMode || !e.isPrimary || ![0, 2].includes(e.button)) return;
    e.preventDefault(); video.focus(); video.setPointerCapture(e.pointerId); point = p; pointer = e.pointerId; pressedButton = e.button;
    input({kind: "down", ...p, button: e.button});
};
video.onpointermove = e => {
    const p = position(e);
    if (!p || !e.isPrimary || !link?.controlAllowed || hostMode) return;
    point = p;
    if (pendingMove) return;
    pendingMove = requestAnimationFrame(() => { pendingMove = 0; input({kind: "move", ...point}, "pointer"); });
};
function releasePointer(e) {
    if (pointer !== e.pointerId) return;
    point = position(e) || point; input({kind: "up", ...point, button: pressedButton}); pointer = null;
}
video.onpointerup = releasePointer; video.onpointercancel = releasePointer; video.onlostpointercapture = releasePointer;
video.oncontextmenu = e => { if (link?.controlAllowed) e.preventDefault(); };
video.addEventListener("wheel", e => {
    const p = position(e);
    if (!p || !link?.controlAllowed || hostMode) return;
    e.preventDefault(); input({kind: "wheel", ...p, delta: e.deltaY < 0 ? 120 : -120});
}, {passive: false});
video.onkeydown = e => {
    if (!link?.controlAllowed || hostMode || e.metaKey || e.key === "Tab" && !e.ctrlKey) return;
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey) { e.preventDefault(); input({kind: "text", text: e.key}); }
    else if (/^(Enter|Backspace|Delete|Escape|Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down)|Tab|[a-zA-Z0-9])$/.test(e.key)) {
        e.preventDefault(); input({kind: "key", key: e.key, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey});
    }
};
$("send-text").onclick = () => { if ($("typing").value) input({kind: "text", text: $("typing").value}); $("typing").value = ""; };
$("enter").onclick = () => input({kind: "key", key: "Enter"});
$("right-click").onclick = () => { input({kind: "down", ...point, button: 2}); input({kind: "up", ...point, button: 2}); };
window.addEventListener("pagehide", () => { if (active) endRun(active, "Session ended", "Session ended."); });
if (localToken) {
    for (const a of document.querySelectorAll("a[href^='./index.html']")) a.href = publicSite + "/" + (a.hash || "");
    let checking = false;
    const checkNative = async () => {
        if (checking) return;
        checking = true;
        try {
            nativeReady = (await bridge("state")).allowed === true;
            const hint = $("native-note");
            hint.hidden = !capture || nativeReady && isMonitor();
            if (!hint.hidden) hint.textContent = isMonitor() ? "Also allow pointer and keyboard in the Windows host window." : "For Windows input, share the entire primary monitor.";
        }
        catch { nativeReady = false; if (active) endRun(active, "Sharing stopped", "The Windows host closed. Sharing stopped."); }
        finally { checking = false; }
    };
    void checkNative(); setInterval(checkNative, 1600);
}

const params = new URLSearchParams(location.search);
$("present-mode").hidden = !!localToken;
if (!localToken && params.has("present")) mode(true, false, true);
else mode(!!localToken || params.has("host") || params.has("files"), params.has("files"));
if (!("webkitdirectory" in $("folder"))) $("folder-label").hidden = true;
if (!window.isSecureContext || !window.RTCPeerConnection || !crypto.subtle) {
    $("file-mode").disabled = $("start").disabled = $("connect").disabled = $("host-mode").disabled = $("view-mode").disabled = true;
    sessionState("Browser unsupported", "Open ANiSHARE over HTTPS in a browser with WebRTC and Web Crypto.");
}
void cleanReceipts().catch(() => {});
if (location.protocol === "https:" && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("./worker.js").catch(() => {});
}

const stage = $("stage");
const fullscreenButton = $("fullscreen-toggle");
const canExpandStage = document.fullscreenEnabled && typeof stage.requestFullscreen === "function";

function floating() {
    return document.pictureInPictureElement === video || video.webkitPresentationMode === "picture-in-picture";
}
async function exitFloating() {
    try {
        if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
        else if (video.webkitPresentationMode === "picture-in-picture") video.webkitSetPresentationMode("inline");
    } catch { /* The browser may have already dismissed the player. */ }
}
function syncFloating() {
    const supported = (document.pictureInPictureEnabled && video.requestPictureInPicture) ||
        (video.webkitSetPresentationMode && video.webkitSupportsPresentationMode?.("picture-in-picture"));
    $("pip").hidden = hostMode || !link || link.sourceMuted || !supported || video.readyState < 2;
    $("pip").textContent = floating() ? "Return to tab" : "Picture in Picture";
}
$("pip").onclick = async () => {
    try {
        if (floating()) await exitFloating();
        else if (document.pictureInPictureEnabled && video.requestPictureInPicture) await video.requestPictureInPicture();
        else video.webkitSetPresentationMode("picture-in-picture");
    } catch { status("This browser could not open Picture in Picture. Keep the viewer tab visible."); }
    syncFloating();
};
for (const event of ["enterpictureinpicture","leavepictureinpicture","webkitpresentationmodechanged"])
    video.addEventListener(event, syncFloating);

function syncFullscreen() {
    syncFloating();
    const playing = video.readyState >= 2 && !!video.srcObject;
    if (!playing) {
        stage.classList.remove("expanded");
        if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {});
    }
    fullscreenButton.hidden = !playing;
    const expanded = stage.classList.contains("expanded") || document.fullscreenElement === stage;
    fullscreenButton.textContent = expanded ? "Exit full screen" : "Full screen";
    fullscreenButton.setAttribute("aria-pressed", String(expanded));
}

fullscreenButton.addEventListener("click", async () => {
    try {
        if (stage.classList.contains("expanded")) stage.classList.remove("expanded");
        else if (document.fullscreenElement === stage) await document.exitFullscreen();
        else if (canExpandStage) await stage.requestFullscreen();
        else if (video.webkitSupportsFullscreen && typeof video.webkitEnterFullscreen === "function") video.webkitEnterFullscreen();
        else stage.classList.add("expanded");
    } catch {
        stage.classList.add("expanded");
    }
    syncFullscreen();
});
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && stage.classList.contains("expanded")) {
        stage.classList.remove("expanded");
        syncFullscreen();
        fullscreenButton.focus();
    }
});
for (const event of ["loadeddata", "emptied", "resize"]) video.addEventListener(event, syncFullscreen);
document.addEventListener("fullscreenchange", syncFullscreen);
syncFullscreen();

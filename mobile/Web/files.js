import {indexedReceipt, cleanIndexedFiles} from "./indexed-files.js";

const CHUNK = 16 * 1024;
const CREDIT = 1024 * 1024;
const safeName = value => String(value).split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*\u202a-\u202e\u2066-\u2069]/g, "_").slice(0, 180).trim() || "download";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const amount = bytes => bytes < 1048576 ? Math.ceil(bytes / 1024) + " KiB" : (bytes / 1048576).toFixed(1) + " MiB";
const validId = id => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);

async function workerWriter(name) {
    const worker = new Worker(new URL("./storage-worker.js", import.meta.url));
    let sequence = 0;
    const requests = new Map();
    const stop = () => {
        worker.terminate();
        for (const {reject} of requests.values()) reject(new Error("File writer closed."));
        requests.clear();
    };
    worker.onerror = stop;
    worker.onmessage = ({data}) => {
        const req = requests.get(data.id);
        if (!req) return;
        requests.delete(data.id);
        if (data.error) req.reject(new Error(data.error)); else req.resolve();
    };
    const call = (op, fields = {}) => new Promise((resolve, reject) => {
        const id = ++sequence;
        requests.set(id, {resolve, reject}); worker.postMessage({id, op, ...fields});
    });
    try { await call("open", {name}); } catch (error) { stop(); throw error; }
    return {write: bytes => call("write", {bytes}), close: () => call("close").finally(stop), abort: async () => stop()};
}

async function opfs() {
    if (!navigator.storage?.getDirectory) throw new Error("This browser needs a file save picker or private file storage for downloads.");
    return (await navigator.storage.getDirectory()).getDirectoryHandle("aayu-screen-receipts-v1", {create: true});
}

export async function cleanReceipts() {
    await cleanIndexedFiles().catch(() => {});
    const directory = await opfs();
    for await (const [name, handle] of directory) {
        if (handle.kind === "file" && /^\d+-[0-9a-f-]{36}$/.test(name) && Date.now() - Number(name.split("-")[0]) > 86400000) {
            await directory.removeEntry(name).catch(() => {});
        }
    }
}

export class FileExchange {
    constructor(channel, localFiles, ui) {
        this.channel = channel;
        this.local = localFiles;
        this.ui = ui;
        this.remote = new Map();
        this.receipts = [];
        this.page = 0;
        this.queue = Promise.resolve();
        this.queuedBytes = 0;
        this.queuedMessages = 0;
        this.closed = false;
        channel.binaryType = "arraybuffer";
        channel.onmessage = event => {
            const data = event.data;
            const bytes = typeof data === "string" ? data.length * 2 : data.byteLength;
            if (!Number.isFinite(bytes) || bytes > 84000 || this.queuedBytes + bytes > CREDIT * 2 || this.queuedMessages >= 512) {
                this.close(); channel.close(); return;
            }
            this.queuedBytes += bytes; this.queuedMessages++;
            this.queue = this.queue.then(() => this.message(data)).catch(error => {
                if (this.closed) return;
                this.ui.note(error.message || "File transfer failed.");
                this.close();
                channel.close();
            }).finally(() => { this.queuedBytes -= bytes; this.queuedMessages--; });
        };
        channel.onopen = () => this.send({t: "list", page: 0});
        if (channel.readyState === "open") channel.onopen();
    }
    send(object) { if (this.channel.readyState === "open") this.channel.send(JSON.stringify(object)); }
    refresh() { this.send({t: "refresh"}); }
    prioritizeInput() { this.interactiveUntil = performance.now() + 350; }
    offerUpload(file) {
        if (this.deposit || this.outgoing || this.closed) return this.ui.note("Finish the current upload first.");
        const id = crypto.randomUUID();
        this.deposit = {id, file};
        this.send({t: "deposit", id, name: safeName(file.name), size: file.size});
        this.ui.note("Sending " + file.name + " to the laptop inbox…");
    }
    async receive(id, directory, offered) {
        if (this.incoming || this.closed) return;
        if (this.cancelling) {
            if (offered) this.send({t:"rejected", id});
            return this.ui.note("Waiting for the other device to finish cancelling the previous transfer.");
        }
        const meta = offered || this.remote.get(id);
        if (!meta) return;
        const incoming = {id, meta, written: 0, pending: 0, buffer: new Uint8Array(128 * 1024), last: Date.now()};
        this.incoming = incoming;
        try {
            let handle;
            if (directory) {
                // Prefix each incoming name so uploads never choose an existing destination.
                const name = crypto.randomUUID() + "-" + safeName(meta.name);
                handle = await directory.getFileHandle(name, {create: true});
                incoming.partial = {directory, name};
            } else if (typeof window.showSaveFilePicker === "function") {
                handle = await window.showSaveFilePicker({suggestedName: safeName(meta.name)});
            } else {
                incoming.temp = Date.now() + "-" + crypto.randomUUID();
                try {
                    incoming.directory = await opfs();
                    handle = await incoming.directory.getFileHandle(incoming.temp, {create: true});
                } catch {
                    incoming.directory = null;
                    handle = indexedReceipt(incoming.temp);
                    incoming.removeIndexed = handle.remove;
                }
            }
            let writer;
            if (typeof handle.createWritable === "function") writer = await handle.createWritable();
            else if (incoming.temp && typeof Worker === "function") writer = await workerWriter(incoming.temp);
            else throw new Error("File saving needs a newer browser on this device.");
            if (this.closed || this.incoming !== incoming) { await writer.abort(); await this.discard(incoming); return; }
            incoming.writer = writer;
            incoming.handle = handle;
            this.send({t: "get", id});
            this.ui.note("Receiving " + meta.name + "…");
            incoming.last = Date.now();
            incoming.timer = setInterval(() => {
                if (this.incoming !== incoming || incoming.finishing) return;
                const idle = Date.now() - incoming.last;
                if (idle > 60000) this.ui.note("Transfer paused. Return to ANiSHARE on both devices.");
                if (idle > 120000) {
                    // The channel is ordered. Drain the old bytes up to the acknowledgement
                    // before accepting a new download, without closing the screen session.
                    clearInterval(incoming.timer);
                    this.cancelling = id;
                    this.incoming = null;
                    void this.discard(incoming);
                    this.send({t:"cancel-file", id});
                    this.ui.note("File timed out. Waiting for the other device.");
                }
            }, 5000);
        } catch (error) {
            await this.discard(incoming);
            if (this.incoming === incoming) this.incoming = null;
            if (offered) this.send({t: "rejected", id});
            if (error.name !== "AbortError") this.ui.note(error.message);
        }
    }
    async discard(item) {
        clearInterval(item.timer);
        if (item.writer) await item.writer.abort().catch(() => {});
        if (item.temp && item.directory) await item.directory.removeEntry(item.temp).catch(() => {});
        if (item.removeIndexed) await item.removeIndexed().catch(() => {});
        if (item.partial) await item.partial.directory.removeEntry(item.partial.name).catch(() => {});
    }
    async produce(item) {
        let out = this.outgoing = {id: item.id, sent: 0, ack: 0, last: Date.now()};
        const file = item.file;
        this.send({t: "begin", id: item.id, size: file.size});
        try {
            while (out.sent < file.size && this.outgoing === out && !this.closed) {
                if (this.channel.readyState !== "open") return;
                const interactive = performance.now() < this.interactiveUntil;
                const credit = interactive ? 128 * 1024 : CREDIT;
                const batch = interactive ? 32 * 1024 : 128 * 1024;
                if (out.sent - out.ack >= credit || this.channel.bufferedAmount > (interactive ? CHUNK : 64 * 1024)) {
                    if (Date.now() - out.last > 60000) throw new Error("File transfer timed out.");
                    await sleep(8);
                    continue;
                }
                const buffer = await file.slice(out.sent, Math.min(file.size, out.sent + batch)).arrayBuffer();
                if (this.outgoing !== out || this.closed) return;
                if (!buffer.byteLength) throw new Error("The selected file changed.");
                for (let offset = 0; offset < buffer.byteLength; offset += CHUNK) {
                    const chunk = new Uint8Array(buffer, offset, Math.min(CHUNK, buffer.byteLength - offset));
                    this.channel.send(chunk);
                    out.sent += chunk.byteLength;
                }
            }
            if (this.outgoing === out && !this.closed) this.send({t: "end", id: item.id});
        } catch {
            if (!this.closed && this.outgoing === out) this.send({t: "unavailable", id: item.id});
        } finally { if (this.outgoing === out) this.outgoing = null; }
    }
    async message(data) {
        if (this.closed) return;
        const input = this.incoming;
        if (data instanceof ArrayBuffer) {
            if (this.cancelling) return;
            if (!input?.begun || data.byteLength > CHUNK || input.written + data.byteLength > input.meta.size) throw new Error("Unexpected file data.");
            if (input.pending + data.byteLength > input.buffer.byteLength) {
                await input.writer.write(input.buffer.subarray(0, input.pending));
                input.pending = 0;
            }
            input.buffer.set(new Uint8Array(data), input.pending);
            input.pending += data.byteLength;
            input.written += data.byteLength;
            input.last = Date.now();
            if (input.pending === input.buffer.byteLength) {
                await input.writer.write(input.buffer);
                if (this.closed) return;
                input.pending = 0;
                this.send({t: "ack", id: input.id, n: input.written});
                if (!input.lastProgress || input.last - input.lastProgress >= 150) {
                    input.lastProgress = input.last;
                    this.ui.note("Receiving " + input.meta.name + " · " + amount(input.written) + " / " + amount(input.meta.size));
                }
            }
            return;
        }
        if (typeof data !== "string" || data.length > 42000) throw new Error("Invalid file message.");
        const m = JSON.parse(data);
        if (this.cancelling && ["begin", "end", "unavailable"].includes(m.t)) return;
        switch (m.t) {
            case "cancel-file":
                if (!validId(m.id)) return;
                if (this.outgoing?.id === m.id) this.outgoing = null;
                if (this.deposit?.id === m.id) this.deposit = null;
                this.send({t:"file-cancelled", id:m.id});
                break;
            case "file-cancelled":
                if (this.cancelling && this.cancelling === m.id) {
                    this.cancelling = null;
                    this.ui.note("Transfer timed out. Select Save to retry.");
                }
                break;
            case "refresh": this.send({t: "list", page: 0}); break;
            case "list": {
                if (!Number.isSafeInteger(m.page) || m.page < 0 || m.page > Math.ceil(this.local.size / 32)) return;
                const entries = Array.from(this.local.values()).slice(m.page * 32, (m.page + 1) * 32);
                this.send({t: "page", page: m.page, more: (m.page + 1) * 32 < this.local.size, files: entries.map(({id, file}) =>
                    ({id, name: safeName(file.name), size: file.size}))});
                break;
            }
            case "page":
                if (m.page !== 0 && m.page !== this.page + 1) return;
                if (!Array.isArray(m.files) || m.files.length > 32) return;
                if (m.page === 0) this.remote.clear();
                this.page = m.page;
                for (const f of m.files) if (validId(f.id) && typeof f.name === "string" && Number.isSafeInteger(f.size) && f.size >= 0) {
                    this.remote.set(f.id, {name: safeName(f.name), size: f.size});
                }
                this.ui.list(this.remote, m.more === true);
                break;
            case "get": {
                const item = this.deposit?.id === m.id ? this.deposit : this.local.get(m.id);
                if (this.outgoing || !item) this.send({t: "unavailable", id: m.id});
                else void this.produce(item);
                break;
            }
            case "deposit": {
                const dir = this.ui.inbox();
                if (!validId(m.id) || typeof m.name !== "string" || !Number.isSafeInteger(m.size) || m.size < 0) return;
                if (!dir || this.incoming) this.send({t: "rejected", id: m.id});
                else void this.receive(m.id, dir, {name: safeName(m.name), size: m.size});
                break;
            }
            case "saved":
            case "rejected":
                if (this.deposit?.id === m.id) {
                    this.ui.note(m.t === "saved" ? "Saved to the laptop inbox." : "The laptop inbox is unavailable or busy.");
                    this.deposit = null;
                }
                break;
            case "begin":
                if (!input?.writer || m.id !== input.id || m.size !== input.meta.size || input.begun) throw new Error("File metadata changed.");
                input.begun = true;
                input.last = Date.now();
                break;
            case "ack": {
                const out = this.outgoing;
                if (out?.id === m.id && Number.isSafeInteger(m.n) && m.n >= out.ack && m.n <= out.sent) {
                    out.ack = m.n; out.last = Date.now();
                }
                break;
            }
            case "end":
                if (!input?.begun || m.id !== input.id || input.written !== input.meta.size) throw new Error("Incomplete file.");
                input.finishing = true;
                if (input.pending) await input.writer.write(input.buffer.subarray(0, input.pending));
                await input.writer.close();
                input.writer = null;
                if (input.partial) {
                    input.partial = null;
                    this.send({t: "saved", id: input.id});
                }
                clearInterval(input.timer);
                if (this.closed) { await this.discard(input); return; }
                this.incoming = null;
                if (input.temp) {
                    const file = await input.handle.getFile();
                    const url = URL.createObjectURL(file.slice(0, file.size, "application/octet-stream"));
                    this.receipts.push({url, input});
                    this.ui.save(url, input.meta.name);
                }
                this.ui.note("Received " + input.meta.name + " · " + amount(input.written));
                break;
            case "unavailable":
                if (input && input.id === m.id) {
                    await this.discard(input); this.incoming = null;
                    this.ui.note("The file is no longer shared or another transfer is active.");
                }
                break;
        }
    }
    close() {
        if (this.closed) return;
        this.closed = true;
        this.outgoing = null;
        this.deposit = null;
        if (this.incoming) void this.discard(this.incoming);
        this.incoming = null;
        for (const {url, input} of this.receipts) { URL.revokeObjectURL(url); void this.discard(input); }
        this.remote.clear();
    }
}

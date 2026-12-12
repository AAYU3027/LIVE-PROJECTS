// A dedicated worker is required by browsers that expose OPFS synchronous writers.
let handle, offset = 0;
self.onmessage = async ({data}) => {
    try {
        if (data.op === "open") {
            if (!/^\d+-[0-9a-f-]{36}$/.test(data.name) || handle) throw new Error("Invalid temporary file.");
            const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("aayu-screen-receipts-v1");
            const file = await dir.getFileHandle(data.name);
            handle = await file.createSyncAccessHandle();
        } else if (data.op === "write") {
            if (!(data.bytes instanceof Uint8Array) || data.bytes.byteLength > 128 * 1024) throw new Error("Invalid file chunk.");
            const n = handle.write(data.bytes, {at: offset});
            if (n !== data.bytes.byteLength) throw new Error("Insufficient disk space.");
            offset += n;
        } else if (data.op === "close" || data.op === "abort") {
            if (data.op === "close") handle.flush();
            handle.close(); handle = null;
        } else throw new Error("Invalid storage operation.");
        self.postMessage({id: data.id});
    } catch (error) { self.postMessage({id: data.id, error: error.message || "Could not write to browser storage."}); }
};

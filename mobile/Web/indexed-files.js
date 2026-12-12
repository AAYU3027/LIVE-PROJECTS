// Older WebKit exposes IndexedDB without OPFS. Keep immutable blobs in disk-backed
// chunks and construct the final download from Blob parts, never one giant byte array.
let database;
function open() {
    if (!database) database = new Promise((resolve, reject) => {
        const req = indexedDB.open("aayu-screen-temporary-files", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("parts");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    }).catch(error => { database = null; throw error; });
    return database;
}
async function change(action) {
    const db = await open();
    return new Promise((resolve, reject) => {
        const tx = db.transaction("parts", "readwrite");
        action(tx.objectStore("parts"));
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || new Error("Browser storage write failed."));
    });
}
export async function cleanIndexedFiles() {
    const last = (Date.now() - 86400000) + "~";
    await change(parts => parts.delete(IDBKeyRange.upperBound([last, 0])));
}
export function indexedReceipt(id) {
    const range = IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
    const remove = () => change(parts => parts.delete(range));
    let offset = 0, blobsSupported = true;
    return {
        remove,
        async createWritable() {
            return {
                async write(bytes) {
                    const key = [id, offset];
                    if (blobsSupported) {
                        try { await change(parts => parts.put(new Blob([bytes]), key)); offset++; return; }
                        catch (error) {
                            if (!/blob|clone/i.test(error.name + " " + error.message)) throw error;
                            blobsSupported = false;
                        }
                    }
                    await change(parts => parts.put(bytes.slice().buffer, key));
                    offset++;
                },
                close: async () => {},
                abort: remove
            };
        },
        async getFile() {
            const db = await open();
            return new Promise((resolve, reject) => {
                const blobs = [];
                const tx = db.transaction("parts");
                const req = tx.objectStore("parts").openCursor(range);
                req.onsuccess = () => {
                    const cursor = req.result;
                    if (!cursor) return;
                    const part = cursor.value;
                    blobs.push(part instanceof Blob ? part : new Blob([part]));
                    cursor.continue();
                };
                tx.oncomplete = () => resolve(new Blob(blobs, {type: "application/octet-stream"}));
                tx.onabort = () => reject(tx.error || new Error("Could not read the received file."));
            });
        }
    };
}

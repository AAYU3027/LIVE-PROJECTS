// RFC 8489 Binding, IPv4. Run on a directly reachable server with UDP 3478 open.
import dgram from "node:dgram";
import {pathToFileURL} from "node:url";
const magic = 0x2112a442;
export function binding(request, address, port) {
    if (request.length < 20 || request.length > 2048 || request.readUInt16BE(0) !== 1 ||
        request.readUInt32BE(4) !== magic || request.readUInt16BE(2) !== request.length - 20) return;
    const ip = address.split(".").map(Number);
    if (ip.length !== 4 || ip.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return;
    const response = Buffer.alloc(32);
    response.writeUInt16BE(0x0101); response.writeUInt16BE(12, 2);
    request.copy(response, 4, 4, 20);
    response.writeUInt16BE(0x0020, 20); response.writeUInt16BE(8, 22);
    response[25] = 1; response.writeUInt16BE(port ^ (magic >>> 16), 26);
    ip.forEach((byte, i) => { response[28 + i] = byte ^ response[4 + i]; });
    return response;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const udp = dgram.createSocket("udp4"), hits = new Map();
    setInterval(() => hits.clear(), 10000).unref();
    udp.on("message", (msg, from) => {
        const response = binding(msg, from.address, from.port);
        if (!response) return;
        const count = hits.get(from.address) || 0;
        if (count >= 40 || (!count && hits.size >= 4096)) return;
        hits.set(from.address, count + 1);
        udp.send(response, from.port, from.address);
    });
    udp.bind(3478, () => console.log("AAYU SCREEN address discovery is listening on UDP 3478."));
}

import {getCache} from "@vercel/functions";
import {createHash} from "node:crypto";

const cache = () => getCache({namespace: "aayu-screen-signal-v1"});
const digest = value => createHash("sha256").update(value).digest("hex");
const publicOrigin = "https://aayu-screen.vercel.app";
const limits = new Map();

export function makeHandler(getStore = cache, allowedOrigin = publicOrigin) {
    return async function signal(req, res) {
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Vary", "Origin");
        const origin = req.headers.origin;
        const deploymentOrigin = process.env.VERCEL_URL ? "https://" + process.env.VERCEL_URL : undefined;
        if (origin && origin !== allowedOrigin && origin !== deploymentOrigin && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin)) return res.status(403).end();
        if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
        if (req.method === "OPTIONS") {
            res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
            res.setHeader("Access-Control-Max-Age", "600");
            return res.status(204).end();
        }
        if (req.method !== "GET" && req.method !== "POST") return res.status(405).end();
        const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || "");
        if (!token) return res.status(401).end();
        const key = digest(token[1]);
        try {
            const store = getStore();
            if (req.method === "GET") {
                const entry = await store.get(key);
                if (!entry || entry.until <= Date.now()) return res.status(204).end();
                return res.status(200).json({box: entry.box});
            }
            const box = req.body?.box;
            if (!/^application\/json\b/i.test(req.headers["content-type"] || "") || typeof box !== "string" ||
                box.length > 64000 || !/^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/.test(box)) return res.status(400).end();
            // Bound anonymous write bursts and the amount of per-instance tracking.
            const ip = String(req.headers["x-vercel-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0];
            const now = Date.now();
            const bucket = limits.get(ip);
            if (bucket && bucket.until > now && bucket.count >= 90) {
                res.setHeader("Retry-After", "60");
                return res.status(429).end();
            }
            if (limits.size >= 4096) {
                for (const [addr, value] of limits) if (value.until <= now) limits.delete(addr);
                if (limits.size >= 4096 && !bucket) return res.status(429).end();
            }
            limits.set(ip, bucket && bucket.until > now ? {count: bucket.count + 1, until: bucket.until} : {count: 1, until: now + 60000});
            await store.set(key, {box, until: now + 120000}, {ttl: 120, name: "encrypted-pairing-message"});
            return res.status(204).end();
        } catch { return res.status(503).end(); }
    };
}
export default makeHandler();

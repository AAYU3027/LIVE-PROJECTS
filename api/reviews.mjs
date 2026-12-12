import { createHmac } from "node:crypto";
import { get, list, put } from "@vercel/blob";

const prefix = process.env.VERCEL_ENV === "production" ? "reviews/main/" : "reviews/preview/";
const access = { access: "private" };
export default async function reviews(req, res) {
    res.setHeader("Cache-Control", "no-store");
    try {
        if (req.method === "GET") {
            const page = await list({prefix, limit: 8});
            const items = await Promise.all(page.blobs.map(async entry => {
                const data = await get(entry.pathname, access);
                return data ? await new Response(data.stream).json() : null;
            }));
            return res.json({reviews: items.filter(Boolean).sort((a,b) => b.created - a.created)});
        }
        if (req.method !== "POST") return res.status(405).end();
        if (req.headers.origin !== "https://" + req.headers.host) return res.status(403).end();
        if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return res.status(415).end();
        const {name = "", rating, comment = "", id} = req.body || {};
        if (typeof name !== "string" || name.length > 50 || /[\u0000-\u001f\u007f]/u.test(name))
            return res.status(400).json({error:"Use a display name of up to 50 characters."});
        if (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof comment !== "string" || comment.length > 400 || !/^[a-f0-9-]{36}$/.test(id || ""))
            return res.status(400).json({error:"Choose a rating and keep your comment within 400 characters."});
        const now = Date.now();
        const hour = String(99999999 - Math.floor(now / 3600000)).padStart(8, "0");
        const ip = req.headers["x-vercel-forwarded-for"] || req.headers["x-forwarded-for"] || "local";
        const bucket = createHmac("sha256", process.env.BLOB_READ_WRITE_TOKEN).update(hour + ":" + ip).digest("hex").slice(0,24);
        const group = prefix + hour + "/" + bucket + "/";
        const pathname = group + id + ".json";
        const recent = await list({prefix:group, limit:12});
        if (recent.blobs.some(blob => blob.pathname === pathname)) return res.json({saved:true});
        if (recent.blobs.length >= 12) return res.status(429).json({error:"Too many reviews from this network. Please try again later."});
        const review = {name:name.trim(), rating, comment:comment.trim(), created:now};
        await put(pathname, JSON.stringify(review), {...access,addRandomSuffix:false,contentType:"application/json"});
        return res.status(201).json({saved:true});
    } catch {
        return res.status(503).json({error:"Reviews are temporarily unavailable. Please try again."});
    }
}

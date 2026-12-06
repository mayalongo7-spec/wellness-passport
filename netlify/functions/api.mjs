import { getStore } from "@netlify/blobs";

// Storage layout
//   events store:  "<eventId>" -> event JSON (includes secret booth tokens)
//   scans store:   "<eventId>/<boothId>/<deviceId>/<timestamp>" -> "" (one key per scan)
const events = () => getStore({ name: "events", consistency: "strong" });
const scans = () => getStore({ name: "scans", consistency: "strong" });

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const rid = (n = 10) => {
  const a = "abcdefghjkmnpqrstuvwxyz23456789";
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => a[x % a.length]).join("");
};

const clean = (s, max = 80) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const safeId = (s) => /^[a-z0-9]{4,40}$/i.test(String(s || ""));

function adminKey() {
  try { return Netlify.env.get("ADMIN_KEY"); } catch { return process.env.ADMIN_KEY; }
}
function isAdmin(req) {
  const k = adminKey();
  return !!k && req.headers.get("x-admin-key") === k;
}

const makeBooths = (names) =>
  names.map((n) => clean(n)).filter(Boolean).map((name) => ({ id: rid(6), token: rid(14), name }));

const publicEvent = (e) => ({
  id: e.id, name: e.name, date: e.date, required: e.required, reward: e.reward,
  booths: e.booths.map(({ id, name }) => ({ id, name })),
});

async function listAll(store, prefix) {
  const { blobs } = await store.list({ prefix });
  return blobs.map((b) => b.key);
}

async function stats(e) {
  const keys = await listAll(scans(), `${e.id}/`);
  const booth = Object.fromEntries(e.booths.map((b) => [b.id, { scans: 0, devices: new Set(), last: 0 }]));
  const perDevice = new Map();
  for (const k of keys) {
    const [, b, d, ts] = k.split("/");
    if (!booth[b]) continue;
    booth[b].scans++;
    booth[b].devices.add(d);
    booth[b].last = Math.max(booth[b].last, Number(ts) || 0);
    if (!perDevice.has(d)) perDevice.set(d, new Set());
    perDevice.get(d).add(b);
  }
  let completed = 0;
  for (const s of perDevice.values()) if (s.size >= e.required) completed++;
  return {
    passports: perDevice.size,
    completed,
    totalScans: keys.length,
    booths: e.booths.map((b) => ({
      id: b.id, name: b.name,
      scans: booth[b.id].scans, unique: booth[b.id].devices.size, last: booth[b.id].last || null,
    })),
  };
}

export default async (req) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const method = req.method;
  const body = method === "POST" ? await req.json().catch(() => ({})) : {};

  try {
    // ---------- Public ----------
    if (parts[0] === "public" && parts[1] && method === "GET") {
      if (!safeId(parts[1])) return json({ error: "Not found" }, 404);
      const e = await events().get(parts[1], { type: "json" });
      return e ? json(publicEvent(e)) : json({ error: "Event not found" }, 404);
    }

    if (parts[0] === "scan" && method === "POST") {
      const { e: eid, b: token, d } = body;
      if (!safeId(eid) || !safeId(d) || !safeId(token)) return json({ error: "Bad request" }, 400);
      const e = await events().get(eid, { type: "json" });
      if (!e) return json({ error: "Event not found" }, 404);
      const booth = e.booths.find((x) => x.token === token);
      if (!booth) return json({ error: "That QR code isn't for this event" }, 404);
      await scans().set(`${eid}/${booth.id}/${d}/${Date.now()}`, "");
      return json({ booth: { id: booth.id, name: booth.name } });
    }

    // ---------- Admin ----------
    if (parts[0] === "login" && method === "POST") {
      if (!adminKey()) return json({ error: "ADMIN_KEY is not set on the Netlify site" }, 500);
      return isAdmin(req) ? json({ ok: true }) : json({ error: "Wrong key" }, 401);
    }
    if (!isAdmin(req)) return json({ error: "Unauthorized" }, 401);

    if (parts[0] === "events" && !parts[1]) {
      if (method === "GET") {
        const keys = await listAll(events(), "");
        const list = (await Promise.all(keys.map((k) => events().get(k, { type: "json" })))).filter(Boolean);
        list.sort((a, b) => b.created - a.created);
        return json(list.map((e) => ({ id: e.id, name: e.name, date: e.date, booths: e.booths.length })));
      }
      if (method === "POST") {
        const name = clean(body.name);
        const booths = makeBooths(Array.isArray(body.booths) ? body.booths : []);
        if (!name) return json({ error: "Event name is required" }, 400);
        if (!booths.length) return json({ error: "Add at least one club or org" }, 400);
        const required = Math.max(1, Math.min(booths.length, parseInt(body.required) || 3));
        const e = {
          id: rid(8), name, date: clean(body.date, 20), required,
          reward: clean(body.reward, 120) || "pizza & refreshments",
          booths, created: Date.now(),
        };
        await events().setJSON(e.id, e);
        return json(e);
      }
    }

    if (parts[0] === "events" && parts[1]) {
      if (!safeId(parts[1])) return json({ error: "Not found" }, 404);
      const e = await events().get(parts[1], { type: "json" });
      if (!e) return json({ error: "Event not found" }, 404);

      if (!parts[2] && method === "GET") return json(e);
      if (parts[2] === "stats" && method === "GET") return json(await stats(e));

      if (parts[2] === "booths" && method === "POST") {
        e.booths.push(...makeBooths(Array.isArray(body.names) ? body.names : []));
        await events().setJSON(e.id, e);
        return json(e);
      }
      if (!parts[2] && method === "POST") { // update settings
        if (body.name) e.name = clean(body.name);
        if (body.date !== undefined) e.date = clean(body.date, 20);
        if (body.reward) e.reward = clean(body.reward, 120);
        if (body.required) e.required = Math.max(1, Math.min(e.booths.length, parseInt(body.required) || e.required));
        await events().setJSON(e.id, e);
        return json(e);
      }
      if (parts[2] === "booths" && parts[3] && method === "DELETE") {
        e.booths = e.booths.filter((b) => b.id !== parts[3]);
        e.required = Math.min(e.required, Math.max(1, e.booths.length));
        await events().setJSON(e.id, e);
        return json(e);
      }
      if (!parts[2] && method === "DELETE") {
        const keys = await listAll(scans(), `${e.id}/`);
        await Promise.all(keys.map((k) => scans().delete(k)));
        await events().delete(e.id);
        return json({ ok: true });
      }
    }

    return json({ error: "Not found" }, 404);
  } catch (err) {
    console.error(err);
    return json({ error: "Server error" }, 500);
  }
};

export const config = { path: "/api/*" };

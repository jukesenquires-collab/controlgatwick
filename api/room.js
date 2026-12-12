
// Gatwick Control multiplayer room API for Vercel.
// Supports Vercel Upstash integration variable names.
const ROOM_TTL_SECONDS = 86400;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.end(JSON.stringify(body));
}

async function redis(command, ...args) {
  const base =
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL;

  const token =
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!base || !token) {
    const err = new Error("SERVER_SETUP_REQUIRED");
    err.statusCode = 503;
    throw err;
  }

  const encoded = [command, ...args]
    .map(v => encodeURIComponent(String(v)))
    .join("/");

  const response = await fetch(`${base.replace(/\/$/, "")}/${encoded}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store"
  });

  if (!response.ok) throw new Error(`REDIS_HTTP_${response.status}`);

  const payload = await response.json();
  if (payload.error) throw new Error(payload.error);
  return payload.result;
}

const keyFor = code => `gatwick-control:room:${code}`;

async function loadRoom(code) {
  const raw = await redis("GET", keyFor(code));
  if (!raw) return null;

  try {
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

async function saveRoom(room) {
  await redis("SET", keyFor(room.code), JSON.stringify(room), "EX", ROOM_TTL_SECONDS);
}

function makeCode() {
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

function cleanPlayers(room, now) {
  for (const [id, player] of Object.entries(room.players || {})) {
    if (id !== room.host && now - (player.seen || 0) > 45000) {
      delete room.players[id];
    }
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "METHOD_NOT_ALLOWED" });
  }

  try {
    const body = typeof req.body === "string"
      ? JSON.parse(req.body || "{}")
      : (req.body || {});

    const { act, id, name } = body;

    if (!id || !name || typeof name !== "string") {
      return json(res, 400, { error: "BAD_REQUEST" });
    }

    if (act === "create") {
      let code;
      let room;

      for (let attempt = 0; attempt < 8; attempt++) {
        code = makeCode();
        room = await loadRoom(code);
        if (!room) break;
      }

      if (room) return json(res, 503, { error: "TRY_AGAIN" });

      const now = Date.now();

      const created = {
        code,
        host: id,
        players: {
          [id]: { n: name, r: "ALL", seen: now }
        },
        chat: [],
        q: [],
        state: null,
        kicked: []
      };

      await saveRoom(created);
      return json(res, 200, { ...created, kicked: undefined });
    }

    if (act !== "join" && act !== "sync") {
      return json(res, 400, { error: "BAD_ACTION" });
    }

    const code = String(body.code || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");

    if (!/^[A-Z0-9]{5}$/.test(code)) {
      return json(res, 400, { error: "NOROOM" });
    }

    const room = await loadRoom(code);
    if (!room) return json(res, 200, { error: "NOROOM" });

    const now = Date.now();

    room.kicked = room.kicked || [];
    room.players = room.players || {};
    room.q = room.q || [];
    room.chat = room.chat || [];

    if (room.kicked.includes(id)) {
      return json(res, 200, { error: "KICKED" });
    }

    if (act === "join") {
      room.players[id] = room.players[id] ||
        { n: name, r: "SPEC", seen: now };

      room.players[id].n = name;
      room.players[id].seen = now;

      await saveRoom(room);

      const { kicked, ...visible } = room;
      return json(res, 200, visible);
    }

    if (!room.players[id]) {
      room.players[id] = { n: name, r: "SPEC", seen: now };
    }

    room.players[id].n = name;
    room.players[id].seen = now;

    if (id === room.host) {
      if (body.state) room.state = body.state;

      if (Array.isArray(body.sys)) {
        for (const item of body.sys) {
          room.chat.push({
            i: (room.chat.at(-1)?.i || 0) + 1,
            n: item.n || "SYSTEM",
            r: "AUTO",
            m: String(item.m || "")
          });
        }
      }

      if (body.assign && typeof body.assign === "object") {
        for (const [playerId, role] of Object.entries(body.assign)) {
          if (room.players[playerId] && typeof role === "string") {
            room.players[playerId].r = role;
          }
        }
      }

      if (body.kick) {
        const target = String(body.kick);

        if (target !== room.host && room.players[target]) {
          delete room.players[target];
          room.kicked.push(target);
        }
      }

      const pending = room.q;
      room.q = [];

      if (Array.isArray(body.chat)) {
        for (const message of body.chat) {
          room.chat.push({
            i: (room.chat.at(-1)?.i || 0) + 1,
            n: name,
            r: room.players[id].r,
            m: String(message).slice(0, 500)
          });
        }
      }

      cleanPlayers(room, now);
      await saveRoom(room);

      const { kicked, ...visible } = room;
      return json(res, 200, { ...visible, q: pending });
    }

    if (Array.isArray(body.cmds)) {
      room.q.push(...body.cmds.slice(0, 30));
    }

    if (Array.isArray(body.chat)) {
      for (const message of body.chat) {
        room.chat.push({
          i: (room.chat.at(-1)?.i || 0) + 1,
          n: name,
          r: room.players[id].r,
          m: String(message).slice(0, 500)
        });
      }
    }

    cleanPlayers(room, now);
    await saveRoom(room);

    const { kicked, ...visible } = room;
    return json(res, 200, visible);

  } catch (error) {
    if (error.statusCode === 503 &&
        error.message === "SERVER_SETUP_REQUIRED") {
      return json(res, 503, {
        error: "SERVER_SETUP_REQUIRED",
        message: "Add KV_REST_API_URL and KV_REST_API_TOKEN in Vercel Project Settings > Environment Variables."
      });
    }

    console.error("Gatwick Control room API:", error);

    return json(res, 500, {
      error: "SERVER_ERROR",
      message: "The room server encountered an error. Check the Vercel Function logs."
    });
  }
};

// UNY WhatsApp bridge: baileys session <-> UNY runner HTTP API (127.0.0.1:UNY_WA_PORT)
// python side: uny/runner.py start_wa_server (POST /wa, /wa_qr, /wa_pair)
import fs from "fs";
import os from "os";
import path from "path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadContentFromMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { execFile } from "child_process";
import { promisify } from "util";

const runCmd = promisify(execFile);

// Voice note WhatsApp ka apna format hai (ogg opus). EdgeTTS mp3 deta hai,
// ffmpeg se convert karo; ffmpeg na ho to raw mp3 audio ki tarah jayega.
async function toVoiceNote(p) {
  const out = p.replace(/\.[^.]+$/, "") + ".ogg";
  try {
    await runCmd("ffmpeg", ["-y", "-i", p, "-c:a", "libopus", "-b:a", "24k", "-ar", "16000", out], { timeout: 30000 });
    return { path: out, mime: "audio/ogg; codecs=opus", ptt: true };
  } catch {
    return { path: p, mime: "audio/mpeg", ptt: false };
  }
}

const API = process.env.UNY_API || "http://127.0.0.1:8765";
const PAIR_PHONE = (process.env.UNY_WA_PAIR_PHONE || "").replace(/[^0-9]/g, "");

// Pairing/QR sirf tab jab owner ne khud manga ho (UNY_WACONNECT ne flag likha).
// Bina mange QR/pair code ka spam band: bridge apne aap kuch nahi bhejta.
const PAIR_REQUEST_FILE = process.env.UNY_WA_PAIR_REQUEST_FILE
  || path.join(os.homedir(), ".uny", "state", "wa_pair_request");

const pairRequested = () => {
  try {
    const ts = parseInt(fs.readFileSync(PAIR_REQUEST_FILE, "utf8").trim(), 10);
    return Number.isFinite(ts) && Date.now() / 1000 - ts < 15 * 60;
  } catch {
    return false;
  }
};
const AUTH_DIR = process.env.UNY_WA_AUTH_DIR ||
  path.join(os.homedir(), ".uny", "wa_session");
const STATE_FILE = path.join(os.homedir(), ".uny", "wa_state.json");
const log = pino({ level: "silent" });

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
}

function writeState(patch) {
  const st = { ...readState(), ...patch, ts: new Date().toISOString() };
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(st));
  } catch (exc) {
    console.log(`state write fail: ${exc.message}`);
  }
}

async function postJson(endpoint, payload, timeoutMs = 240_000) {
  const res = await fetch(`${API}${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return await res.json();
}

function unwrap(message) {
  let msg = message;
  for (const key of [
    "ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2",
    "viewOnceMessageV2Extension", "documentWithCaptionMessage",
  ]) {
    if (msg?.[key]?.message) msg = msg[key].message;
  }
  return msg;
}

function extract(m) {
  const msg = unwrap(m.message);
  if (!msg) return { text: "", media: null, quotedText: "" };
  const ctx = msg.extendedTextMessage?.contextInfo;
  const q = ctx?.quotedMessage;
  const quotedText = q
    ? (unwrap(q).conversation || unwrap(q).extendedTextMessage?.text ||
       unwrap(q).imageMessage?.caption || unwrap(q).videoMessage?.caption || "")
    : "";
  const text = msg.conversation || msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption || msg.videoMessage?.caption ||
    msg.documentMessage?.caption || "";
  let media = null;
  if (msg.imageMessage) media = { type: "image", msg: msg.imageMessage };
  else if (msg.videoMessage) media = { type: "video", msg: msg.videoMessage };
  else if (msg.audioMessage) media = { type: "audio", msg: msg.audioMessage };
  else if (msg.documentMessage) media = { type: "document", msg: msg.documentMessage };
  return { text: text.trim(), media, quotedText: quotedText.trim() };
}

async function saveMedia(media, m) {
  const extByType = { image: "jpg", video: "mp4", audio: "ogg" };
  let ext = extByType[media.type] ||
    (media.msg.fileName ? String(media.msg.fileName).split(".").pop() : "bin") || "bin";
  const stream = await downloadContentFromMessage(media.msg, media.type);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const file = `/tmp/uny_wa_in_${Date.now()}.${ext}`;
  fs.writeFileSync(file, Buffer.concat(chunks));
  const name = media.msg.fileName || path.basename(file);
  const sender = m.key?.participant || m.key?.remoteJid || "unknown";
  if (media.type === "audio") {
    return `__VOICE__${file}`;
  }
  return `[${media.type} received, saved at ${file}, sent by ${sender}] ${name}`;
}

async function sendResponse(sock, jid, resp, quoted) {
  const opts = quoted ? { quoted } : {};
  const kind = resp.kind || "";
  try {
    if (kind === "photo" && resp.path) {
      await sock.sendMessage(jid, { image: { url: resp.path }, caption: resp.caption || "" }, opts);
    } else if (kind === "video" && resp.path) {
      await sock.sendMessage(jid, { video: { url: resp.path }, caption: resp.caption || "" }, opts);
    } else if (kind === "audio" && resp.path) {
      const v = await toVoiceNote(resp.path);
      await sock.sendMessage(jid, { audio: { url: v.path }, mimetype: v.mime, ptt: v.ptt }, opts);
    } else if (kind === "file" && resp.path) {
      await sock.sendMessage(jid, {
        document: { url: resp.path },
        fileName: resp.name || path.basename(resp.path),
        mimetype: "application/octet-stream",
      }, opts);
    } else if (resp.reply) {
      await sock.sendMessage(jid, { text: String(resp.reply) }, opts);
    }
  } catch (exc) {
    console.log(`send fail (${kind || "text"}): ${exc.message}`);
    if (resp.reply) {
      try {
        await sock.sendMessage(jid, { text: String(resp.reply) }, opts);
      } catch { /* already failed once */ }
    }
  }
}

async function start(retries = 0) {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: state,
    browser: Browsers.ubuntu("Chrome"),
    printQRInTerminal: false,
    logger: log,
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });

  const askPair = (phone, isAuto = false) => {
    if (!phone) return;
    setTimeout(async () => {
      try {
        const raw = await sock.requestPairingCode(phone);
        const code = raw?.match(/.{1,4}/g)?.join("-") || String(raw || "");
        writeState({ pairing_for: phone, last_pair_code: code, pair_phone: phone, pair_error: "" });
        await postJson("/wa_pair", { code });
        console.log(`pairing code for +${phone}: ${code}${isAuto ? " (auto re-pair)" : ""}`);
      } catch (exc) {
        console.log(`pair request fail: ${exc.message}`);
        writeState({ pairing_for: phone, last_pair_code: "", pair_error: exc.message });
      }
    }, 3000);
  };

  if (!state.creds.registered && PAIR_PHONE && pairRequested()) {
    writeState({ pair_phone: PAIR_PHONE });
    askPair(PAIR_PHONE);
    try { fs.rmSync(PAIR_REQUEST_FILE, { force: true }); } catch {}
  }

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (upd) => {
    const { connection, lastDisconnect, qr } = upd;
    if (qr && !state.creds.registered) {
      if (pairRequested()) {
        try {
          await postJson("/wa_qr", { qr });
          console.log("QR sent to python API");
          try { fs.rmSync(PAIR_REQUEST_FILE, { force: true }); } catch {}
        } catch (exc) {
          console.log(`qr push fail: ${exc.message}`);
        }
      } else {
        const now = Date.now();
        if (now - (globalThis.__lastPairNotice || 0) < 60 * 60 * 1000) {
          console.log("pair notice skipped (rate limit: ghante me ek baar)");
        } else {
          globalThis.__lastPairNotice = now;
          try {
            await postJson("/wa_notify", {
              text: "WhatsApp bridge chalu hai par session abhi juda nahi hai (pairing nahi hui). Pair karne ke liye: UNY_WACONNECT: <phone with country code> bhejo.",
            });
            console.log("pair notice sent (QR skip: owner ne nahi manga)");
          } catch (exc) {
            console.log(`notify push fail: ${exc.message}`);
          }
        }
      }
    }
    if (connection === "open") {
      writeState({ connected_as: sock.user?.id || "", pairing_for: "", last_pair_code: "" });
      console.log(`WA connected as ${sock.user?.id}`);
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      const reason = lastDisconnect?.error?.message || String(code);
      console.log(`WA closed (${reason})`);
      if (code === DisconnectReason.loggedOut || code === 401) {
        writeState({ connected_as: "", session_kicked: reason, pairing_for: "", last_pair_code: "" });
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        console.log("logged out: auth cleared");
        // pair code khud se NAHI: owner ne manga tabhi (spam band)
        try {
          await postJson("/wa_notify", {
            text: "WhatsApp session khatam ho gaya (bot logout ho gaya). Jab dobara pair karna ho: UNY_WACONNECT: <phone with country code> bhejo.",
          });
        } catch (exc) {
          console.log(`notify push fail: ${exc.message}`);
        }
      } else if (retries < 8) {
        setTimeout(() => start(retries + 1).catch((e) => console.log(`restart fail: ${e.message}`)), 5000);
      } else {
        console.log("reconnect limit khatam, bridge band");
      }
    }
  });

  sock.ev.on("messages.upsert", async (up) => {
    if (up.type !== "notify") return;
    for (const m of up.messages) {
      try {
        const jid = m.key?.remoteJid || "";
        if (!jid || jid === "status@broadcast" || m.key?.fromMe) continue;
        const { text, media, quotedText } = extract(m);
        let full = text;
        if (media) {
          try {
            const note = await saveMedia(media, m);
            full = media.type === "audio" ? note : `${full}\n${note}`.trim();
          } catch (exc) {
            console.log(`media download fail: ${exc.message}`);
          }
        }
        if (quotedText) full = `[replying to: ${quotedText.slice(0, 300)}] ${full}`.trim();
        if (!full) continue;
        console.log(`msg ${jid}: ${full.slice(0, 80)}`);
        try { await sock.readMessages([m.key]); } catch { /* best effort */ }
        try { await sock.sendPresenceUpdate("composing", jid); } catch { /* best effort */ }
        const resp = await postJson("/wa", { from: jid, text: full, sender: m.pushName || "" });
        await sendResponse(sock, jid, resp || {}, m);
        try { await sock.sendPresenceUpdate("paused", jid); } catch { /* best effort */ }
      } catch (exc) {
        console.log(`message fail: ${exc.message}`);
      }
    }
  });

  return sock;
}

writeState({ bridge_started_at: new Date().toISOString() });
start().catch((exc) => {
  console.log(`bridge start fail: ${exc.message}`);
  process.exit(1);
});
setInterval(() => {}, 1 << 30);

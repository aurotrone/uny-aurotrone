// UNY WhatsApp bridge: links a real WhatsApp account (QR login) to the UNY runner.
// Messages in -> POST http://127.0.0.1:8765/wa -> reply text/photo/video/audio back.
// Login QR is POSTed to /wa_qr so the runner pushes it to Telegram.
// Run: node scripts/wa_bridge.mjs   (needs @whiskeysockets/baileys installed)
import makeWASocket, {
  Browsers,
  downloadMediaMessage,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import fs from "fs";
import os from "os";
import path from "path";

const API = "http://127.0.0.1:8765";
const PAIR_PHONE = (process.env.UNY_WA_PAIR_PHONE || "").replace(/[^0-9]/g, "");

// live bridge state for the runner: the bot quotes these facts, never invents them
const STATE_PATH = path.join(os.homedir(), ".uny", "wa_state.json");
function writeWaState(extra = {}) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    let prev = {};
    try { prev = JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) || {}; } catch {}
    fs.writeFileSync(STATE_PATH, JSON.stringify({ ...prev, ...extra, ts: new Date().toISOString() }, null, 1));
  } catch {}
}
let pairRequested = false;
const AUTH_DIR = path.join(os.homedir(), ".uny", "wa-auth");

async function post(endpoint, payload) {
  const res = await fetch(`${API}${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({ version, auth: state, printQRInTerminal: false, browser: Browsers.ubuntu("Chrome"), markOnlineOnConnect: false, syncFullHistory: false });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (update) => {
    const { qr, connection, lastDisconnect } = update;
    if (PAIR_PHONE && !pairRequested && (connection === "connecting" || qr)) {
      pairRequested = true;
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(PAIR_PHONE);
          console.log("WA_PAIR code:", code);
          writeWaState({ pairing_for: PAIR_PHONE, last_pair_code: code });
          const out = await post("/wa_pair", { code });
          console.log("WA_PAIR push:", JSON.stringify(out));
        } catch (e) {
          console.log("WA_PAIR failed:", e.message);
          pairRequested = false;
        }
      }, 5000);
    }
    if (qr) {
      console.log("WA_QR received, pushing to Telegram...");
      try {
        const out = await post("/wa_qr", { qr });
        console.log("WA_QR push:", JSON.stringify(out));
      } catch (e) {
        console.log("WA_QR push failed:", e.message);
      }
    }
    if (connection === "open") {
      console.log("WA_CONNECTED as", sock.user?.id);
      writeWaState({ connected_as: sock.user?.id || "", last_pair_code: "" });
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      const restart = code !== DisconnectReason.loggedOut;
      console.log("WA_CLOSED", code, restart ? "reconnecting" : "logged out");
      if (restart) setTimeout(start, 3000);
      else {
        // WhatsApp logged the session out server-side: wipe auth and exit so the
        // supervisor restarts with a fresh pairing code pushed to Telegram.
        console.log("WA_LOGOUT: wiping auth, supervisor will re-pair");
        try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch {}
        process.exit(42);
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const msg of messages) {
      if (msg.key.fromMe || msg.key.remoteJid === "status@broadcast") continue;
      const m = msg.message || {};
      let text =
        m.conversation ||
        m.extendedTextMessage?.text ||
        "";
      // quoted reply: tell the bot which earlier message this is answering
      const qm = m.extendedTextMessage?.contextInfo?.quotedMessage;
      if (qm) {
        const qtext =
          qm.conversation ||
          qm.extendedTextMessage?.text ||
          qm.imageMessage?.caption ||
          qm.videoMessage?.caption ||
          "";
        if (qtext.trim()) {
          text = `[user replied to this earlier message: "${qtext.trim().slice(0, 300)}"]\n${text}`;
        }
      }
      const isVoice = !!(m.audioMessage && String(m.audioMessage.mimetype || "").includes("audio"));
      if (!text.trim() && isVoice) {
        const buf = await downloadMediaMessage(msg, "buffer", {});
        const p = `/tmp/uny_wa_in_${Date.now()}.ogg`;
        fs.writeFileSync(p, buf);
        text = "__VOICE__" + p;
      }
      if (!text.trim()) continue;
      try {
        const out = await post("/wa", { from: msg.key.remoteJid, text });
        // ban-risk reduction: behave like a human before replying
        try {
          await sock.sendPresenceUpdate(out.kind === "audio" ? "recording" : "composing", msg.key.remoteJid);
        } catch {}
        const _delayMs = parseInt(process.env.UNY_DELAY_MS || "900", 10);
        const _jitterMs = parseInt(process.env.UNY_DELAY_JITTER_MS || "700", 10);
        await new Promise((r) => setTimeout(r, _delayMs + Math.floor(Math.random() * _jitterMs)));
        try { await sock.sendPresenceUpdate("paused", msg.key.remoteJid); } catch {}
        if (out.kind === "audio" && out.path && fs.existsSync(out.path)) {
          await sock.sendMessage(msg.key.remoteJid, {
            audio: fs.readFileSync(out.path),
            mimetype: "audio/mpeg",
            ptt: true,
            quoted: msg,
          });
          if (out.reply) await sock.sendMessage(msg.key.remoteJid, { text: out.reply, quoted: msg });
        } else if (out.reply) {
          await sock.sendMessage(msg.key.remoteJid, { text: out.reply, quoted: msg });
        } else if (out.path && fs.existsSync(out.path)) {
          const cap = out.caption || "";
          if (out.kind === "photo") {
            await sock.sendMessage(msg.key.remoteJid, { image: fs.readFileSync(out.path), caption: cap, quoted: msg });
          } else if (out.kind === "video") {
            await sock.sendMessage(msg.key.remoteJid, { video: fs.readFileSync(out.path), caption: cap, quoted: msg });
          } else if (out.kind === "audio") {
            await sock.sendMessage(msg.key.remoteJid, { audio: fs.readFileSync(out.path), mimetype: "audio/mpeg", ptt: true, quoted: msg });
          } else if (out.kind === "file" && out.path && fs.existsSync(out.path)) {
            await sock.sendMessage(msg.key.remoteJid, {
              document: fs.readFileSync(out.path),
              fileName: out.name || out.path.split("/").pop(),
              quoted: msg,
            });
          }
        }
      } catch (e) {
        console.log("WA_MSG error:", e.message);
      }
    }
  });
}

start();

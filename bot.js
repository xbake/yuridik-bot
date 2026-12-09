const { Bot, InlineKeyboard } = require("grammy");
const fs = require("fs");
const path = require("path");
const bot = new Bot(process.env.BOT_TOKEN);
const GKEY = process.env.GEMINI_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const DAILY = 20;

const NAMES = {
  mehnat: "Mehnat kodeksi",
  fuqarolik: "Fuqarolik kodeksi",
  jk: "Jinoyat kodeksi",
  jpk: "Jinoyat-protsessual kodeks",
};
const norm = (s) => s.toLowerCase().replace(/[ʻʼ‘’`´]/g, "'");

const KODEKS = {};
for (const key of Object.keys(NAMES)) {
  const f = path.join(__dirname, "kodeks", key + ".txt");
  if (!fs.existsSync(f)) continue;
  const parts = fs.readFileSync(f, "utf8").split(/^(?=\d+(?:-\d+)?-modda\.)/m);
  KODEKS[key] = {};
  for (const p of parts) {
    const m = p.match(/^(\d+(?:-\d+)?)-modda\./);
    if (!m) continue;
    const old = KODEKS[key][m[1]];
    if (!old || p.length > old.text.length)
      KODEKS[key][m[1]] = { text: p.trim(), n: norm(p) };
  }
  console.log(NAMES[key], Object.keys(KODEKS[key]).length, "modda");
}

const NOTE = "\n\n⚠️ Umumiy ma'lumot, yuridik maslahat emas. Rasmiy matnni lex.uz'da tekshiring.";
const selected = new Map();
const usage = new Map();

const menu = () => {
  const kb = new InlineKeyboard();
  Object.keys(KODEKS).forEach((k) => kb.text(NAMES[k], k).row());
  return kb;
};

async function send(ctx, text) {
  for (let i = 0; i < text.length; i += 3900)
    await ctx.reply(text.slice(i, i + 3900));
}

function stem(w) {
  w = w.replace(/(lardan|larning|larni|larga|lari|dan|ning|ni|ga|da|ka|qa|lar|ish|ini|ing|i)$/, "");
  return w.length > 7 ? w.slice(0, 7) : w;
}

function find(k, q, limit = 6) {
  const arts = Object.entries(KODEKS[k]);
  const N = arts.length;
  const words = [...new Set(
    norm(q).split(/[^\p{L}\p{N}']+/u).map(stem).filter((w) => w.length >= 4)
  )];
  const weighted = [];
  for (const w of words) {
    let df = 0;
    for (const [, a] of arts) if (a.n.includes(w)) df++;
    if (df === 0 || df / N > 0.25) continue;
    weighted.push([w, Math.log(N / df)]);
  }
  if (!weighted.length) return [];
  const scored = [];
  for (const [num, a] of arts) {
    const title = a.n.split("\n")[0];
    let s = 0;
    for (const [w, idf] of weighted) {
      const c = a.n.split(w).length - 1;
      if (c) s += idf * (Math.min(c, 3) + (title.includes(w) ? 4 : 0));
    }
    if (s > 0) scored.push([s, num, a.text]);
  }
  scored.sort((x, y) => y[0] - x[0]);
  return scored.slice(0, limit).map(([, num, text]) => ({ num, text }));
}

async function askAI(k, q, arts) {
  const ctxText = arts
    .map((a) => `[${NAMES[k]}, ${a.num}-modda]\n${a.text.slice(0, 3000)}`)
    .join("\n\n---\n\n");
  const body = {
    systemInstruction: {
      parts: [{
        text:
          "Sen O'zbekiston qonunchiligi bo'yicha yordamchisan. Faqat berilgan modda matnlariga tayanib, o'zbek tilida (lotin yozuvida), qisqa va tushunarli javob ber. Javobda qaysi kodeksning qaysi moddasiga tayanganingni ko'rsat. Agar berilgan moddalarda javob bo'lmasa, 'Bu savolga javob topilmadi' de. O'zingdan qonun yoki modda to'qima.",
      }],
    },
    contents: [{ role: "user", parts: [{ text: `MODDALAR:\n${ctxText}\n\nSAVOL: ${q}` }] }],
  };
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GKEY },
      body: JSON.stringify(body),
    }
  );
  const data = await r.json();
  if (!r.ok) throw new Error(`${r.status}: ${data.error?.message || "xato"}`);
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
}

bot.command("start", (ctx) =>
  ctx.reply("Kodeksni tanlang:", { reply_markup: menu() })
);

bot.on("callback_query:data", async (ctx) => {
  const k = ctx.callbackQuery.data;
  await ctx.answerCallbackQuery();
  if (!KODEKS[k]) return;
  selected.set(ctx.chat.id, k);
  await ctx.reply(
    `${NAMES[k]} tanlandi.\nModda raqamini yozing (masalan: 77 yoki 358-1) yoki savol bering.\nBoshqa kodeks: /start`
  );
});

bot.on("message:text", async (ctx) => {
  const k = selected.get(ctx.chat.id);
  if (!k) return ctx.reply("Avval kodeksni tanlang:", { reply_markup: menu() });

  const text = ctx.message.text.trim();
  const q = norm(text).replace(/-?\s*modda/, "").trim();
  const moddalar = KODEKS[k];

  if (moddalar[q]) return send(ctx, moddalar[q].text + NOTE);

  const arts = find(k, text);
  if (!arts.length) return ctx.reply("Mos modda topilmadi. Savolni boshqacha yozib ko'ring.");

  const today = new Date().toDateString();
  const u = usage.get(ctx.chat.id) || { day: today, n: 0 };
  if (u.day !== today) { u.day = today; u.n = 0; }

  if (GKEY && u.n < DAILY) {
    u.n++;
    usage.set(ctx.chat.id, u);
    try {
      await ctx.replyWithChatAction("typing");
      const ans = await askAI(k, text, arts);
      if (ans) {
        const list = arts.map((a) => a.num).join(", ");
        return send(ctx, ans + `\n\nKo'rilgan moddalar: ${list}. To'liq matn uchun raqamini yozing.` + NOTE);
      }
    } catch (e) {
      console.log("AI xato:", e.message);
    }
  }
  await send(
    ctx,
    "Mos moddalar:\n\n" +
      arts.map((a) => `${a.num}-modda: ${a.text.split("\n")[0].slice(0, 80)}`).join("\n") +
      "\n\nTo'liq ko'rish uchun raqamini yozing."
  );
});

const http = require("http");
const { webhookCallback } = require("grammy");
const PORT = process.env.PORT || 3000;
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL;
if (PUBLIC_URL) {
  const SECRET = process.env.WEBHOOK_SECRET || undefined;
  const handle = webhookCallback(bot, "http", { secretToken: SECRET });
  bot.init().then(() => {
    http.createServer((req, res) => {
      if (req.method === "POST" && req.url === "/webhook") return handle(req, res);
      res.writeHead(200);
      res.end("ok");
    }).listen(PORT, async () => {
      await bot.api.setWebhook(PUBLIC_URL + "/webhook", SECRET ? { secret_token: SECRET } : {});
      console.log("webhook:", PUBLIC_URL);
    });
  });
} else {
  bot.start();
}

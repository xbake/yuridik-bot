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
    .map((a) => `[${NAMES[a.k || k]}, ${a.num}-modda]\n${a.text.slice(0, 3000)}`)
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
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || const { Keyboard } = require("grammy");

const MAIN = new Keyboard()
  .text("📚 Kodekslar").text("💡 Namunalar").row()
  .text("ℹ️ Yordam")
  .resized()
  .persistent();

const EXAMPLES = [
  ["Ishdan bo'shatish asoslari", "Xodimni ishdan bo'shatish asoslari qanday?"],
  ["Yillik mehnat ta'tili", "Yillik asosiy mehnat ta'tili necha kun?"],
  ["Sinov muddati", "Sinov muddati qancha bo'lishi mumkin?"],
  ["Ijara shartnomasi", "Ijara shartnomasi qanday tuziladi?"],
  ["Javobgarlik yoshi", "Jinoyat javobgarligi necha yoshdan boshlanadi?"],
];

const HELP =
  "ℹ️ Yordam\n\n" +
  "📌 Modda raqamini yozing: 77 yoki 358-1\n" +
  "💬 Yoki savol bering: «Ishdan bo'shatish asoslari qanday?»\n" +
  "📚 «Kodekslar» tugmasi bilan bitta kodeksni tanlashingiz mumkin. Tanlamasangiz, bot hammasidan qidiradi.\n\n" +
  "Buyruqlar: /start, /menu, /help\n\n" +
  "⚠️ Javoblar umumiy ma'lumot, yuridik maslahat emas. Rasmiy matnni lex.uz'da tekshiring.";

bot.api
  .setMyCommands([
    { command: "start", description: "Botni boshlash" },
    { command: "menu", description: "Kodekslar menyusi" },
    { command: "help", description: "Yordam" },
  ])
  .catch(() => {});

bot.catch((e) => console.log("xato:", e.error?.message || e));

const backKb = () =>
  new InlineKeyboard().text("📚 Kodekslar", "menu").text("💡 Namunalar", "examples");

async function reply2(ctx, text, kb = backKb()) {
  const parts = [];
  for (let i = 0; i < text.length; i += 3900) parts.push(text.slice(i, i + 3900));
  for (let i = 0; i < parts.length; i++)
    await ctx.reply(parts[i], i === parts.length - 1 ? { reply_markup: kb } : {});
}

const showMenu = (ctx) => {
  const kb = new InlineKeyboard();
  Object.keys(KODEKS).forEach((k) => kb.text("📕 " + NAMES[k], k).row());
  kb.text("🔍 Hammasidan qidirish", "all");
  return ctx.reply("Qaysi kodeks bo'yicha qidiramiz?", { reply_markup: kb });
};

const showExamples = (ctx) => {
  const kb = new InlineKeyboard();
  EXAMPLES.forEach(([label], i) => kb.text(label, "ex:" + i).row());
  return ctx.reply("💡 Namunalardan birini bosing:", { reply_markup: kb });
};

async function handleQuery(ctx, text) {
  const k = selected.get(ctx.chat.id);
  const q = norm(text).replace(/-?\s*modda/, "").trim();
  const keys = k ? [k] : Object.keys(KODEKS);

  const hit = keys.filter((kk) => KODEKS[kk][q]);
  if (hit.length === 1)
    return reply2(ctx, `📖 ${NAMES[hit[0]]}\n\n${KODEKS[hit[0]][q].text}` + NOTE);
  if (hit.length > 1) {
    const kb = new InlineKeyboard();
    hit.forEach((kk) => kb.text(`${NAMES[kk]}, ${q}-modda`, `art:${kk}:${q}`).row());
    return ctx.reply(`${q}-modda bir nechta kodeksda bor. Qaysi biri?`, { reply_markup: kb });
  }
  if (/^\d+(-\d+)?$/.test(q))
    return ctx.reply(`${q}-modda topilmadi. Raqamni tekshiring.`, { reply_markup: backKb() });

  const arts = [];
  for (const kk of keys)
    for (const a of find(kk, text, k ? 6 : 2)) arts.push({ ...a, k: kk });
  if (!arts.length)
    return ctx.reply(
      "Mos modda topilmadi. Savolni kalit so'zlar bilan yozing (masalan: ishdan bo'shatish, ta'til, ijara).",
      { reply_markup: backKb() }
    );

  const today = new Date().toDateString();
  const u = usage.get(ctx.chat.id) || { day: today, n: 0 };
  if (u.day !== today) { u.day = today; u.n = 0; }

  if (GKEY && u.n < DAILY) {
    u.n++;
    usage.set(ctx.chat.id, u);
    try {
      await ctx.api.sendChatAction(ctx.chat.id, "typing");
      const ans = await askAI(k || arts[0].k, text, arts);
      if (ans) {
        const list = arts.map((a) => `${NAMES[a.k]} ${a.num}`).join("; ");
        return reply2(ctx, "🤖 " + ans + `\n\n📎 Ko'rilgan moddalar: ${list}\nTo'liq matn uchun raqamini yozing.` + NOTE);
      }
    } catch (e) {
      console.log("AI xato:", e.message);
    }
  }
  return reply2(
    ctx,
    "Mos moddalar:\n\n" +
      arts.map((a) => `${NAMES[a.k]}, ${a.num}-modda: ${a.text.split("\n")[0].slice(0, 80)}`).join("\n") +
      "\n\nTo'liq ko'rish uchun raqamini yozing."
  );
}

bot.command("start", async (ctx) => {
  await ctx.reply(
    `Salom, ${ctx.from?.first_name || "do'stim"}! 👋\n\n` +
      "Men O'zbekiston kodekslari bo'yicha yordamchi botman.\n\n" +
      "📌 Modda raqamini yozing: 77 yoki 358-1\n" +
      "💬 Yoki savol bering: «Ishdan bo'shatish asoslari qanday?»\n\n" +
      "Pastdagi tugmalar doim ko'rinib turadi 👇",
    { reply_markup: MAIN }
  );
  await showMenu(ctx);
});
bot.command("menu", showMenu);
bot.command("help", (ctx) => ctx.reply(HELP, { reply_markup: MAIN }));
bot.hears("📚 Kodekslar", showMenu);
bot.hears("💡 Namunalar", showExamples);
bot.hears("ℹ️ Yordam", (ctx) => ctx.reply(HELP, { reply_markup: MAIN }));

bot.on("callback_query:data", async (ctx) => {
  const d = ctx.callbackQuery.data;
  await ctx.answerCallbackQuery();
  if (d === "menu") return showMenu(ctx);
  if (d === "examples") return showExamples(ctx);
  if (d === "all") {
    selected.delete(ctx.chat.id);
    return ctx.reply("🔍 Barcha kodekslar bo'ylab qidiraman. Modda raqami yoki savol yozing.", { reply_markup: MAIN });
  }
  if (d.startsWith("ex:")) {
    const ex = EXAMPLES[Number(d.slice(3))];
    if (!ex) return;
    await ctx.reply("❓ " + ex[1]);
    return handleQuery(ctx, ex[1]);
  }
  if (d.startsWith("art:")) {
    const [, kk, num] = d.split(":");
    const art = KODEKS[kk]?.[num];
    if (art) return reply2(ctx, `📖 ${NAMES[kk]}\n\n${art.text}` + NOTE);
    return;
  }
  if (KODEKS[d]) {
    selected.set(ctx.chat.id, d);
    return ctx.reply(
      `✅ ${NAMES[d]} tanlandi.\nModda raqamini (masalan: 77) yoki savol yozing.`,
      { reply_markup: backKb() }
    );
  }
});

bot.on("message:text", async (ctx) => {
  const t = ctx.message.text.trim();
  if (t.startsWith("/")) return;
  await handleQuery(ctx, t);
});

;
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

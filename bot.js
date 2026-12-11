const { Bot, InlineKeyboard, Keyboard, InputFile, webhookCallback } = require("grammy");
const fs = require("fs");
const path = require("path");
const http = require("http");
const { Pool } = require("pg");
const { Document, Packer, Paragraph, TextRun, AlignmentType } = require("docx");

process.on("unhandledRejection", (e) => console.log("unhandledRejection:", e?.message || e));
process.on("uncaughtException", (e) => console.log("uncaughtException:", e?.message || e));
const aiFetch = (url, opts = {}, ms = 20000) => fetch(url, { signal: AbortSignal.timeout(ms), ...opts });

const bot = new Bot(process.env.BOT_TOKEN);
const GKEYS = (process.env.GEMINI_KEYS || process.env.GEMINI_KEY || "")
  .split(",")
  .map((x) => x.trim())
  .filter(Boolean);
const GROQ_KEY = "";
const OR_KEY = "";
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const DAILY = 100;
const GROQ_MODELS = (process.env.GROQ_MODELS || "openai/gpt-oss-120b,openai/gpt-oss-120b,openai/gpt-oss-20b,openai/gpt-oss-20b").split(",").map((x) => x.trim()).filter(Boolean);
const OR_MODELS = (process.env.OR_MODELS || "openrouter/free").split(",").map((x) => x.trim()).filter(Boolean);

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : null;

const ADMIN_ID = Number(process.env.ADMIN_ID || 0);

if (pool) {
  pool
    .query(
      `CREATE TABLE IF NOT EXISTS chat_history (chat_id BIGINT PRIMARY KEY, messages JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW());
       CREATE TABLE IF NOT EXISTS bot_users (
         chat_id BIGINT PRIMARY KEY,
         first_name TEXT,
         username TEXT,
         msg_count INT DEFAULT 0,
         joined_at TIMESTAMPTZ DEFAULT NOW(),
         last_active TIMESTAMPTZ DEFAULT NOW()
       );`
    )
    .then(() => console.log("Postgres xotira va statistika tayyor"))
    .catch((e) => console.log("DB xato:", e.message));
}

async function trackUser(ctx, isQuestion = false) {
  if (!pool || !ctx.from) return;
  try {
    await pool.query(
      `INSERT INTO bot_users (chat_id, first_name, username, msg_count, joined_at, last_active)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       ON CONFLICT (chat_id) DO UPDATE SET
         first_name = EXCLUDED.first_name,
         username = EXCLUDED.username,
         msg_count = bot_users.msg_count + $4,
         last_active = NOW()`,
      [ctx.chat.id, ctx.from.first_name || "", ctx.from.username || "", isQuestion ? 1 : 0]
    );
  } catch (e) {
    console.log("Track xato:", e.message);
  }
}

const NAMES = {
  mehnat: "Mehnat kodeksi",
  fuqarolik: "Fuqarolik kodeksi",
  jk: "Jinoyat kodeksi",
  jpk: "Jinoyat-protsessual kodeks",
  fpk: "Fuqarolik protsessual kodeksi",
  ipk: "Iqtisodiy protsessual kodeksi",
  oila: "Oila kodeksi",
  soliq: "Soliq kodeksi",
  mjtk: "Ma'muriy javobgarlik kodeksi",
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

const NOTE = "\n\n───────────────\n⚖️ <i>Umumiy ma'lumot, yuridik maslahat emas. Rasmiy matnni lex.uz'da tekshiring.</i>";
const selected = new Map();
const docMode = new Map();

async function buildDocxBuffer(title, rawText) {
  const lines = rawText.split(/\r?\n/);
  const children = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [
        new TextRun({
          text: title.toUpperCase(),
          bold: true,
          font: "Times New Roman",
          size: 30, // 15 pt
        }),
      ],
    }),
  ];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
      continue;
    }
    const isHeader =
      /^(ARIZA|SHIKOYAT|DA'VO ARIZASI|SHARTNOMA|TUSHUNTIRISH XATI|ILOVA|SO'RAYMAN|TALAB QILAMAN)/i.test(trimmed) ||
      /^[0-9]+\.[0-9]*\s+[A-ZА-ЯЎҚҒҲ]/.test(trimmed);

    children.push(
      new Paragraph({
        alignment: isHeader ? AlignmentType.CENTER : AlignmentType.JUSTIFIED,
        spacing: { after: 140, line: 276 }, // 1.15 qator oralig'i
        children: [
          new TextRun({
            text: trimmed,
            bold: isHeader,
            font: "Times New Roman",
            size: 28, // 14 pt rasmiy hujjat shrifti
          }),
        ],
      })
    );
  }

  children.push(
    new Paragraph({
      spacing: { before: 300 },
      children: [
        new TextRun({
          text: "Eslatma: Kvadrat qavslar [ ... ] ichidagi joylarni o'z shaxsiy ma'lumotlaringiz bilan to'ldiring.",
          italics: true,
          color: "666666",
          font: "Times New Roman",
          size: 22, // 11 pt
        }),
      ],
    })
  );

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, right: 850, bottom: 1134, left: 1701 }, // Yuqori/past 2sm, o'ng 1.5sm, chap 3sm (GOST standarti)
          },
        },
        children,
      },
    ],
  });

  return await Packer.toBuffer(doc);
}

const DOC_TYPES = {
  ariza: "Ariza",
  shikoyat: "Shikoyat",
  davo: "Da'vo arizasi",
  shartnoma: "Shartnoma",
  tushuntirish: "Tushuntirish xati",
};

async function generateDoc(docType, situation) {
  const label = DOC_TYPES[docType] || "Rasmiy hujjat";
  const sys =
    "Sen O'zbekiston Respublikasi qonunchiligi bo'yicha rasmiy huquqiy hujjatlar tuzuvchi mutaxassissan. " +
    "Foydalanuvchi bergan vaziyat asosida o'zbek tilida (lotin yozuvida) to'liq, yuridik jihatdan savodli va tayyor " +
    `<b>${label}</b> shablonini tuzib ber. ` +
    "Tuzilishi: 1) Yuqori o'ng burchakda kimga va kimdan (to'ldirish uchun [F.I.Sh.], [Manzil], [Telefon] ko'rinishida); " +
    "2) Hujjat nomi; 3) Asosiy matn (vaziyat bayoni va O'zbekiston kodekslarining tegishli moddalariga havola); " +
    "4) So'rov/talab qismi; 5) Ilovalar ro'yxati, sana va imzo joyi. " +
    "Faqat tayyor hujjat matnini yoz, ortiqcha kirish yoki izoh so'zlarini qo'shma. Markdown (*, #, _) ishlatma.";

  const userPrompt = `HUJJAT TURI: ${label}\nVAZIYAT VA TAFSILOTLAR: ${situation}`;
  let text = "";

  for (let i = 0; i < GKEYS.length && !text; i++) {
    try {
      const r = await aiFetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": GKEYS[i] },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sys }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2 },
        }),
      });
      const data = await r.json();
      if (r.ok) text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    } catch {}
  }

  if (!text && GROQ_KEY) {
    try {
      text = await callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        GROQ_KEY,
        "openai/gpt-oss-120b",
        sys,
        [],
        userPrompt
      );
    } catch {}
  }

  if (!text && OR_KEY) {
    try {
      text = await callOpenAICompat(
        "https://openrouter.ai/api/v1/chat/completions",
        OR_KEY,
        "openrouter/free",
        sys,
        [],
        userPrompt,
        { "HTTP-Referer": "https://lex.uz", "X-Title": "Yuridik Bot" }
      );
    } catch {}
  }

  return text.replace(/<[^>]*>/g, "").trim();
}
const usage = new Map();
const memHistory = new Map();

async function getHistory(chatId) {
  if (!pool) return memHistory.get(chatId) || [];
  try {
    const res = await pool.query("SELECT messages FROM chat_history WHERE chat_id = $1", [chatId]);
    return res.rows[0]?.messages || [];
  } catch (e) {
    console.log("DB read xato:", e.message);
    return memHistory.get(chatId) || [];
  }
}

async function saveHistory(chatId, list) {
  const trimmed = list.slice(-6);
  if (!pool) return memHistory.set(chatId, trimmed);
  try {
    await pool.query(
      "INSERT INTO chat_history (chat_id, messages, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (chat_id) DO UPDATE SET messages = $2::jsonb, updated_at = NOW()",
      [chatId, JSON.stringify(trimmed)]
    );
  } catch (e) {
    console.log("DB write xato:", e.message);
  }
}

async function clearHistory(chatId) {
  memHistory.delete(chatId);
  if (!pool) return;
  try {
    await pool.query("DELETE FROM chat_history WHERE chat_id = $1", [chatId]);
  } catch (e) {
    console.log("DB delete xato:", e.message);
  }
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
  return scored.slice(0, limit).map(([s, num, text]) => ({ k, num, text, s }));
}

async function callOpenAIOnce(url, apiKey, model, sys, history, userMsg, extraHeaders = {}) {
  const messages = [
    { role: "system", content: sys },
    ...history.map((m) => ({
      role: m.role === "model" ? "assistant" : "user",
      content: m.parts.map((p) => p.text || "").join(""),
    })),
    { role: "user", content: userMsg },
  ];
  const r = await aiFetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({ model, messages, temperature: 0.3, max_tokens: 2000, ...(url.includes("groq") && model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}) }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`${r.status}: ${data.error?.message || "xato"}`);
  return data.choices?.[0]?.message?.content || "";
}

const esc = (x) => String(x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function geminiCall(key, sys, contents, withSearch) {
  const body = {
    systemInstruction: { parts: [{ text: sys }] },
    contents,
    generationConfig: { temperature: 0.3 },
  };
  if (withSearch) body.tools = [{ google_search: {} }];
  const r = await aiFetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
    },
    withSearch ? 22000 : 15000
  );
  const data = await r.json();
  if (!r.ok) throw new Error(`${r.status}: ${data.error?.message || "xato"}`);
  const cand = data.candidates?.[0];
  const text = cand?.content?.parts?.map((p) => p.text || "").join("") || "";
  const srcs = [...new Set(
    (cand?.groundingMetadata?.groundingChunks || []).map((c) => c.web?.title).filter(Boolean)
  )].slice(0, 4);
  return { text, srcs };
}

async function askAI(arts, q, selectedKey, chatId, histP) {
  const ctxText = arts.length
    ? arts.map((a) => `[${NAMES[a.k]}, ${a.num}-modda]\n${a.text.slice(0, 2500)}`).join("\n\n---\n\n")
    : "(Bazadan mos modda topilmadi)";
  const sys =
    "Sen O'zbekiston qonunchiligi bo'yicha tajribali yuridik yordamchisan. Javobni o'zbek tilida (lotin yozuvida) ber. " +
    "Javob to'liq va amaliy bo'lsin va shu tartibda tuzilsin: 1) qisqa asosiy javob; 2) huquqiy asos (qaysi kodeksning qaysi moddasi va unda aynan nima deyilgan); 3) amaliy jihatlar (muddatlar, shartlar, istisnolar, kerakli hujjatlar, qadamlar); 4) kerak bo'lsa qisqa tavsiya. " +
    "Avval berilgan modda matnlariga tayan. Ular yetarli bo'lmasa yoki qonun o'zgargan bo'lishi mumkin bo'lsa, internetdan qidirib to'ldir (ustuvor manbalar: lex.uz, norma.uz, gov.uz). Internetdan olingan ma'lumot modda matniga zid bo'lsa, buni ayt. " +
    "O'zingdan qonun yoki modda raqami to'qima, ishonching komil bo'lmasa shuni ayt. Savolga aloqador bo'lmagan modda matnlarini ishlatma va javobda tilga olma. Modda raqamini faqat berilgan ro'yxatdagi kodeks nomi bilan ko'rsat. " +
    "Faqat HTML teglaridan (<b>qalin</b>, <i>kursiv</i>) foydalanib asosiy sarlavhalar va modda raqamlarini ajratib ko'rsat. Markdown belgilarini (*, #, _) ishlatma. Javob taxminan 250-450 so'z bo'lsin.";
  const sysNoWeb = sys + " Hozir internetga kirish imkoning yo'q: faqat berilgan modda matnlariga tayan.";

  const prevHistory = await (histP || getHistory(chatId));
  const userPrompt = `SOHA: ${selectedKey ? NAMES[selectedKey] : "Barcha kodekslar"} (O'zbekiston Respublikasi)\n\nMODDALAR:\n${ctxText}\n\nSAVOL: ${q}`;
  const contents = [...prevHistory, { role: "user", parts: [{ text: userPrompt }] }];

  let text = "";
  let srcs = [];

  for (let i = 0; i < GKEYS.length && !text; i++) {
    for (const withSearch of [true, false]) {
      try {
        const out = await geminiCall(GKEYS[i], sys, contents, withSearch);
        text = out.text;
        srcs = out.srcs;
        if (text) break;
      } catch (e) {
        console.log(`Gemini[${i + 1}${withSearch ? "+qidiruv" : ""}] xato:`, e.message);
        
      }
    }
  }

  if (!text && GROQ_KEY) {
    try {
      text = await callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        GROQ_KEY,
        "openai/gpt-oss-120b",
        sysNoWeb,
        prevHistory,
        userPrompt
      );
    } catch (e) {
      console.log("Groq xato:", e.message);
    }
  }

  if (!text && OR_KEY) {
    try {
      text = await callOpenAICompat(
        "https://openrouter.ai/api/v1/chat/completions",
        OR_KEY,
        "openrouter/free",
        sysNoWeb,
        prevHistory,
        userPrompt,
        { "HTTP-Referer": "https://lex.uz", "X-Title": "Yuridik Bot" }
      );
    } catch (e) {
      console.log("OpenRouter xato:", e.message);
    }
  }

  if (text) {
    saveHistory(chatId, [
      ...prevHistory,
      { role: "user", parts: [{ text: q }] },
      { role: "model", parts: [{ text }] },
    ]);
    if (srcs.length) text += "\n\n🌐 <i>Internet manbalari: " + srcs.map(esc).join(", ") + "</i>";
  }
  return text;
}

async function callOpenAICompat(url, apiKey, model, sys, history, userMsg, extraHeaders = {}) {
  const extra = url.includes("groq") ? GROQ_MODELS : url.includes("openrouter") ? OR_MODELS : [];
  const models = [...new Set([model, ...extra])];
  let lastErr;
  for (const m of models) {
    try {
      const out = await callOpenAIOnce(url, apiKey, m, sys, history, userMsg, extraHeaders);
      if (out && out.trim()) return out;
      console.log(m + ": bo'sh javob");
    } catch (e) {
      lastErr = e;
      console.log(m + " xato:", e.message);
    }
  }
  if (lastErr) throw lastErr;
  return "";
}

function parseRoute(extra) {
  const m = (extra || "").match(/KODEKS:\s*([^\n]*)/i);
  const routed = m ? m[1].toLowerCase().split(/[^a-z]+/).filter((x) => KODEKS[x]) : [];
  return { routed, kw: (extra || "").replace(/KODEKS:[^\n]*/i, "").trim() };
}

async function expandQuery(q) {
  const sys =
    "Savolni O'zbekiston kodekslarida qidirish uchun 6-10 ta kalit so'zga aylantir. Qonun matnida uchraydigan rasmiy atamalarni ishlat. Javobni aynan 2 qatorda ber. 1-qator: KODEKS: va savolga eng mos 1-2 ta kodeks kaliti vergul bilan (mehnat, fuqarolik, jk, jpk, oila, soliq, mjtk, fpk, ipk; jk=Jinoyat, jpk=Jinoyat-protsessual, mjtk=Ma'muriy javobgarlik, fpk=Fuqarolik protsessual, ipk=Iqtisodiy protsessual). 2-qator: kalit so'zlar probel bilan, lotin yozuvida. Boshqa hech narsa yozma.";

  if (GROQ_KEY) {
    try {
      const res = await callOpenAICompat("https://api.groq.com/openai/v1/chat/completions", GROQ_KEY, "openai/gpt-oss-20b", sys, [], q);
      if (res) return res.slice(0, 300);
    } catch {}
  }
  for (const key of GKEYS) {
    try {
      const r = await aiFetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sys }] },
          contents: [{ role: "user", parts: [{ text: q }] }],
        }),
      });
      const data = await r.json();
      if (r.ok) {
        const res = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
        if (res) return res.slice(0, 300);
      }
    } catch {}
  }

  if (GROQ_KEY) {
    try {
      const res = await callOpenAICompat(
        "https://api.groq.com/openai/v1/chat/completions",
        GROQ_KEY,
        "openai/gpt-oss-20b",
        sys,
        [],
        q
      );
      if (res) return res.slice(0, 300);
    } catch {}
  }

  return "";
}

const MAIN = new Keyboard()
  .text("📚 Kodekslar").text("📝 Hujjat shabloni").row()
  .text("💡 Namunalar").text("🧹 Yangi suhbat").row()
  .text("🧠 Huquqiy test").text("ℹ️ Yordam")
  .resized()
  .persistent();

const showDocMenu = (ctx) => {
  const kb = new InlineKeyboard()
    .text("📄 Ariza", "doc:ariza").text("⚠️ Shikoyat", "doc:shikoyat").row()
    .text("⚖️ Da'vo arizasi", "doc:davo").text("🤝 Shartnoma", "doc:shartnoma").row()
    .text("✍️ Tushuntirish xati", "doc:tushuntirish");
  kb.row().text("🏠 Asosiy menyu", "home");
  return ctx.reply("📝 Qanday hujjat shabloni tuzish kerak? Turini tanlang:", { reply_markup: kb });
};

const EXAMPLES = [
  ["Ishdan bo'shatish asoslari", "Mehnat shartnomasini bekor qilish asoslari qanday?"],
  ["Yillik mehnat ta'tili", "Yillik asosiy mehnat ta'tili necha kun?"],
  ["Sinov muddati", "Sinov muddati qancha bo'lishi mumkin?"],
  ["Ijara shartnomasi", "Ijara shartnomasi qanday tuziladi?"],
  ["Javobgarlik yoshi", "Jinoyat javobgarligi necha yoshdan boshlanadi?"],
];

const HELP =
  "ℹ️ Yordam\n\n" +
  "📌 Modda raqamini yozing: 77 yoki 358-1\n" +
  "💬 Yoki savol bering: «Ishdan bo'shatish asoslari qanday?»\n" +
  "📚 «Kodekslar» tugmasi bilan bitta kodeksni tanlashingiz mumkin. Tanlamasangiz, bot hammasidan qidiradi.\n" +
  "🧹 «Yangi suhbat» tugmasi oldingi savol-javob xotirasini tozalaydi.\n\n" +
  "Buyruqlar: /start, /menu, /help\n\n" +
  "⚠️ Javoblar umumiy ma'lumot, yuridik maslahat emas. Rasmiy matnni lex.uz'da tekshiring.";

bot.catch((e) => console.log("xato:", e.error?.message || e));

const backKb = () => new InlineKeyboard().text("📚 Kodekslar", "menu").text("💡 Namunalar", "examples");

async function reply2(ctx, text, kb = backKb()) {
  const parts = [];
  for (let i = 0; i < text.length; i += 3900) parts.push(text.slice(i, i + 3900));
  for (let i = 0; i < parts.length; i++)
    await ctx.reply(parts[i], { parse_mode: "HTML", ...(i === parts.length - 1 ? { reply_markup: kb } : {}) }).catch(() => ctx.reply(parts[i], i === parts.length - 1 ? { reply_markup: kb } : {}));
}

const showMenu = (ctx) => {
  const kb = new InlineKeyboard();
  Object.keys(KODEKS).forEach((k) => kb.text("📕 " + NAMES[k], k).row());
  kb.text("🔍 Hammasidan qidirish", "all").row().text("🏠 Asosiy menyu", "home");
  return ctx.reply("Qaysi kodeks bo'yicha qidiramiz?", { reply_markup: kb });
};

const showExamples = (ctx) => {
  const kb = new InlineKeyboard();
  EXAMPLES.forEach(([label], i) => kb.text(label, "ex:" + i).row());
  kb.text("🏠 Asosiy menyu", "home");
  return ctx.reply("💡 Namunalardan birini bosing:", { reply_markup: kb });
};

async function handleQuery(ctx, text) {
  trackUser(ctx, true);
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

  const histP = getHistory(ctx.chat.id);
  let search = text;
  let routed = [];
  if (GKEYS.length || GROQ_KEY || OR_KEY) {
    try {
      await ctx.api.sendChatAction(ctx.chat.id, "typing");
      const extra = await Promise.race([expandQuery(text), new Promise((res) => setTimeout(() => res(""), 6000))]);
      if (extra) { const r = parseRoute(extra); routed = r.routed; search = text + " " + r.kw; }
    } catch (e) {
      console.log("kalit so'z xato:", e.message);
    }
  }
  const arts = [];
  const useKeys = k ? [k] : routed.length ? routed.slice(0, 2) : keys;
  useKeys.forEach((kk, i) => arts.push(...find(kk, search, k ? 7 : routed.length ? (i === 0 ? 6 : 3) : 1)));
  
  arts.splice(k ? 7 : 9);
  if (!arts.length && !GKEYS.length && !GROQ_KEY && !OR_KEY)
    return ctx.reply(
      "Mos modda topilmadi. Savolni kalit so'zlar bilan yozing (masalan: ishdan bo'shatish, ta'til, ijara).",
      { reply_markup: backKb() }
    );

  const today = new Date().toDateString();
  const u = usage.get(ctx.chat.id) || { day: today, n: 0 };
  if (u.day !== today) {
    u.day = today;
    u.n = 0;
  }

  if ((GKEYS.length || GROQ_KEY || OR_KEY) && u.n < DAILY) {
    u.n++;
    usage.set(ctx.chat.id, u);
    try {
      await ctx.api.sendChatAction(ctx.chat.id, "typing");
      const ans = await askAI(arts, text, k, ctx.chat.id, histP);
      if (ans) {
        return reply2(ctx, "🤖 " + ans + NOTE);
      }
    } catch (e) {
      console.log("AI xato:", e.message);
    }
  }
  if (!arts.length)
    return ctx.reply("Hozir AI javob bera olmadi. Birozdan keyin urinib ko'ring yoki modda raqamini yozing.", {
      reply_markup: backKb(),
    });
  return reply2(
    ctx,
    "⚠️ AI hozir javob bera olmadi (limit tugagan bo'lishi mumkin). Ehtimoliy mos moddalar:\n\n" +
      arts.slice(0, 5).map((a) => `• ${NAMES[a.k]}, ${a.num}-modda: ${esc(a.text.split("\n")[0].replace(/^\d+(?:-\d+)?-modda\.\s*/, "").slice(0, 90))}`).join("\n") +
      "\n\nTo'liq ko'rish uchun raqamini yozing."
  );
}

const showHome = (ctx, isEdit = false) => {
  const kb = new InlineKeyboard()
    .webApp("📱 Ilovani ochish (Mini App)", (process.env.PUBLIC_URL || "https://yuridik-bot.onrender.com") + "/app")
    .row()
    .text("📚 Kodekslar (9 ta)", "menu")
    .text("📝 Hujjat shabloni (.docx)", "docmenu")
    .row()
    .text("🧠 Huquqiy test (25 ta savol)", "quizmenu")
    .row()
    .text("💡 Savol namunalari", "examples")
    .text("ℹ️ Yordam", "help");

  const text =
    `Assalomu alaykum, <b>${ctx.from?.first_name || "do'stim"}</b>! 👋\n\n` +
    "⚖️ <b>Yuridik Yordamchi BOT</b> — O'zbekiston Respublikasi qonunchiligi bo'yicha AI maslahatchi.\n\n" +
    "✨ <b>Asosiy imkoniyatlar:</b>\n" +
    "📚 <b>9 ta kodeks bazasi</b> — aniq modda raqami (masalan: <code>77</code> yoki <code>358-1</code>) bo'yicha tezkor qidiruv\n" +
    "💬 <b>AI yuridik tahlil</b> — istalgan hayotiy savolingizga qonuniy asoslangan javob\n" +
    "📘 <b>Hujjat shablonlari (.docx)</b> — ariza, da'vo arizasi, shikoyat va shartnomalarni tayyor Word fayl ko'rinishida yuklab olish\n" +
    "🧠 <b>Huquqiy test (25 ta savol)</b> — kodekslar bo'yicha bilimingizni interaktiv sinash\n\n" +
    "⚠️ <i>Eslatma: bot test rejimida ishlamoqda, javoblar biroz kechikishi mumkin.</i>\n\n" +
    "👇 <b>Kerakli bo'limni tanlang yoki savolingizni yozing:</b>";

  if (isEdit && ctx.callbackQuery) {
    return ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: kb }).catch(() =>
      ctx.reply(text, { parse_mode: "HTML", reply_markup: kb })
    );
  }
  return ctx.reply(text, { parse_mode: "HTML", reply_markup: kb });
};

bot.command("start", async (ctx) => {
  trackUser(ctx, false);
  docMode.delete(ctx.chat.id);
  await clearHistory(ctx.chat.id);
  await showHome(ctx, false);
});
bot.command("menu", showMenu);
bot.command("help", (ctx) => ctx.reply(HELP, { reply_markup: MAIN }));
bot.command("stats", async (ctx) => {
  if (!ADMIN_ID || ctx.from?.id !== ADMIN_ID) return;
  if (!pool) return ctx.reply("Postgres ulanmagan.");
  try {
    const total = await pool.query("SELECT COUNT(*) AS users, COALESCE(SUM(msg_count), 0) AS msgs FROM bot_users");
    const today = await pool.query("SELECT COUNT(*) AS active_today FROM bot_users WHERE last_active >= NOW() - INTERVAL '24 hours'");
    const top = await pool.query("SELECT first_name, username, msg_count FROM bot_users ORDER BY last_active DESC LIMIT 10");

    const uCount = total.rows[0].users;
    const mCount = total.rows[0].msgs;
    const tCount = today.rows[0].active_today;

    const list = top.rows
      .map((r, i) => `${i + 1}. ${r.first_name || "Foydalanuvchi"} ${r.username ? "(@" + r.username + ")" : ""} — ${r.msg_count} ta savol`)
      .join("\n");

    const report =
      `📊 <b>Bot statistikasi</b>\n\n` +
      `👥 Jami foydalanuvchilar: <b>${uCount}</b>\n` +
      `🔥 So'nggi 24 soatda faol: <b>${tCount}</b>\n` +
      `💬 Jami berilgan savollar: <b>${mCount}</b>\n\n` +
      `🕒 <b>Oxirgi faol foydalanuvchilar:</b>\n${list || "Hali ma'lumot yo'q"}`;

    await ctx.reply(report, { parse_mode: "HTML" });
  } catch (e) {
    await ctx.reply("Statistika xatosi: " + e.message);
  }
});
bot.command("aitest", async (ctx) => {
  if (!ADMIN_ID || ctx.from?.id !== ADMIN_ID) return;
  const out = [];
  for (let i = 0; i < GKEYS.length; i++) {
    try {
      const o = await geminiCall(GKEYS[i], "Qisqa javob ber.", [{ role: "user", parts: [{ text: "salom" }] }], false);
      out.push(`Gemini[${i + 1}] (${MODEL}): ${o.text ? "✅" : "bo'sh javob"}`);
    } catch (e) {
      out.push(`Gemini[${i + 1}] (${MODEL}): ❌ ${e.message.slice(0, 150)}`);
    }
  }
  if (GROQ_KEY) {
    try {
      const r = await aiFetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${GROQ_KEY}` } }, 10000);
      const d = await r.json();
      out.push("Groq modellari: " + (d.data || []).map((m) => m.id).join(", "));
    } catch (e) {
      out.push("Groq: ❌ " + e.message);
    }
    try {
      const t = await callOpenAICompat("https://api.groq.com/openai/v1/chat/completions", GROQ_KEY, GROQ_MODELS[0], "Qisqa javob ber.", [], "salom");
      out.push("Groq javobi: " + (t ? "✅" : "bo'sh"));
    } catch (e) {
      out.push("Groq javobi: ❌ " + e.message.slice(0, 150));
    }
  } else out.push("Groq kaliti yo'q");
  if (OR_KEY) {
    try {
      const t = await callOpenAICompat("https://openrouter.ai/api/v1/chat/completions", OR_KEY, OR_MODELS[0], "Qisqa javob ber.", [], "salom", { "HTTP-Referer": "https://lex.uz", "X-Title": "Yuridik Bot" });
      out.push("OpenRouter: " + (t ? "✅" : "bo'sh"));
    } catch (e) {
      out.push("OpenRouter: ❌ " + e.message.slice(0, 150));
    }
  } else out.push("OpenRouter kaliti yo'q");
  await ctx.reply(out.join("\n\n").slice(0, 3900));
});

bot.hears("🏠 Asosiy menyu", (ctx) => showHome(ctx, false));
bot.hears("📚 Kodekslar", showMenu);
bot.hears("💡 Namunalar", showExamples);
bot.hears("📝 Hujjat shabloni", showDocMenu);
bot.hears("🧹 Yangi suhbat", async (ctx) => {
  await clearHistory(ctx.chat.id);
  await ctx.reply("🧹 Suhbat xotirasi tozalandi. Yangi mavzuda savol berishingiz mumkin.", { reply_markup: MAIN });
});
bot.hears("ℹ️ Yordam", (ctx) => ctx.reply(HELP, { reply_markup: MAIN }));

bot.on("callback_query:data", async (ctx) => {
  const d = ctx.callbackQuery.data;
  await ctx.answerCallbackQuery();
  if (d === "home") return showHome(ctx, true);
  if (d === "examples") return showExamples(ctx);
  if (d === "help") return ctx.reply(HELP, { reply_markup: new InlineKeyboard().text("🏠 Asosiy menyu", "home") });
  if (d === "menu") return showMenu(ctx);
  if (d === "examples") return showExamples(ctx);
  if (d === "quizmenu") return showQuizMenu(ctx);
  if (d === "quizstop") {
    const st = quizSessions.get(ctx.from.id);
    quizSessions.delete(ctx.from.id);
    const info = st ? ` (${st.current} ta savoldan ${st.score} ta to'g'ri)` : "";
    return ctx.reply(`🛑 Test to'xtatildi${info}.`, { reply_markup: MAIN });
  }
  if (d.startsWith("quiz:")) {
    const codeKey = d.slice(5);
    await ctx.answerCallbackQuery({ text: "🚀 25 talik test boshlanmoqda..." }).catch(() => {});
    quizSessions.set(ctx.from.id, {
      chatId: ctx.chat.id,
      codeKey,
      total: 25,
      current: 0,
      score: 0,
      expectedAns: 0,
      usedIds: [],
    });
    return sendNextQuizStep(ctx.from.id, ctx.chat.id);
  }
  if (d === "docmenu") return showDocMenu(ctx);
  if (d.startsWith("doc:")) {
    const dtype = d.slice(4);
    if (!DOC_TYPES[dtype]) return;
    docMode.set(ctx.chat.id, dtype);
    return ctx.reply(
      `📝 <b>${DOC_TYPES[dtype]}</b> tanlandi.\n\n` +
        "Vaziyatni qisqacha yozing (kimga yuboriladi, nima bo'ldi, nima talab qilasiz).\n" +
        "<i>Masalan: Ish beruvchi 2 oydan beri oylik maoshimni bermayapti, mehnat inspeksiyasiga shikoyat kerak.</i>",
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("❌ Bekor qilish", "doccancel"),
      }
    );
  }
  if (d === "doccancel") {
    docMode.delete(ctx.chat.id);
    return ctx.reply("❌ Hujjat tuzish bekor qilindi. Oddiy savol berishingiz mumkin.", { reply_markup: MAIN });
  }
  if (d === "all") {
    selected.delete(ctx.chat.id);
    await clearHistory(ctx.chat.id);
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
    await clearHistory(ctx.chat.id);
    return ctx.reply(
      `✅ ${NAMES[d]} tanlandi.\nModda raqamini (masalan: 77) yoki savol yozing.`,
      { reply_markup: backKb() }
    );
  }
});


bot.command("keys", async (ctx) => {
  if (typeof ADMIN_ID !== "undefined" && ADMIN_ID && String(ctx.from?.id) !== String(ADMIN_ID)) return;
  if (!GKEYS.length) return ctx.reply("❌ Hech qanday Gemini API kaliti ulanmagan.");
  const msg = await ctx.reply(`🔍 ${GKEYS.length} ta Gemini API kaliti tekshirilmoqda...`);
  const results = [];
  for (let i = 0; i < GKEYS.length; i++) {
    const k = GKEYS[i];
    const masked = k.slice(0, 6) + "..." + k.slice(-4);
    const t0 = Date.now();
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": k },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "ok" }] }],
          generationConfig: { maxOutputTokens: 5 },
        }),
      });
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      if (r.ok) {
        results.push(`✅ <b>Kalit #${i + 1}</b> (<code>${masked}</code>) — Ishlayapti (${sec}s)`);
      } else if (r.status === 429) {
        results.push(`⏳ <b>Kalit #${i + 1}</b> (<code>${masked}</code>) — Limit tugagan (429)`);
      } else {
        const d = await r.json().catch(() => ({}));
        const reason = d.error?.message?.slice(0, 45) || `HTTP ${r.status}`;
        results.push(`❌ <b>Kalit #${i + 1}</b> (<code>${masked}</code>) — Xato: ${reason}`);
      }
    } catch (e) {
      results.push(`❌ <b>Kalit #${i + 1}</b> (<code>${masked}</code>) — Ulanish xatosi`);
    }
  }
  await ctx.api.editMessageText(
    ctx.chat.id,
    msg.message_id,
    `🔑 <b>Gemini API kalitlari holati (${GKEYS.length} ta):</b>\n\n` + results.join("\n"),
    { parse_mode: "HTML" }
  );
});




const quizSessions = new Map();
const pollToUser = new Map();

async function ensureQuizTable() {
  if (!pool) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS quiz_bank (
        id SERIAL PRIMARY KEY,
        code_key TEXT NOT NULL,
        question TEXT NOT NULL UNIQUE,
        options JSONB NOT NULL,
        correct_id INT NOT NULL,
        explanation TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
  } catch (e) {
    console.error("quiz_bank jadval xatosi:", e.message);
  }
}
ensureQuizTable();

async function getQuizQuestion(codeKey, usedIds = []) {
  const keys = codeKey === "all" ? Object.keys(NAMES) : [codeKey];
  const pickedKey = keys[Math.floor(Math.random() * keys.length)];
  const codeName = NAMES[pickedKey] || "O'zbekiston kodeksi";

  // 1. Bazada shu kodeks bo'yicha 200 tadan kam savol bo'lsa, 40% ehtimol bilan yangi savol tuzib bazani boyitish
  let forceNew = false;
  if (pool && codeKey !== "all") {
    try {
      const cnt = await pool.query("SELECT COUNT(*)::int AS c FROM quiz_bank WHERE code_key = $1", [pickedKey]);
      if ((cnt.rows[0]?.c || 0) < 200 && Math.random() < 0.4) forceNew = true;
    } catch {}
  }

  // Avval Neon Postgres bazasidan tayyor savol qidirish
  if (pool && !forceNew) {
    try {
      const qRes = codeKey === "all"
        ? await pool.query(
            "SELECT * FROM quiz_bank WHERE NOT (id = ANY($1::int[])) ORDER BY RANDOM() LIMIT 1",
            [usedIds.length ? usedIds : [0]]
          )
        : await pool.query(
            "SELECT * FROM quiz_bank WHERE code_key = $1 AND NOT (id = ANY($2::int[])) ORDER BY RANDOM() LIMIT 1",
            [pickedKey, usedIds.length ? usedIds : [0]]
          );
      if (qRes.rows.length) {
        const row = qRes.rows[0];
        return {
          dbId: row.id,
          codeName: NAMES[row.code_key] || codeName,
          q: row.question,
          opts: typeof row.options === "string" ? JSON.parse(row.options) : row.options,
          ans: row.correct_id,
          exp: row.explanation,
        };
      }
    } catch {}
  }

  // 2. Bazada savol tugagan bo'lsa, Gemini orqali yangisini tuzish va bazaga saqlash
  const fs = require("fs");
  const filePath = `kodeks/${pickedKey}.txt`;
  let sampleArticle = "";
  try {
    if (fs.existsSync(filePath)) {
      const arts = fs.readFileSync(filePath, "utf8")
        .split(/\n(?=\d+(?:-\d+)?-modda\.)/)
        .filter(a => a.length > 120 && a.length < 2500);
      if (arts.length) sampleArticle = arts[Math.floor(Math.random() * arts.length)];
    }
  } catch {}

  const sys =
    "Sen O'zbekiston qonunchiligi bo'yicha test tuzuvchi ekspertsan. " +
    "Berilgan kodeks moddasi asosida 1 ta aniq va mantiqiy test savoli tuz. " +
    "Faqat quyidagi JSON formatda javob ber, boshqa hech narsa yozma:\n" +
    '{"q":"Savol matni (maks 250 belgi)","opts":["Variant A","Variant B","Variant C","Variant D"],"ans":0,"exp":"To\'g\'ri javob izohi va modda raqami (maks 180 belgi)"}';

  const prompt = sampleArticle
    ? `KODEKS: ${codeName}\nMODDA MATNI:\n${sampleArticle}`
    : `KODEKS: ${codeName} bo'yicha muhim moddalardan biriga oid test savoli tuz.`;

  for (let i = 0; i < GKEYS.length; i++) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": GKEYS[i] },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sys }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.6, responseMimeType: "application/json" },
        }),
      });
      if (!r.ok) continue;
      const data = await r.json();
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
      if (parsed.q && Array.isArray(parsed.opts) && parsed.opts.length === 4 && typeof parsed.ans === "number") {
        const cleanQ = String(parsed.q).slice(0, 290);
        const cleanOpts = parsed.opts.map(o => String(o).slice(0, 95));
        const cleanAns = Math.min(3, Math.max(0, parsed.ans));
        const cleanExp = String(parsed.exp || codeName).slice(0, 195);

        let dbId = null;
        if (pool) {
          try {
            const ins = await pool.query(
              "INSERT INTO quiz_bank (code_key, question, options, correct_id, explanation) VALUES ($1, $2, $3::jsonb, $4, $5) ON CONFLICT (question) DO NOTHING RETURNING id",
              [pickedKey, cleanQ, JSON.stringify(cleanOpts), cleanAns, cleanExp]
            );
            if (ins.rows.length) dbId = ins.rows[0].id;
          } catch {}
        }
        return { dbId, codeName, q: cleanQ, opts: cleanOpts, ans: cleanAns, exp: cleanExp };
      }
    } catch {}
  }
  return null;
}

async function sendNextQuizStep(userId, chatId) {
  const st = quizSessions.get(userId);
  if (!st) return;

  if (st.current >= st.total) {
    quizSessions.delete(userId);
    const pct = Math.round((st.score / st.total) * 100);
    const grade =
      pct >= 90 ? "🏆 A'lo daraja! Haqiqiy huquqshunos!" :
      pct >= 70 ? "👏 Yaxshi natija! Bilimingiz mustahkam." :
      pct >= 50 ? "📘 Qoniqarli, yana biroz mashq qiling." :
      "📚 Kodekslarni ko'proq o'qib, qayta urinib ko'ring!";
    return bot.api.sendMessage(
      chatId,
      `🏁 <b>25 talik test yakunlandi!</b>\n\n` +
      `📊 <b>Natijangiz:</b> ${st.total} tadan <b>${st.score}</b> ta to'g'ri (${pct}%)\n` +
      `${grade}`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("🔄 Yana 25 ta test", `quiz:${st.codeKey}`)
          .text("📚 Boshqa kodeks", "quizmenu"),
      }
    );
  }

  const quiz = await getQuizQuestion(st.codeKey, st.usedIds);
  if (!quiz) {
    quizSessions.delete(userId);
    return bot.api.sendMessage(chatId, "⚠️ Savol yuklashda xatolik yuz berdi, qayta urinib ko'ring.");
  }

  st.current += 1;
  st.expectedAns = quiz.ans;
  if (quiz.dbId) st.usedIds.push(quiz.dbId);

  const prefix = `[${st.current}/${st.total}] `;
  const qText = (prefix + quiz.q).slice(0, 300);

  const sent = await bot.api.sendPoll(chatId, qText, quiz.opts, {
    type: "quiz",
    correct_option_id: quiz.ans,
    explanation: `📚 ${quiz.codeName}: ${quiz.exp}`,
    is_anonymous: false,
    reply_markup: new InlineKeyboard().text("🛑 Testni to'xtatish", "quizstop"),
  });

  pollToUser.set(sent.poll.id, userId);
}

const showQuizMenu = async (ctx) => {
  let countInfo = "";
  if (pool) {
    try {
      const r = await pool.query("SELECT COUNT(*)::int AS c FROM quiz_bank");
      if (r.rows[0]?.c) countInfo = `\n💾 <i>Bazadagi tayyor savollar: ${r.rows[0].c} ta</i>`;
    } catch {}
  }
  const kb = new InlineKeyboard();
  const entries = Object.entries(NAMES);
  entries.forEach(([k, v], idx) => {
    kb.text(`📕 ${v}`, `quiz:${k}`);
    if (idx % 2 === 1) kb.row();
  });
  if (entries.length % 2 === 1) kb.row();
  kb.text("🎲 Aralash (barcha kodekslar)", "quiz:all").row().text("🏠 Asosiy menyu", "home");
  return ctx.reply(
    `🧠 <b>Huquqiy test (25 ta savol)</b>\nQaysi kodeks bo'yicha bilimingizni sinab ko'ramiz?${countInfo}`,
    { parse_mode: "HTML", reply_markup: kb }
  );
};

bot.hears("🧠 Huquqiy test", showQuizMenu);

bot.on("poll_answer", async (ctx) => {
  const ans = ctx.pollAnswer;
  const userId = ans.user?.id || pollToUser.get(ans.poll_id);
  if (!userId) return;
  pollToUser.delete(ans.poll_id);

  const st = quizSessions.get(userId);
  if (!st) return;

  if (ans.option_ids?.includes(st.expectedAns)) {
    st.score += 1;
  }
  await sendNextQuizStep(userId, st.chatId);
});


bot.command(["send", "broadcast"], async (ctx) => {
  if (!ADMIN_ID || String(ctx.from?.id) !== String(ADMIN_ID)) return;
  if (!pool) return ctx.reply("❌ Postgres bazasi ulanmagan.");

  const text = (ctx.match || "").trim();
  const replyMsg = ctx.message?.reply_to_message;

  if (!text && !replyMsg) {
    return ctx.reply(
      "📢 <b>Hamma foydalanuvchilarga xabar yuborish:</b>\n\n" +
      "1️⃣ <b>Matn yuborish:</b>\n<code>/send Assalomu alaykum! Botimiz yangilandi.</code>\n\n" +
      "2️⃣ <b>Rasm, video yoki tugmali post yuborish:</b>\nPostni botga yuboring va unga <b>reply (javob)</b> qilib <code>/send</code> deb yozing.",
      { parse_mode: "HTML" }
    );
  }

  const res = await pool.query("SELECT chat_id FROM bot_users");
  const users = res.rows.map((r) => r.chat_id).filter(Boolean);
  if (!users.length) return ctx.reply("📭 Bazada hali foydalanuvchilar yo'q.");

  const statusMsg = await ctx.reply(`⏳ <b>${users.length} ta</b> foydalanuvchiga yuborish boshlandi...`, { parse_mode: "HTML" });

  let sent = 0;
  let failed = 0;

  for (const chatId of users) {
    try {
      if (replyMsg) {
        await ctx.api.copyMessage(chatId, ctx.chat.id, replyMsg.message_id);
      } else {
        await ctx.api.sendMessage(chatId, text, { parse_mode: "HTML" }).catch(() =>
          ctx.api.sendMessage(chatId, text)
        );
      }
      sent++;
    } catch {
      failed++;
    }
    await new Promise((r) => setTimeout(r, 40));
  }

  await ctx.api.editMessageText(
    ctx.chat.id,
    statusMsg.message_id,
    `✅ <b>Xabar tarqatish yakunlandi!</b>\n\n📨 Yetib bordi: <b>${sent} ta</b>\n🚫 Bloklagan / xato: <b>${failed} ta</b>\n👥 Jami baza: <b>${users.length} ta</b>`,
    { parse_mode: "HTML" }
  ).catch(() => {});
});


const TAVILY_API_KEY = process.env.TAVILY_API_KEY || "";

async function searchTavily(query) {
  if (!TAVILY_API_KEY) return null;
  try {
    const resp = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: TAVILY_API_KEY,
        query: "O'zbekiston qonunchiligi lex.uz " + query,
        search_depth: "basic",
        include_answer: true,
        max_results: 4
      })
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const snippets = (data.results || [])
      .map((r, i) => `${i + 1}. ${r.title}\nManba: ${r.url}\nMazmuni: ${r.content}`)
      .join("\n\n");
    return {
      answer: data.answer || "",
      snippets,
      links: (data.results || []).slice(0, 3).map((r) => `🔗 <a href="${r.url}">${r.title}</a>`).join("\n")
    };
  } catch (e) {
    console.error("Tavily xato:", e.message);
    return null;
  }
}

bot.command(["qonun", "yangilik"], async (ctx) => {
  const q = (ctx.match || "").trim();
  if (!q) {
    return ctx.reply(
      "🌐 <b>Yangi qaror va farmonlarni internetdan qidirish:</b>\n\n" +
      "Misol uchun yozing:\n<code>/qonun 2026 yilgi yangi soliq imtiyozlari</code>\n<code>/yangilik talabalar uchun ta'lim krediti qarori</code>",
      { parse_mode: "HTML" }
    );
  }
  if (!TAVILY_API_KEY) {
    return ctx.reply("⚠️ Render Environment bo'limida <code>TAVILY_API_KEY</code> hali kiritilmagan.", { parse_mode: "HTML" });
  }

  const waitMsg = await ctx.reply("🔎 <i>Lex.uz va rasmiy manbalardan qidirilmoqda...</i>", { parse_mode: "HTML" });
  const tv = await searchTavily(q);
  if (!tv || !tv.snippets) {
    return ctx.api.editMessageText(ctx.chat.id, waitMsg.message_id, "❌ Internetdan mos rasmiy hujjat topilmadi. So'rovni biroz boshqacha yozib ko'ring.");
  }

  let aiSummary = "";
  if (typeof GKEYS !== "undefined" && GKEYS.length && typeof geminiCall === "function") {
    try {
      const prompt = `Foydalanuvchi savoli: "${q}"\n\nInternetdan (lex.uz va rasmiy manbalardan) topilgan ma'lumotlar:\n${tv.snippets}\n\nShu ma'lumotlar asosida o'zbek tilida aniq, tushunarli va qisqa yuridik xulosa ber (agar qaror/farmon raqami va sanasi bo'lsa albatta ko'rsat).`;
      const out = await geminiCall(GKEYS[0], "Sen O'zbekiston qonunchiligi bo'yicha yordamchisan.", [{ role: "user", parts: [{ text: prompt }] }], false);
      aiSummary = out?.text || "";
    } catch {}
  }

  const finalReply =
    `🌐 <b>Internet qidiruvi natijasi:</b>\n\n` +
    (aiSummary ? aiSummary + "\n\n" : (tv.answer ? tv.answer + "\n\n" : "")) +
    `📚 <b>Rasmiy manbalar:</b>\n${tv.links}`;

  await ctx.api.editMessageText(ctx.chat.id, waitMsg.message_id, finalReply.slice(0, 4000), {
    parse_mode: "HTML",
    disable_web_page_preview: true
  }).catch(() => {});
});


async function solveKazusWithAI(kazusText, imageBase64 = null, mimeType = "image/jpeg") {
  // 1. Agar matn bo'lsa, avval 9 ta kodeks bazasidan tegishli moddalarni qidirish
  let arts = [];
  if (kazusText && typeof searchLocalCodes === "function") {
    try { arts = searchLocalCodes(kazusText, null, 4) || []; } catch {}
  }
  const ctxText = arts.length
    ? arts.map((a) => `[${NAMES[a.k] || a.k}, ${a.num}-modda]\n${a.text.slice(0, 1800)}`).join("\n\n---\n\n")
    : "(Bazadan aniq modda avtomatik ajratilmadi — O'zbekiston Respublikasining amaldagi kodekslariga tayanib javob ber)";

  const sys =
    "Sen O'zbekiston Respublikasi qonunchiligi bo'yicha professional huquqshunos va kazus tahlilchisisan. " +
    "Javobni o'zbek tilida (lotin yozuvida), aniq, mantiqiy va tushunarli qilib quyidagi 4 bo'limda ber:\n" +
    "1️⃣ <b>Huquqiy munosabat turi:</b> (qaysi huquq sohasiga kirishi)\n" +
    "2️⃣ <b>Qo'llaniladigan qonun va moddalar:</b> (aniq kodeks nomi va modda raqamlari)\n" +
    "3️⃣ <b>Huquqiy tahlil va asoslantirish:</b> (vaziyatning har bir detalini moddalar bilan bog'lab tushuntirish)\n" +
    "4️⃣ <b>Yakuniy huquqiy xulosa (qaror):</b> (kim haq, nima chora ko'riladi yoki qanday yo'l tutish kerak).\n" +
    "Faqat HTML teglardan (<b>, <i>) foydalan, Markdown (** yoki ##) ishlatma.";

  const parts = [];
  if (imageBase64) {
    parts.push({ inlineData: { mimeType, data: imageBase64 } });
    parts.push({
      text: (kazusText ? `Foydalanuvchi izohi: ${kazusText}\n\n` : "") +
            `Rasmdagi kazus yoki huquqiy hujjat matnini diqqat bilan o'qi va O'zbekiston qonunchiligi asosida to'liq yuridik yechim ber.\n\nQo'shimcha kodeks ma'lumotlari:\n${ctxText}`
    });
  } else {
    parts.push({
      text: `Kazus matni:\n${kazusText}\n\nBazadan topilgan moddalar:\n${ctxText}`
    });
  }

  let lastErr = "Gemini javob bermadi";
  for (let i = 0; i < GKEYS.length; i++) {
    try {
      const out = await geminiCall(GKEYS[i], sys, [{ role: "user", parts }], false);
      if (out?.text) return out.text;
    } catch (e) {
      lastErr = e.message;
    }
  }
  throw new Error(lastErr);
}

bot.command("kazus", async (ctx) => {
  const text = (ctx.match || "").trim();
  if (!text) {
    return ctx.reply(
      "⚖️ <b>Kazus yechuvchi (Matn + Rasm AI):</b>\n\n" +
      "1️⃣ <b>Matn orqali:</b>\n<code>/kazus Fuqaro A ish beruvchi roziligisiz 4 kun ishga chiqmadi. Ish beruvchi uni qaysi modda bilan ishdan bo'shata oladi?</code>\n\n" +
      "2️⃣ <b>Rasm orqali:</b>\nKitobdagi kazus yoki hujjat rasmini shunchaki botga yuboring — AI o'zi o'qib, yechimini chiqarib beradi!",
      { parse_mode: "HTML" }
    );
  }
  const wait = await ctx.reply("⚖️ <i>Kazus tahlil qilinmoqda va kodeks moddalari tekshirilmoqda...</i>", { parse_mode: "HTML" });
  try {
    const ans = await solveKazusWithAI(text);
    await ctx.api.editMessageText(ctx.chat.id, wait.message_id, ans.slice(0, 4000), { parse_mode: "HTML" })
      .catch(() => ctx.api.editMessageText(ctx.chat.id, wait.message_id, ans.replace(/<[^>]+>/g, "").slice(0, 4000)));
  } catch (e) {
    await ctx.api.editMessageText(ctx.chat.id, wait.message_id, "⚠️ Xatolik yuz berdi: " + e.message);
  }
});

bot.on("message:photo", async (ctx) => {
  const photos = ctx.message.photo || [];
  if (!photos.length) return;
  const bestPhoto = photos[photos.length - 1];
  const caption = (ctx.message.caption || "").trim();

  const wait = await ctx.reply("📸 <i>Rasm o'qilmoqda va yuridik tahlil tayyorlanmoqda...</i>", { parse_mode: "HTML" });
  try {
    const file = await ctx.api.getFile(bestPhoto.file_id);
    const tok = ctx.api.token || process.env.BOT_TOKEN || process.env.TOKEN;
    const fileUrl = `https://api.telegram.org/file/bot${tok}/${file.file_path}`;
    const resp = await fetch(fileUrl);
    if (!resp.ok) throw new Error("Rasmni yuklab bo'lmadi");
    const arrBuf = await resp.arrayBuffer();
    const base64 = Buffer.from(arrBuf).toString("base64");

    const ans = await solveKazusWithAI(caption, base64, "image/jpeg");
    await ctx.api.editMessageText(ctx.chat.id, wait.message_id, ans.slice(0, 4000), { parse_mode: "HTML" })
      .catch(() => ctx.api.editMessageText(ctx.chat.id, wait.message_id, ans.replace(/<[^>]+>/g, "").slice(0, 4000)));
  } catch (e) {
    await ctx.api.editMessageText(ctx.chat.id, wait.message_id, "⚠️ Rasmni tahlil qilishda xatolik: " + e.message);
  }
});

bot.on("message:web_app_data", async (ctx) => {
  const data = ctx.message.web_app_data?.data?.trim();
  if (!data) return;
  if (data === "📝 Hujjat shabloni") return showDocMenu(ctx);
  if (data === "🧠 Huquqiy test") return showQuizMenu(ctx);
  return handleQuery(ctx, data);
});

bot.on("message:text", async (ctx) => {
  const t = ctx.message.text.trim();
  if (t.startsWith("/")) return;
  const activeDoc = docMode.get(ctx.chat.id);
  if (activeDoc) {
    docMode.delete(ctx.chat.id);
    trackUser(ctx, true);
    await ctx.api.sendChatAction(ctx.chat.id, "typing");
    const docText = await generateDoc(activeDoc, t);
    if (!docText) {
      return ctx.reply("Hozir hujjat tuzib bo'lmadi, birozdan keyin qayta urinib ko'ring.", { reply_markup: MAIN });
    }
    const kb = new InlineKeyboard().text("📝 Yana hujjat tuzish", "docmenu").text("📚 Kodekslar", "menu");
    await reply2(ctx, `📄 <b>Tayyor ${DOC_TYPES[activeDoc]} shabloni:</b>\n\n${docText}` + NOTE, kb);
    const docxBuf = await buildDocxBuffer(DOC_TYPES[activeDoc], docText);
    return ctx.replyWithDocument(new InputFile(docxBuf, `${activeDoc}_shablon.docx`), {
      caption: `📘 ${DOC_TYPES[activeDoc]} (Microsoft Word .docx, Times New Roman 14 pt). Kvadrat qavslar [ ... ] ichidagi joylarni to'ldirib chop etishingiz mumkin.`,
    });
  }
  await handleQuery(ctx, t);
});

bot.api
  .setMyCommands([
    { command: "start", description: "Botni boshlash" },
    { command: "menu", description: "Kodekslar menyusi" },
    { command: "help", description: "Yordam" },
  ])
  .catch(() => {});

const PORT = process.env.PORT || 3000;
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL;
if (PUBLIC_URL) {
  const SECRET = process.env.WEBHOOK_SECRET || undefined;
  const handle = webhookCallback(bot, "http", { secretToken: SECRET, timeoutMilliseconds: 8000, onTimeout: "return" });
  bot.init().then(() => {
    http
      .createServer((req, res) => {
        if (req.method === "GET" && (req.url === "/app" || req.url.startsWith("/app?"))) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          return res.end(require("fs").readFileSync(require("path").join(__dirname, "public", "index.html"), "utf8"));
        }
        
        // --- MINI APP REST API ---
        if (req.method === "POST" && req.url === "/api/ask") {
          let body = "";
          req.on("data", (c) => (body += c));
          req.on("end", async () => {
            try {
              const { query, kodeks } = JSON.parse(body || "{}");
              const rawQ = String(query || "").trim();
              if (!rawQ) {
                res.writeHead(400, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ ok: false, error: "Savol kiriting" }));
              }
              const qNum = norm(rawQ).replace(/-?\s*modda/, "").trim();
              const keys = kodeks && KODEKS[kodeks] ? [kodeks] : Object.keys(KODEKS);
              const hits = [];
              for (const kk of keys) {
                if (KODEKS[kk] && KODEKS[kk][qNum]) {
                  hits.push({ kodeks: NAMES[kk], modda: qNum, text: KODEKS[kk][qNum].text });
                }
              }
              if (hits.length > 0) {
                res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
                return res.end(JSON.stringify({ ok: true, type: "article", hits }));
              }
              // Agar modda raqami bo'lmasa, matn bo'yicha kodekslardan qidirish
              const kw = rawQ.toLowerCase();
              const searchHits = [];
              for (const kk of keys) {
                for (const [mNum, obj] of Object.entries(KODEKS[kk] || {})) {
                  if (obj.text.toLowerCase().includes(kw)) {
                    searchHits.push({ kodeks: NAMES[kk], modda: mNum, text: obj.text.slice(0, 900) + (obj.text.length > 900 ? "..." : "") });
                    if (searchHits.length >= 6) break;
                  }
                }
                if (searchHits.length >= 6) break;
              }
              res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
              return res.end(JSON.stringify({ ok: true, type: "search", hits: searchHits }));
            } catch (e) {
              res.writeHead(500, { "Content-Type": "application/json" });
              return res.end(JSON.stringify({ ok: false, error: e.message }));
            }
          });
          return;
        }
        if (req.method === "GET" && req.url.startsWith("/api/quiz")) {
          (async () => {
            try {
              const urlObj = new URL(req.url, "http://localhost");
              const k = urlObj.searchParams.get("kodeks") || "all";
              const targetCount = 10;
              const questions = [];
              const usedIds = [];

              // 1. Avval Postgres quiz_bank bazasidan mavjud tayyor savollarni tezkor olish
              if (typeof pool !== "undefined" && pool) {
                const dbRes = k !== "all"
                  ? await pool.query("SELECT id, question, options, correct_id, explanation FROM quiz_bank WHERE code_key = $1 ORDER BY RANDOM() LIMIT $2", [k, targetCount])
                  : await pool.query("SELECT id, question, options, correct_id, explanation FROM quiz_bank ORDER BY RANDOM() LIMIT $1", [targetCount]);
                for (const r of dbRes.rows || []) {
                  usedIds.push(r.id);
                  questions.push({
                    q: r.question,
                    options: typeof r.options === "string" ? JSON.parse(r.options) : r.options,
                    answer: Number(r.correct_id),
                    exp: r.explanation || ""
                  });
                }
              }

              // 2. Agar bazadagi savollar 10 taga yetmasa, qolganini Gemini (getQuizQuestion) orqali tuzish
              let attempts = 0;
              while (questions.length < targetCount && attempts < 12) {
                attempts++;
                const item = await getQuizQuestion(k, usedIds);
                if (item && item.q && Array.isArray(item.opts)) {
                  if (item.dbId) usedIds.push(item.dbId);
                  questions.push({
                    q: item.q,
                    options: item.opts,
                    answer: Number(item.ans),
                    exp: item.exp || ""
                  });
                }
              }

              res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
              return res.end(JSON.stringify({ ok: true, questions }));
            } catch (e) {
              res.writeHead(500, { "Content-Type": "application/json" });
              return res.end(JSON.stringify({ ok: false, error: e.message }));
            }
          })();
          return;
        }

        if (req.method === "POST" && req.url === "/webhook") return handle(req, res);
        res.writeHead(200);
        res.end("ok");
      })
      .listen(PORT, async () => {
        await bot.api.setWebhook(PUBLIC_URL + "/webhook", { ...(SECRET ? { secret_token: SECRET } : {}), allowed_updates: ["message", "callback_query", "poll_answer"] });
        console.log("webhook:", PUBLIC_URL);
      });
  });
} else {
  bot.start();
}

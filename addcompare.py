s = open("bot.js", encoding="utf-8").read()

def rep(old, new, count=1):
    global s
    assert s.count(old) == count, f"topilmadi ({s.count(old)} ta): " + old[:60]
    s = s.replace(old, new)

rep(".map(([, num, text]) => ({ k, num, text }))", ".map(([s, num, text]) => ({ k, num, text, s }))")
rep("arts.push(...find(kk, search, k ? 7 : 3));",
    "arts.push(...find(kk, search, k ? 7 : 4));\n  arts.sort((a, b) => b.s - a.s);\n  arts.splice(k ? 7 : 8);")
rep("a.text.slice(0, 3500)", "a.text.slice(0, 2500)")

rep('bot.command("aitest", async (ctx) => {', r'''bot.command("compare", async (ctx) => {
  if (!ADMIN_ID || ctx.from?.id !== ADMIN_ID) return;
  const question = (ctx.match || "").trim();
  if (!question)
    return ctx.reply("Foydalanish: /compare savolingiz\nMasalan: /compare Xodimni ishdan bo'shatish asoslari qanday?");
  await ctx.reply("⏳ Uchala AI'ga bir xil savol va bir xil moddalar yuborildi, javoblarni kuting...");

  let search = question;
  try {
    const extra = await Promise.race([expandQuery(question), new Promise((r) => setTimeout(() => r(""), 6000))]);
    if (extra) search = question + " " + extra;
  } catch {}
  const arts = [];
  for (const kk of Object.keys(KODEKS)) arts.push(...find(kk, search, 4));
  arts.sort((a, b) => b.s - a.s);
  arts.splice(8);

  const ctxText = arts.length
    ? arts.map((a) => `[${NAMES[a.k]}, ${a.num}-modda]\n${a.text.slice(0, 2500)}`).join("\n\n---\n\n")
    : "(Bazadan mos modda topilmadi)";
  const sys =
    "Sen O'zbekiston qonunchiligi bo'yicha yuridik yordamchisan. O'zbek tilida (lotin yozuvida) javob ber. " +
    "Tuzilishi: 1) qisqa asosiy javob; 2) huquqiy asos (kodeks va modda raqami); 3) amaliy jihatlar; 4) tavsiya. " +
    "Berilgan modda matnlariga tayan, o'zingdan modda yoki qonun to'qima. Markdown va HTML belgilarini ishlatma. Taxminan 250-400 so'z.";
  const userPrompt = `MODDALAR:\n${ctxText}\n\nSAVOL: ${question}`;
  const contents = [{ role: "user", parts: [{ text: userPrompt }] }];

  const run = async (fn) => {
    const t = Date.now();
    try {
      const text = await fn();
      return { ok: !!text, text, err: "bo'sh javob", ms: Date.now() - t };
    } catch (e) {
      return { ok: false, err: String(e.message).slice(0, 200), ms: Date.now() - t };
    }
  };

  const [gr, qr, orr] = await Promise.all([
    run(async () => {
      if (!GKEYS.length) throw new Error("kalit yo'q");
      let out;
      try {
        out = await geminiCall(GKEYS[0], sys + " Kerak bo'lsa internetdan qidirib to'ldir.", contents, true);
      } catch {
        out = await geminiCall(GKEYS[0], sys, contents, false);
      }
      return out.text + (out.srcs.length ? "\n\n🌐 Manbalar: " + out.srcs.join(", ") : "");
    }),
    run(async () => {
      if (!GROQ_KEY) throw new Error("kalit yo'q");
      return callOpenAICompat("https://api.groq.com/openai/v1/chat/completions", GROQ_KEY, GROQ_MODELS[0], sys, [], userPrompt);
    }),
    run(async () => {
      if (!OR_KEY) throw new Error("kalit yo'q");
      return callOpenAICompat("https://openrouter.ai/api/v1/chat/completions", OR_KEY, OR_MODELS[0], sys, [], userPrompt, { "HTTP-Referer": "https://lex.uz", "X-Title": "Yuridik Bot" });
    }),
  ]);

  await ctx.reply("📎 Ishlatilgan moddalar: " + (arts.map((a) => `${NAMES[a.k]} ${a.num}`).join("; ") || "yo'q"));
  const clean = (t) => String(t || "").replace(/<[^>]+>/g, "").trim();
  for (const [title, r] of [["🔷 Gemini (internet bilan)", gr], ["⚡ Groq (" + GROQ_MODELS[0] + ")", qr], ["🌐 OpenRouter (" + OR_MODELS[0] + ")", orr]]) {
    const head = `${title} — ${(r.ms / 1000).toFixed(1)} s${r.ok ? "" : " ❌"}`;
    await ctx.reply((head + "\n\n" + (r.ok ? clean(r.text) : r.err)).slice(0, 3900));
  }
});

bot.command("aitest", async (ctx) => {''')

open("bot.js", "w", encoding="utf-8").write(s)
print("yamoq qo'llandi")

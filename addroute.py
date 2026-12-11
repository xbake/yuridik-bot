s = open("bot.js", encoding="utf-8").read()

def rep(old, new, count=1):
    global s
    assert s.count(old) == count, f"topilmadi ({s.count(old)} ta): " + old[:60]
    s = s.replace(old, new)

rep("async function expandQuery(", r'''function parseRoute(extra) {
  const m = (extra || "").match(/KODEKS:\s*([^\n]*)/i);
  const routed = m ? m[1].toLowerCase().split(/[^a-z]+/).filter((x) => KODEKS[x]) : [];
  return { routed, kw: (extra || "").replace(/KODEKS:[^\n]*/i, "").trim() };
}

async function expandQuery(''')

rep("Faqat so'zlarni probel bilan ajratib, lotin yozuvida yoz. Boshqa hech narsa yozma.",
    "Javobni aynan 2 qatorda ber. 1-qator: KODEKS: va savolga eng mos 1-2 ta kodeks kaliti vergul bilan (mehnat, fuqarolik, jk, jpk, oila, soliq, mjtk, fpk, ipk; jk=Jinoyat, jpk=Jinoyat-protsessual, mjtk=Ma'muriy javobgarlik, fpk=Fuqarolik protsessual, ipk=Iqtisodiy protsessual). 2-qator: kalit so'zlar probel bilan, lotin yozuvida. Boshqa hech narsa yozma.")

rep("O'zingdan qonun yoki modda raqami to'qima, ishonching komil bo'lmasa shuni ayt. ",
    "O'zingdan qonun yoki modda raqami to'qima, ishonching komil bo'lmasa shuni ayt. Savolga aloqador bo'lmagan modda matnlarini ishlatma va javobda tilga olma. Modda raqamini faqat berilgan ro'yxatdagi kodeks nomi bilan ko'rsat. ")

rep("let search = text;", "let search = text;\n  let routed = [];")
rep('if (extra) search = text + " " + extra;',
    'if (extra) { const r = parseRoute(extra); routed = r.routed; search = text + " " + r.kw; }')
rep("for (const kk of keys) arts.push(...find(kk, search, k ? 7 : 4));",
    "const useKeys = k ? [k] : routed.length ? routed.slice(0, 2) : keys;\n  useKeys.forEach((kk, i) => arts.push(...find(kk, search, k ? 7 : routed.length ? (i === 0 ? 6 : 3) : 1)));")
rep("arts.sort((a, b) => b.s - a.s);", "", 2)
rep("arts.splice(k ? 7 : 8);", "arts.splice(k ? 7 : 9);")

rep("let search = question;", "let search = question;\n  let routedC = [];")
rep('if (extra) search = question + " " + extra;',
    'if (extra) { const r = parseRoute(extra); routedC = r.routed; search = question + " " + r.kw; }')
rep("for (const kk of Object.keys(KODEKS)) arts.push(...find(kk, search, 4));",
    "const useKeys = routedC.length ? routedC.slice(0, 2) : Object.keys(KODEKS);\n  useKeys.forEach((kk, i) => arts.push(...find(kk, search, routedC.length ? (i === 0 ? 6 : 3) : 1)));")
rep("arts.splice(8);", "arts.splice(9);")

open("bot.js", "w", encoding="utf-8").write(s)
print("yamoq qo'llandi")

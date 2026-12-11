import os, re, subprocess
d = os.path.expanduser("~/storage/downloads/")
found = {}
for f in ["22.01.2018.doc", "24.01.2018.doc"]:
    subprocess.run(["python", "convert.py", d + f, "kodeks/tmp.txt"], check=True)
    txt = open("kodeks/tmp.txt", encoding="utf-8").read()
    head = txt[:1500].lower()
    pf = head.find("fuqarolik protsessual")
    pi = head.find("iqtisodiy protsessual")
    cands = [(p, k) for p, k in ((pf, "fpk"), (pi, "ipk")) if p >= 0]
    if not cands:
        print("Boshi:", txt[:300].replace("\n", " | "))
        raise SystemExit("Aniqlab bo'lmadi: " + f)
    key = min(cands)[1]
    os.replace("kodeks/tmp.txt", f"kodeks/{key}.txt")
    n = len(re.findall(r"^\d+(?:-\d+)?-modda\.", txt, re.M))
    found[key] = f
    print(f"{f} -> {key}.txt ({n} modda)")
    print("   boshi:", txt[:120].replace("\n", " | "))
assert set(found) == {"fpk", "ipk"}, "ikkalasi ham topilmadi"

s = open("bot.js", encoding="utf-8").read()
anchor = '  jpk: "Jinoyat-protsessual kodeks",\n'
assert s.count(anchor) == 1, "NAMES topilmadi"
add = ""
for key, name in [("fpk", "Fuqarolik protsessual kodeksi"), ("ipk", "Iqtisodiy protsessual kodeksi")]:
    if f"  {key}:" not in s:
        add += f'  {key}: "{name}",\n'
s = s.replace(anchor, anchor + add)
open("bot.js", "w", encoding="utf-8").write(s)
print("bot.js ga qo'shildi:", add.count("\n"), "ta")

import re, html, sys
src, dst = sys.argv[1], sys.argv[2]
b = open(src, "rb").read()
try:
    t = b.decode("utf-8")
except UnicodeDecodeError:
    t = b.decode("cp1251", errors="ignore")
t = re.sub(r"(?is)<(script|style).*?</\1>", "", t)
t = re.sub(r"(?i)</(div|p|h\d|tr|li)>|<br\s*/?>", "\n", t)
t = re.sub(r"<[^>]+>", "", t)
t = html.unescape(t)
t = re.sub(r"[ \t\xa0]+", " ", t)
t = re.sub(r"\n\s*\n+", "\n", t)
open(dst, "w", encoding="utf-8").write(t)
print("tayyor:", len(t), "belgi")

"""
联网核对 data/medical_knowledge.json 与 data/disease_trees.json 里的出处链接。

只检查“链接能打开、而且打开的就是这一篇”，不判断医学内容对不对；正文内容需要人工对照。

- 普通网页：HTTP 200、没有被跳回首页，且网页标题含有预期关键词才算通过；
- PubMed：网页会拦截程序访问，改用官方 E-utilities 接口核对编号是否存在；
- 网站拒绝程序访问（401/403/验证码）：列为“需人工点开”，不改动数据；
- 其他失败：列出来等人处理，不自动替换成别的链接。

用法（项目根目录）：python scripts/verify_knowledge_links.py [--write]
加 --write 时，把通过核对的链接的 checked_at 更新为今天。
"""

from __future__ import annotations

import datetime as dt
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KB_PATH = ROOT / "data" / "medical_knowledge.json"
TREES_PATH = ROOT / "data" / "disease_trees.json"
ESUMMARY = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id="
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
SITE_ROOTS = {"", "/", "/home", "/zh"}


def fetch(url: str) -> tuple[int, str, str]:
    """返回 (状态码, 最终网址, 正文)"""
    safe = urllib.parse.quote(url, safe=":/?&=%(),+")
    req = urllib.request.Request(safe, headers={"User-Agent": UA, "Accept-Language": "zh-CN,zh"})
    with urllib.request.urlopen(req, timeout=35) as resp:
        return resp.status, resp.geturl(), resp.read().decode("utf-8", "replace")


def keywords(name: str) -> list[str]:
    """从出处名称里取出应当出现在网页标题里的字样"""
    book = re.search(r"《(.+?)》", name)
    raw = book.group(1) if book else name.split("：", 1)[-1]
    raw = re.sub(r"[（(].*?[)）]", "", raw)
    return [p for p in re.split(r"[，、·\s]|概述|小知识", raw) if p]


def normalize(text: str) -> str:
    return re.sub(r"[\s，、（）()·—:：]", "", text)


def check(name: str, url: str) -> tuple[str, str]:
    """返回 (ok / manual / fail, 说明)"""
    try:
        pubmed = re.match(r"https://pubmed\.ncbi\.nlm\.nih\.gov/(\d+)/?$", url)
        if pubmed:
            _, _, body = fetch(ESUMMARY + pubmed.group(1))
            item = json.loads(body)["result"].get(pubmed.group(1), {})
            return ("ok", item["title"]) if item.get("title") else ("fail", "PubMed 查无此编号")
        status, final, body = fetch(url)
    except urllib.error.HTTPError as err:
        return ("manual" if err.code in (401, 403, 429) else "fail"), f"HTTP {err.code}"
    except Exception as err:  # 网络超时等
        return "fail", f"{type(err).__name__}: {err}"
    if status != 200:
        return "manual", f"HTTP {status}（可能是验证码页）"
    if urllib.parse.urlparse(final).path.rstrip("/") in SITE_ROOTS:
        return "fail", "被跳回网站首页"
    found = re.search(r"(?is)<title[^>]*>(.*?)</title>", body)
    title = html.unescape(found.group(1)).strip() if found else ""
    haystack = normalize(title)
    if any(normalize(k) in haystack for k in keywords(name)):
        return "ok", title
    return "manual", f"标题对不上：{title[:50]}"


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    write = "--write" in sys.argv[1:]
    today = dt.date.today().isoformat()
    kb = json.loads(KB_PATH.read_text(encoding="utf-8"))
    jobs = [(e["name"], r["name"], r["url"], r) for e in kb["entries"] for r in e["references"] if r.get("url")]
    trees = json.loads(TREES_PATH.read_text(encoding="utf-8"))["diseases"]
    jobs += [(t["name"], t["authority_source"], t["authority_url"], None) for t in trees if t["authority_url"]]

    cache: dict[str, tuple[str, str]] = {}
    counts = {"ok": 0, "manual": 0, "fail": 0}
    for disease, name, url, ref in jobs:
        if url not in cache:
            cache[url] = check(name, url)
            time.sleep(0.4)
        state, note = cache[url]
        counts[state] += 1
        if state == "ok" and ref is not None:
            ref["checked_at"] = today
        if state != "ok":
            print(f"[{'需人工点开' if state == 'manual' else '失败'}] {disease}｜{name}｜{url}｜{note}")

    print(f"共 {len(jobs)} 条：通过 {counts['ok']}，需人工点开 {counts['manual']}，失败 {counts['fail']}")
    if write and counts["fail"] == 0:
        kb["links_checked_at"] = today
        KB_PATH.write_text(json.dumps(kb, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 1 if counts["fail"] else 0


if __name__ == "__main__":
    raise SystemExit(main())

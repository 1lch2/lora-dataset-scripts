"""从仓库根目录检索专题、章节和已记录的实现路径。"""

import argparse
from pathlib import Path
import sys

sys.dont_write_bytecode = True
from feature_map import Section, Topic, read_topics, repo_path


def matches(terms: list[str], values: list[str]) -> dict[str, str]:
    """每个查询词只保留最短的一项依据，优先精确命中。"""
    found = {}
    for value in sorted(values, key=len):
        for term in terms:
            if term.casefold() in value.casefold():
                found.setdefault(term, value)
    return found


def excerpt(text: str, word: str) -> str:
    text = " ".join(text.split())
    start = max(0, text.casefold().find(word.casefold()) - 32)
    end = start + max(112, len(word) + 48)
    return ("…" if start else "") + text[start:end] + ("…" if end < len(text) else "")


def summary(topic: Topic) -> str:
    return f"{topic.id} | {topic.name} | {topic.doc.as_posix()}"


def reverse_lookup(topics: list[Topic], path: Path) -> bool:
    found = False
    for topic in topics:
        refs = ["首读入口"] if path in topic.entrypoints else []
        for section in topic.sections:
            lines = [str(link.line) for link in section.links if link.path == path]
            if lines:
                refs.append(f"{section.title or '概述'} (L{', L'.join(dict.fromkeys(lines))})")
        if refs:
            print(summary(topic))
            print("  " + " / ".join(refs))
            found = True
    return found


def best_paragraph(section: Section, terms: list[str], body_terms: set[str]):
    """仅补查指定词，同时用其余线索优先选择同段出现的结果。"""
    best, line, snippet = set(), section.line, ""
    for number, text in section.paragraphs:
        folded = text.casefold()
        hits = {term for term in terms if term.casefold() in folded}
        if len(hits) > len(best) and hits & body_terms:
            best, line = hits, number
            snippet = excerpt(text, next(t for t in terms if t in hits))
    return best, line, snippet


def search(topics: list[Topic], terms: list[str], body: bool) -> bool:
    # 先独立匹配两层索引。补查哪些词由所有专题共同决定，避免只搜到第一个领域。
    global_hits = {}
    sections = []
    missing = set(terms)
    for topic in topics:
        hits = matches(terms, [topic.id, topic.name, *topic.keywords])
        global_hits[topic.doc] = hits
        missing.difference_update(hits)
        for section in topic.sections:
            titles = matches(terms, [section.title])
            aliases = matches(terms, section.aliases)
            sections.append((topic, section, titles, aliases))
            missing.difference_update(titles, aliases)

    body_terms = set(terms) if body else missing
    results = []
    located = set()
    for topic, section, titles, aliases in sections:
        words = set(titles) | set(aliases)
        reasons = ["标题"] if titles else []
        if aliases:
            reasons.append("别名 " + "、".join(dict.fromkeys(aliases.values())))
        line, snippet = section.line, ""
        if body_terms:
            matched, line, snippet = best_paragraph(section, terms, body_terms)
            words.update(matched)
            if snippet:
                reasons.append("正文")
        if not words:
            continue
        located.add(topic.doc)
        extra = set(global_hits[topic.doc]) - words
        if extra:
            reasons.append("专题 " + "、".join(t for t in terms if t in extra))
        rank = (len(words) + len(extra), len(words), bool(titles or aliases))
        results.append((rank, topic, section, line, reasons, snippet))

    for topic in topics:
        hits = global_hits[topic.doc]
        if hits and topic.doc not in located:
            reason = "专题 " + "、".join(dict.fromkeys(hits.values()))
            results.append(((len(hits), 0, False), topic, None, 0, [reason], ""))

    results.sort(key=lambda row: row[0], reverse=True)
    for _, topic, section, line, reasons, snippet in results:
        label = f"{topic.name} | {topic.doc.as_posix()}"
        if section:
            label += f":{line} | {section.title or '概述'}"
        print(label + " | " + " / ".join(reasons))
        if snippet:
            print("  " + snippet)
        paths = section_paths(section, line if snippet else None) if section else topic.entrypoints
        if paths:
            print("  " + "、".join(p.as_posix() for p in paths[:2]))
    return bool(results)


def section_paths(section: Section, paragraph: int | None) -> list[Path]:
    # 正文命中只列同段链接，避免将相邻段落的实现误作本段依据。
    return list(dict.fromkeys(
        link.path for link in section.links
        if (paragraph is None or link.line == paragraph)
        and link.path.suffix.lower() not in ("", ".md", ".yaml", ".png", ".svg", ".webp")
    ))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("terms", nargs="*", help="一个或多个独立线索，按子串匹配")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--list", action="store_true", help="列出专题 ID、名称与路径")
    modes.add_argument("--path", help="按完整仓库相对路径反查，包括已删除的目标")
    modes.add_argument("--body", action="store_true", help="对全部检索词补查专题正文")
    args = parser.parse_args()
    terms = list(dict.fromkeys(t.strip() for t in args.terms if t.strip()))
    if (args.list or args.path) and terms:
        parser.error("请单独使用 --list、--path 路径或输入检索词")
    if not (terms or args.list or args.path):
        parser.error("请输入检索词，或使用 --list、--path 路径")
    topics, errors = read_topics()
    for error in errors:
        print(f"索引异常 {error}", file=sys.stderr)
    if args.list:
        for topic in topics:
            print(summary(topic))
    elif args.path:
        try:
            path = repo_path(args.path)
        except ValueError as exc:
            parser.error(str(exc))
        if not reverse_lookup(topics, path):
            print("没有已记录的路径引用，请另查源码调用方。")
    elif not search(topics, terms, args.body):
        print("未找到相关专题，请调整检索词或直接搜索源码。")
    return int(bool(errors))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    raise SystemExit(main())

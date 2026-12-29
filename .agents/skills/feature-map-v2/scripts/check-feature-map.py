"""检查功能导航结构，按需从指定 Git diff 找出应复核的引用。"""

import argparse
from collections import Counter, defaultdict
from pathlib import Path
import re
import subprocess
import sys

sys.dont_write_bytecode = True
from feature_map import INDEX, Topic, parse_document, read_topics


def duplicates(values):
    return [value for value, count in Counter(values).items() if count > 1]


def check_structure(topics: list[Topic], errors: list[str]) -> None:
    for key in duplicates(t.id for t in topics):
        errors.append(f"重复专题 ID {key}")
    for doc in duplicates(t.doc for t in topics):
        errors.append(f"专题被多个条目指向 {doc.as_posix()}")

    anchors = {t.doc: t.anchors for t in topics}
    for path in sorted(Path("docs/features").rglob("*.md")):
        if path not in anchors:
            errors.append(f"{path.as_posix()} 无法从总索引到达")

    for topic in topics:
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", topic.id):
            errors.append(f"专题 ID 应使用小写字母、数字和连字符 {topic.id}")
        for word in duplicates(w.strip().casefold() for w in topic.keywords):
            errors.append(f"{INDEX.as_posix()} [{topic.id}] 重复关键词 {word}")
        for path in topic.entrypoints:
            if not path.is_file():
                errors.append(f"[{topic.id}] 首读文件不存在 {path.as_posix()}")
        for section in topic.sections:
            for link in section.links:
                origin = f"{topic.doc.as_posix()}:{link.line}"
                path = link.path
                if not path.exists():
                    errors.append(f"{origin} 链接目标不存在 {path.as_posix()}")
                    continue
                if not link.fragment or path.suffix.lower() != ".md":
                    continue
                # 项目规范和其他说明文件也可能是章节链接的目标。
                if path not in anchors:
                    try:
                        _, anchors[path] = parse_document(path, errors)
                    except (OSError, ValueError) as exc:
                        errors.append(f"{origin} 无法读取 {path.as_posix()} {exc}")
                        continue
                if link.fragment not in anchors[path]:
                    errors.append(f"{origin} 未找到章节 {path.as_posix()}#{link.fragment}")


def git_diff(revision: str, *options: str) -> str:
    # 禁用重命名合并，使旧路径和新路径都能参与反查。
    result = subprocess.run(
        ["git", "diff", "--no-ext-diff", "--no-textconv", "--no-renames",
         "--no-color", *options, "--end-of-options", revision, "--"],
        capture_output=True, encoding="utf-8", errors="replace",
    )
    if result.returncode:
        raise ValueError(result.stderr.strip() or "读取 Git diff 失败")
    return result.stdout


def review_diff(topics: list[Topic], revision: str) -> None:
    changed = git_diff(revision, "--name-only", "-z").strip("\0").split("\0")
    paths = [Path(name) for name in changed if name]
    refs = defaultdict(set)
    for topic in topics:
        for path in [topic.doc, *topic.entrypoints]:
            refs[path].add(topic.id)
        for section in topic.sections:
            for link in section.links:
                # 每篇专题都有返回总索引的链接，不将它计入受影响的业务范围。
                if link.path != INDEX:
                    refs[link.path].add(topic.id)

    print(f"待复核线索（{revision}，{len(paths)} 个变更路径）")
    for path in paths:
        if path == INDEX:
            print(f"  {path.as_posix()} → 复核发生变化的索引项")
            continue
        names = "、".join(sorted(refs[path])) or "无直接引用"
        print(f"  {path.as_posix()} → {names}")

    # 只提示删除行中的声明名。移动、同名声明和仍存在的调用方由 Agent 判断。
    patch = git_diff(revision, "--unified=0")
    removed = set(re.findall(
        r"^-\s*(?:(?:export|default|declare|async)\s+)*"
        r"(?:function|class|interface|type|enum|const|def)\s+([A-Za-z_$][\w$]*)",
        patch, re.MULTILINE,
    ))
    old_paths = {p.as_posix() for p in paths if not p.exists()}
    if not removed and not old_paths:
        return
    for path in [INDEX, *(t.doc for t in topics if t.sections)]:
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8-sig")
        names = removed.intersection(re.findall(r"[A-Za-z_$][\w$]*", text))
        names.update(old for old in old_paths if old in text)
        if names:
            print(f"  {path.as_posix()} 仍提及 {', '.join(sorted(names))}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--diff", metavar="REV", help="附加反查，例如 HEAD 或 main..HEAD")
    args = parser.parse_args()
    topics, errors = read_topics()
    check_structure(topics, errors)
    entries = sum(len(t.entrypoints) for t in topics)
    links = sum(len(s.links) for t in topics for s in t.sections)
    print(f"检查 {len(topics)} 个专题，{entries} 个首读入口，{links} 处本地链接。")
    for error in errors:
        print(f"结构错误 {error}", file=sys.stderr)
    if args.diff:
        try:
            review_diff(topics, args.diff)
        except (OSError, ValueError) as exc:
            print(f"变更反查失败 {exc}", file=sys.stderr)
            return 2
    return int(bool(errors))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    raise SystemExit(main())

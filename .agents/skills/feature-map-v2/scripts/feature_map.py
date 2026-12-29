"""查询和校准共用的只读索引、章节与链接解析。所有本地路径相对目标仓库根目录。"""

from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

try:
    import yaml
    from markdown_it import MarkdownIt
except ModuleNotFoundError as exc:
    raise SystemExit(f"缺少 Python 模块 {exc.name}，请使用装有 PyYAML 和 markdown-it-py 的解释器。")


INDEX = Path("docs/feature-map.yaml")
ROOT = Path.cwd().resolve()
MARKDOWN = MarkdownIt().enable("table")


@dataclass
class Link:
    path: Path
    fragment: str
    line: int


@dataclass
class Section:
    title: str = ""
    line: int = 1
    aliases: list[str] = field(default_factory=list)
    paragraphs: list[tuple[int, str]] = field(default_factory=list)
    links: list[Link] = field(default_factory=list)


@dataclass
class Topic:
    id: str
    name: str
    keywords: list[str]
    doc: Path
    entrypoints: list[Path]
    sections: list[Section]
    anchors: set[str]


class IndexLoader(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        # YAML 默认会静默覆盖同名章节别名，丢失原先的检索词。
        mapping = super().construct_mapping(node, deep=deep)
        seen = set()
        for key_node, _ in node.value:
            key = self.construct_object(key_node, deep=deep)
            if key in seen:
                raise ValueError(f"YAML 第 {key_node.start_mark.line + 1} 行重复键 {key}")
            seen.add(key)
        return mapping


def read_yaml(text: str) -> dict:
    try:
        value = yaml.load(text, Loader=IndexLoader)
    except yaml.MarkedYAMLError as exc:
        mark = exc.problem_mark
        location = f"第 {mark.line + 1} 行" if mark else ""
        raise ValueError(f"YAML {location}解析失败，{exc.problem}") from exc
    if not isinstance(value, dict):
        raise ValueError("YAML 顶层应为映射")
    return value


def repo_path(value: str, base: Path = Path()) -> Path:
    path = Path(value.replace("\\", "/"))
    if path.anchor:
        raise ValueError(f"需要仓库相对路径 {value}")
    try:
        return (ROOT / base / path).resolve().relative_to(ROOT)
    except ValueError as exc:
        raise ValueError(f"路径超出仓库 {value}") from exc


def local_link(doc: Path, href: str, line: int) -> Link | None:
    url = urlsplit(href)
    if url.scheme or url.netloc:
        return None
    name = unquote(url.path)
    if not name:
        path = doc
    elif name.startswith("/"):
        path = repo_path(name.lstrip("/"))
    else:
        path = repo_path(name, doc.parent)
    return Link(path, unquote(url.fragment), line)


def split_metadata(text: str) -> tuple[dict, str]:
    lines = text.splitlines(keepends=True)
    if not lines or lines[0].rstrip() != "---":
        return {}, text
    for i, line in enumerate(lines[1:], start=1):
        if line.rstrip() == "---":
            # 保留源行号，查询结果和检查提示可直接定位到原文。
            return read_yaml("".join(lines[1:i])), "\n" * (i + 1) + "".join(lines[i + 1:])
    raise ValueError("Frontmatter 缺少结束分隔行 ---")


def parse_document(path: Path, errors: list[str]) -> tuple[list[Section], set[str]]:
    metadata, body = split_metadata(path.read_text(encoding="utf-8-sig"))
    sections = [Section()]
    anchors = set()
    tokens = MARKDOWN.parse(body)
    line = 1
    for i, token in enumerate(tokens):
        if token.map:
            line = token.map[0] + 1
        if token.type != "inline":
            continue
        children = token.children or []
        text = "".join(child.content for child in children).strip()
        if tokens[i - 1].type == "heading_open":
            slug = re.sub(r"[^\w -]", "", text.lower()).replace(" ", "-")
            anchor, n = slug, 0
            while anchor in anchors:
                n += 1
                anchor = f"{slug}-{n}"
            anchors.add(anchor)
            if tokens[i - 1].tag != "h1":
                sections.append(Section(text, line))
        elif text:
            sections[-1].paragraphs.append((line, text))
        for child in children:
            if child.type not in ("link_open", "image"):
                continue
            href = child.attrs["src" if child.type == "image" else "href"]
            try:
                link = local_link(path, href, line)
            except ValueError as exc:
                errors.append(f"{path.as_posix()}:{line} {exc}")
                continue
            if link:
                sections[-1].links.append(link)

    aliases = metadata.get("section_aliases", {})
    if not isinstance(aliases, dict):
        errors.append(f"{path.as_posix()} section_aliases 应为映射")
        return sections, anchors
    for title, words in aliases.items():
        location = f"{path.as_posix()} section_aliases[{title}]"
        matches = [s for s in sections if s.title and s.title == title]
        if len(matches) != 1:
            errors.append(f"{location} 匹配 {len(matches)} 个标题，需要唯一的二级或更深标题")
        if not string_list(words) or not words:
            errors.append(f"{location} 需要非空的检索词列表")
            continue
        for word, count in Counter(w.strip().casefold() for w in words).items():
            if count > 1:
                errors.append(f"{location} 重复别名 {word}")
        if len(matches) == 1:
            matches[0].aliases = words
    return sections, anchors


def string_list(value) -> bool:
    return isinstance(value, list) and all(isinstance(v, str) and v.strip() for v in value)


def read_topics() -> tuple[list[Topic], list[str]]:
    topics, errors = [], []
    try:
        index = read_yaml(INDEX.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        return [], [f"{INDEX.as_posix()} {exc}"]
    if index.get("path_base") != "repository-root":
        errors.append("docs/feature-map.yaml 需要 path_base: repository-root")
    rows = index.get("features")
    if not isinstance(rows, list):
        return [], errors + ["docs/feature-map.yaml 缺少 features 列表"]
    for i, row in enumerate(rows):
        location = f"docs/feature-map.yaml features[{i}]"
        if not isinstance(row, dict):
            errors.append(f"{location} 应为映射")
            continue
        invalid = [k for k in ("id", "name", "doc") if not string_list([row.get(k)])]
        invalid += [k for k in ("keywords", "entrypoints") if not string_list(row.get(k))]
        if invalid:
            errors.append(f"{location} 缺少字段或类型错误 {', '.join(invalid)}")
            continue
        try:
            doc = repo_path(row["doc"])
            entries = [repo_path(p) for p in row["entrypoints"]]
            if doc.suffix.lower() != ".md":
                raise ValueError(f"专题应指向 Markdown 文档 {doc}")
        except ValueError as exc:
            errors.append(f"{location} {exc}")
            continue
        try:
            sections, anchors = parse_document(doc, errors)
        except (OSError, ValueError) as exc:
            errors.append(f"{doc.as_posix()} {exc}")
            sections, anchors = [], set()
        topics.append(Topic(row["id"], row["name"], row["keywords"], doc, entries, sections, anchors))
    return topics, errors

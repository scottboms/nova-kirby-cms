#!/usr/bin/env python3
"""Generate Nova static completions from Kirby's official reference indexes."""

from __future__ import annotations

import argparse
import re
import sys
import urllib.request
from collections import defaultdict
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse
from xml.etree import ElementTree as ET


REFERENCE_URL = "https://getkirby.com/docs/reference"
OBJECTS_URL = "https://getkirby.com/docs/reference/objects"
FIELDS_URL = "https://getkirby.com/docs/reference/panel/fields"
IDENTIFIER = r"\b[A-Za-z_][A-Za-z0-9_]*"


def normalize_php_providers(root: ET.Element) -> None:
    """Use Nova's PHP injection syntax and match immediately after method operators."""
    for provider in root.findall("provider"):
        syntaxes = provider.findall("syntax")
        if not any(syntax.text == "php" for syntax in syntaxes):
            continue
        if not any(syntax.text == "php_embedded" for syntax in syntaxes):
            ET.SubElement(provider, "syntax").text = "php_embedded"
        if provider.findtext("trigger") in (">", ":"):
            expression = provider.find("expression")
            if expression is not None and expression.text.endswith(IDENTIFIER):
                expression.text = expression.text.removesuffix(IDENTIFIER) + rf"(?:{IDENTIFIER})?"


class ReferenceLinkParser(HTMLParser):
    """Collect link paths and visible labels from the document's main element."""

    def __init__(self) -> None:
        super().__init__()
        self.main_depth = 0
        self.current_url: str | None = None
        self.current_text: list[str] = []
        self.links: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "main":
            self.main_depth += 1

        attributes = dict(attrs)
        if self.main_depth and tag == "a" and attributes.get("href"):
            self.current_url = attributes["href"]
            self.current_text = []

    def handle_data(self, data: str) -> None:
        if self.current_url is not None:
            self.current_text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self.current_url is not None:
            path = urlparse(self.current_url).path
            label = " ".join("".join(self.current_text).split())
            self.links.append((path, label))
            self.current_url = None
            self.current_text = []

        if tag == "main":
            self.main_depth -= 1


def read_source(path: Path | None, url: str) -> str:
    if path is not None:
        return path.read_text(encoding="utf-8")

    request = urllib.request.Request(url, headers={"User-Agent": "kirby-nova-completions/1.0"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read().decode("utf-8")


def links_from(html: str) -> list[tuple[str, str]]:
    parser = ReferenceLinkParser()
    parser.feed(html)
    return parser.links


def extract_reference(reference_html: str, objects_html: str, fields_html: str) -> dict[str, object]:
    helpers: set[str] = set()
    icons: set[str] = set()
    field_methods: set[str] = set()
    instance_methods: dict[str, set[str]] = defaultdict(set)
    static_methods: dict[str, set[str]] = defaultdict(set)
    classes: set[str] = set()

    for path, label in links_from(reference_html):
        parts = path.strip("/").split("/")

        if path.startswith("/docs/reference/templates/helpers/") and len(parts) == 5:
            helper = re.search(r"\b([A-Za-z_][A-Za-z0-9_]*)\(\)", label)
            helpers.add(helper.group(1) if helper else parts[-1])
            continue

        if path.startswith("/docs/reference/templates/field-methods/") and len(parts) == 5:
            method = re.search(r"\$field->([A-Za-z_][A-Za-z0-9_]*)\(\)", label)
            field_methods.add(method.group(1) if method else parts[-1])
            continue

        if path.startswith("/docs/reference/panel/icons/") and len(parts) == 5:
            icon = parts[-1]
            if re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", icon):
                icons.add(icon)
            continue

        if path.startswith("/docs/reference/objects/") and len(parts) >= 6:
            instance = re.search(
                r"\$([A-Za-z_][A-Za-z0-9_]*)->([A-Za-z_][A-Za-z0-9_]*)\(\)",
                label,
            )
            static = re.search(
                r"\b([A-Za-z_][A-Za-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)\(\)",
                label,
            )
            if instance:
                instance_methods[instance.group(1)].add(instance.group(2))
            elif static:
                static_methods[static.group(1)].add(static.group(2))

    for path, label in links_from(objects_html):
        parts = path.strip("/").split("/")
        if not path.startswith("/docs/reference/objects/") or len(parts) != 5:
            continue

        # The index appends status badges to a few alias labels.
        name = re.sub(r"\s+(?:Unstable|Deprecated)$", "", label).strip()
        if re.fullmatch(r"[A-Z][A-Za-z0-9_]*", name):
            classes.add(name)

    # Template field methods are also instance methods on the canonical variable.
    instance_methods["field"].update(field_methods)

    field_types = {
        path.rsplit("/", 1)[-1]
        for path, _ in links_from(fields_html)
        if re.fullmatch(r"/docs/reference/panel/fields/[a-z][a-z0-9-]*", path)
    }
    expected = {
        "reference helpers": ({"push", "endpush", "stack"}, helpers),
        "page methods": ({"guards"}, instance_methods.get("page", set())),
        "object classes": ({"HtmlString", "ButtonsField"}, classes),
        "Panel icons": ({"email-unread", "fingerprint", "hashtag", "pushpin"}, icons),
        "Panel field types": ({"buttons", "pagelist", "filelist", "pagepicker",
                               "filepicker", "userpicker"}, field_types),
    }
    for section, (required, found) in expected.items():
        missing = required - found
        if missing:
            raise ValueError(f"Expected Kirby 6 {section}; missing {', '.join(sorted(missing))}")

    return {
        "classes": classes,
        "field_methods": field_methods,
        "field_types": field_types,
        "helpers": helpers,
        "icons": icons,
        "instance_methods": instance_methods,
        "static_methods": static_methods,
    }


def add_php_scope(provider: ET.Element) -> None:
    ET.SubElement(provider, "syntax").text = "php"
    ET.SubElement(provider, "syntax").text = "php_only"
    ET.SubElement(provider, "exclude-selector").text = "comment, string"


def add_provider(
    root: ET.Element,
    name: str,
    expression: str,
    set_name: str,
    trigger: str | None = None,
) -> None:
    provider = ET.SubElement(root, "provider", {"name": name})
    add_php_scope(provider)
    if trigger is not None:
        ET.SubElement(provider, "trigger").text = trigger
    ET.SubElement(provider, "expression").text = expression
    ET.SubElement(provider, "set").text = set_name


def add_yaml_provider(root: ET.Element, name: str, expression: str, set_name: str) -> None:
    provider = ET.SubElement(root, "provider", {"name": name})
    ET.SubElement(provider, "syntax").text = "yaml"
    ET.SubElement(provider, "exclude-selector").text = "comment"
    ET.SubElement(provider, "trigger").text = "-"
    ET.SubElement(provider, "expression").text = expression
    ET.SubElement(provider, "set").text = set_name


def add_callable_set(root: ET.Element, name: str, values: set[str], symbol: str) -> None:
    completion_set = ET.SubElement(root, "set", {"name": name, "symbol": symbol})
    behavior = ET.SubElement(completion_set, "behavior", {"suffix": r"(?!\()"})
    ET.SubElement(behavior, "append").text = "($[])"
    for value in sorted(values, key=lambda name: (name.casefold(), name)):
        ET.SubElement(completion_set, "completion", {"string": value})


def build_xml(data: dict[str, object]) -> ET.ElementTree:
    root = ET.Element("completions")
    root.append(ET.Comment(
        f" Generated from {REFERENCE_URL}; do not edit by hand. "
    ))

    add_provider(
        root,
        "kirby.helpers",
        rf"(?<!->)(?<!::){IDENTIFIER}",
        "kirby.helpers",
    )
    add_provider(
        root,
        "kirby.classes",
        rf"(?<=\bnew\s){IDENTIFIER}",
        "kirby.classes",
    )
    add_yaml_provider(
        root,
        "kirby.icons.yaml.plain",
        r"(?<=\bicon: )[a-z0-9-]*",
        "kirby.icons",
    )
    add_yaml_provider(
        root,
        "kirby.icons.yaml.single-quoted",
        r"(?<=\bicon: ')[a-z0-9-]*",
        "kirby.icons",
    )
    add_yaml_provider(
        root,
        "kirby.icons.yaml.double-quoted",
        r'(?<=\bicon: ")[a-z0-9-]*',
        "kirby.icons",
    )
    # Nova replaces the expression match, so keep the key and opening quote in the lookbehind.
    field_key = r"""(?<![^ \t])(?:type|'type'|"type")[ \t]{0,16}:[ \t]{1,32}"""
    for style, quote in (("plain", ""), ("single-quoted", "'"), ("double-quoted", '"')):
        add_yaml_provider(
            root,
            f"kirby.field-types.yaml.{style}",
            rf"(?<={field_key}{quote})[a-z0-9-]*",
            "kirby.field-types",
        )

    instance_methods = data["instance_methods"]
    assert isinstance(instance_methods, dict)
    for variable in sorted(instance_methods, key=str.casefold):
        add_provider(
            root,
            f"kirby.instance.{variable}",
            rf"(?<=\${re.escape(variable)}->){IDENTIFIER}",
            f"kirby.instance.{variable}",
            trigger=">",
        )

    static_methods = data["static_methods"]
    assert isinstance(static_methods, dict)
    for class_name in sorted(static_methods, key=str.casefold):
        add_provider(
            root,
            f"kirby.static.{class_name.lower()}",
            rf"(?<=\b{re.escape(class_name)}::){IDENTIFIER}",
            f"kirby.static.{class_name.lower()}",
            trigger=":",
        )

    helpers = data["helpers"]
    assert isinstance(helpers, set)
    add_callable_set(root, "kirby.helpers", helpers, "function")

    icons = data["icons"]
    assert isinstance(icons, set)
    icon_set = ET.SubElement(root, "set", {"name": "kirby.icons"})
    for icon in sorted(icons):
        ET.SubElement(icon_set, "completion", {"string": icon})

    field_types = data["field_types"]
    assert isinstance(field_types, set)
    field_type_set = ET.SubElement(root, "set", {"name": "kirby.field-types"})
    for field_type in sorted(field_types):
        ET.SubElement(field_type_set, "completion", {"string": field_type})

    classes = data["classes"]
    assert isinstance(classes, set)
    class_set = ET.SubElement(root, "set", {"name": "kirby.classes", "symbol": "class"})
    for class_name in sorted(classes, key=lambda name: (name.casefold(), name)):
        ET.SubElement(class_set, "completion", {"string": class_name})

    for variable, methods in sorted(instance_methods.items(), key=lambda item: item[0].casefold()):
        add_callable_set(root, f"kirby.instance.{variable}", methods, "method")

    for class_name, methods in sorted(static_methods.items(), key=lambda item: item[0].casefold()):
        add_callable_set(root, f"kirby.static.{class_name.lower()}", methods, "method")

    normalize_php_providers(root)
    ET.indent(root, space="  ")
    return ET.ElementTree(root)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference-input", type=Path, help="Use a saved main reference HTML file")
    parser.add_argument("--objects-input", type=Path, help="Use a saved objects index HTML file")
    parser.add_argument("--fields-input", type=Path, help="Use a saved Panel fields index HTML file")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("Completions/Kirby.xml"),
        help="Output path (default: Completions/Kirby.xml)",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    try:
        reference_html = read_source(args.reference_input, REFERENCE_URL)
        objects_html = read_source(args.objects_input, OBJECTS_URL)
        fields_html = read_source(args.fields_input, FIELDS_URL)
        data = extract_reference(reference_html, objects_html, fields_html)
        tree = build_xml(data)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        tree.write(args.output, encoding="utf-8", xml_declaration=True)
    except (OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    instance_count = sum(len(methods) for methods in data["instance_methods"].values())
    static_count = sum(len(methods) for methods in data["static_methods"].values())
    print(
        f"Wrote {args.output}: {len(data['classes'])} classes, "
        f"{len(data['helpers'])} helpers, {len(data['icons'])} icons, "
        f"{len(data['field_types'])} field types, "
        f"{instance_count} instance methods, "
        f"and {static_count} static methods."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

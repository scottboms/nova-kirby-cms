#!/usr/bin/env python3
"""Package the Kirby 5 and Kirby 6 completion catalogs for Nova."""

import argparse
import json
import shutil
import sys
from pathlib import Path
from xml.etree import ElementTree as ET

from generate_completions import normalize_php_providers


ROOT = Path(__file__).resolve().parents[1]


def write_completion_script(bundle: Path, root: ET.Element) -> None:
    catalog = {
        "providers": [
            {
                "syntaxes": [syntax.text for syntax in provider.findall("syntax")],
                "exclude": [
                    selector.strip()
                    for selector in provider.findtext("exclude-selector", "").split(",")
                    if selector.strip()
                ],
                "expression": provider.findtext("expression"),
                "trigger": provider.findtext("trigger"),
                "set": provider.findtext("set"),
            }
            for provider in root.findall("provider")
        ],
        "sets": {
            group.attrib["name"]: {
                "symbol": group.get("symbol"),
                "values": [item.attrib["string"] for item in group.findall("completion")],
            }
            for group in root.findall("set")
        },
    }
    source = (ROOT / "tools/nova_completions.js").read_text(encoding="utf-8")
    scripts = bundle / "Scripts"
    scripts.mkdir()
    (scripts / "main.js").write_text(
        "const catalog = " + json.dumps(catalog) + ";\n\n" + source, encoding="utf-8"
    )


def package_extensions(output: Path) -> None:
    manifest = json.loads((ROOT / "extension.json").read_text(encoding="utf-8"))
    manifest.update(main="main.js", activationEvents=["onLanguage:php", "onLanguage:yaml"])
    legacy_manifest = {
        **manifest,
        "identifier": f"{manifest['identifier']}-legacy",
        "name": "Kirby CMS 5",
        "description": "Kirby 5 CMS Completions",
        "version": "1.0.1",
    }
    legacy = ET.parse(ROOT / "tools/Kirby5.xml").getroot()
    normalize_php_providers(legacy)
    current = ET.parse(ROOT / "Completions/Kirby.xml").getroot()

    bundles = {major: output / f"Kirby {major}.novaextension" for major in (5, 6)}
    for bundle in bundles.values():
        if bundle.exists() or bundle.is_symlink():
            raise FileExistsError(f"{bundle} already exists. Choose a fresh output directory.")

    for major, bundle in bundles.items():
        bundle.mkdir(parents=True)
        for asset in ("extension.png", "LICENSE.md", "README.md", "CHANGELOG.md"):
            shutil.copyfile(ROOT / asset, bundle / asset)
        (bundle / "extension.json").write_text(
            json.dumps(manifest if major == 6 else legacy_manifest, indent=2) + "\n",
            encoding="utf-8",
        )
        write_completion_script(bundle, current if major == 6 else legacy)
        print(bundle)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    try:
        package_extensions(args.output_dir)
    except (OSError, ValueError, ET.ParseError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

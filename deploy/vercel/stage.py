"""Prepare a clean Vercel directory from the verified JanSansad snapshot."""
import argparse
import json
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[2]
DATA = Path("src/lok_sabha_rag/resources/catalogues")


def prepare(target):
    if target.exists() and any(x.name not in {".vercel", ".gitignore"} for x in target.iterdir()):
        raise SystemExit("Choose a fresh staging folder outside the project.")
    if target == ROOT or ROOT in target.parents:
        raise SystemExit("Staging directory must be outside the project.")
    target.mkdir(parents=True, exist_ok=True)
    for item in ("metadata.db.xz", "tokenizer.json", "coverage_inventory.json",
                 "bills/catalogue.json", "rajya_sabha_kaggle/records.db.xz",
                 "ls_debates/debates.db.gz", "rs_debates/debates.db.gz"):
        if not (ROOT/DATA/item).is_file():
            raise SystemExit(f"Missing snapshot file {item}")
    for folder in ("src", "frontend"):
        shutil.copytree(ROOT/folder, target/folder, ignore=shutil.ignore_patterns(
            "__pycache__", "*.pyc", ".env*", ".git", "metadata.db", "qa-index.db",
            "rajya_sabha_hf", "*.log", "*.dp"))
    source = DATA/"rajya_sabha_hf/records.jsonl"
    (target/source).parent.mkdir(parents=True, exist_ok=True)
    with (target/source).open("w", encoding="utf8") as f:
        for line in (ROOT/source).read_text("utf8").splitlines():
            row = json.loads(line)
            row.pop("text", None)
            print(json.dumps(row), file=f)
    for name in ("pyproject.toml", "uv.lock"):
        shutil.copyfile(Path(__file__).parent/name, target/name)
    for name in (".python-version", "README.md"):
        shutil.copyfile(ROOT/name, target/name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    prepare(parser.parse_args().folder.resolve())

"""Build the offline dictionary from the pinned ECDICT CSV using Python 3."""

import argparse
import csv
import gzip
import hashlib
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
REVISION = "39cfb9672c0906b63569e0453c2e6abfb9ab182a"
CSV_SHA256 = "d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc"
LICENSE_SHA256 = "f8552dd246f61a4e064569eae6194a01c6b3d63b03bf27c6ca863593c549ed0f"
WORD = re.compile(r"[a-zà-öø-ÿā-ž]+(?:['-][a-zà-öø-ÿā-ž]+)*")
HAN = re.compile(r"[\u3400-\u9fff]")
INFLECTIONS = {"p", "d", "i", "3", "r", "t", "s"}


def verify(path, sha256):
    if hashlib.sha256(path.read_bytes()).hexdigest() != sha256:
        raise SystemExit(f"{path} does not match ECDICT revision {REVISION}")


def key(word):
    return word.lower().replace("’", "'").replace("‘", "'")


def simple(word):
    return len(word) <= 48 and WORD.fullmatch(word) is not None


def senses(translation):
    chinese = [
        line if len(line) <= 200 else line[:199] + "…"
        for line in map(str.strip, translation.replace(r"\n", "\n").splitlines())
        if HAN.search(line) and not line.startswith("[网络]")
    ]
    return "\n".join(list(dict.fromkeys(chinese))[:5])


def common(row, word):
    return (
        "'" in word
        or row["oxford"] == "1"
        or int(row["collins"] or 0) > 0
        or any(0 < int(row[field] or 0) <= 35000 for field in ("bnc", "frq"))
    )


def extract(path):
    entries = {}
    selected = set()
    with path.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            word = key(row["word"])
            if not simple(word):
                continue
            exchange = dict(
                part.split(":", 1)
                for part in row["exchange"].split("/")
                if ":" in part
            )
            # Prefer a lowercase headword when case-insensitive keys collide.
            if word not in entries or row["word"] == word:
                entries[word] = (senses(row["translation"]), exchange)
            if common(row, word):
                selected.add(word)

    forms = {}
    for lemma in sorted(selected):
        if not entries[lemma][0]:
            continue
        for tag, form in entries[lemma][1].items():
            form = key(form)
            if tag in INFLECTIONS and simple(form) and form != lemma:
                forms.setdefault(form, set()).add(lemma)

    result = {}
    for word in sorted(selected | forms.keys()):
        meanings, exchange = entries.get(word, ("", {}))
        lemma = key(exchange.get("0", ""))
        if lemma == word or lemma not in selected or not entries[lemma][0]:
            candidates = forms.get(word, set())
            lemma = min(candidates) if len(candidates) == 1 else ""
        if lemma:
            result[word] = [meanings, lemma]
        elif meanings:
            result[word] = meanings

    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("license", type=Path)
    args = parser.parse_args()
    verify(args.csv, CSV_SHA256)
    verify(args.license, LICENSE_SHA256)
    dictionary = extract(args.csv)
    data = ROOT / "data"
    data.mkdir(exist_ok=True)
    payload = json.dumps(
        dictionary, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode()
    with (data / "ecdict.json.gz").open("wb") as file:
        with gzip.GzipFile(filename="", fileobj=file, mode="wb", mtime=0, compresslevel=9) as archive:
            archive.write(payload)
    (data / "ECDICT-LICENSE.txt").write_bytes(args.license.read_bytes())
    size = (data / "ecdict.json.gz").stat().st_size
    print(f"{len(dictionary):,} headwords and forms, {size:,} compressed bytes")


if __name__ == "__main__":
    main()

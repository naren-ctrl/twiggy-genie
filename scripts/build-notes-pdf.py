#!/usr/bin/env python3
"""
Turn WALKTHROUGH.md into a printable PDF.

The markdown is the source of truth and lives in the repo, so the notes are
versioned alongside the code they describe. The PDF is just a readable copy to
revise from before the walkthrough.

Usage:  python scripts/build-notes-pdf.py
"""
import subprocess
import sys
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "WALKTHROUGH.md"
OUT_HTML = ROOT / "build" / "walkthrough.html"
OUT_PDF = ROOT / "build" / "Twiggy-Genie-Build-Notes.pdf"

# Plain and readable. These are working notes, not a brochure, so no brand
# colours, no dark code panels, nothing that looks like a generated report.
CSS = """
@page { size: A4; margin: 20mm 18mm; }
body { font-family: Georgia, "DejaVu Serif", serif; font-size: 11pt;
       line-height: 1.5; color: #222; }
h1 { font-size: 18pt; font-weight: normal; margin: 0 0 4px 0; }
h2 { font-size: 13pt; margin-top: 24px; margin-bottom: 6px;
     page-break-after: avoid; }
h3 { font-size: 11pt; font-style: italic; font-weight: normal;
     margin-top: 16px; margin-bottom: 4px; page-break-after: avoid; }
p { margin: 8px 0; }
table { border-collapse: collapse; width: 100%; margin: 12px 0;
        font-size: 9.5pt; page-break-inside: avoid; }
th { text-align: left; padding: 5px 8px; border-bottom: 1.5px solid #333;
     font-weight: bold; }
td { border-bottom: 1px solid #ddd; padding: 5px 8px; vertical-align: top; }
code { font-family: "DejaVu Sans Mono", monospace; font-size: 9pt; }
pre { background: #f5f5f3; border-left: 2px solid #bbb; padding: 9px 12px;
      font-size: 8.5pt; line-height: 1.35; white-space: pre-wrap;
      word-wrap: break-word; page-break-inside: avoid; }
pre code { font-size: 8.5pt; }
ul, ol { margin: 8px 0; padding-left: 20px; }
li { margin: 2px 0; }
"""


def main() -> int:
    if not SOURCE.exists():
        print(f"missing {SOURCE}", file=sys.stderr)
        return 1

    html_body = markdown.markdown(
        SOURCE.read_text(encoding="utf-8"),
        extensions=["tables", "fenced_code", "sane_lists", "toc"],
    )
    page = (
        "<!doctype html><html><head><meta charset='utf-8'>"
        f"<title>Twiggy Genie Build Notes</title><style>{CSS}</style>"
        f"</head><body>{html_body}</body></html>"
    )

    OUT_HTML.parent.mkdir(parents=True, exist_ok=True)
    OUT_HTML.write_text(page, encoding="utf-8")

    result = subprocess.run(
        [
            "wkhtmltopdf",
            "--enable-local-file-access",
            "--encoding", "utf-8",
            "--footer-right", "[page] / [topage]",
            "--footer-font-size", "8",
            "--footer-spacing", "6",
            "--quiet",
            str(OUT_HTML),
            str(OUT_PDF),
        ],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        print(result.stderr, file=sys.stderr)
        return result.returncode

    print(f"wrote {OUT_PDF}  ({OUT_PDF.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

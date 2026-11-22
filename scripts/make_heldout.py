"""Build the held-out cases: the scanned form re-filled with other people's details.

Each answer the offline pipeline located on ``data/DataExtraction.pdf`` (its box in
``output/DataExtraction.report.json``) has its ink painted over with the paper's colour (the
printed box lines, lighter than ink, stay) and is written again with another value, in a
handwriting-like font with a little jitter, slant and blur. The tick boxes, titles,
signatures, digit boxes and the answers it did not locate keep their original ink (and their
original labels). Each variant's golden file is the original golden with the new values, so
it is exact by construction.

These are synthetic: a font, even jittered, is easier to read than a hand. The cases test
whether the layout rules, normalisers, checks and thresholds tuned on the one real scan carry
over to values they have not seen, not how well OCR reads handwriting.

Run once (it needs Windows' Ink Free and Segoe Print; elsewhere pass the folder holding
them with ``--fonts`` or ``AGX_HELDOUT_FONTS``):

    uv run python scripts/make_heldout.py [--fonts /path/to/fonts]

and commit ``data/heldout/``, ``evals/golden/heldout/`` and ``evals/heldout.yaml``.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import random
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf
import yaml
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SCAN = ROOT / "data" / "DataExtraction.pdf"
REPORT = ROOT / "output" / "DataExtraction.report.json"
GOLDEN = ROOT / "evals" / "golden" / "DataExtraction.golden.json"
TEMPLATE = ROOT / "src" / "agentic_extractor" / "forms" / "aj_bell_bare_trust" / "template.yaml"
OUT_PDF = ROOT / "data" / "heldout"
OUT_GOLDEN = ROOT / "evals" / "golden" / "heldout"
SUITE = ROOT / "evals" / "heldout.yaml"
# Ink Free and Segoe Print: Windows' own, so the default is Windows' font folder; elsewhere,
# point AGX_HELDOUT_FONTS (or --fonts) at a folder holding the same files.
FONTS = Path(os.environ.get("AGX_HELDOUT_FONTS", "C:/Windows/Fonts"))
_open: Any = pymupdf.open  # PyMuPDF is untyped
DPI = 200  # the pipeline's own resolution: its render of these pages is close to a copy

# Each variant: what is written in each answer box (as a person would write it) and what the
# golden file says (the schema's form). A date is written dd/mm/yyyy; the golden is ISO.
VARIANTS: dict[str, dict[str, Any]] = {
    "heldout-patel": {
        "font": "Inkfree.ttf",
        "seed": 11,
        "values": {
            "trust_registration_details.HMRC_unique_reference_number": "URN-QRST-482915",
            "donor_details.surname": "Patel",
            "donor_details.date_of_birth": ("14/07/1962", "1962-07-14"),
            "donor_details.national_insurance_number": ("JK 65 43 21 D", "JK654321D"),
            "donor_details.permanent_residential_address": "42 Elm Grove",
            "donor_details.postcode": "B15 2TT",
            "trustee_details[0].surname": "Patel",
            "trustee_details[0].forenames": "Priya",
            "trustee_details[0].date_of_birth": ("03/11/1988", "1988-11-03"),
            "trustee_details[0].national_insurance_number": ("AB 12 34 56 C", "AB123456C"),
            "trustee_details[0].permanent_residential_address": "9 Station Road",
            "trustee_details[0].postcode": "B16 8QG",
            "trustee_details[0].telephone_number": "07700900123",
            "trustee_details[0].email_address": "priya.patel@gmail.com",
            "beneficiary_details.surname": "Patel",
            "beneficiary_details.forenames": "Arjun",
            "beneficiary_details.date_of_birth": ("22/05/2016", "2016-05-22"),
            "beneficiary_details.permanent_residential_address": "9 Station Road",
            "beneficiary_details.postcode": "B16 8QG",
            "beneficiary_details.telephone_number": "07700900456",
            "beneficiary_details.email_address": "arjun.p@outlook.com",
            "nominated_bank_account.account_holder_name": "Priya Patel",
            "security_information.username": "PriyaPatel88",
            "security_information.security_questions.mother_maiden_name": "Meera Shah",
            "security_information.security_questions.first_school_name": "Oakfield Primary School",
            "data_privacy_statement.trustee_signatures[0].name": "Priya Patel",
            "data_privacy_statement.trustee_signatures[0].date": ("21/03/2025", "2025-03-21"),
        },
    },
    "heldout-okafor": {
        "font": "segoepr.ttf",
        "seed": 23,
        "values": {
            "trust_registration_details.HMRC_unique_reference_number": "URN-KLMN-907132",
            "donor_details.surname": "Okafor",
            "donor_details.date_of_birth": ("30/09/1958", "1958-09-30"),
            "donor_details.national_insurance_number": ("SP 90 12 34 A", "SP901234A"),
            "donor_details.permanent_residential_address": "17 Mill Lane",
            "donor_details.postcode": "LS6 2AB",
            "trustee_details[0].surname": "Okafor",
            "trustee_details[0].forenames": "Grace",
            "trustee_details[0].date_of_birth": ("12/02/1985", "1985-02-12"),
            "trustee_details[0].national_insurance_number": ("CE 34 56 78 B", "CE345678B"),
            "trustee_details[0].permanent_residential_address": "5 Park Avenue",
            "trustee_details[0].postcode": "LS8 1DX",
            "trustee_details[0].telephone_number": "01132496031",
            "trustee_details[0].email_address": "grace.okafor@hotmail.com",
            "beneficiary_details.surname": "Okafor",
            "beneficiary_details.forenames": "Daniel",
            "beneficiary_details.date_of_birth": ("08/12/2019", "2019-12-08"),
            "beneficiary_details.permanent_residential_address": "5 Park Avenue",
            "beneficiary_details.postcode": "LS8 1DX",
            "beneficiary_details.telephone_number": "01132496032",
            "beneficiary_details.email_address": "d.okafor@yahoo.com",
            "nominated_bank_account.account_holder_name": "Grace Okafor",
            "security_information.username": "GraceOkafor",
            "security_information.security_questions.mother_maiden_name": "Ada Nwosu",
            "security_information.security_questions.first_school_name": "Hillside Primary School",
            "data_privacy_statement.trustee_signatures[0].name": "Grace Okafor",
            "data_privacy_statement.trustee_signatures[0].date": ("02/06/2025", "2025-06-02"),
        },
    },
    "heldout-murphy": {
        "font": "Inkfree.ttf",
        "seed": 37,
        "values": {
            "trust_registration_details.HMRC_unique_reference_number": "URN-EFGH-310577",
            "donor_details.surname": "Murphy",
            "donor_details.date_of_birth": ("05/04/1971", "1971-04-05"),
            "donor_details.national_insurance_number": ("HT 22 33 44 C", "HT223344C"),
            "donor_details.permanent_residential_address": "3 Church Street",
            "donor_details.postcode": "CF10 1BH",
            "trustee_details[0].surname": "Murphy",
            "trustee_details[0].forenames": "Sean",
            "trustee_details[0].date_of_birth": ("19/08/1979", "1979-08-19"),
            "trustee_details[0].national_insurance_number": ("WL 77 88 99 A", "WL778899A"),
            "trustee_details[0].permanent_residential_address": "88 Queen Street",
            "trustee_details[0].postcode": "CF10 2GP",
            "trustee_details[0].telephone_number": "02920018765",
            "trustee_details[0].email_address": "sean.murphy@btinternet.com",
            "beneficiary_details.surname": "Murphy",
            "beneficiary_details.forenames": "Niamh",
            "beneficiary_details.date_of_birth": ("14/02/2012", "2012-02-14"),
            "beneficiary_details.permanent_residential_address": "88 Queen Street",
            "beneficiary_details.postcode": "CF10 2GP",
            "beneficiary_details.telephone_number": "02920018766",
            "beneficiary_details.email_address": "niamh.murphy@icloud.com",
            "nominated_bank_account.account_holder_name": "Sean Murphy",
            "security_information.username": "SeanMurphy79",
            "security_information.security_questions.mother_maiden_name": "Brid Kelly",
            "security_information.security_questions.first_school_name": (
                "St. Mary's School, Cardiff"
            ),
            "data_privacy_statement.trustee_signatures[0].name": "Sean Murphy",
            "data_privacy_statement.trustee_signatures[0].date": ("11/09/2025", "2025-09-11"),
        },
    },
}


def column_limits() -> dict[str, float]:
    """How far right each field's answer may run: its column's edge."""
    template = yaml.safe_load(TEMPLATE.read_text(encoding="utf-8"))
    limits: dict[str, float] = {}
    for spec in template["fields"]:
        paths = spec["path"] if isinstance(spec["path"], list) else [spec["path"]]
        column = spec.get("column", "full")
        for path in paths:
            limits[path] = 0.47 if column == "left" else 0.93
    return limits


def paper_colour(page: np.ndarray, box: tuple[int, int, int, int]) -> np.ndarray:
    """The paper around an answer: the median of the brighter pixels in and near it."""
    x0, y0, x1, y1 = box
    patch = page[max(0, y0 - 12) : y1 + 12, max(0, x0 - 12) : x1 + 12].reshape(-1, 3)
    light = patch[patch.mean(axis=1) >= np.percentile(patch.mean(axis=1), 60)]
    colour: np.ndarray = np.asarray(np.median(light, axis=0))
    return colour


def written(
    text: str, font_path: Path, height: int, max_width: int, rng: random.Random
) -> Image.Image:
    """``text`` as a pen might write it: glyph by glyph, each a little up or down and a
    little bigger or smaller, slightly slanted and softened, in blue-black ink."""
    size = max(12, int(height * 1.0))
    while True:
        font = ImageFont.truetype(str(font_path), size)
        width = int(font.getlength(text) * 1.08) + 8
        if width <= max_width or size <= 12:
            break
        size -= 1
    canvas = Image.new("RGBA", (width + 20, int(size * 1.9)), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    x = 6.0
    ink = (rng.randint(15, 35), rng.randint(25, 45), rng.randint(85, 120), 255)
    for ch in text:
        glyph = ImageFont.truetype(str(font_path), max(8, int(size * rng.uniform(0.93, 1.07))))
        dy = rng.uniform(-0.05, 0.05) * size
        draw.text((x, size * 0.25 + dy), ch, font=glyph, fill=ink)
        x += glyph.getlength(ch) * rng.uniform(1.0, 1.08)
    canvas = canvas.rotate(rng.uniform(-1.5, 1.5), resample=Image.Resampling.BICUBIC, expand=True)
    return canvas.filter(ImageFilter.GaussianBlur(rng.uniform(0.4, 0.8)))


def refill(
    variant: str, spec: dict[str, Any], fields: dict[str, dict[str, Any]], fonts: Path
) -> dict[str, Any]:
    rng = random.Random(spec["seed"])  # noqa: S311  (jitter, reproducible; not a secret)
    np_rng = np.random.default_rng(spec["seed"])
    font_path = fonts / spec["font"]
    limits = column_limits()
    golden: dict[str, Any] = json.loads(GOLDEN.read_text(encoding="utf-8"))
    scan = _open(SCAN)
    pages = []
    for page in scan:
        pix = page.get_pixmap(dpi=DPI, colorspace=pymupdf.csRGB, alpha=False)
        pages.append(np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3).copy())
    for path, value in spec["values"].items():
        shown, stored = value if isinstance(value, tuple) else (value, value)
        field = fields[path]
        image = pages[field["page"] - 1]
        h, w = image.shape[:2]
        fx0, fy0, fx1, fy1 = field["bbox"]
        box = (
            int((fx0 - 0.006) * w),
            int((fy0 - 0.004) * h),
            int((fx1 + 0.006) * w),
            int((fy1 + 0.005) * h),
        )
        height = int((fy1 - fy0) * h)
        max_width = int((limits.get(path, 0.93) - fx0) * w)
        pen = written(shown, font_path, height, max_width, rng)
        paper = paper_colour(image, box)
        region = image[box[1] : box[3], box[0] : box[2]]
        # Ink is darker than the printed box lines: paint over it (and its soft edge) only.
        ink = Image.fromarray((region.mean(axis=2) < paper.mean() - 70).astype(np.uint8) * 255)
        mask = np.asarray(ink.filter(ImageFilter.MaxFilter(5))) > 0
        noise = np_rng.normal(0, 2.5, region.shape)
        region[mask] = np.clip(paper + noise, 0, 255).astype(np.uint8)[mask]
        page_img = Image.fromarray(image)
        top = int((fy0 + fy1) / 2 * h - pen.height / 2)
        page_img.paste(pen, (int(fx0 * w), top), pen)
        pages[field["page"] - 1] = np.asarray(page_img).copy()
        set_path(golden, path, stored)
    out = _open()
    for number, image in enumerate(pages):
        rect = scan[number].rect
        buf = io.BytesIO()
        Image.fromarray(image).save(buf, "JPEG", quality=90, subsampling=0, optimize=True)
        page = out.new_page(width=rect.width, height=rect.height)
        page.insert_image(page.rect, stream=buf.getvalue())
    OUT_PDF.mkdir(parents=True, exist_ok=True)
    # No dates and no fresh file id: the same script makes the same bytes (and OCR cache keys).
    out.set_metadata({"producer": "scripts/make_heldout.py", "creationDate": "", "modDate": ""})
    out.save(OUT_PDF / f"{variant}.pdf", deflate=True, garbage=3, no_new_id=True)
    return golden


def set_path(doc: dict[str, Any], path: str, value: Any) -> None:
    """Set ``a.b[0].c`` in ``doc``."""
    parts: list[str | int] = []
    for part in path.split("."):
        if "[" in part:
            name, index = part[:-1].split("[")
            parts += [name, int(index)]
        else:
            parts.append(part)
    target: Any = doc
    for step in parts[:-1]:
        target = target[step]
    target[parts[-1]] = value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the held-out re-fills of the scan.")
    parser.add_argument(
        "--fonts", type=Path, default=FONTS, help="folder with Inkfree.ttf, segoepr.ttf"
    )
    fonts: Path = parser.parse_args(argv).fonts
    if not (fonts / "Inkfree.ttf").exists():
        print(f"needs Ink Free and Segoe Print in {fonts} (--fonts)", file=sys.stderr)
        return 2
    report = json.loads(REPORT.read_text(encoding="utf-8"))
    fields = {f["path"]: f for f in report["fields"] if f.get("bbox")}
    OUT_GOLDEN.mkdir(parents=True, exist_ok=True)
    for variant, spec in VARIANTS.items():
        golden = refill(variant, spec, fields, fonts)
        (OUT_GOLDEN / f"{variant}.golden.json").write_text(
            json.dumps(golden, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        print(f"{variant}: {len(spec['values'])} answers re-written", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

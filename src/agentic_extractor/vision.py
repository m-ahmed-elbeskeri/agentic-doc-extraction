"""Pixel-level heuristics: tick boxes, struck-through options and signature presence.

Key observation (measured on the provided scans): ballpoint ink is measurably *bluer*
than printer toner - pen pixels have B-R ~ 10-12 while printed text has B-R ~ 1. A
"pen mask" therefore isolates handwriting marks (ticks, strikes) from the printed form,
and anything near printed glyphs is discarded to suppress JPEG colour fringing.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from agentic_extractor.config import VisionConfig
from agentic_extractor.template import TitleOption
from agentic_extractor.types import BBox, RGBImage

BoolMask = npt.NDArray[np.bool_]


def crop(image: RGBImage, box: BBox) -> RGBImage:
    x0, y0, x1, y1 = box.to_pixels(image.shape[1], image.shape[0])
    return image[y0:y1, x0:x1]


def _dilate(mask: BoolMask, radius: int) -> BoolMask:
    if radius <= 0 or mask.size == 0:
        return mask
    h, w = mask.shape
    padded = np.pad(mask, radius)
    out = np.zeros_like(mask)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            out |= padded[radius + dy : radius + dy + h, radius + dx : radius + dx + w]
    return out


def pen_mask(region: RGBImage, cfg: VisionConfig) -> BoolMask:
    """Pixels that look like handwriting ink (dark-ish and blue-shifted)."""
    rgb = region.astype(np.int16)
    gray = rgb.mean(axis=2)
    blue_shift = rgb[:, :, 2] - rgb[:, :, 0]
    mask: BoolMask = (gray < cfg.pen_max_gray) & (blue_shift >= cfg.pen_min_blue_shift)
    return mask


def print_mask(region: RGBImage, cfg: VisionConfig) -> BoolMask:
    rgb = region.astype(np.int16)
    gray = rgb.mean(axis=2)
    blue_shift = np.abs(rgb[:, :, 2] - rgb[:, :, 0])
    mask: BoolMask = (gray < cfg.print_max_gray) & (blue_shift < cfg.print_max_blue_shift)
    return mask


def mark_mask(region: RGBImage, cfg: VisionConfig) -> BoolMask:
    """Any deliberate mark: pen ink, or very dark pixels (pencil / black pen / typed X)."""
    gray = region.astype(np.int16).mean(axis=2)
    dark: BoolMask = gray < cfg.dark_level
    return pen_mask(region, cfg) | dark


def ink_ratio(image: RGBImage, box: BBox, cfg: VisionConfig) -> float:
    region = crop(image, box)
    if region.size == 0:
        return 0.0
    return float(mark_mask(region, cfg).mean())


@dataclass(frozen=True, slots=True)
class BoxReading:
    ticked: bool
    ink: float
    confidence: float


def read_checkbox(image: RGBImage, box: BBox, cfg: VisionConfig) -> BoxReading:
    ink = ink_ratio(image, box, cfg)
    ticked = ink >= cfg.checkbox_min_ink
    # Far from the threshold -> confident; near it -> worth a second look.
    margin = ink / cfg.checkbox_min_ink if ticked else 1 - ink / cfg.checkbox_min_ink
    confidence = 0.97 if (ticked and margin >= 2) or (not ticked and margin >= 0.5) else 0.6
    return BoxReading(ticked=ticked, ink=ink, confidence=confidence)


@dataclass(frozen=True, slots=True)
class TitleReading:
    value: str | None
    confidence: float
    scores: dict[str, float]
    reason: str


def read_struck_title(
    image: RGBImage, line_box: BBox, options: list[TitleOption], cfg: VisionConfig
) -> TitleReading:
    """Pick the one option that was *not* struck through on a printed options line.

    Each option's span (fraction of the line width, measured on the clean form) locates
    it on the scan. The score is the share of pen-ink pixels that are away from printed
    glyphs; struck options score high, the kept option scores ~0.
    """
    h = line_box.height
    zone = BBox(line_box.x0, line_box.y0 - 0.6 * h, line_box.x1, line_box.y1 + 0.8 * h)
    region = crop(image, zone)
    if region.size == 0:
        return TitleReading(None, 0.0, {}, "empty region")
    strikes = pen_mask(region, cfg) & ~_dilate(print_mask(region, cfg), cfg.print_dilation_px)
    width = strikes.shape[1]
    scores: dict[str, float] = {}
    for opt in options:
        a, b = (round(opt.span[0] * width), round(opt.span[1] * width))
        part = strikes[:, a : max(a + 1, b)]
        scores[opt.value] = float(part.mean()) if part.size else 0.0

    ordered = sorted(scores.items(), key=lambda kv: kv[1])
    median = float(np.median(list(scores.values())))
    if median < cfg.strike_min_median:
        return TitleReading(None, 0.9, scores, "no strike-through marks found")
    (best, best_score), (_, runner_up) = ordered[0], ordered[1]
    ratio = best_score / runner_up if runner_up > 0 else 1.0
    if ratio > cfg.strike_max_ratio:
        return TitleReading(None, 0.3, scores, f"ambiguous: kept/runner-up ratio {ratio:.2f}")
    confidence = float(min(0.97, 0.55 + 0.5 * (1 - ratio)))
    return TitleReading(best, confidence, scores, f"kept/runner-up ink ratio {ratio:.2f}")


def handwriting_bbox(
    image: RGBImage, region: BBox, cfg: VisionConfig, min_pixels: int = 120, pad: float = 0.006
) -> BBox | None:
    """Tight box around the handwriting inside ``region`` (None if the box is empty).

    Uses pen ink that is *not* adjacent to printed glyphs, and the 1st-99th percentile of
    its coordinates so isolated specks don't stretch the box.
    """
    sub = crop(image, region)
    if sub.size == 0:
        return None
    strokes = pen_mask(sub, cfg) & ~_dilate(print_mask(sub, cfg), cfg.print_dilation_px)
    ys, xs = np.nonzero(strokes)
    if len(xs) < min_pixels:
        return None
    h, w = strokes.shape
    x0, x1 = np.percentile(xs, [1, 99])
    y0, y1 = np.percentile(ys, [1, 99])
    return BBox(
        max(0.0, region.x0 + x0 / w * region.width - pad),
        max(0.0, region.y0 + y0 / h * region.height - pad),
        min(1.0, region.x0 + x1 / w * region.width + pad),
        min(1.0, region.y0 + y1 / h * region.height + pad),
    )


def to_png(image: RGBImage, max_side: int | None = None) -> bytes:
    """Encode an RGB array as PNG, optionally downscaling so the long side <= max_side."""
    import io

    from PIL import Image

    pil = Image.fromarray(image)
    if max_side and max(pil.size) > max_side:
        scale = max_side / max(pil.size)
        pil = pil.resize(
            (round(pil.width * scale), round(pil.height * scale)), Image.Resampling.LANCZOS
        )
    buf = io.BytesIO()
    pil.save(buf, format="PNG", optimize=True)
    return buf.getvalue()

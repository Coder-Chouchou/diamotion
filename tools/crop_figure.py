#!/usr/bin/env python3
"""Crop a figure out of a PDF page and dump the page text (ground truth for quotes).

usage:
  python tools/crop_figure.py <pdf> --page 23 --figure "1-2" --out <dir> [--zoom 2] [--clip x0,y0,x1,y1] [--pages-text 22-24]

writes <dir>/original.png and <dir>/source.txt, prints the crop rect (PDF points) and image size.
The auto-crop unions vector drawings / images adjacent to the "Figure <n>" caption; pass --clip to override.
"""
import argparse
import os
import re
import sys

import pymupdf

_HYPHEN_RE = re.compile(r"[\u2010-\u2015\u2212]")
_WS_RE = re.compile(r"[\u00a0\s]+")
_CAPTION_LINE_RE = re.compile(r"^(Figure|Table)\s+\d", re.IGNORECASE)
_HEADING_NUM_RE = re.compile(r"^\d+\.\d+(?:\.\d+)*\s+[A-Z]")


def _norm_pdf_text(s):
    return _WS_RE.sub(" ", _HYPHEN_RE.sub("-", s or "")).strip()


def _find_caption_rects(page, figure):
    if not figure:
        return []
    fig_norm = _norm_pdf_text(str(figure))
    pat_start = re.compile(
        r"^Figure\s+" + re.escape(fig_norm) + r"(?=$|[\s:.\-])",
        re.IGNORECASE,
    )
    pat_any = re.compile(
        r"\bFigure\s+" + re.escape(fig_norm) + r"(?=$|[\s:.\-])",
        re.IGNORECASE,
    )
    start_hits = []
    any_hits = []
    text_dict = page.get_text("dict")
    for b in text_dict.get("blocks", []):
        if b.get("type") != 0:
            continue
        for line in b.get("lines", []):
            raw = "".join(sp.get("text", "") for sp in line.get("spans", []))
            norm = _norm_pdf_text(raw)
            if not norm:
                continue
            r = pymupdf.Rect(line["bbox"])
            if pat_start.match(norm):
                start_hits.append(r)
            elif pat_any.search(norm):
                any_hits.append(r)
    if start_hits:
        return start_hits
    if any_hits:
        return any_hits
    return page.search_for(f"Figure {fig_norm}")


def _expand_with_nearby_text(page, u, cap, above, margin):
    W = page.rect.width
    H = page.rect.height
    pad_x = 36.0
    pad_y = 28.0
    text_dict = page.get_text("dict")

    # Pre-filter candidate non-body, non-caption text lines
    cand_lines = []
    for b in text_dict.get("blocks", []):
        if b.get("type") != 0:
            continue
        raw_lines = []
        for line in b.get("lines", []):
            txt = _norm_pdf_text("".join(sp.get("text", "") for sp in line.get("spans", [])))
            if not txt:
                continue
            lr = pymupdf.Rect(line["bbox"])
            raw_lines.append((lr, txt))
        if not raw_lines:
            continue

        # Detect multi-line body-prose paragraph blocks (e.g. wide wrapped sentences)
        if len(raw_lines) >= 2:
            max_lw = max(lr.width for lr, _ in raw_lines)
            # Exclude final short trailing line from avg char count
            body_sample = raw_lines[:-1] if len(raw_lines) > 1 else raw_lines
            avg_chars = sum(len(t) for _, t in body_sample) / len(body_sample)
            if max_lw > W * 0.62 and avg_chars >= 48:
                continue

        for lr, txt in raw_lines:
            # Header / footer band
            if lr.y0 <= margin or lr.y1 >= H - margin:
                continue
            # Off-page or tall rotated margin watermarks (e.g. "Evaluation Copy")
            if lr.x1 <= 2 or lr.x0 >= W - 2 or lr.height > H * 0.35:
                continue
            # Reject wide body-prose lines
            if lr.width > W * 0.78:
                continue
            # Reject numbered section headings (e.g. "3.1 Chiplet Configurations")
            if _HEADING_NUM_RE.match(txt) and len(txt) > 12:
                continue
            # Reject caption lines and respect caption side boundary
            if _CAPTION_LINE_RE.match(txt):
                continue
            if cap is not None:
                if lr.intersects(cap):
                    continue
                if above is True and lr.y1 > cap.y0 + 1:
                    continue
                if above is False and lr.y0 < cap.y1 - 1:
                    continue
            cand_lines.append((lr, txt))

    # Iteratively union nearby exterior labels (bounded to 3 passes to prevent runaway drift)
    res = pymupdf.Rect(u)
    base = pymupdf.Rect(u)
    used = [False] * len(cand_lines)
    for _ in range(3):
        changed = False
        probe = pymupdf.Rect(res.x0 - pad_x, res.y0 - pad_y, res.x1 + pad_x, res.y1 + pad_y)
        for idx, (lr, _txt) in enumerate(cand_lines):
            if used[idx]:
                continue
            if not lr.intersects(probe):
                continue
            # Keep vertical expansion reasonably anchored near the figure core
            if lr.y0 > base.y1 + pad_y * 2.2 or lr.y1 < base.y0 - pad_y * 2.2:
                continue
            res |= lr
            used[idx] = True
            changed = True
        if not changed:
            break
    return res & page.rect


def auto_rect(page, figure):
    caps = _find_caption_rects(page, figure) if figure else []
    W = page.rect.width
    H = page.rect.height
    margin = 60  # header / footer band
    rects = []
    for d in page.get_drawings():
        r = pymupdf.Rect(d["rect"])
        if not (r.width > 1 or r.height > 1):
            continue
        # Ignore thin full-width page divider rules (and full-height margin rules)
        if r.height < 2.2 and r.width > W * 0.72:
            continue
        if r.width < 2.2 and r.height > H * 0.72:
            continue
        # Ignore off-page bleed frames / drawings completely outside page bounds
        if r.x1 <= 0 or r.x0 >= W or (r.x0 < -2 and r.x1 > W + 2):
            continue
        r = r & page.rect
        if r.is_empty:
            continue
        rects.append(r)
    for img in page.get_images(full=True):
        try:
            r = pymupdf.Rect(page.get_image_bbox(img))
            if r.x1 <= 0 or r.x0 >= W or (r.x0 < -2 and r.x1 > W + 2):
                continue
            r = r & page.rect
            if not r.is_empty:
                rects.append(r)
        except Exception:
            pass
    rects = [r for r in rects if r.y0 > margin and r.y1 < H - margin and r.width < W * 0.98]
    if not rects:
        return None, None
    if not caps:
        u = pymupdf.Rect(rects[0])
        for r in rects[1:]:
            u |= r
        return _expand_with_nearby_text(page, u, None, None, margin), None
    cap = caps[0]

    def grow(cands, above):
        cands = sorted(cands, key=(lambda r: -r.y1) if above else (lambda r: r.y0))
        if not cands:
            return None
        u = pymupdf.Rect(cands[0])
        if (above and cap.y0 - u.y1 > 80) or (not above and u.y0 - cap.y1 > 80):
            return None
        for r in cands[1:]:
            if (above and r.y1 >= u.y0 - 30) or (not above and r.y0 <= u.y1 + 30):
                u |= r
        return u

    up = grow([r for r in rects if r.y1 <= cap.y0 + 2], True)
    down = grow([r for r in rects if r.y0 >= cap.y1 - 2], False)
    if up is not None and (down is None or up.get_area() >= down.get_area()):
        pick, is_above = up, True
    elif down is not None:
        pick, is_above = down, False
    else:
        return None, cap
    return _expand_with_nearby_text(page, pick, cap, is_above, margin), cap


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("--page", type=int, required=True, help="1-based page number")
    ap.add_argument("--figure", help='caption number, e.g. "1-2"')
    ap.add_argument("--out", required=True)
    ap.add_argument("--zoom", type=float, default=2.0)
    ap.add_argument("--clip", help="x0,y0,x1,y1 in PDF points (overrides auto)")
    ap.add_argument("--pages-text", help="page range for source.txt, e.g. 22-24 (default: --page)")
    a = ap.parse_args()

    doc = pymupdf.open(a.pdf)
    page = doc[a.page - 1]
    if a.clip:
        rect = pymupdf.Rect(*[float(v) for v in a.clip.split(",")])
    else:
        rect, cap = auto_rect(page, a.figure)
        if rect is None:
            sys.exit("could not auto-detect the figure; pass --clip x0,y0,x1,y1 (PDF points). page size: %s" % page.rect)
    rect = (rect + (-4, -4, 4, 4)) & page.rect
    os.makedirs(a.out, exist_ok=True)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(a.zoom, a.zoom), clip=rect)
    png = os.path.join(a.out, "original.png")
    pix.save(png)

    lo, hi = a.page, a.page
    if a.pages_text:
        lo, hi = [int(v) for v in a.pages_text.split("-")]
    with open(os.path.join(a.out, "source.txt"), "w", encoding="utf-8") as f:
        for p in range(lo, hi + 1):
            f.write(f"<!-- p.{p} -->\n" + doc[p - 1].get_text() + "\n")
    print(f"crop rect (pt): {tuple(round(v, 1) for v in rect)}  →  {png}  {pix.width}x{pix.height}px")
    print(f"source text: pages {lo}-{hi} → {os.path.join(a.out, 'source.txt')}")


if __name__ == "__main__":
    main()

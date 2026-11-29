#!/usr/bin/env python3
"""Extract normalized vector geometry & text anchors from a PDF figure crop region (Route 3 helper).

usage:
  python tools/pdf_geom.py <pdf> --page 23 --figure "1-2" -o <raw_geometry.json> [--clip x0,y0,x1,y1] [--scale 1.0] [--canvas-w 1100]

Reuses auto_rect() from tools/crop_figure.py so the coordinate origin (0, 0) matches original.png 1:1.
Outputs clean, deduplicated rects, lines, paths, texts (with vertical/bold hints), and raster image boxes
so static.json authoring has exact coordinates without fragile symbol-recognition heuristics.
"""
import argparse
import json
import math
import os
import re
import sys

import pymupdf

_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
if _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)

from crop_figure import auto_rect  # noqa: E402

_HYPHEN_RE = re.compile(r"[\u2010-\u2015\u2212]")
_WS_RE = re.compile(r"[\u00a0\s]+")


def _r1(v):
    return round(float(v), 1)


def _norm_text(s):
    return _WS_RE.sub(" ", _HYPHEN_RE.sub("-", s or "")).strip()


def _is_dashed(dashes):
    if not dashes:
        return False
    s = str(dashes).strip()
    if not s or s.startswith("[]"):
        return False
    # PyMuPDF formats solid lines as "[] 0" and dashed as "[3 2] 0"
    m = re.search(r"\[([^\]]+)\]", s)
    return bool(m and m.group(1).strip())


def _is_axis_aligned_rect_lines(pts, tol=0.6):
    """Detect a 4-segment closed axis-aligned rectangle drawn as 'l' segments."""
    if len(pts) < 4:
        return None
    # Remove duplicate closing point if present
    uniq = [pts[0]]
    for p in pts[1:]:
        if math.hypot(p[0] - uniq[-1][0], p[1] - uniq[-1][1]) > tol:
            uniq.append(p)
    if len(uniq) == 5 and math.hypot(uniq[0][0] - uniq[-1][0], uniq[0][1] - uniq[-1][1]) <= tol:
        uniq = uniq[:-1]
    if len(uniq) != 4:
        return None
    for i in range(4):
        a = uniq[i]
        b = uniq[(i + 1) % 4]
        if abs(a[0] - b[0]) > tol and abs(a[1] - b[1]) > tol:
            return None
    xs = [p[0] for p in uniq]
    ys = [p[1] for p in uniq]
    return (min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys))


def extract_figure_geometry(pdf_path, page_num, figure=None, clip=None, scale=None, canvas_w=None):
    doc = pymupdf.open(pdf_path)
    if page_num < 1 or page_num > len(doc):
        raise ValueError(f"page {page_num} out of range (1..{len(doc)})")
    page = doc[page_num - 1]

    if clip:
        rect = pymupdf.Rect(*[float(v) for v in clip.split(",")])
    else:
        rect, _cap = auto_rect(page, figure)
        if rect is None:
            raise ValueError(
                f"could not auto-detect figure {figure!r} on page {page_num}; pass --clip x0,y0,x1,y1 (page rect: {page.rect})"
            )
    crop = (rect + (-4, -4, 4, 4)) & page.rect
    crop_w = max(1.0, crop.width)
    crop_h = max(1.0, crop.height)

    if canvas_w is not None and canvas_w > 0:
        s = float(canvas_w) / crop_w
    elif scale is not None and scale > 0:
        s = float(scale)
    else:
        s = 1.0

    def tx(x):
        return _r1((x - crop.x0) * s)

    def ty(y):
        return _r1((y - crop.y0) * s)

    def ts(v):
        return _r1(v * s)

    rect_map = {}
    line_map = {}
    paths = []
    raw_drawing_count = 0

    def add_rect(x0, y0, x1, y1, has_fill, has_stroke, dashed, sw):
        rx0 = max(crop.x0, min(x0, x1))
        ry0 = max(crop.y0, min(y0, y1))
        rx1 = min(crop.x1, max(x0, x1))
        ry1 = min(crop.y1, max(y0, y1))
        w = rx1 - rx0
        h = ry1 - ry0
        if w < 1.5 or h < 1.5:
            return
        # Drop full-crop outer bounding backdrop fills if nearly identical to crop rect
        if w >= crop_w - 2 and h >= crop_h - 2 and not has_stroke:
            return
        nx, ny, nw, nh = tx(rx0), ty(ry0), ts(w), ts(h)
        key = (round(nx), round(ny), round(nw), round(nh))
        cur = rect_map.get(key)
        if cur:
            cur["fill"] = cur["fill"] or has_fill
            cur["stroke"] = cur["stroke"] or has_stroke
            cur["dashed"] = cur["dashed"] or dashed
            cur["strokeWidth"] = max(cur["strokeWidth"], _r1(sw * s))
        else:
            rect_map[key] = {
                "x": nx,
                "y": ny,
                "w": nw,
                "h": nh,
                "fill": has_fill,
                "stroke": has_stroke,
                "dashed": dashed,
                "strokeWidth": _r1(sw * s),
            }

    def add_line(p1, p2, dashed, sw):
        dx = p2.x - p1.x
        dy = p2.y - p1.y
        if math.hypot(dx, dy) < 1.5:
            return
        x1, y1, x2, y2 = tx(p1.x), ty(p1.y), tx(p2.x), ty(p2.y)
        if abs(y2 - y1) <= 0.6:
            orient = "h"
        elif abs(x2 - x1) <= 0.6:
            orient = "v"
        else:
            orient = "diag"
        a, b = (round(x1), round(y1)), (round(x2), round(y2))
        key = (min(a, b), max(a, b))
        cur = line_map.get(key)
        if cur:
            cur["dashed"] = cur["dashed"] or dashed
            cur["strokeWidth"] = max(cur["strokeWidth"], _r1(sw * s))
        else:
            line_map[key] = {
                "x1": x1,
                "y1": y1,
                "x2": x2,
                "y2": y2,
                "dashed": dashed,
                "strokeWidth": _r1(sw * s),
                "orient": orient,
            }

    for d in page.get_drawings():
        dr = pymupdf.Rect(d["rect"])
        if not dr.intersects(crop):
            continue
        raw_drawing_count += 1
        has_fill = d.get("fill") is not None
        has_stroke = d.get("color") is not None
        if not has_fill and not has_stroke:
            continue
        dashed = _is_dashed(d.get("dashes"))
        sw = float(d.get("width") or 0.0)
        items = d.get("items") or []
        if not items:
            continue

        # Fast path: single 're' item
        if len(items) == 1 and items[0][0] == "re":
            r = items[0][1]
            add_rect(r.x0, r.y0, r.x1, r.y1, has_fill, has_stroke, dashed, sw)
            continue

        # Fast path: single straight line 'l'
        if len(items) == 1 and items[0][0] == "l":
            add_line(items[0][1], items[0][2], dashed, sw)
            continue

        # Multi-item drawing: classify pure rects, pure lines, or general paths
        kinds = {it[0] for it in items}
        if kinds == {"re"}:
            for it in items:
                r = it[1]
                add_rect(r.x0, r.y0, r.x1, r.y1, has_fill, has_stroke, dashed, sw)
            continue

        if kinds == {"l"}:
            pts = []
            for it in items:
                p1, p2 = it[1], it[2]
                if not pts or math.hypot(p1.x - pts[-1][0], p1.y - pts[-1][1]) > 0.6:
                    pts.append([p1.x, p1.y])
                pts.append([p2.x, p2.y])
            closed = bool(d.get("closePath")) or (
                len(pts) >= 4 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) <= 0.6
            )
            if closed:
                ar = _is_axis_aligned_rect_lines(pts)
                if ar is not None:
                    rx, ry, rw, rh = ar
                    add_rect(rx, ry, rx + rw, ry + rh, has_fill, has_stroke, dashed, sw)
                    continue
            # Multiple disjoint straight lines (e.g. grid dividers)
            contiguous = all(
                math.hypot(items[i][2].x - items[i + 1][1].x, items[i][2].y - items[i + 1][1].y) <= 1.0
                for i in range(len(items) - 1)
            )
            if not contiguous and not has_fill:
                for it in items:
                    add_line(it[1], it[2], dashed, sw)
                continue

        # General multi-segment path / curve / polygon (rounded boxes, arrows, arcs, diamonds, muxes)
        pts = []
        has_curves = False
        for it in items:
            op = it[0]
            if op == "l":
                p1, p2 = it[1], it[2]
                if not pts or math.hypot(p1.x - pts[-1][0], p1.y - pts[-1][1]) > 0.6:
                    pts.append([p1.x, p1.y])
                pts.append([p2.x, p2.y])
            elif op == "c":
                has_curves = True
                p1, p4 = it[1], it[4]
                if not pts or math.hypot(p1.x - pts[-1][0], p1.y - pts[-1][1]) > 0.6:
                    pts.append([p1.x, p1.y])
                pts.append([p4.x, p4.y])
            elif op == "re":
                r = it[1]
                add_rect(r.x0, r.y0, r.x1, r.y1, has_fill, has_stroke, dashed, sw)
            elif op == "qu":
                q = it[1]
                pts.extend([[q.ul.x, q.ul.y], [q.ur.x, q.ur.y], [q.lr.x, q.lr.y], [q.ll.x, q.ll.y]])

        if pts:
            cl = dr & crop
            norm_pts = [[tx(p[0]), ty(p[1])] for p in pts[:32]]
            paths.append({
                "bbox": [tx(cl.x0), ty(cl.y0), ts(cl.width), ts(cl.height)],
                "closed": bool(d.get("closePath")),
                "fill": has_fill,
                "stroke": has_stroke,
                "dashed": dashed,
                "hasCurves": has_curves,
                "points": norm_pts,
            })

    # Extract text lines within crop
    texts = []
    tdict = page.get_text("dict", clip=crop)
    for b in tdict.get("blocks", []):
        if b.get("type") != 0:
            continue
        for line in b.get("lines", []):
            spans = line.get("spans") or []
            raw_txt = "".join(sp.get("text", "") for sp in spans)
            txt = _norm_text(raw_txt)
            if not txt:
                continue
            lr = pymupdf.Rect(line["bbox"])
            if not lr.intersects(crop):
                continue
            sizes = [float(sp.get("size", 0)) for sp in spans if sp.get("text", "").strip()]
            avg_size = (sum(sizes) / len(sizes)) if sizes else 10.0
            bold = any(
                (int(sp.get("flags", 0)) & 16) != 0 or "bold" in str(sp.get("font", "")).lower()
                for sp in spans
                if sp.get("text", "").strip()
            )
            ldir = line.get("dir") or (1.0, 0.0)
            vertical = abs(float(ldir[1])) > abs(float(ldir[0]))
            nx, ny, nw, nh = tx(lr.x0), ty(lr.y0), ts(lr.width), ts(lr.height)
            texts.append({
                "text": txt,
                "x": nx,
                "y": ny,
                "w": nw,
                "h": nh,
                "cx": _r1(nx + nw / 2.0),
                "cy": _r1(ny + nh / 2.0),
                "size": _r1(avg_size * s),
                "bold": bold,
                "vertical": vertical,
            })

    # Extract embedded raster images intersecting crop
    images = []
    for img in page.get_images(full=True):
        try:
            ir = pymupdf.Rect(page.get_image_bbox(img))
            if ir.intersects(crop):
                cl = ir & crop
                images.append({
                    "x": tx(cl.x0),
                    "y": ty(cl.y0),
                    "w": ts(cl.width),
                    "h": ts(cl.height),
                })
        except Exception:
            pass

    rects_out = sorted(rect_map.values(), key=lambda r: (r["y"], r["x"]))
    lines_out = sorted(line_map.values(), key=lambda l: (min(l["y1"], l["y2"]), min(l["x1"], l["x2"])))
    paths.sort(key=lambda p: (p["bbox"][1], p["bbox"][0]))
    texts.sort(key=lambda t: (t["y"], t["x"]))

    return {
        "meta": {
            "pdf": os.path.basename(pdf_path),
            "page": page_num,
            "figure": figure,
            "cropRect": [_r1(crop.x0), _r1(crop.y0), _r1(crop.x1), _r1(crop.y1)],
            "scale": round(s, 4),
            "width": ts(crop_w),
            "height": ts(crop_h),
            "drawingCount": raw_drawing_count,
            "imageCount": len(images),
            "isVector": raw_drawing_count > 0,
        },
        "rects": rects_out,
        "lines": lines_out,
        "paths": paths,
        "texts": texts,
        "images": images,
    }


def main():
    ap = argparse.ArgumentParser(description="Extract normalized vector geometry from a PDF figure.")
    ap.add_argument("pdf", help="Path to PDF file")
    ap.add_argument("--page", type=int, required=True, help="1-based page number")
    ap.add_argument("--figure", help='Caption number, e.g. "1-2"')
    ap.add_argument("--clip", help="x0,y0,x1,y1 in PDF points (overrides auto_rect)")
    ap.add_argument("-o", "--out", required=True, help="Output raw_geometry.json path")
    ap.add_argument("--scale", type=float, default=None, help="Scale factor from PDF points (default 1.0)")
    ap.add_argument("--canvas-w", type=float, default=None, help="Normalize crop width to target canvas units (e.g. 1100)")
    args = ap.parse_args()

    data = extract_figure_geometry(
        args.pdf,
        args.page,
        figure=args.figure,
        clip=args.clip,
        scale=args.scale,
        canvas_w=args.canvas_w,
    )
    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    m = data["meta"]
    kind = "vector" if m["isVector"] else "raster-only"
    print(
        f"extracted ({kind}) {m['width']}x{m['height']} (scale {m['scale']}): "
        f"{len(data['rects'])} rects, {len(data['lines'])} lines, {len(data['paths'])} paths, "
        f"{len(data['texts'])} texts, {len(data['images'])} images → {args.out}"
    )


if __name__ == "__main__":
    main()

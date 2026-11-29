#!/usr/bin/env python3
"""Compose a crisp side-by-side Original | Redraw comparison PNG (no pixel-overlay penalty).

Usage:
  python tools/compare.py <original.png> <redraw.png> -o <compare.png> [--title "..."]
"""
import argparse
import json
import os
import sys
from PIL import Image, ImageDraw, ImageFont


BG_CANVAS = (243, 244, 246)      # #F3F4F6
BG_CARD = (255, 255, 255)        # #FFFFFF
BG_HEADER = (249, 250, 251)      # #F9FAFB
BORDER_CARD = (209, 213, 219)    # #D1D5DB
BORDER_DIV = (229, 231, 235)     # #E5E7EB
INK_PRIMARY = (17, 24, 39)       # #111827
INK_SECONDARY = (107, 114, 128)  # #6B7280


def load_font(size: int, bold: bool = False, need_cjk: bool = False):
    candidates = []
    if need_cjk:
        if bold:
            candidates += [
                r"C:\Windows\Fonts\msyhbd.ttc",
                r"C:\Windows\Fonts\msyh.ttc",
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
                "/System/Library/Fonts/PingFang.ttc",
            ]
        else:
            candidates += [
                r"C:\Windows\Fonts\msyh.ttc",
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
                "/System/Library/Fonts/PingFang.ttc",
            ]
    if bold:
        candidates += [
            r"C:\Windows\Fonts\segoeuib.ttf",
            r"C:\Windows\Fonts\msyhbd.ttc",
            r"C:\Windows\Fonts\arialbd.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
        ]
    else:
        candidates += [
            r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\msyh.ttc",
            r"C:\Windows\Fonts\arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
        ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def has_non_ascii(text: str) -> bool:
    return any(ord(ch) > 127 for ch in (text or ""))


def flatten_white(img: Image.Image) -> Image.Image:
    rgba = img.convert("RGBA")
    bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    return Image.alpha_composite(bg, rgba).convert("RGB")


def scale_to_fit(img: Image.Image, target_h: int, max_w: int) -> Image.Image:
    w, h = img.size
    if h <= 0 or w <= 0:
        return img
    scale = target_h / float(h)
    if w * scale > max_w:
        scale = max_w / float(w)
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    if (new_w, new_h) == (w, h):
        return img
    return img.resize((new_w, new_h), Image.Resampling.LANCZOS)


def draw_card(canvas: Image.Image, x: int, y: int, card_w: int, card_h: int,
              header_h: int, pad: int, label: str, dims_text: str,
              panel_img: Image.Image, font_hdr, font_sub):
    draw = ImageDraw.Draw(canvas)
    # Card background & border
    draw.rectangle([x, y, x + card_w - 1, y + card_h - 1], fill=BG_CARD, outline=BORDER_CARD, width=1)
    # Header strip
    draw.rectangle([x + 1, y + 1, x + card_w - 2, y + header_h], fill=BG_HEADER)
    draw.line([x + 1, y + header_h, x + card_w - 2, y + header_h], fill=BORDER_DIV, width=1)

    # Left-aligned header title
    hdr_bbox = draw.textbbox((0, 0), label, font=font_hdr)
    hdr_th = hdr_bbox[3] - hdr_bbox[1]
    draw.text((x + 16, y + (header_h - hdr_th) // 2 - hdr_bbox[1]), label, fill=INK_PRIMARY, font=font_hdr)

    # Right-aligned native pixel dimensions
    sub_bbox = draw.textbbox((0, 0), dims_text, font=font_sub)
    sub_tw = sub_bbox[2] - sub_bbox[0]
    sub_th = sub_bbox[3] - sub_bbox[1]
    draw.text((x + card_w - 16 - sub_tw, y + (header_h - sub_th) // 2 - sub_bbox[1]),
              dims_text, fill=INK_SECONDARY, font=font_sub)

    # Center panel image inside the card body
    body_x = x + pad
    body_y = y + header_h + pad
    body_w = card_w - 2 * pad
    body_h = card_h - header_h - 2 * pad
    px = body_x + (body_w - panel_img.width) // 2
    py = body_y + (body_h - panel_img.height) // 2
    canvas.paste(panel_img, (px, py))


def main():
    parser = argparse.ArgumentParser(description="Create a side-by-side Original | Redraw comparison image.")
    parser.add_argument("original", help="Path to original figure PNG/JPG")
    parser.add_argument("redraw", help="Path to bare redraw PNG")
    parser.add_argument("-o", "--out", required=True, help="Output comparison PNG path")
    parser.add_argument("--title", default="", help="Optional title above the panels")
    parser.add_argument("--redraw-label", default="Redraw", help="Header label for right panel (e.g. 'Redraw (faithful)')")
    parser.add_argument("--height", type=int, default=720, help="Target panel height in px (default: 720)")
    parser.add_argument("--max-panel-w", type=int, default=1200, help="Max panel width in px (default: 1200)")
    args = parser.parse_args()

    if not os.path.exists(args.original):
        print(f"error: original image not found: {args.original}", file=sys.stderr)
        sys.exit(1)
    if not os.path.exists(args.redraw):
        print(f"error: redraw image not found: {args.redraw}", file=sys.stderr)
        sys.exit(1)

    orig_raw = flatten_white(Image.open(args.original))
    redraw_raw = flatten_white(Image.open(args.redraw))
    orig_size = [orig_raw.width, orig_raw.height]
    redraw_size = [redraw_raw.width, redraw_raw.height]

    orig_scaled = scale_to_fit(orig_raw, args.height, args.max_panel_w)
    redraw_scaled = scale_to_fit(redraw_raw, args.height, args.max_panel_w)

    outer_pad = 28
    gap = 24
    card_pad = 16
    header_h = 42

    body_h = max(orig_scaled.height, redraw_scaled.height)
    card_h = header_h + body_h + 2 * card_pad
    left_w = max(320, orig_scaled.width + 2 * card_pad)
    right_w = max(320, redraw_scaled.width + 2 * card_pad)

    title_text = (args.title or "").strip()
    title_h = 44 if title_text else 0

    total_w = outer_pad * 2 + left_w + gap + right_w
    total_h = outer_pad * 2 + title_h + card_h

    canvas = Image.new("RGB", (total_w, total_h), BG_CANVAS)
    draw = ImageDraw.Draw(canvas)

    redraw_label = (args.redraw_label or "Redraw").strip() or "Redraw"
    font_title = load_font(20, bold=True, need_cjk=has_non_ascii(title_text))
    font_hdr = load_font(15, bold=True, need_cjk=has_non_ascii(redraw_label))
    font_sub = load_font(13, bold=False, need_cjk=False)

    cards_y = outer_pad
    if title_text:
        tb = draw.textbbox((0, 0), title_text, font=font_title)
        draw.text((outer_pad, outer_pad - tb[1] + 4), title_text, fill=INK_PRIMARY, font=font_title)
        cards_y = outer_pad + title_h

    draw_card(
        canvas, outer_pad, cards_y, left_w, card_h, header_h, card_pad,
        "Original", f"{orig_size[0]} × {orig_size[1]}", orig_scaled, font_hdr, font_sub,
    )
    draw_card(
        canvas, outer_pad + left_w + gap, cards_y, right_w, card_h, header_h, card_pad,
        redraw_label, f"{redraw_size[0]} × {redraw_size[1]}", redraw_scaled, font_hdr, font_sub,
    )

    out_path = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.save(out_path, format="PNG", optimize=True)

    print(json.dumps({
        "origSize": orig_size,
        "redrawSize": redraw_size,
        "out": out_path,
    }))


if __name__ == "__main__":
    main()

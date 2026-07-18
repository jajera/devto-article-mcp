#!/usr/bin/env python3
"""Rebuild the silent Dev.to Article MCP demo MP4 (Weather Pulse card format)."""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
BUILD = HERE / "_build"

# Match Weather Pulse silent-demo canvas
W, H = 1440, 1080
BG = (0, 0, 0)
TEAL = (56, 189, 168)
WHITE = (245, 248, 250)
MUTED = (170, 178, 186)
ACCENT = (120, 220, 200)

CARD_SECS = 3
CONTENT_SECS = 6
ARCH_SECS = 7
OUT = HERE / "devto-article-mcp-demo.mp4"

STILLS = {
    "arch": HERE / "arch.png",
    "validate": HERE / "01-validate.png",
    "preview": HERE / "02-preview.png",
    "apply": HERE / "03-apply.png",
    "revalidate": HERE / "04-revalidate.png",
    "draft": HERE / "05-live-draft.png",
    "proof": HERE / "06-unpublished-proof.png",
}


def font(size: int, bold: bool = False):
    candidates = [
        "/usr/share/fonts/montserrat-fonts/Montserrat-Bold.ttf"
        if bold
        else "/usr/share/fonts/montserrat-fonts/Montserrat-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
        if bold
        else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
        if bold
        else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf"
        if bold
        else "/usr/share/fonts/opentype/urw-base35/NimbusSans-Regular.otf",
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def draw_centered(draw: ImageDraw.ImageDraw, lines, gap: int = 18) -> None:
    measured = []
    total_h = 0
    for text, fnt, color in lines:
        bbox = draw.textbbox((0, 0), text, font=fnt)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        measured.append((text, fnt, color, tw, th))
        total_h += th + gap
    total_h -= gap
    y = (H - total_h) // 2
    for text, fnt, color, tw, th in measured:
        draw.text(((W - tw) // 2, y), text, font=fnt, fill=color)
        y += th + gap


def black_card(path: Path, lines) -> None:
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, W, 8], fill=TEAL)
    draw.rectangle([0, H - 8, W, H], fill=TEAL)
    draw_centered(draw, lines)
    img.save(path)


def fit_on_black(src_path: Path, out_path: Path) -> None:
    """Center the still on a black canvas. Never stretch — preserve aspect ratio."""
    src = Image.open(src_path).convert("RGBA")
    scale = min(W / src.width, H / src.height)
    nw, nh = max(1, int(src.width * scale)), max(1, int(src.height * scale))
    if scale != 1:
        src = src.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (W, H), BG)
    canvas.paste(src, ((W - nw) // 2, (H - nh) // 2), src)
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, 0, W, 8], fill=TEAL)
    draw.rectangle([0, H - 8, W, H], fill=TEAL)
    canvas.save(out_path)


def require_stills() -> None:
    missing = [str(path) for path in STILLS.values() if not path.exists()]
    if missing:
        raise SystemExit("Missing stills:\n" + "\n".join(missing))


def pick_encoder() -> str:
    out = subprocess.run(
        ["ffmpeg", "-hide_banner", "-encoders"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    if "libx264" in out:
        return "libx264"
    if "libopenh264" in out:
        return "libopenh264"
    raise SystemExit("No H.264 encoder (need libx264 or libopenh264)")


def build_assets() -> None:
    if BUILD.exists():
        shutil.rmtree(BUILD)
    BUILD.mkdir(exist_ok=True)

    title_f = font(64, True)
    sub_f = font(36, True)
    body_f = font(32)

    black_card(
        BUILD / "title.png",
        [
            ("Kiro Birthday · Day 5", sub_f, MUTED),
            ("Dev.to Article MCP", title_f, WHITE),
            ("offline validate · deliberate fix · unpublished draft", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-problem.png",
        [
            ("The problem", title_f, WHITE),
            ("Publishing failures arrive too late", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-product.png",
        [
            ("What you get", title_f, WHITE),
            ("Local Markdown → MCP tools → Forem draft", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-flow.png",
        [
            ("End-to-end flow", title_f, WHITE),
            ("validate → preview → apply → live unpublished draft", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-arch.png",
        [
            ("Architecture at a glance", title_f, WHITE),
            ("stdio MCP server · layered TypeScript process", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-layers.png",
        [
            ("Layered process", title_f, WHITE),
            ("transport · tools · core · fixer · Forem client", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-modules.png",
        [
            ("Deterministic local engine", title_f, WHITE),
            ("path safety · parsers · rules · dual-hash fixer", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-tools.png",
        [
            ("Focused tool surface", title_f, WHITE),
            ("five tools — no browse / search / publish CRUD", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-safety.png",
        [
            ("Safety before side effects", title_f, WHITE),
            ("preview first · confirm writes · published: false", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-validate.png",
        [
            ("Validate locally", title_f, WHITE),
            ("tags.alphanumeric catches invalid dev-to", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-preview.png",
        [
            ("Preview the fix", title_f, WHITE),
            ("dev-to → devto with exact hashes", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-apply.png",
        [
            ("Apply the fix", title_f, WHITE),
            ("confirmed write · flow-array tags preserved", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-revalidate.png",
        [
            ("Revalidate locally", title_f, WHITE),
            ("article is clean before any network call", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-draft.png",
        [
            ("Create a live draft", title_f, WHITE),
            ("real Forem draft id + unpublished URL", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "card-proof.png",
        [
            ("Proof on Dev.to", title_f, WHITE),
            ("Unpublished Post banner confirms draft-only", body_f, ACCENT),
        ],
    )
    black_card(
        BUILD / "end.png",
        [
            ("Built with Kiro", title_f, WHITE),
            ("#BuildWithKiro #TeamKiro @kirodotdev", body_f, WHITE),
        ],
    )

    fit_on_black(STILLS["arch"], BUILD / "slide-arch.png")
    fit_on_black(STILLS["validate"], BUILD / "slide-validate.png")
    fit_on_black(STILLS["preview"], BUILD / "slide-preview.png")
    fit_on_black(STILLS["apply"], BUILD / "slide-apply.png")
    fit_on_black(STILLS["revalidate"], BUILD / "slide-revalidate.png")
    fit_on_black(STILLS["draft"], BUILD / "slide-draft.png")
    fit_on_black(STILLS["proof"], BUILD / "slide-proof.png")


def run_ffmpeg(encoder: str) -> None:
    inputs = [
        ("title.png", CARD_SECS),
        ("card-problem.png", CARD_SECS),
        ("card-product.png", CARD_SECS),
        ("card-flow.png", CARD_SECS),
        ("card-arch.png", CARD_SECS),
        ("slide-arch.png", ARCH_SECS),
        ("card-layers.png", CARD_SECS),
        ("card-modules.png", CARD_SECS),
        ("card-tools.png", CARD_SECS),
        ("card-safety.png", CARD_SECS),
        ("card-validate.png", CARD_SECS),
        ("slide-validate.png", CONTENT_SECS),
        ("card-preview.png", CARD_SECS),
        ("slide-preview.png", CONTENT_SECS),
        ("card-apply.png", CARD_SECS),
        ("slide-apply.png", CONTENT_SECS),
        ("card-revalidate.png", CARD_SECS),
        ("slide-revalidate.png", CONTENT_SECS),
        ("card-draft.png", CARD_SECS),
        ("slide-draft.png", CONTENT_SECS),
        ("card-proof.png", CARD_SECS),
        ("slide-proof.png", CONTENT_SECS),
        ("end.png", CARD_SECS),
    ]

    cmd: list[str] = ["ffmpeg", "-y"]
    for name, secs in inputs:
        cmd += ["-loop", "1", "-t", str(secs), "-i", name]

    n = len(inputs)
    filters = []
    for i in range(n):
        filters.append(f"[{i}:v]scale={W}:{H},setsar=1,fps=30,format=yuv420p[v{i}]")
    concat_in = "".join(f"[v{i}]" for i in range(n))
    filters.append(f"{concat_in}concat=n={n}:v=1:a=0[outv]")

    cmd += [
        "-filter_complex",
        ";".join(filters),
        "-map",
        "[outv]",
        "-an",
        "-c:v",
        encoder,
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(OUT),
    ]
    if encoder == "libx264":
        i = cmd.index("libx264")
        cmd[i + 1 : i + 1] = ["-preset", "medium", "-crf", "20"]
    else:
        cmd += ["-b:v", "2500k"]

    print(f"Encoding {n} segments → {OUT.name}")
    subprocess.run(cmd, cwd=BUILD, check=True)
    print(f"Wrote {OUT}")


def main() -> None:
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found on PATH")
    require_stills()
    encoder = pick_encoder()
    print(f"Using encoder: {encoder}")
    build_assets()
    run_ffmpeg(encoder)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        sys.exit(exc.returncode)

"""CSA trailer certification report engine - reproduces the v2 template layout (US Letter)."""
import io, os, re, json, functools, hashlib, collections, logging
from xml.sax.saxutils import escape
import qrcode
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_JUSTIFY, TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, Table,
                                TableStyle, PageBreak, Flowable, KeepTogether)
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import ImageReader, simpleSplit

HERE = os.path.dirname(os.path.abspath(__file__))
LOGO = os.path.join(HERE, "assets", "logo.png")
DEFAULT_QR = os.path.join(HERE, "assets", "csa_verification_qr.png")
FATIGUE = os.path.join(HERE, "assets", "fatigue.png")
AUSTRALIA_WATERMARK = os.path.join(HERE, "assets", "Aus_dark_Watermark.png")
NAVY, BLUE, HEAD = colors.HexColor("#00205B"), colors.HexColor("#4F81BD"), colors.HexColor("#95B3D7")
G = 9.81
W, H = letter
BAR = 54
FX, FW = 90, 468
FRAME_TOP, FRAME_BOT = H - 138, 70
CALC = {"a1", "a2", "a3", "a4", "a5", "a6", "a7"}


# ----------------------------------------------------------------- fonts (template uses Carlito = Calibri metrics)
def _find_font(dirs, filename):
    """Find a font file by name, ignoring upper/lower case (Linux file names are case-sensitive: Calibri.ttf vs calibri.ttf)."""
    want = filename.lower()
    for d in dirs:
        try:
            for entry in os.listdir(d):
                if entry.lower() == want and os.path.isfile(os.path.join(d, entry)):
                    return os.path.join(d, entry)
        except OSError:
            continue
    return None


def _register_fonts():
    dirs = [os.path.join(HERE, "assets", "fonts"), r"C:\Windows\Fonts", "/usr/share/fonts/truetype/crosextra",
            "/usr/share/fonts/truetype/carlito", "/Library/Fonts", "/System/Library/Fonts/Supplemental"]
    # Prefer Calibri when it is already installed on the host. Keep Carlito
    # bundled as the redistributable, metric-compatible fallback.
    sets = [("calibri.ttf", "calibrib.ttf", "calibrii.ttf", "calibriz.ttf"),
            ("Carlito-Regular.ttf", "Carlito-Bold.ttf", "Carlito-Italic.ttf", "Carlito-BoldItalic.ttf")]
    # REPORT_FONT_FAMILY: "auto" (default: Calibri if installed, else Carlito), "calibri" or "carlito".
    preference = os.getenv("REPORT_FONT_FAMILY", "auto").strip().lower() or "auto"
    if preference == "calibri": sets = sets[:1]
    elif preference == "carlito": sets = sets[1:]
    for files in sets:
        paths = [_find_font(dirs, f) for f in files]
        if all(paths):
            for name, p in zip(("Body", "Body-Bold", "Body-Italic", "Body-BoldItalic"), paths):
                pdfmetrics.registerFont(TTFont(name, p))
            pdfmetrics.registerFontFamily("Body", normal="Body", bold="Body-Bold", italic="Body-Italic", boldItalic="Body-BoldItalic")
            logging.getLogger("uvicorn.error").info("Report body font files: %s", ", ".join(paths))
            return paths
    if preference != "auto":
        raise RuntimeError(f"REPORT_FONT_FAMILY={preference} requires all four font styles in assets/fonts or a system font directory")
    logging.getLogger("uvicorn.error").warning("No Calibri/Carlito font files found (assets/fonts); the PDF falls back to Helvetica.")
    return None

REPORT_FONT_PATHS = _register_fonts()
if REPORT_FONT_PATHS:
    FONT, FONT_B, FONT_I, FONT_BI = "Body", "Body-Bold", "Body-Italic", "Body-BoldItalic"
else:
    FONT, FONT_B, FONT_I, FONT_BI = "Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"


def _register_cover_title_font():
    dirs = [os.path.join(HERE, "assets", "fonts"), r"C:\Windows\Fonts",
            "/usr/share/fonts/truetype/msttcorefonts", "/Library/Fonts", "/System/Library/Fonts/Supplemental"]
    names = ("verdanab.ttf", "Verdana_Bold.ttf", "Verdana Bold.ttf")
    path = next(filter(None, (_find_font(dirs, name) for name in names)), None)
    if not path:
        return FONT_B
    pdfmetrics.registerFont(TTFont("CoverTitle-Bold", path))
    return "CoverTitle-Bold"


COVER_TITLE_FONT = _register_cover_title_font()

COVER_TITLE_DEFAULT = "Certificate of Conformity"
COVER_TITLE_LEFT, COVER_TITLE_RIGHT = 190, 32   # the logo ends at x=182; the title ends 32pt from the page edge


def cover_title_fit(text, width_of):
    """The cover title in capitals, and the scale (1 or less) that keeps it on one line beside the logo.

    The first letter is always 36pt and the rest 22pt. When the text is too long for the space, both
    sizes shrink together. width_of(character, size) measures one character in the cover font.
    """
    title = " ".join(str(text or "").split()).upper() or COVER_TITLE_DEFAULT.upper()
    room = W - COVER_TITLE_RIGHT - COVER_TITLE_LEFT
    natural = sum(width_of(ch, 36 if i == 0 else 22) for i, ch in enumerate(title))
    return title, (min(1.0, room / natural) if natural else 1.0)


# ----------------------------------------------------------------- schema
def F(id, label, type="text", default="", opts=None, unit=""):
    return dict(id=id, label=label, type=type, default=default, opts=opts or [], unit=unit)

def I(id, label, h):
    return dict(id=id, label=label, h=h)

GENERAL = [
    F("rae_no", "RAE No."),
    F("applicant", "Applicant"),
    F("applicant_address", "Applicant address", "textarea"),
    F("client", "Client (short name)", default="ATT"),
    F("project_name", "Project name"),
    F("cert_no", "Certification No."),
 
    F("date", "Report date", "date"),
    F("atm", "ATM", "number", unit="kg"),
    F("axle_type", "Axle type", "select", "Dual Axle", ["Dual Axle", "Single Axle", "Tri Axle"]),
    F("trailer_type", "Trailer description", default="trailer"),
    F("rev", "Revision", default="R0"),
    F("rev_date", "Revision date", "date"),
    F("rev_details", "Revision details", default="Initial Release"),
    F("prepared_by", "Prepared by (initials)"),
    F("checked_by", "Checked by (initials)"),
    F("material", "Material"),
    F("fu", "Tensile strength", "number", unit="MPa"),
    F("fy", "Yield strength", "number", unit="MPa"),
    F("young", "Young's modulus", "number", unit="GPa"),
    F("nu", "Poisson's ratio", "number"),
    F("rho", "Density", "number", unit="kg/m3"),
]

def analysis_fields(n, loc="Drawbar"):
    return [F(f"a{n}_stress", "Max stress (neglecting local)", "number", unit="MPa"),
            F(f"a{n}_loc", "Location of max stress", default=loc),
            F(f"a{n}_def", "Max deformation", "number", unit="mm")]

def analysis_images(n):
    return [I(f"a{n}_load", "Load & constraints applied on the trailer", 100),
            I(f"a{n}_stress_img", f"Stress Distribution Plot for Analysis {n}", 56),
            I(f"a{n}_probe", "Stress Distribution Plot with the probe", 56),
            I(f"a{n}_disp", f"Displacement Plot for Analysis {n}", 99)]

SECTIONS = [
    dict(id="cert", title="Certificate of Conformity", fields=[], images=[]),
    dict(id="index", title="Report Index", fields=[], images=[]),
    dict(id="background", title="Background & Scope of Work", fields=[],
         images=[I("bg_front", "3D Isometric Model in Autodesk Inventor - Front", 85), I("bg_back", "3D Isometric Model in Autodesk Inventor - Back", 85)]),
    dict(id="summary", title="Summary of Compliance", fields=[], images=[]),
    dict(id="requirements", title="Requirements", fields=[], images=[]),
    dict(id="geometry", title="Analysis Pre-processing & Geometry",
         fields=[F("length_mm", "Overall length", "number", unit="mm"), F("width_mm", "Overall width", "number", unit="mm"),
                 F("susp_mm", "Distance coupling to suspension", "number", unit="mm")],
         images=[I("geo_iso", "3D Isometric Model", 90), I("geo_top", "Top View showing the length and width of the trailer", 85), I("geo_side", "Side View showing the distance of suspension from coupling", 85)]),
    dict(id="methodology", title="Methodology & Material", fields=[], images=[]),
    dict(id="meshing", title="Meshing",
         fields=[F("nodes", "Mesh nodes", "number"), F("elements", "Mesh elements", "number")],
         images=[I("mesh", "Meshed model", 135)]),
    dict(id="a1", title="5.1 ANALYSIS 1 - Longitudinal Tension and Compression", fields=analysis_fields(1), images=analysis_images(1)),
    dict(id="a2", title="5.2 ANALYSIS 2 - Transverse thrust", fields=analysis_fields(2, "Hanger"), images=analysis_images(2)),
    dict(id="a3", title="5.3 ANALYSIS 3 - Vertical Tension and Compression", fields=analysis_fields(3, "Chassis"), images=analysis_images(3)),
    dict(id="a4", title="5.4 ANALYSIS 4 - Drawbar Dynamic Test",
         fields=[F("tow_mass", "Towing vehicle mass T", "number", unit="t")] + analysis_fields(4) + [
             F("a4_nmodes", "Number of modes", "number"), F("a4_mass", "mass participation", "number", unit="%"),
             F("a4_f1", "f1", "number", unit="Hz"), F("a4_f2", "f2", "number", unit="Hz"),
             F("a4_xpart", "X participation", "number", unit="%"), F("a4_ypart", "Y participation", "number", unit="%"),
             F("a4_hloc", "Harmonic stress location", default="drawbar"), F("a4_nstress", "Harmonic normal stress", "number", unit="MPa")],
         images=[I("a4_modes", "Modes extracted from Modal Analysis", 81), I("a4_mass_img", "Ratio of effective mass to total mass extracted from Modal Analysis", 63),
                 I("a4_load", "Load & constraints applied on the trailer", 100),
                 I("a4_fx", "Frequency Response at coupling holes in X-axis", 48), I("a4_fy", "Frequency Response at coupling holes in Y-axis", 48), I("a4_fz", "Frequency Response at coupling holes in Z-axis", 48),
                 I("a4_disp", "Displacement Plot for Analysis 4", 99),
                 I("a4_stress_img", "Stress Distribution Plot for Analysis 4", 56), I("a4_probe", "Stress Distribution Plot with the probe", 56),
                 I("a4_harm", "Normal Stress Distribution Plot at Y-axis from Harmonic Response Analysis", 72)]),
    dict(id="a5", title="5.5 ANALYSIS 5 - Structural strength of the trailer", fields=analysis_fields(5, "Chassis"),
         images=[I("a5_load", "Force acting on Chassis top surface & Spring Hangers", 99), I("a5_remote", "Remote Displacement at Coupling Mount holes and Spring Hanger Bracket", 88),
                 I("a5_react", "Reaction forces at Coupling and Spring Bracket respectively", 78), I("a5_hangers", "Reaction forces at all Hangers", 64),
                 I("a5_disp", "Displacement Plot for Analysis 5", 85), I("a5_stress_img", "Stress Distribution Plot for Analysis 5", 56), I("a5_probe", "Stress Distribution Plot with the probe", 56)]),
    dict(id="a6", title="5.6 ANALYSIS 6 - Drawbar Safety Chain Attachment Points ",
         fields=[F("sc_t", "Plate / RHS thickness", "number", unit="mm"), F("sc_d", "Hole clearance diameter", "number", unit="mm"),
                 F("sc_n", "Number of bolts carrying chain", "number"),
                 F("sc_leg", "Weld size t_w (minimum fillet weld size)", "number", unit="mm"), F("sc_wlen", "Weld length l_w", "number", unit="mm"),
                 F("sc_fuw", "Weld electrode tensile strength Fuw", "number", default="430", unit="MPa"),
                F("sc_p", "Applied force P on the weld (blank = 0.5 x 9.81 x ATM)", "number", unit="N")],
         images=[I("sc_img", "Safety chain mount", 100)]),
    dict(id="a7", title="5.7 ANALYSIS 7 - Coupling",
         fields=[F("cp_n", "Number of coupling bolts", "number"), F("cp_bolt", "Bolt size"), F("cp_grade", "Bolt grade"),
                 F("cp_t", "Coupling plate thickness", "number", unit="mm"), F("cp_d", "Hole clearance diameter", "number", unit="mm"),
                 F("cp_df", "Bolt diameter (df)", "number", unit="mm"), F("cp_ae", "Edge distance (ae)", "number", unit="mm")],
         images=[I("cp_img", "Coupling mount (bolt locations)", 70)]),
    dict(id="conclusion", title="Conclusion", fields=[], images=[]),
    dict(id="references", title="References", fields=[F("material_url", "Material datasheet URL")], images=[]),
]

def schema():
    return dict(general=GENERAL, sections=SECTIONS)


# ----------------------------------------------------------------- styles
def _align(value, fallback=TA_LEFT):
    return {"left": TA_LEFT, "center": TA_CENTER, "centre": TA_CENTER, "right": TA_RIGHT, "justify": TA_JUSTIFY}.get(str(value).lower(), fallback)

def ST(layout=None):
    layout = layout or {}
    body_al = _align(layout.get("text_align"), TA_JUSTIFY)
    head_al = _align(layout.get("heading_align"), TA_LEFT)
    cap_al = _align(layout.get("caption_align"), TA_CENTER)
    body = ParagraphStyle("body", fontName=FONT, fontSize=10.5, leading=13, alignment=body_al, spaceAfter=8)
    cell = ParagraphStyle("cell", fontName=FONT, fontSize=10.5, leading=13)
    return dict(
        body=body,
        tight=ParagraphStyle("tight", parent=body, spaceAfter=2),
        p1=ParagraphStyle("p1", parent=body, alignment=TA_LEFT, spaceAfter=13.5),
        p1b=ParagraphStyle("p1b", parent=body, fontName=FONT_B, alignment=TA_LEFT, spaceAfter=13.5),
        bul1=ParagraphStyle("bul1", parent=body, alignment=TA_LEFT, leftIndent=36, bulletIndent=18, spaceAfter=2),
        raeno=ParagraphStyle("raeno", fontName=FONT_B, fontSize=20, leading=24, textColor=NAVY, alignment=TA_CENTER, spaceAfter=19),
        h1=ParagraphStyle("h1", fontName=FONT_B, fontSize=18, leading=22, textColor=BLUE, alignment=head_al, spaceAfter=12),
        h16=ParagraphStyle("h16", fontName=FONT_B, fontSize=16, leading=20, textColor=BLUE, alignment=head_al, spaceBefore=6, spaceAfter=10),
        h2=ParagraphStyle("h2", fontName=FONT_B, fontSize=12, leading=15, textColor=BLUE, alignment=head_al, spaceBefore=8, spaceAfter=4),
        cap=ParagraphStyle("cap", fontName="Helvetica-Bold", fontSize=10, leading=12, alignment=cap_al, spaceBefore=3, spaceAfter=8),
        cell=cell,
        cellc=ParagraphStyle("cellc", parent=cell, alignment=TA_CENTER),
        celb=ParagraphStyle("celb", fontName=FONT_B, fontSize=10.5, leading=13, alignment=TA_CENTER),
        li=ParagraphStyle("li", fontName=FONT, fontSize=10.5, leading=13, leftIndent=14, firstLineIndent=-14, spaceAfter=3),
        bul=ParagraphStyle("bul", parent=body, alignment=TA_LEFT, leftIndent=14, firstLineIndent=-14, spaceAfter=2),
        bul2=ParagraphStyle("bul2", parent=body, alignment=TA_LEFT, leftIndent=28, firstLineIndent=-14, spaceAfter=2),
        reqb=ParagraphStyle("reqb", parent=body, alignment=TA_LEFT, leftIndent=19, bulletIndent=3, spaceAfter=6),
        num=ParagraphStyle("num", fontName=FONT_B, fontSize=10.5, leading=13, leftIndent=7, spaceBefore=4, spaceAfter=0),
        sub=ParagraphStyle("sub", parent=body, alignment=TA_LEFT, leftIndent=46, bulletIndent=28, bulletFontName="Courier", bulletFontSize=10.5, spaceAfter=0),
        legend=ParagraphStyle("legend", parent=body, alignment=TA_LEFT, spaceAfter=13),
        eq=ParagraphStyle("eq", parent=body, alignment=TA_LEFT, leftIndent=108, spaceAfter=3),
        warn=ParagraphStyle("warn", fontName=FONT_B, fontSize=10.5, leading=13, textColor=colors.HexColor("#B00020")),
    )

CAPTION_GAP_PT = 20
HN = lambda num, text: f"{num}&nbsp;&nbsp;&nbsp;&nbsp;{escape(text)}"
RED = lambda t: f'<font color="#B00020"><b>{t}</b></font>'


# ----------------------------------------------------------------- flowables
class Slot(Flowable):
    """Image slot: fills with the uploaded image, otherwise leaves a dashed blank box for later editing."""
    def __init__(self, data, label, h, align="center", offset_x=0, offset_y=0, sid=None, snap=False):
        super().__init__(); self.data, self.label, self.h = data, label, h * mm
        self.align, self.offset_x, self.offset_y = align, offset_x * mm, offset_y * mm
        self.sid, self.snap = sid, snap
        self._ch = self.h
    def wrap(self, aw, ah):
        self.w = aw
        self._ch = self.h
        if self.snap and self.data:
            try:
                iw, ih = ImageReader(io.BytesIO(self.data)).getSize()
                self._ch = ih * min(aw / iw, self.h / ih)
            except Exception:
                pass
        return aw, self._ch
    def _record(self, x, y, w, h, filled):
        if not self.sid:
            return
        try:
            ax, ay = self.canv.absolutePosition(x, y)
            boxes = self.canv._section_pages.setdefault("__images", {})
            boxes[self.sid] = {"page": self.canv.getPageNumber(), "x": ax, "y": ay, "w": w, "h": h, "filled": filled}
        except Exception:
            pass
    def draw(self):
        c = self.canv
        if self.data:
            try:
                ir = ImageReader(io.BytesIO(self.data)); iw, ih = ir.getSize()
                s = min(self.w / iw, self.h / ih); dw, dh = iw * s, ih * s
                factor = {"left": 0, "center": .5, "centre": .5, "right": 1}.get(str(self.align).lower(), .5)
                x = min(max((self.w - dw) * factor + self.offset_x, 0), max(self.w - dw, 0))
                y = min(max((self._ch - dh) / 2 + self.offset_y, 0), max(self._ch - dh, 0))
                c.drawImage(ir, x, y, dw, dh, mask="auto")
                self._record(x, y, dw, dh, True)
                return
            except Exception:
                pass
        c.setStrokeColor(colors.HexColor("#9AA5B5")); c.setDash(4, 3); c.setLineWidth(0.8)
        c.rect(0, 0, self.w, self.h); c.setDash()
        self._record(0, 0, self.w, self.h, False)


_n = [0]
class CapField(Flowable):
    def __init__(self, text): super().__init__(); self.text = text
    def wrap(self, aw, ah): self.w = aw; return aw, 8 * mm
    def draw(self):
        _n[0] += 1
        self.canv.acroForm.textfield(name=f"caption_{_n[0]}", value=self.text, x=self.canv.absolutePosition(0, 1 * mm)[0], y=self.canv.absolutePosition(0, 1 * mm)[1], width=self.w, height=6 * mm,
            fontName="Helvetica-Bold", fontSize=8, textColor=colors.black, fillColor=colors.white, borderColor=colors.HexColor("#9AA5B5"),
            borderWidth=0.6, forceBorder=True)

class CellField(Flowable):
    def __init__(self, w, name): super().__init__(); self.w, self.name = w, name
    def wrap(self, aw, ah): return self.w, 6 * mm
    def draw(self):
        self.canv.acroForm.textfield(name=self.name, value="", x=self.canv.absolutePosition(0, 0)[0], y=self.canv.absolutePosition(0, 0)[1], width=self.w, height=6 * mm, fontName="Helvetica", fontSize=8.5,
            textColor=colors.black, fillColor=colors.white, borderColor=colors.HexColor("#9AA5B5"), borderWidth=0.6, forceBorder=True)

class PageMarker(Flowable):
    """Records the page a section (toc=False) or an index entry (toc=True) starts on."""
    def __init__(self, key, toc=False):
        super().__init__(); self.key, self.toc = key, toc
    def wrap(self, aw, ah): return 0, 0
    def draw(self):
        try:
            d = self.canv._toc_pages if self.toc else self.canv._section_pages
            d.setdefault(self.key, self.canv.getPageNumber())
        except Exception:
            pass


def first_page_watermark(canv, doc):
    if doc.page != 1 or not getattr(doc, "_cover", False) or not os.path.isfile(AUSTRALIA_WATERMARK):
        return
    canv.saveState()
    try:
        canv.setFillAlpha(0.4)
    except (AttributeError, NotImplementedError):
        pass
    canv.drawImage(AUSTRALIA_WATERMARK, 125, H - 540, 414, 334, preserveAspectRatio=True, anchor="c", mask="auto")
    canv.restoreState()


class NumCanvas(rl_canvas.Canvas):
    def __init__(self, *a, meta=None, section_pages=None, toc_pages=None, ops=None, **k):
        super().__init__(*a, **k); self._st = []; self.meta = meta or {}
        self._section_pages = section_pages if section_pages is not None else {}
        self._toc_pages = toc_pages if toc_pages is not None else {}
        self._ops = ops or {"blank": [], "del": []}
        self._drop, self._seen, self._cur, self._first, self._lp = [], set(), [""], {}, [0]
    def showPage(self):
        # logical page = layout page (blank pages inserted by the user are not counted)
        p = self.getPageNumber()
        for key, val in self._section_pages.items():
            if isinstance(val, int) and key not in self._seen:
                self._seen.add(key); self._cur[0] = key; self._first[key] = self._lp[0]
        sec, rel = self._cur[0], self._lp[0] - self._first.get(self._cur[0], 0)
        hit = lambda o: o["sec"] == sec and o["rel"] == rel
        drop = self._lp[0] > 0 and any(hit(o) for o in self._ops["del"])
        self._st.append(dict(self.__dict__)); self._drop.append(drop); self._startPage()
        for o in self._ops["blank"]:
            if hit(o):
                self._st.append(dict(self.__dict__)); self._drop.append(False); self._startPage()
                title = str(o.get("title") or "")
                st = o.get("style") if isinstance(o.get("style"), dict) else {}
                size = max(4, min(72, float(st.get("size") or 10.5)))
                fam = st.get("font") if st.get("font") in _FAMILIES else "carlito"
                bold, italic = bool(st.get("bold")), bool(st.get("italic"))
                font = _FAMILIES[fam][(1 if bold else 0) + (2 if italic else 0)]
                lead = max(4, min(144, float(st.get("lead") or size * 1.24)))
                lines = simpleSplit(title, font, size, FW)
                align = o.get("align") if o.get("align") in ("left", "center", "right", "justify") else "left"
                color = st.get("color", "#000000")
                try: color = colors.HexColor(color) if isinstance(color, str) else BLUE
                except ValueError: color = BLUE
                bg = st.get("bg")
                self.saveState(); self.setFont(font, size); self.setFillColor(color)
                if bg:
                    try:
                        self.setFillColor(colors.HexColor(bg)); self.rect(FX, FRAME_TOP - size - (len(lines) - 1) * lead - size * .25, FW, max(size, len(lines) * lead), fill=1, stroke=0)
                        self.setFillColor(color)
                    except ValueError: pass
                for line_no, line in enumerate(lines):
                    y = FRAME_TOP - size - line_no * lead
                    line_w = pdfmetrics.stringWidth(line, font, size)
                    x = FX + ((FW - line_w) / 2 if align == "center" else (FW - line_w if align == "right" else 0))
                    self.drawString(x, y, line)
                    if st.get("underline"):
                        self.setStrokeColor(color); self.setLineWidth(max(.4, size * .045)); self.line(x, y - max(.7, size * .08), x + line_w, y - max(.7, size * .08))
                self.restoreState()
        self._lp[0] += 1
    def save(self):
        fin, cnt = [], 0
        for d in self._drop:
            if d: fin.append(cnt + 1)
            else: cnt += 1; fin.append(cnt)
        remap = lambda v: fin[v - 1] if isinstance(v, int) and 1 <= v <= len(fin) else v
        for store in (self._section_pages, self._toc_pages):
            for key, val in list(store.items()):
                if key == "__images":
                    for box in val.values():
                        box["page"] = remap(box.get("page"))
                else:
                    store[key] = remap(val)
        states = [s for s, d in zip(self._st, self._drop) if not d]
        n = len(states)
        for i, s in enumerate(states):
            self.__dict__.update(s); self.decor(i, n); super().showPage()
        super().save()
    def _text(self, x, top, text, font, size, color=colors.black, dy=None):
        self.setFillColor(color); self.setFont(font, size)
        self.drawString(x, H - top - (size * 0.92 if dy is None else dy), text)

    def _draw_cover(self):
        c = self
        if os.path.isfile(LOGO):
            c.drawImage(LOGO, 76, H - 100, 106, 58, mask="auto", preserveAspectRatio=True, anchor="w")
        c.setFillColor(colors.black)
        title, scale = cover_title_fit(self.meta.get("cert_title"), lambda ch, size: c.stringWidth(ch, COVER_TITLE_FONT, size))
        title_width = sum(c.stringWidth(ch, COVER_TITLE_FONT, (36 if i == 0 else 22) * scale) for i, ch in enumerate(title))
        room = W - COVER_TITLE_RIGHT - COVER_TITLE_LEFT
        x, base = COVER_TITLE_LEFT + (room - title_width) / 2, H - 82   # centred in the space beside the logo
        for i, ch in enumerate(title):
            size = (36 if i == 0 else 22) * scale
            c.setFont(COVER_TITLE_FONT, size)
            c.drawString(x, base, ch)
            x += c.stringWidth(ch, COVER_TITLE_FONT, size)
        for k, t in enumerate(["Composite Structures Australia Pty Ltd", "www.csaengineering.com.au", "info@csaengineering.com.au",
                               "8/8 Christensen Road, Stapylton Qld 4207.", "P: +61 452 292 355"]):
            c._text(90, 638 + k * 12.75, t, FONT, 10.6)
        for k, t in enumerate(["Certifier -", "Noel Singh", "Fellow IEAustCPEng RPEQ 23862 NER"]):
            c._text(332, 642 + k * 15, t, FONT, 11)
        qr = self.meta.get("qr")
        if qr:
            if self.meta.get("default_qr"):
                # Keep the screenshot's pixels and proportions, and reserve a white quiet zone.
                c.saveState(); c.setFillColor(colors.white); c.rect(506, H - 699, 63, 63, fill=1, stroke=0); c.restoreState()
                reader = ImageReader(io.BytesIO(qr)); iw, ih = reader.getSize()
                scale = min(53 / iw, 53 / ih); dw, dh = iw * scale, ih * scale
                x, y = 506 + (63 - dw) / 2, H - 699 + (63 - dh) / 2
                c.drawImage(reader, x, y, dw, dh, mask="auto")
            else:
                x, y, dw, dh = 506, H - 699, 63, 63
                c.drawImage(ImageReader(io.BytesIO(qr)), x, y, dw, dh, mask="auto")
            self._section_pages.setdefault("__images", {})["qr"] = {"page": 1, "x": x, "y": y, "w": dw, "h": dh, "filled": True}

    def decor(self, i, n):
        c = self
        c.setFillColor(NAVY); c.rect(0, 0, BAR, H, stroke=0, fill=1)
        c.saveState(); c.translate(BAR / 2 + 4, H / 2); c.rotate(90); c.setFillColor(colors.white)
        c.setFont("Helvetica", 10.4); c.drawCentredString(0, 0, "CSA Engineering"); c.restoreState()
        # Shared page badge: inset, rounded, and deliberately independent from
        # the sidebar width so its geometry stays identical on every page.
        badge_x, badge_y, badge_w, badge_h, badge_r = 6, 120, 44, 49, 12
        c.setFillColor(colors.HexColor("#4F81BD")); c.setStrokeColor(colors.white); c.setLineWidth(1.5)
        c.roundRect(badge_x, badge_y, badge_w, badge_h, badge_r, stroke=0, fill=1)
        path = c.beginPath()
        k = badge_r * 0.55228475
        path.moveTo(badge_x + badge_r, badge_y)
        path.curveTo(badge_x + badge_r - k, badge_y, badge_x, badge_y + badge_r - k, badge_x, badge_y + badge_r)
        path.lineTo(badge_x, badge_y + badge_h - badge_r)
        path.curveTo(badge_x, badge_y + badge_h - badge_r + k, badge_x + badge_r - k, badge_y + badge_h, badge_x + badge_r, badge_y + badge_h)
        path.moveTo(badge_x + badge_w - badge_r, badge_y)
        path.curveTo(badge_x + badge_w - badge_r + k, badge_y, badge_x + badge_w, badge_y + badge_r - k, badge_x + badge_w, badge_y + badge_r)
        path.lineTo(badge_x + badge_w, badge_y + badge_h - badge_r)
        path.curveTo(badge_x + badge_w, badge_y + badge_h - badge_r + k, badge_x + badge_w - badge_r + k, badge_y + badge_h, badge_x + badge_w - badge_r, badge_y + badge_h)
        c.drawPath(path, stroke=1, fill=0)
        c.setFillColor(colors.white); c.setFont("Helvetica", 12)
        c.drawCentredString(badge_x + badge_w / 2, badge_y + (badge_h - 12) / 2 + .5, f"{i + 1}/{n}")
        if i == 0 and self.meta.get("cover"):
            self._draw_cover()
        else:
            if os.path.isfile(LOGO):
                c.drawImage(LOGO, 90, H - 118, 141, 76, mask="auto", preserveAspectRatio=True, anchor="nw")
            for k, t in enumerate(["8/8 Christensen Road, Stapylton Qld 4207.", "E: info@csaengineering.com.au", "P: +61 452 292 355", "www.csaengineering.com.au"]):
                c._text(359, 45 + k * 14, t, "Helvetica", 10)
        x = FX
        for k, (txt, filled) in enumerate(self.meta.get("footer", [])):
            if k:
                c.setFillColor(colors.black); c.setFont(FONT, 10.6); c.drawString(x, 29.5, " | "); x += c.stringWidth(" | ", FONT, 10.6)
            ff = FONT_B if filled else FONT   # filled (dynamic) footer values are bold
            c.setFillColor(colors.black if filled else colors.HexColor("#9A9A9A")); c.setFont(ff, 10.6)
            c.drawString(x, 29.5, txt); x += c.stringWidth(txt, ff, 10.6)


# ----------------------------------------------------------------- context
class Ctx:
    def __init__(self, data, images, template, layout=None, extras=None, removed=None):
        self.d, self.im, self.tpl, self.warn = data, images, template, []
        self.layout, self.s, self.active = layout or {}, ST(layout), None
        self.extras, self.removed = extras or {}, set(removed or [])
        self.anchored = {}   # section id -> {paragraph id -> figure flowables placed straight after that paragraph}
        self.labels = {f["id"]: f["label"] for f in GENERAL + [x for s in SECTIONS for x in s["fields"]]}
        self.label_keys = {}
        for field in GENERAL + [x for s in SECTIONS for x in s["fields"]]:
            self.label_keys.setdefault(field["label"].casefold(), field["id"])
        self.defs = {f["id"]: f["default"] for f in GENERAL + [x for s in SECTIONS for x in s["fields"]]}
        self.toc, self.dyn_heading = {}, ""
        self.html = False  # build_html(): tag field values so the browser can patch them per keystroke
        self.mark = False  # tag values in both builds so paragraph ids can ignore them (stripped before PDF render)

    def _tag(self, k, out, label=None):
        if not (self.html or self.mark):
            return out
        return f"{self._dynamic_key(k)}{label if label is not None else self.labels.get(k, k)}{out}"

    def _dynamic_key(self, key):
        active = str(self.active or "")
        if not re.fullmatch(r"(?:a\d+|analysis-\d+)", active, re.I):
            return key
        return re.sub(r"(?<![A-Za-z0-9-])a\d+(?=_|$)", active, str(key), count=1, flags=re.I)

    def raw(self, k):
        k = self._dynamic_key(k)
        value = self.d.get(k, self.defs.get(k, ""))
        if k in {"material", "fu", "fy", "young", "nu", "rho"} and (value is None or not str(value).strip()):
            material_rows = self.materials()
            if material_rows:
                material_value = material_rows[0].get(k, "")
                if material_value is not None and str(material_value).strip():
                    value = material_value
        return str(value if value is not None else "").strip()

    def standards(self):
        items = self.d.get("standards", [])
        if not isinstance(items, list):
            return []
        rows = []
        for item in items:
            if not isinstance(item, dict):
                continue
            standard = str(item.get("standard") or "").strip()
            requirement = str(item.get("requirement") or "").strip()
            conformity = str(item.get("conformity") or "Full Compliance").strip()
            if standard or requirement:
                rows.append(dict(standard=standard, requirement=requirement, conformity=conformity))
        return rows

    def materials(self):
        """Return normalized material rows; retain compatibility with legacy single-material reports."""
        items = self.d.get("materials")
        if isinstance(items, list):
            rows = []
            for item in items:
                if not isinstance(item, dict):
                    continue
                row = {
                    "material": str(item.get("material") or item.get("grade") or "").strip(),
                    "fu": item.get("fu", item.get("tensile_mpa", "")),
                    "fy": item.get("fy", item.get("yield_mpa", "")),
                    "young": item.get("young", item.get("youngs_modulus_gpa", "")),
                    "nu": item.get("nu", item.get("poisson_ratio", "")),
                    "rho": item.get("rho", item.get("density_kg_m3", "")),
                }
                if any(str(value or "").strip() for value in row.values()):
                    rows.append(row)
            return rows

        # Older saved reports contain one material in the root-level fields.
        legacy = {key: self.d.get(key, "") for key in ("material", "fu", "fy", "young", "nu", "rho")}
        return [legacy] if any(str(value or "").strip() for value in legacy.values()) else []

    def ph(self, label, key=None):
        field_key = key or self.label_keys.get(str(label).casefold())
        if field_key is None:
            field_key = "placeholder__" + re.sub(r"[^a-z0-9]+", "_", str(label).casefold()).strip("_")
        value = str(self.d.get(self._dynamic_key(field_key)) or "").strip()
        if value:
            return f"<b>{escape(value)}</b>"
        placeholder = f'<font color="#9A9A9A"><i>[ {escape(label)} ]</i></font>'
        # Direct hints need stable keys so every grey placeholder opens the dialog
        # and retains its value on the next preview render.
        return self._tag(field_key, placeholder, label=label) if key is None else placeholder
    def v(self, k, bold=True):
        x = self.raw(k)
        if k in ("date", "rev_date") and len(x) == 10 and x[4:5] == "-" and x[7:8] == "-":
            x = f"{x[8:10]}-{x[5:7]}-{x[:4]}"
        shown = (f"<b>{escape(x)}</b>" if bold else escape(x)) if x else self.ph(self.labels.get(k, k), key=k)
        return self._tag(k, shown)
    def text(self, k):
        x = self.raw(k)
        return self._tag(k, escape(x).replace("\n", "<br/>") if x else self.ph(self.labels.get(k, k), key=k))
    def n(self, k):
        """Numeric value of a field. Tolerates thousands separators and trailing units ("3,000 kg" -> 3000)."""
        text = self.raw(k)
        try: return float(text)
        except ValueError: pass
        m = re.search(r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?", re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", text))
        return float(m.group(0)) if m else None
    def calc_ph(self, label):
        """Grey hint for a CALCULATED value that cannot be worked out yet. It is deliberately not an editable
        field: it fills itself in as soon as the input values it depends on are entered."""
        return f'<font color="#9A9A9A"><i>[ {escape(label)} ]</i></font>'
    def num(self, x, fmt="{:,.2f}", label="calc"):
        out = f"<b>{fmt.format(x)}</b>" if x is not None else self.calc_ph(label)   # dynamic values are bold
        # calculated values are marked (not editable) so a paragraph keeps its id when they change
        return f"\ue006{out}\ue007" if (self.html or self.mark) else out
    def nv(self, k, fmt="{:g}", label="calc"):
        """A numeric field shown as typed (tagged so the live preview can edit it in place)."""
        value = self.n(k)
        # Keep the editable placeholder under a single field marker. Using num()
        # here nests a generic calculation hint inside the actual field tag.
        out = f"<b>{fmt.format(value)}</b>" if value is not None else self.ph(self.labels.get(k, label), key=k)
        return self._tag(k, out)

    def P(self, t, st="body"):
        return Paragraph(t, self.s[st])

    def main(self, t, st="h1"):
        """The section's main heading: honours a renamed heading and its alignment from the editor."""
        over = self.raw("heading__" + str(self.active)) if self.active else ""
        if over:
            t = escape(over)
        if re.fullmatch(r"(?:a|analysis-)\d+", str(self.active or ""), re.I):
            t = re.sub(r"\s+For (?:the )?trailers?\b[\s\S]*$", "", str(t), flags=re.I).strip()
        style = self.s[st]
        pos = self.raw("heading_align__" + str(self.active)) if self.active else ""
        if pos and pos != "inherit":
            style = style.clone(f"{st}_{self.active}"); style.alignment = _align(pos, style.alignment)
        p = Paragraph(t, style); p.rg_main = True
        # live preview: section heading tools (add image / add-remove analysis)
        p.rg_sec = str(self.active or "")
        p.rg_imgs = bool(re.fullmatch(r"(?:a|analysis-)\d+", p.rg_sec)) or any(s["id"] == p.rg_sec and s["images"] for s in SECTIONS)
        return p

    def slot(self, sid, label, h):
        sid = self._dynamic_key(sid)
        if sid in self.removed:
            return []
        if self.tpl:
            return [Slot(None, label, h), CapField(label)]
        if not self.im.get(sid):
            return []
        try:
            h = max(20, min(float(self.raw("img_height__" + sid)), 140)) if self.raw("img_height__" + sid) else h
        except ValueError:
            pass
        cap = self.raw("cap__" + sid) or label
        image_align = self.raw("img_align__" + sid)
        if not image_align or image_align == "inherit":
            image_align = self.layout.get("image_align", "center")
        caption_position = self.raw("cap_pos__" + sid)
        if not caption_position or caption_position == "inherit":
            caption_position = self.layout.get("caption_position", "below")
        try: offset_x = float(self.raw("img_offset_x__" + sid) or 0)
        except ValueError: offset_x = 0
        try: offset_y = float(self.raw("img_offset_y__" + sid) or 0)
        except ValueError: offset_y = 0
        image = Slot(self.im.get(sid), cap, h, image_align, offset_x, offset_y, sid=sid, snap=True)
        if str(self.raw("cap_style__" + sid) or "").lower() == "body":
            cap_style = self.s["body"] if caption_position == "above" else ParagraphStyle("body_gap", parent=self.s["body"], spaceBefore=CAPTION_GAP_PT)
        else:
            cap_style = ParagraphStyle("cap_gap", parent=self.s["cap"],
                spaceBefore=CAPTION_GAP_PT if caption_position != "above" else 0,
                spaceAfter=CAPTION_GAP_PT if caption_position == "above" else self.s["cap"].spaceAfter)
        caption_pid = "cap__" + sid
        caption_markup = _inline_para_markup(self, caption_pid, cap, cap_style.fontName)
        caption = Paragraph(caption_markup if caption_markup is not None else escape(cap), cap_style)
        caption = _para_style(self, caption_pid, caption)
        caption_align = str(self.d.get("para_align__" + caption_pid) or "").lower()
        if caption_align in ("left", "center", "right", "justify"):
            caption = Paragraph(caption.text, caption.style.clone(f"{caption.style.name}_{caption_pid}", alignment=_align(caption_align)))
        caption.rg_pid = caption_pid   # live preview: the figure title is editable in place (saved as cap__<id>)
        try: gap = max(-150.0, min(float(self.raw("img_gap__" + sid) or 0), 200))
        except ValueError: gap = 0
        parts = [caption, image] if caption_position == "above" else [image, caption]
        if gap: parts.insert(0, Spacer(1, gap * mm))
        return [KeepTogether(parts)]
    def extra_slots(self, section_id):
        """Figures the user added to a section. A figure with img_after__<id> = <paragraph id> is placed right after
        that paragraph (i.e. on the page it was added to); the others go at the end of the section."""
        out = []
        self.anchored.pop(section_id, None)
        for item in self.extras.get(section_id, []):
            if not isinstance(item, dict) or not item.get("id"):
                continue
            try:
                height = max(20, min(float(item.get("h", 75)), 140))
            except (TypeError, ValueError):
                height = 75
            slots = self.slot(str(item["id"]), str(item.get("label") or "Additional figure"), height)
            if slots and self.raw("img_pagetop__" + str(item["id"])):
                slots = [PageBreak()] + slots   # figure added to a page whose first content is the anchor paragraph: start that page
            before = str(self.raw("img_before__" + str(item["id"])) or "")
            after = str(self.raw("img_after__" + str(item["id"])) or "")
            anchor = str(section_id) + "__before__" + before.split(str(section_id) + "__", 1)[-1] if before.startswith(str(section_id) + "__") else after
            if slots and anchor.startswith(str(section_id) + "__"):
                self.anchored.setdefault(section_id, {}).setdefault(anchor, []).extend(slots)
            else:
                out += slots
        return out

    def tbl(self, rows, widths, head=True, pad=3):
        t = Table(rows, colWidths=widths, repeatRows=1 if head else 0)
        sty = [("GRID", (0, 0), (-1, -1), 0.6, NAVY), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
               ("TOPPADDING", (0, 0), (-1, -1), pad), ("BOTTOMPADDING", (0, 0), (-1, -1), pad)]
        if head: sty.append(("BACKGROUND", (0, 0), (-1, 0), HEAD))
        t.setStyle(TableStyle(sty)); t.rg_pad = pad; return t


# ----------------------------------------------------------------- shared text helpers
KNOWN_STD = {"ADR62/02": "Australian Design Rules 62/02 – Mechanical Connections Between Vehicles – 2007.",
             "AS4100-2020": "Steel Structures", "AS4100": "Steel Structures", "AS4100-1998": "Steel Structures"}

def _std_codes(c):
    out = []
    for r in c.standards():
        code = re.sub(r"^standard\s*:\s*", "", r["standard"].strip(), flags=re.I).split("\n")[0]
        code = re.sub(r"\s*[-–—]\s*\d+(?:\.\d+)+.*$", "", code).strip()
        if code and code.lower() not in [x.lower() for x in out]:
            out.append(code)
    return out

def _std_line(code):
    known = KNOWN_STD.get(re.sub(r"\s", "", code).upper())
    if known:
        return f"<b>{escape(code)}:</b> {escape(known)}"
    return f"<b>{escape(code)}</b>"

def _join(items):
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]

def kg(c): return c.n("atm")

def active_analysis_number(c, fallback):
    m = re.search(r"(?:a|analysis-)(\d+)$", str(c.active or ""), re.I)
    return int(m.group(1)) if m else fallback

def strength_block(c, n):
    st, fy = c.n(f"a{n}_stress"), c.n("fy")
    lim = 0.9 * fy if fy else None
    loc = c.raw(f"a{n}_loc").lower()
    locs = f"<b>{escape(loc)}</b>" if loc else c.ph("Location of max stress")
    stress = c.nv(f"a{n}_stress", "{:g}", "stress")
    out = [c.P(f"As per the stress distribution results obtained from the finite element analysis, the maximum Von Mises stress of {stress} MPa was observed on {locs}.", "tight"),
           c.P("This value represents the design action effect SX."),
           c.P(f"The corresponding design capacity (ϕRu), determined in accordance with AS 4100:2020, considering the yield stress of {c.v('fy')} MPa for {c.v('material')} used for Structural member, with a capacity reduction factor <b>(ϕ) of 0.9.</b>"),
           c.P(f"SX ≤ ϕ Ru also satisfy that ∴ {stress} ≤ {c.num(lim, '{:g}', '0.9 x Yield strength')}")]
    if st is not None and lim is not None and st > lim:
        c.warn.append(f"Analysis {active_analysis_number(c, n)}: stress {st:g} MPa > 0.9 x yield ({lim:g} MPa)")
        out.append(c.P(RED("The maximum stress exceeds the design capacity - engineer review required.")))
    else:
        out.append(c.P(f"Therefore, the Trailer satisfies the design strength requirements and is considered structurally safe under the applied loading conditions for {c.v('material')}."))
    return out

def deform_text(c, n):
    return c.P(f"As shown above, following is the deformation of the structure under the analysis loading condition. The maximum deformation was observed is {c.nv(f'a{n}_def', '{:g}', 'deformation')} mm.")


# ----------------------------------------------------------------- section builders
def sec_cert(c):
    s = c.s
    b = lambda t: Paragraph(t, s["p1b"])
    # label bold, typed value regular weight
    kv = lambda label, value: Paragraph(f"<b>{label}</b> {value}", s["p1"])
    applicant = c.v("applicant", bold=False)
    address = " ".join(c.raw("applicant_address").split())
    if address:
        applicant += f" {c._tag('applicant_address', escape(address))}"
    out = [Paragraph(f'RAE No: {c.v("rae_no")}', s["raeno"]),
           kv("Name and address of Applicant:", applicant),
           kv("Project Name:", c.v("project_name", bold=False)),
           kv("Certification No:", c.v("cert_no", bold=False)),
           Paragraph("<b>Product Classification:</b> Trailer Certification", s["p1"]),
           b("Certification was carried within following scope"), b("Australian Standards:")]
    codes = [] if c.tpl else _std_codes(c)
    items = [_std_line(x) for x in codes] or [c.ph("Enter standards in Summary of Compliance")]
    out += [Paragraph(t, s["bul1"], bulletText="•") for t in items]
    out += [Spacer(1, 16), Paragraph("The assessment process has been carried out in accordance with the individual rules and conditions agreed with the applicant.", s["p1"]),
            Paragraph("<b>Valid till: 5 Years From issue date (Yearly Inspection required)</b>", s["p1"]), Spacer(1, 18)]
    hdr = [Paragraph(x, s["celb"]) for x in ["Revision", "Date", "Revision Details", "Prepared By", "Checked By"]]
    row = [Paragraph(c.v(k, bold=False), s["cellc"]) for k in ["rev", "rev_date", "rev_details", "prepared_by", "checked_by"]]
    out.append(c.tbl([hdr, row], [52, 63, 195, 83, 75], pad=6))
    return out + [PageBreak()]

def sec_index(c):
    s, t = c.s, c.toc
    index_cell = ParagraphStyle("index_cell", parent=s["cell"], fontSize=8.5, leading=10)
    index_cellc = ParagraphStyle("index_cellc", parent=s["cellc"], fontSize=8.5, leading=10)
    index_celb = ParagraphStyle("index_celb", parent=s["celb"], fontSize=8.5, leading=10)
    index_head_section = ParagraphStyle("index_head_section", parent=index_celb, alignment=TA_LEFT)
    rows = [[Paragraph("Sr. No.", index_celb), Paragraph("Section", index_head_section), Paragraph("Page No.", index_celb)]]
    row_after, row_key = [None], [None]
    def add(no, title, key, after=None):
        title = re.sub(r"\s+For trailers\b.*$", "", title, flags=re.I)
        title = re.sub(r"\s+Points\s+Longitudinal tension\b.*$", "", title, flags=re.I)
        title = re.sub(r"\s*[-–—]\s*Coupling plate\b.*$", "", title, flags=re.I)
        title = re.sub(r"[‘’'\"]Drawbars?[‘’'\"]?", "Drawbar", title, flags=re.I)
        title = re.sub(r"\bDynamic Testing\b", "Dynamic Test", title, flags=re.I)
        title = re.sub(r"\s+Drawbar\s*$", "", title, flags=re.I)
        title = re.sub(r"\s*[–—]\s*", "- ", title)
        title = re.sub(r"\s+", " ", title).strip(" -–—")
        if len(title) > 72:
            title = title[:69].rsplit(" ", 1)[0].rstrip(" -–—") + "…"
        row = [Paragraph(no, index_cellc), Paragraph(escape(title), index_cell), Paragraph(str(t.get(key, "")), index_cellc)]
        if after is None:
            rows.append(row); row_after.append(None); row_key.append(key); return
        # a page added in the editor: listed right after the entry it follows (and after other pages added there before it)
        pos = next((i for i in range(len(rows) - 1, 0, -1) if row_key[i] == after), None)
        pos = len(rows) if pos is None else pos + 1
        while pos < len(rows) and row_after[pos] == after: pos += 1
        rows.insert(pos, row); row_after.insert(pos, after); row_key.insert(pos, key)
    add("1.", "Background & Scope of Work", "bg"); add("2.", "Summary of Compliance", "summary"); add("3.", "Requirements", "req")
    add("4.", "Analysis pre-processing", "pre"); add("4.1", "Geometry", "geo"); add("4.2", "Methodology", "meth")
    add("4.3", "Material", "mat"); add("4.4", "Meshing", "mesh"); add("5.", "Analysis & Results", "ana")
    for i, a in enumerate(_analysis_sections_for_report(c), 1):
        add(f"5.{i}", a.get("compliance_requirement") or re.sub(r"^5\.\d+\s+", "", a["title"]), f"ana{i}")
        for j, sub in enumerate(_subsections(c, a["id"]), 1):
            add(f"5.{i}.{j}", sub["title"], f"sub{i}.{j}")
    add("6.", "Conclusion", "concl"); add("7.", "References", "ref")
    try:
        _o = json.loads(c.d.get("pgops")) if isinstance(c.d.get("pgops"), str) else (c.d.get("pgops") or {})
    except (TypeError, ValueError):
        _o = {}
    for op in (_o.get("blank") if isinstance(_o, dict) and isinstance(_o.get("blank"), list) else []):
        if not (isinstance(op, dict) and op.get("id") and op.get("after")): continue
        edited = c.d.get(f"para__{op.get('sec')}__blank_{op['id']}")
        title = edited if isinstance(edited, str) else str(op.get("title") or "")
        if not title.strip(): continue
        add("", re.sub(r"\s+", " ", title), f"blank:{op['id']}", after=str(op["after"]))
    # The controlled template has a deliberately compact Index table.  Keep
    # the page references dynamic, while fixing its geometry to the approved
    # CSA layout rather than letting ReportLab infer row heights from content.
    # Preserve Table's normal drawing state and suppress only its centring
    # adjustment, so the controlled three-column table starts at the frame's
    # left edge without affecting the page chrome.
    widths = [42, 298, 68]
    heights = [52] + [22] * (len(rows) - 1)
    table = Table(rows, colWidths=widths, rowHeights=heights, repeatRows=1)
    table._hAlignAdjust = lambda x, _sW=0: x - 12
    table.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), .6, colors.black),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("BACKGROUND", (0, 0), (-1, 0), HEAD),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        # Bring the Section heading and entries closer to their left border.
        ("LEFTPADDING", (1, 1), (1, -1), 2),
    ]))
    # These attributes are also read by build_html(), keeping the live preview
    # aligned with the controlled PDF instead of maintaining a second layout.
    table.rg_pad = 0
    table.rg_row_heights = heights
    table.rg_border_color = "#000000"
    table.rg_border_width = .6
    table.rg_section_cell_padding = 2
    return [Spacer(1, 10), c.main("Index:"), table, PageBreak()]

def sec_background(c):
    ax = f"{c.v('axle_type')} Trailer"
    lines = [_std_line(x) for x in _std_codes(c)] or [_std_line("ADR 62/02"), _std_line("AS 4100-2020")]
    out = [PageMarker("bg", toc=True), c.main(HN("1.", "Background & Scope of Work")),
           c.P(f"This report has been prepared for {c.v('applicant')} ({c.v('client')}) to evaluate the structural integrity of the {c.v('project_name')}. Structural analysis has been carried out for the newly developed trailer chassis and its internal load-carrying members. The trailer has been certified as a {ax} rated for {c.v('atm')} kg ATM."),
           c.P("<b>The scope of work undertaken by CSA Engineering includes:</b>"),
           c.P(f"•&nbsp;&nbsp;&nbsp;Performing Finite Element Analysis (FEA) on {ax} stress distribution and structural strength analysis.", "bul"),
           c.P("•&nbsp;&nbsp;&nbsp;Verifying compliance with safety and performance criteria, ensuring durability and operational efficiency", "bul"),
           c.P("•&nbsp;&nbsp;&nbsp;Standards referred:", "bul")]
    out += [c.P(f"•&nbsp;{t}", "bul2") for t in lines]
    imgs = c.slot("bg_front", "3D Isometric Model in Autodesk Inventor - Front", 85) + c.slot("bg_back", "3D Isometric Model in Autodesk Inventor - Back", 85)
    return out + ([PageBreak()] + imgs if imgs else []) + [PageBreak()]

CONF_FILL = {
    "full compliant": "#32CD32", "full compliance": "#32CD32", "fully compliant": "#32CD32",
    "partial compliant": "#FFD700", "partial compliance": "#FFD700",
    "client scope": "#4A90E2",
    "not compliant": "#F4B6B6",
}

def sec_summary(c):
    s = c.s
    widths = [26, 109, 255, 78]
    out = [PageMarker("summary", toc=True), c.main(HN("2.", "Summary of Compliance")),
           c.P("The following table evaluates the trailer specifications against the governing requirements of AS 4100-2020: Steel Structures, ADR 62/02 is categorized as follows:"),
           c.P('Full Compliant (<font backColor="#33cc33">Green</font>): Requirement clearly stated in document.', "legend"),
           c.P('Partial Compliant (<font backColor="#ffeb3b">Yellow</font>): Requirement not stated but likely met.', "legend"),
           c.P('Client Scope (<font backColor="#6fa8dc">Blue</font>): Outside current assessment scope.', "legend")]
    rows = [[Paragraph(x, s["celb"]) for x in ["No.", "Standard", "Compliance requirement", "Conformity"]]]
    standards = c.standards()
    fills = []
    if c.tpl:
        for i in range(8):
            rows.append([Paragraph(str(i + 1), s["cellc"]), CellField(widths[1] - 4, f"standard_{i + 1}"), CellField(widths[2] - 4, f"requirement_{i + 1}"), CellField(widths[3] - 4, f"conformity_{i + 1}")])
    elif standards:
        for i, item in enumerate(standards):
            rows.append([Paragraph(str(i + 1), s["cellc"]), Paragraph("<b>" + escape(item["standard"]).replace("\n", "<br/>") + "</b>", s["cell"]),
                         Paragraph(escape(item["requirement"]).replace("\n", "<br/>"), s["cell"]), Paragraph("<b>" + escape(item["conformity"]) + "</b>", s["cellc"])])
            conformity_key = " ".join(item["conformity"].split()).casefold()
            fill = CONF_FILL.get(conformity_key)
            if fill:
                fills.append(("BACKGROUND", (3, i + 1), (3, i + 1), colors.HexColor(fill)))
    else:
        rows.append([Paragraph("1", s["cellc"]), Paragraph(c.ph("add standards in the report builder"), s["cell"]), Paragraph("", s["cell"]), Paragraph("", s["cell"])])
    t = c.tbl(rows, widths, pad=4)
    # Let ReportLab split this table between standards instead of pushing the
    # entire table to the next page. Repeat the column heading on continuations.
    # splitInRow also permits a single unusually tall standard to split if needed.
    t.splitByRow = 1
    t.splitInRow = 1
    t.repeatRows = 1
    t.rg_kind, t.rg_removable = "compliance", bool(standards) and not c.tpl  # live preview: add/remove row icons
    if fills: t.setStyle(TableStyle(fills))
    return out + [t, PageBreak()]

def _std_clause(item):
    """(standard code, clause number) of one Summary-of-Compliance row, e.g. ("ADR 62/02", "14.2.1.1.1")."""
    std = re.sub(r"^standard\s*:\s*", "", str(item.get("standard") or "").strip(), flags=re.I).split("\n")[0]
    m = re.search(r"\s*[-–—]\s*(?:clause\s*)?(\d+(?:\.\d+)+)\s*$", std, re.I) or re.search(r"\bclause\s*(\d+(?:\.\d+)+)", std, re.I)
    clause = m.group(1) if m else ""
    if not clause:
        m = re.match(r"\s*(?:clause\s*)?(\d+(?:\.\d+)+)\b[\s:.\-–—]*", str(item.get("requirement") or ""), re.I)
        clause = m.group(1) if m else ""
    code = re.sub(r"\s*[-–—]\s*(?:clause\s*)?\d+(?:\.\d+)+.*$", "", std, flags=re.I).strip()
    return code, clause

def sec_req(c):
    standards = c.standards()
    codes = _std_codes(c) if standards and not c.tpl else []
    intro = (f"The following requirements apply for the trailer structural compliance as per {escape(_join(codes))}," if codes
             else "The following requirements apply for the trailer structural compliance as selected in the Summary of Compliance.")
    out = [PageMarker("req", toc=True), c.main(HN("3.", "Requirements")), c.P(intro)]
    if c.tpl:
        for i in range(8):
            out.append(Table([[Paragraph(f"{i + 1}.", c.s["li"]), CellField(FW - 18, f"requirement_note_{i + 1}")]], colWidths=[14, FW - 14]))
    elif standards:
        for item in standards:
            code, clause = _std_clause(item)
            req = re.sub(r"^\s*(?:clause\s*)?" + re.escape(clause) + r"\b[\s:.\-–—]*", "", item["requirement"] or "", flags=re.I) if clause else (item["requirement"] or "")
            head = f"{code}- Clause {clause}: " if code and clause else (f"{code}: " if code else "")
            out.append(Paragraph(escape(head + (req or item["standard"] if not head else req)).replace("\n", "<br/>"), c.s["reqb"], bulletText="•"))
    else:
        out.append(c.P(c.ph("Add standards in the Summary of Compliance section.")))
    return out + [PageBreak()]

def sec_geometry(c):
    s = c.s
    out = [PageMarker("pre", toc=True), c.main(HN("4.", "Analysis Pre-processing:")),
           c.P("The Trailer is analyzed using the finite element analysis technique. The software used for analysis is ANSYS Workbench which is used in the automotive industry for over a decade. 3D elements have been used in modelling as these are the most appropriate for static structural analysis."),
           PageMarker("geo", toc=True), c.P("4.1 Geometry", "h16"),
           c.P(f"{c.v('applicant')} has provided the required 3D geometric data that was required for the structural analysis of the trailer. Shown following are the dimensions of the major structural members of the trailer which was used for the analysis."),
           Spacer(1, 6)]
    return out + c.slot("geo_iso", "3D Isometric Model", 90) + c.slot("geo_top", "Top View showing the length and width of the trailer", 85) \
        + c.slot("geo_side", "Side View showing the distance of suspension from coupling", 85) + [PageBreak()]

def _tagged(t, kind, removable):
    t.rg_kind, t.rg_removable = kind, removable  # live preview: add/remove row icons
    return t

def sec_methodology(c):
    s = c.s
    material_rows = c.materials()
    material_names = [f"<b>{escape(row['material'])}</b>" for row in material_rows if row["material"]]
    material_description = ", ".join(material_names) if material_names else c.v("material")
    steps = [("Model Preparation:", [f"The CAD model of the {c.v('project_name')} was imported into the FEA software.",
                                     "Geometric simplifications were applied where appropriate to improve computational efficiency without affecting the structural behaviour of the trailer."]),
             ("Material Assignment:", [f"{material_description} was assigned to the relevant structural members based on design requirements.",
                                       "Mechanical properties such as yield strength, ultimate strength, Young’s modulus, and Poisson’s ratio were defined."]),
             ("Meshing Strategy:", ["A fine mesh was applied to areas with high stress concentrations to improve accuracy.", "A balance between computational efficiency and precision was maintained."]),
             ("Boundary Conditions & Load Application:", ["The models were fixed at the necessary supports to replicate real-world constraints.", "Various load cases were applied to simulate different load conditions."]),
             ("Analysis Execution & Validation:", ["The simulation was run to determine stress distribution, deformations, and failure points.", "Results were validated by checking against engineering standards and previous empirical data."])]
    out = [PageMarker("meth", toc=True), c.main("4.2 Methodology", "h16"),
           c.P("The trailer assembly was analyzed using the Finite Element Analysis (FEA) technique. ANSYS Workbench was utilized to evaluate the structural response of the trailer under the loading conditions specified in ADR 62/02 Clause 14. Three-dimensional solid elements were used in the finite element model to accurately represent the geometry and load transfer characteristics of the structure.")]
    for i, (title, items) in enumerate(steps, 1):
        out.append(Paragraph(f"{i}.&nbsp;&nbsp;&nbsp;{escape(title)}", s["num"]))
        out += [Paragraph(t, s["sub"], bulletText="o") for t in items]
    mat = [[Paragraph(x, s["celb"]) for x in ["Material", "Tensile Strength (MPa)", "Yield Strength (MPa)", "Young’s Modulus (GPa)", "Poisson’s Ratio", "Density (kg/m^3)"]]]
    if c.tpl:
        # Keep the blank template's original editable single row.
        mat.append([CellField(width - 4, f"material_{key}")
                    for width, key in zip([84, 77, 77, 77, 77, 76], ("material", "fu", "fy", "young", "nu", "rho"))])
    elif material_rows:
        for row in material_rows:
            mat.append([
                Paragraph("<b>" + escape(str(row["material"] or "—")) + "</b>", s["cellc"]),
                Paragraph("<b>" + escape(str(row["fu"] if row["fu"] not in (None, "") else "—")) + "</b>", s["cellc"]),
                Paragraph("<b>" + escape(str(row["fy"] if row["fy"] not in (None, "") else "—")) + "</b>", s["cellc"]),
                Paragraph("<b>" + escape(str(row["young"] if row["young"] not in (None, "") else "—")) + "</b>", s["cellc"]),
                Paragraph("<b>" + escape(str(row["nu"] if row["nu"] not in (None, "") else "—")) + "</b>", s["cellc"]),
                Paragraph("<b>" + escape(str(row["rho"] if row["rho"] not in (None, "") else "—")) + "</b>", s["cellc"]),
            ])
    else:
        mat.append([Paragraph(c.v(k), s["cellc"]) for k in ("material", "fu", "fy", "young", "nu", "rho")])
    out += [PageMarker("mat", toc=True), Spacer(1, 10), c.P("4.3 Material", "h16"),
            c.P("The material properties used in the analysis are assumed to be linear, elastic, isotropic, and homogeneous as per the requirements of the Australian Standard AS 4100-2020 for structural steel design."),
            _tagged(c.tbl(mat, [84, 77, 77, 77, 77, 76], pad=6), "materials", bool(material_rows) and not c.tpl)]
    return out

def sec_meshing(c):
    return [PageBreak(), PageMarker("mesh", toc=True), c.main("4.4 Meshing", "h16"),
            c.P(f"The fine mesh was created with the number of nodes as {c.v('nodes')} and the number of elements as {c.v('elements')}. Shown below are some images of the finite element model that was used for the analysis.")] \
        + c.slot("mesh", "Meshed model", 135) + [PageBreak()]


STATIC = {1: ("14.2.1.1.1", "Longitudinal Tension and Compression", 1.5, "a horizontal force of", "as per clause 14.2.1.1.1", "longitudinal", ""),
          2: ("14.2.1.2.1", "Transverse Thrust", 0.5, "a transverse load of", "as per clause 14.2.1.2.1", "transverse", ""),
          3: ("14.2.1.3.1", "Vertical Tension and Compression", 0.5, "a vertical load of", "in accordance with Clause 14.2.1.3.1", "vertical", " (with an equal downward force on the chassis)")}

def sec_static(n):
    def f(c):
        d = active_analysis_number(c, n)
        clause, title, fac, verb, conj, direction, extra = STATIC[n]
        atm = kg(c)
        force = c.num(fac * G * atm if atm else None, "{:,.0f}", f"{fac} x 9.81 x ATM")
        out = [PageMarker(f"ana{d}", toc=True), c.main(c.dyn_heading or ["", "5.1 ANALYSIS 1 - Longitudinal Tension and Compression", "5.2 ANALYSIS 2 - Transverse thrust", "5.3 ANALYSIS 3 - Vertical Tension and Compression"][d], "h16"),
               c.P(f"Trailer boundary conditions and the force applied as shown in the below image. The trailer coupling was subjected to {verb} {force} N {conj} of ADR 62/02 i.e., {fac} x 9.81 x {c.v('atm')} kg, applied on the coupling holes in the {direction} direction{extra}. All hanger holes faces are fixed in all DOF.")]
        out += c.slot(f"a{n}_load", "Load & constraints applied on the trailer", 100) + [PageBreak()]
        out += c.slot(f"a{n}_disp", f"Displacement Plot for Analysis {d}", 99) + [deform_text(c, n), PageBreak()]
        out += c.slot(f"a{n}_stress_img", f"Stress Distribution Plot for Analysis {d}", 56) + c.slot(f"a{n}_probe", "Stress Distribution Plot with the probe", 56)
        return out + strength_block(c, n) + [PageBreak()]
    return f

MATH_FONT = "Times-Italic"
def _it(t):
    """Worksheet-style italic variable (serif italic, like Mathcad/Cambria Math)."""
    return f'<font name="{MATH_FONT}">{t}</font>'

def _math_row(c, cells, align="CENTER", size=11):
    """One line of worksheet maths: text cells and stacked fractions ((numerator, denominator) tuples) side by side.
    PDF: a one-row table whose fractions are small two-row tables with a full-width bar. Live preview: one nowrap inline line."""
    strip = lambda t: re.sub(r"<[^>]+>|[\ue000-\uf8ff]", "", re.sub("\ue000[^\ue003]*\ue003[^\ue001]*\ue001([^\ue002]*)\ue002", r"\1", str(t))).replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
    base = ParagraphStyle("mr", fontName=FONT, fontSize=size, leading=size + 3, alignment=TA_LEFT)
    fr = ParagraphStyle("mrf", fontName=FONT, fontSize=size - 1, leading=size + 1, alignment=TA_CENTER)
    row, widths = [], []
    for cell in cells:
        if isinstance(cell, tuple):
            n, dn = cell
            w = max(pdfmetrics.stringWidth(strip(n), FONT_B, size - 1), pdfmetrics.stringWidth(strip(dn), FONT_B, size - 1)) + 6
            ft = Table([[Paragraph(n, fr)], [Paragraph(dn, fr)]], colWidths=[w], rowHeights=[size + 1, size + 1])
            ft.setStyle(TableStyle([("LINEBELOW", (0, 0), (0, 0), .7, colors.black), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                                    ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                                    ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
            row.append(ft); widths.append(w + 4)
        else:
            row.append(Paragraph(cell, base))
            widths.append(pdfmetrics.stringWidth(strip(cell), FONT_B, size) + 6)
    t = Table([row], colWidths=widths, hAlign=align)
    t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 1),
                           ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
    t.rg_math = (list(cells), align, size)
    return t

def _math_html(cells, align, size, pid=None):
    parts = []
    for cell in cells:
        if isinstance(cell, tuple):
            n, dn = cell
            parts.append(f'<span style="display:inline-block;vertical-align:middle;text-align:center;margin:0 3px;font-size:{size - 1}pt;line-height:1.25">'
                         f'<span style="display:block;border-bottom:1px solid #000;padding:0 3px">{n}</span><span style="display:block;padding:0 3px">{dn}</span></span>')
        else:
            parts.append(cell)
    st = ParagraphStyle("mrh", fontName=FONT, fontSize=size, leading=size + 3, alignment=TA_CENTER if str(align).upper() == "CENTER" else TA_LEFT, spaceBefore=3, spaceAfter=3)
    return dict(t="p", html='<span style="white-space:nowrap">' + "&nbsp;".join(_html_markup(x) for x in parts) + "</span>", st=_html_style(st), pid=pid)

def sec_a4(c):
    d = active_analysis_number(c, 4)
    atm = kg(c); T = c.n("tow_mass"); C = atm / 1000 if atm else None
    dc = G * T * C / (T + C) if (T and C) else None
    force = dc * 600 if dc is not None else None
    accel = 2.4
    dynamic_c = C
    v_value = accel * dynamic_c if dynamic_c is not None else None  # x²/L² is assumed to be 1; V is in kN
    vertical_force = v_value * 600 if v_value is not None else None
    # Values as shown on the page: D_C in N (11772), horizontal force 0.6 x D_C in N (7063.2)
    Dn = c.num(dc * 1000 if dc is not None else None, "{:.0f}", "D-value")
    Fc = c.num(force, "{:.1f}", "force")
    Vn = c.num(v_value * 1000 if v_value is not None else None, "{:,.0f}", "V-value")
    Fv = c.num(vertical_force, "{:,.0f}", "vertical force")
    Cs, Tv = c.num(C, "{:g}", "C"), c.v("tow_mass")
    modes, f1, f2 = c.v("a4_nmodes"), c.v("a4_f1"), c.v("a4_f2")
    left = ParagraphStyle("a4left", parent=c.s["p1"], spaceAfter=0)
    DC = _it("D") + "<sub>" + _it("C") + "</sub>"
    out = [PageMarker(f"ana{d}", toc=True), c.main(c.dyn_heading or "5.4 ANALYSIS 4 - Drawbar Dynamic Test", "h16"),
           c.P(f"Trailer boundary conditions and applied forces are illustrated in the image below. For trailers above 3.5 tons, a horizontal force of <b>{Fc} N</b> is applied, calculated as <b>0.6 × D<sub>c</sub></b> in accordance with <b>clause 14.2.2.1 of ADR 62/02</b>. The vertical force of <b>{Fv} N</b> is applied, calculated as <b>0.6 × V</b> in accordance with <b>clause 14.2.2.2 of ADR 62/02</b>. The trailer dead load is also included by applying Standard Earth Gravity (9.81 m/s²).", "p1"),
           c.P("D-value for this trailer is calculated as shown:", "p1"),
           _math_row(c, [f"{DC} = {_it('g')}.", (f"{_it('T')}·{_it('C')}", f"{_it('T')}+{_it('C')}"), "(from AS2213.4:2008- 5.1)"], "CENTER"),
           Paragraph(f"Here, T = maximum design total mass in tons of the towing vehicle.<br/>Assuming towing vehicle mass (T) = {Tv}Ton<br/>C = mass in tons transmitted to the ground by the axle of the centre-axle trailer loaded to its maximum design total mass = {Cs} T", left),
           _math_row(c, [f"Therefore, {DC} = 9.81 *", (f"{Tv}*{Cs}", f"{Tv}+{Cs}"), f"= {Dn} N"], "LEFT"),
           c.P("V-value for this trailer is calculated as shown:", "p1"),
           _math_row(c, [_it("V") + " = " + _it("a") + " ×", (_it("x") + "²", _it("L") + "²"), "× " + _it("C")], "CENTER"),
           Paragraph(f"a = equivalent vertical acceleration at the coupling point = 2.4 m/s² (for vehicles without air suspension)<br/>C = mass in tonnes transmitted to the ground by the trailer axle at maximum design total mass = {Cs} t<br/>x = trailer loading area length<br/>L = theoretical drawbar length<br/>Assuming, x²/L² = 1. Therefore, V = 2.4 × 1 × {Cs} = {Vn} N.", left),
           Spacer(1, 12),
           c.P(f"The modal analysis was performed by applying fixed support at the hanger holes to extract the natural frequencies of the structure, with a total of {modes} modes with effective-to-total mass participation reaching {c.v('a4_mass')}% being extracted as shown below. This allowed us to identify the critical frequencies and ensure they are sufficiently separated from the operating frequencies and to attain accuracy in the Harmonic Response Analysis.")]
    out += c.slot("a4_modes", "Modes extracted from Modal Analysis", 81) + c.slot("a4_mass_img", "Ratio of effective mass to total mass extracted from Modal Analysis", 63)
    out += [c.P(f"The modal analysis was performed by applying fixed support at the hanger holes to extract the natural frequencies of the structure. Total {modes} modes are extracted thus from the table of ratio of effective mass to the total mass. It is observed that the most critical frequencies are {f1} Hz and {f2} Hz, with corresponding effective mass participation of {c.v('a4_xpart')}% in the X-direction and {c.v('a4_ypart')}% in the Y-direction respectively."),
            c.P(f"Thus {f1} Hz and {f2} Hz are critical frequencies."),
            c.P(f"The harmonic response analysis was performed to evaluate the structural response to an oscillating force of {Fc} N applied horizontally.")]
    out += c.slot("a4_load", "Load & constraints applied on the trailer", 100)
    out += c.slot("a4_fx", "Frequency Response at coupling holes in X-axis", 48) + c.slot("a4_fy", "Frequency Response at coupling holes in Y-axis", 48) + c.slot("a4_fz", "Frequency Response at coupling holes in Z-axis", 48)
    out += [c.P(f"ADR 62/02 stipulates that the trailer must have sufficient stiffness to withstand stresses and deformation caused due to resonance up to a frequency of 35Hz. In the harmonic response analysis, it was found that even if the trailer experiences the critical frequency of {f2} Hz, the stress and deformation experienced due to resonance is well within the acceptable values.")]
    out += c.slot("a4_disp", "Displacement Plot for Analysis 4", 99) + [deform_text(c, 4), PageBreak()]
    out += c.slot("a4_stress_img", "Stress Distribution Plot for Analysis 4", 56) + c.slot("a4_probe", "Stress Distribution Plot with the probe", 56) + strength_block(c, 4) + [PageBreak()]
    out += c.slot("a4_harm", "Normal Stress Distribution Plot at Y-axis from Harmonic Response Analysis", 72)
    ns = c.n("a4_nstress")
    if ns is None: verdict = c.calc_ph("verdict")
    elif ns <= 82: verdict = "Thus, the trailer can withstand more than 2 million cycles."
    else:
        verdict = RED("This exceeds the 82 MPa fatigue limit - engineer review required."); c.warn.append(f"Analysis {d}: harmonic stress {ns:g} MPa > 82 MPa fatigue limit")
    loc = c.raw("a4_hloc").lower()
    out += [c.P(f"As per the analysis, the maximum normal stress observed on the {('<b>' + escape(loc) + '</b>') if loc else c.ph('Harmonic stress location')} is {c.nv('a4_nstress', '{:g}', 'Harmonic normal stress')} MPa, which is significantly lower than the allowable yield strength of {c.v('fy')} MPa for {c.v('material')}. The fatigue limit for the material, as specified in AS 4100-2020, Clause 11.6, is 82 MPa for 2 million cycles. This indicates that the trailer is capable of withstanding at least 2 million cycles as required in clause 14.2.2.1. of ADR 62/02 under the specified oscillating force. {verdict}")]
    if os.path.isfile(FATIGUE):
        out.append(KeepTogether([Slot(open(FATIGUE, "rb").read(), "Fatigue", 73), c.P("Fatigue Criteria as stated in AS 4100-2020", "cap")]))
    return out + [PageBreak()]

def sec_a5(c):
    d = active_analysis_number(c, 5)
    a = kg(c); v1 = G * a if a else None
    out = [PageMarker(f"ana{d}", toc=True), c.main(c.dyn_heading or "5.5 ANALYSIS 5 - Structural strength of the trailer", "h16"),
           c.P(f"For {c.v('atm')} kg ATM was used for this load case in the chassis. The structural members of the trailer are analyzed with 1G vertical load & 1G Horizontal load applied simultaneously to check the structural integrity of the trailer as per AS 4100-2020.")]
    out += c.slot("a5_load", "Force acting on Chassis top surface & Spring Hangers", 99) + [PageBreak()]
    out += c.slot("a5_remote", "Remote Displacement at Coupling Mount holes and Spring Hanger Bracket", 88) + c.slot("a5_react", "Reaction forces at Coupling and Spring Bracket respectively", 78) + [PageBreak()]
    out += c.slot("a5_hangers", "Reaction forces at all Hangers", 64) + c.slot("a5_disp", f"Displacement Plot for Analysis {d}", 85) + [deform_text(c, 5), PageBreak()]
    out += c.slot("a5_stress_img", f"Stress Distribution Plot for Analysis {d}", 56) + c.slot("a5_probe", "Stress Distribution Plot with the probe", 56) + strength_block(c, 5)
    return out + [PageBreak()]

def _weld_page(c):
    """Welding strength check as per AS 4100-2020 (fixed Mathcad-style worksheet, values come from the inputs)."""
    BLUE_U = "#1F3FBF"
    unit = lambda u: f'<font color="{BLUE_U}"><b><i>{u}</i></b></font>'
    var = lambda n: f"<i>{n}</i>"
    base = ParagraphStyle("wk", fontName=FONT, fontSize=11, leading=14, alignment=TA_LEFT, spaceAfter=0)
    sty = dict(wk=base,
               ttl=ParagraphStyle("wkt", parent=base, fontName=FONT_B, fontSize=12.5, leading=16),
               sec=ParagraphStyle("wks", parent=base, fontSize=12, leading=15, spaceBefore=4),
               ctr=ParagraphStyle("wkc", parent=base, alignment=TA_CENTER))
    fuw, tw, lw = c.n("sc_fuw"), c.n("sc_leg"), c.n("sc_wlen")
    ok = lambda *xs: all(x is not None for x in xs)
    tt = 0.707 * tw if tw is not None else None
    lw_m = lw / 1000 if lw is not None else None
    kr = None if lw_m is None else 1.0 if lw_m <= 1.7 else 0.6 if lw_m > 8 else 1.2 - 0.2 * lw_m / 1.7
    vw = 0.6 * fuw * kr if ok(fuw, kr) else None
    phi = 0.6
    pvw = phi * vw if vw is not None else None
    # P defaults to the vertical tension 0.5 x 9.81 x ATM; a value typed into the field replaces it in every calculation below.
    auto_p = 0.5 * G * kg(c) if kg(c) else None
    P = c.n("sc_p") if c.n("sc_p") is not None else auto_p
    shown_p = escape(c.raw("sc_p")) if c.raw("sc_p") else (f"{auto_p:.1f}" if auto_p is not None else "")
    p_html = c._tag("sc_p", shown_p, label=shown_p) if shown_p else c._tag("sc_p", c.ph("Applied force P", key="sc_p"), label="Applied force P")
    A = tt * lw if ok(tt, lw) else None          # mm^2
    if A is not None:
        A = float(f"{A * 1e-6:.3e}") * 1e6          # use A exactly as printed on the page (4 significant figures), so the page can be checked by hand
    vws = P / A if ok(P, A) else None              # MPa
    fos = pvw / vws if ok(pvw, vws) and vws else None
    if A is not None:
        mant, exp = f"{A * 1e-6:.3e}".split("e")
        A_txt = f"({mant}·10<super>{int(exp)}</super>) m<super>2</super>"
    else:
        A_txt = c.calc_ph("A")
    nm = lambda x, f, l: c.num(x, f, l)
    V = lambda x: f'{x}'
    kr_comment = "AS4100-2020 Table 9.6.3.10(2) for weld length (l<sub>w</sub>) " + ("≤ 1.7m" if lw_m is None or lw_m <= 1.7 else "&gt; 1.7m")

    def row(left, comment, left_w, gap=5):
        t = Table([[Paragraph(left, base), Paragraph(comment, base)]], colWidths=[left_w, FW - left_w], hAlign="LEFT")
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                               ("TOPPADDING", (0, 0), (-1, -1), gap), ("BOTTOMPADDING", (0, 0), (-1, -1), gap)]))
        return t

    def frac_row(label, num_t, den_t, tail, comment, widths):
        frac = Paragraph(f"<u>&nbsp;{num_t}&nbsp;</u><br/>{den_t}", sty["ctr"])
        t = Table([[Paragraph(label, base), frac, Paragraph(tail, base), Paragraph(comment, base)]], colWidths=widths, hAlign="LEFT")
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                               ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
        return t

    cond = f"{var('V_w*')} &lt; φ·{var('V_w')}"
    if vws is not None and pvw is not None:
        safe = vws < pvw
        res = "“Safe”" if safe else RED("“Fail”")
        if not safe:
            c.warn.append("Analysis 6: weld shear stress >= design weld strength")
    else:
        safe, res = True, c.calc_ph("Safe / Fail")
    program = Paragraph(
        f"|&nbsp; if ({cond})<br/>|&nbsp;&nbsp;&nbsp;|&nbsp; “Safe”<br/>|&nbsp; else<br/>|&nbsp;&nbsp;&nbsp;|&nbsp; “Fail”", base)
    prog = Table([[Paragraph(f"{var('Result')} :=", base), program, Paragraph(f"= {res}", base)]], colWidths=[62, 150, 120], hAlign="LEFT")
    prog.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                              ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
    return [
        Paragraph("Welding strength check as per AS4100-2020", sty["ttl"]),
        Paragraph(f"{var('V_w*')} ≤ φ·{var('V_w')}", base), Spacer(1, 10),
        Paragraph("Welding Strength -", sty["sec"]), Spacer(1, 6),
        row(f"{var('f_uw')} := {c.nv('sc_fuw', '{:g}', 'f_uw')} {unit('MPa')}", "Ultimate Strength of A-G35 (Filler material for weld)", 117),
        row(f"{var('t_w')} := {c.nv('sc_leg', '{:g}', 't_w')} {unit('mm')}", "AS4100-2020 Table 9.6.3.2. minimum fillet weld size", 117),
        row(f"{var('t_t')} := 0.707·{var('t_w')} = {nm(tt, '{:.3f}', 't_t')} {unit('mm')}", "design throat thickness", 155),
        row(f"{var('l_w')} := {c.nv('sc_wlen', '{:g}', 'l_w')} {unit('mm')}", "length of weld", 155),
        row(f"{var('k_r')} := {nm(kr, '{:g}', 'k_r')}", kr_comment, 155),
        row(f"{var('V_w')} := 0.6·{var('f_uw')}·{var('k_r')} = {nm(vw, '{:g}', 'V_w')} {unit('MPa')}", "nominal capacity of a fillet weld", 180),
        row(f"φ := {phi:g}", "AS4100 Table 3.4 for other fillet weld and incomplete penetration butt weld under GP category", 66),
        row(f"φ·{var('V_w')} = {nm(pvw, '{:.1f}', 'φV_w')} {unit('MPa')}", "", 117),
        Spacer(1, 6), Paragraph("Design Strength -", sty["sec"]), Spacer(1, 6),
        row(f"{var('P')} := {p_html} {unit('N')}", "", 117),
        row(f"{var('A')} := {var('t_t')}·({var('l_w')}) = {A_txt}", "", 260),
        frac_row(f"{var('V_w*')} :=", "P", "A", f"= {nm(vws, '{:.3f}', 'V_w*')} {unit('MPa')}", "Shear Stress", [62, 30, 112, 264]),
        Spacer(1, 4), prog, Spacer(1, 4),
        frac_row(f"{var('F.O.S')} :=", f"φ·{var('V_w')}", var("V_w*"), f"= {nm(fos, '{:.3f}', 'F.O.S')}", "", [62, 56, 80, 270]),
    ]

def sec_a6(c):
    d = active_analysis_number(c, 6)
    a, t, dd, nb, fy = kg(c), c.n("sc_t"), c.n("sc_d"), c.n("sc_n"), c.n("fy")
    F_ = G * a if a else None
    per = F_ / nb if F_ and nb else None
    br = per / (t * dd) if per and t and dd else None
    out = [PageMarker(f"ana{d}", toc=True), c.main(c.dyn_heading or "5.6 ANALYSIS 6 - ‘Drawbar’ Safety Chain Attachment Points ", "h16"),
           c.P("The chain will be fitted on either side of the center line of the drawbar, which satisfies ADR62/02 - 14.4.1.")]
    verdict = ""
    if br is not None and fy:
        if br < fy: verdict = f"The allowable stress for the material is {c.v('fy')} MPa. Thus, the safety chain mount is passing (safety factor {fy / br:.2f})."
        else: verdict = RED("The bearing stress exceeds the allowable stress - engineer review required."); c.warn.append("Analysis 6: bearing stress >= allowable")
    out += [c.P(f"The longitudinal tension of 9.81 x ‘ATM’ kg is {c.num(F_, '{:,.0f}', 'force')} N (vertical tension 0.5 x 9.81 x ‘ATM’ = {c.num(F_ / 2 if F_ else None, '{:,.0f}', 'force')} N). As {c.v('sc_n')} bolt(s) will be supporting the safety chain, the force per bolt is {c.num(per, '{:,.0f}', 'force')} N. The plate thickness is {c.v('sc_t')} mm."),
           c.P(f"The compressive (bearing) stress induced per bolt = longitudinal force per bolt / (thickness x hole clearance) = {c.num(per, '{:,.0f}', 'force')} / ({c.v('sc_t')} x {c.v('sc_d')}) = {c.num(br, '{:.1f}', 'stress')} MPa"),
            c.P(verdict or c.calc_ph("verdict"))]
    return out + c.slot("sc_img", "Safety chain mount", 100) + [PageBreak()] + _weld_page(c) + [PageBreak()]

def sec_a7(c):
    d = active_analysis_number(c, 7)
    a, n, t, dd, fu = kg(c), c.n("cp_n"), c.n("cp_t"), c.n("cp_d"), c.n("fu")
    df = c.n("cp_df")
    if df is None:
        bolt_diameters = re.findall(r"(?<![A-Za-z0-9])M\s*(\d+(?:\.\d+)?)(?!\d)", c.raw("cp_bolt"), re.I)
        if len(bolt_diameters) == 1:
            df = float(bolt_diameters[0])
    F_ = 1.5 * G * a if a else None
    per = F_ / n if F_ and n else None
    br = per / (t * dd) if per and t and dd else None
    v = ""
    if br is not None and fu:
        if br < fu: v = f"The ultimate tensile stress for the material {c.v('material')} is {c.v('fu')} MPa. Thus, the safety factor obtained is {fu / br:.2f}."
        else: v = RED("The bearing stress exceeds the material ultimate tensile strength - engineer review required."); c.warn.append("Analysis 7: bearing stress >= ultimate tensile strength")
    out = [PageMarker(f"ana{d}", toc=True), c.main(c.dyn_heading or "5.7 ANALYSIS 7 - Coupling", "h16"),
           c.P(f"The pulling force at 1.5G (1.5 x 9.81 x ‘ATM’ kg) is {c.num(F_, '{:,.1f}', 'force')} N. As there are {c.v('cp_n')} bolts, this force per bolt is {c.num(F_, '{:,.1f}', 'force')} / {c.v('cp_n')} = {c.num(per, '{:,.1f}', 'force')} N. The thickness of the coupling plate is {c.v('cp_t')} mm and the bolt size is {c.v('cp_bolt')}."),
           c.P(f"The compressive stress induced per bolt = {c.num(per, '{:,.1f}', 'force')} N / (coupling plate thickness x hole clearance) = {c.num(per, '{:,.1f}', 'force')} / ({c.v('cp_t')} x {c.v('cp_d')}) = {c.num(br, '{:.2f}', 'stress')} MPa"),
           c.P(v or c.calc_ph("verdict"))]
    out += c.slot("cp_img", "Coupling mount (bolt locations)", 70) + [c.P(f"Note: Bolt grade is assumed to be {c.v('cp_grade')}."), PageBreak()]
    ae = c.n("cp_ae")
    ok = lambda *xs: all(x is not None for x in xs)
    vb1 = 3.2 * df * t * fu if ok(df, t, fu) else None
    vb2 = ae * t * fu if ok(ae, t, fu) else None
    gov = min(vb1, vb2) / 1000 if vb1 is not None and vb2 is not None else None
    phi = 0.9 * gov if gov is not None else None
    vbs = per / 1000 if per else None
    kn = lambda x, lbl: c.num(x / 1000 if x is not None else None, "{:,.1f}", lbl)
    N = lambda x, lbl: c.num(x, "{:,.0f}", lbl)
    E = lambda t_: c.P(t_, "eq")
    if vbs is not None and phi is not None:
        if vbs <= phi: bv = f"Thus, the bolted coupling connection satisfies the bearing requirements of AS 4100:2020 (safety factor {phi / vbs:.2f})."
        else: bv = RED("The applied bearing force exceeds the design capacity - engineer review required."); c.warn.append("Analysis 7: bearing force > design capacity")
    else: bv = c.calc_ph("Bearing check verdict")
    tp, fup = c.v("cp_t"), c.v("fu")
    df_text = c.num(df, "{:g}", "Bolt diameter (df)")
    out += [c.P("<b>Ply in bearing (AS 4100:2020 Clause 9.3.2.4)</b>", "tight"),
            c.P(f"Diameter of the bolt = df = {df_text} mm", "tight"), c.P(f"Thickness of the ply = tp = {tp} mm", "tight"),
            c.P(f"Tensile strength of the ply = fup = {fup} MPa", "tight"), c.P(f"Edge distance in the direction of loading, ae = {c.v('cp_ae')} mm", "tight"),
            c.P("Capacity factor = φ = 0.9"),
            E("Vb = 3.2 df tp fup"), E(f"Vb = 3.2 × {df_text} × {tp} × {fup}"), E(f"Vb = {N(vb1, 'V_b1')} N = {kn(vb1, 'V_b1')} kN"), Spacer(1, 8),
            E("Vb = ae tp fup"), E(f"Vb = {c.v('cp_ae')} × {tp} × {fup}"), E(f"Vb = {N(vb2, 'V_b2')} N = {kn(vb2, 'V_b2')} kN"), Spacer(1, 8),
            c.P("Design bearing capacity,", "tight"),
            E(f"φVb = 0.9 × {c.num(gov, '{:,.1f}', 'governing V_b')} kN"), E(f"φVb = {c.num(phi, '{:,.1f}', 'φV_b')} kN"), Spacer(1, 8),
            c.P(f"Applied bearing force, Vb* = {c.num(vbs, '{:,.1f}', 'V_b*')} kN", "tight"), c.P("Capacity Check, Vb* ≤ φVb", "tight"),
            Paragraph(f"{c.num(vbs, '{:,.1f}', 'V_b*')} ≤ {c.num(phi, '{:,.1f}', 'φV_b')}", ParagraphStyle("chk", parent=c.s["body"], alignment=TA_LEFT, leftIndent=72)),
            c.P(bv)]
    return out + [PageBreak()]

def sec_concl(c):
    a = c.v("atm")
    stds = _join(_std_codes(c)) if _std_codes(c) else "ADR 62/02 and AS 4100:2020"
    return [PageMarker("concl", toc=True), c.main(HN("6.", "CONCLUSION")),
            c.P(f"The structural assessment of the {a} kg ATM trailer was carried out in accordance with the requirements of <b>{escape(stds)}</b>."),
            c.P("<b>This assessment assumes that the trailer is in a new condition with no material degradation, manufacturing defects, or damage.</b> Exposure to environmental and service-related effects, such as corrosion, wear, or mechanical damage, may significantly reduce the structural capacity of the trailer and its ability to safely support the rated ATM."),
            c.P(f"The assessment included static and dynamic load cases in accordance with <b>{escape(_join(_std_codes(c)[:1]) if _std_codes(c) else 'ADR 62/02')}</b> to evaluate the structural response of the trailer, including stress distribution, fatigue performance, and the effects of braking. The applied loading and boundary conditions were selected to represent the actual loading conditions of the trailer, including load transfer through the coupling connection and suspension mounting locations."),
            c.P(f"The results demonstrate that the assessed components satisfy the applicable strength and fatigue requirements of <b>{escape(stds)}</b> for a {a} kg ATM trailer."),
            c.P("This assessment is limited to the standards and requirements specified in Chapter 2 – Summary of Compliance."),
            c.P("The periodic inspection and maintenance should be undertaken, and a structural safety reassessment should be conducted if material degradation or damage is identified to ensure continued compliance with the applicable design requirements."),
            PageBreak()]

def sec_refs(c):
    return [PageMarker("ref", toc=True), c.main(HN("7.", "Reference")),
            c.P("1. Vehicle Standard – Australian Design Rules 62/02 – Mechanical Connections Between Vehicles – 2007.", "p1"),
            c.P("2. AS 4100-2020: Steel Structures.", "p1"),
            c.P("3. Material properties:", "tight"), c.P(c.text("material_url"))]

BUILD = dict(cert=sec_cert, index=sec_index, summary=sec_summary, background=sec_background, geometry=sec_geometry,
             requirements=sec_req, methodology=sec_methodology, meshing=sec_meshing, a1=sec_static(1), a2=sec_static(2), a3=sec_static(3),
             a4=sec_a4, a5=sec_a5, a6=sec_a6, a7=sec_a7, conclusion=sec_concl, references=sec_refs)


# ----------------------------------------------------------------- dynamic analysis + build
def _subsection_story(c, section_id, n):
    out = []
    for j, sub in enumerate(_subsections(c, section_id), start=1):
        out += [PageBreak(), PageMarker(f"sub{n}.{j}", toc=True), c.P(f"5.{n}.{j} {escape(sub['title'])}", "h16")]
        if sub["body"]:
            out.extend(_body_flowables(c, sub["body"]))
    return out

def _build_compliance_analysis(c, section):
    n = section["analysis_number"]
    calc = section.get("calculation_template") or ""
    if calc in CALC:
        return BUILD[calc](c)
    out = [PageMarker(f"ana{n}", toc=True), c.main(c.dyn_heading or f"5.{n} ANALYSIS {n}", "h16")]
    standard, requirement = section.get("compliance_standard") or "", section.get("compliance_requirement") or ""
    if standard:
        out.append(c.P(f"<b>Standard:</b> {escape(standard)}"))
    if requirement:
        for para in re.split(r"\n\s*\n", requirement.replace("\r\n", "\n")):
            if para.strip():
                out.extend(_body_flowables(c, para.strip()))
    else:
        out.append(c.P("Add the compliance requirement in Summary of Compliance."))
    stress, loc, de = c.n(f"a{n}_stress"), c.raw(f"a{n}_loc"), c.n(f"a{n}_def")
    if stress is not None or loc or de is not None:
        out.append(c.P("Analysis results", "h2"))
        if stress is not None: out.append(c.P(f"Maximum stress (neglecting local): {c.num(stress, '{:g}', 'stress')} MPa"))
        if loc: out.append(c.P(f"Location of maximum stress: <b>{escape(loc)}</b>"))
        if de is not None: out.append(c.P(f"Maximum deformation: {c.num(de, '{:g}', 'deformation')} mm"))
    for image in section.get("images", []):
        out += c.slot(image["id"], image["label"], image["h"])
    return out + [PageBreak()]

def _add_tail(story, items):
    if not items: return story
    if story and isinstance(story[-1], PageBreak):
        story.pop(); return story + items + [PageBreak()]
    return story + items

def _squash(story):
    """Drop page breaks that would create blank pages."""
    out = []
    for f in story:
        if isinstance(f, PageBreak):
            last = next((x for x in reversed(out) if not isinstance(x, PageMarker)), None)
            if last is None or isinstance(last, PageBreak):
                continue
        out.append(f)
    while out and isinstance(out[-1], PageBreak):
        out.pop()
    return out

def _keep_marks(old, new):
    """Carry the live-preview markers (main heading, section, image slots) onto a rebuilt paragraph."""
    for k in ("rg_main", "rg_sec", "rg_imgs"):
        if hasattr(old, k):
            setattr(new, k, getattr(old, k))
    return new
def _page_ops(raw, data=None):
    try:
        o = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        o = {}
    if not isinstance(o, dict):
        o = {}
    def clean(items):
        out = []
        for index, x in enumerate(items if isinstance(items, list) else []):
            if isinstance(x, dict) and not x.get("at"):   # anchored blank pages are real flowable pages (see _para_overrides)
                try:
                    item = {"sec": str(x.get("sec") or ""), "rel": int(x.get("rel") or 0)}
                    item["id"] = str(x.get("id") or f"legacy-{index}")
                    pid = f"blank__{item['id']}"
                    item["title"] = (data or {}).get(f"para__{pid}", x.get("title", ""))
                    item["style"] = (data or {}).get(f"pstyle__{pid}") or {}
                    item["align"] = (data or {}).get(f"para_align__{pid}") or "left"
                    out.append(item)
                except (TypeError, ValueError):
                    pass
        return out
    return {"blank": clean(o.get("blank")), "del": clean(o.get("del"))}

_FAMILIES = {  # (regular, bold, italic, bold-italic)
    "carlito": (FONT, FONT_B, FONT_I, FONT_BI),
    "helvetica": ("Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"),
    "times": ("Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"),
    "courier": ("Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique"),
}
_HEX = re.compile(r"#[0-9a-fA-F]{6}")


def _para_style(c, pid, f):
    """Apply data["pstyle__<pid>"] = {font, size, bold, italic, underline, color, bg} to one paragraph (validated)."""
    st = c.d.get("pstyle__" + pid)
    inline_raw = c.d.get("pinline__" + pid)
    try:
        inline_present = bool(json.loads(inline_raw) if isinstance(inline_raw, str) else inline_raw)
    except (TypeError, ValueError):
        inline_present = False
    if not isinstance(st, dict):
        st = {}
    if not st and not inline_present:
        return f
    fn = f.style.fontName
    fam = next((k for k, v in _FAMILIES.items() if fn in v), "carlito")
    fam = st.get("font") if st.get("font") in _FAMILIES else fam
    bold = st["bold"] if isinstance(st.get("bold"), bool) else fn.endswith(("Bold", "BoldItalic", "BoldOblique"))
    italic = st["italic"] if isinstance(st.get("italic"), bool) else fn.endswith(("Italic", "Oblique"))
    kw = {"fontName": _FAMILIES[fam][bold + 2 * italic]}
    try:
        size = float(st.get("size") or 0)
    except (TypeError, ValueError):
        size = 0
    if 6 <= size <= 36:
        kw.update(fontSize=size, leading=round(size * 1.24, 2))
    if isinstance(st.get("color"), str) and _HEX.fullmatch(st["color"]):
        kw["textColor"] = colors.HexColor(st["color"])
    if isinstance(st.get("bg"), str) and _HEX.fullmatch(st["bg"]):
        kw["backColor"] = colors.HexColor(st["bg"])
    if inline_present:
        family = st.get("font") if st.get("font") in _FAMILIES else fam
        kw["fontName"] = _FAMILIES[family][0]
    text = f"<u>{f.text}</u>" if st.get("underline") is True and not inline_present else f.text
    return _keep_marks(f, Paragraph(text, f.style.clone(f"{f.style.name}_s_{pid}", **kw), bulletText=f.bulletText))


def _plain_tokens(text):
    """The text the browser edits for a paragraph's default wording: tags removed, live values as {field} tokens
    (so character-format ranges saved from the live editor line up with it)."""
    t = str(text)
    t = re.sub("([^]*)[^]*[^]*", lambda m: "{" + m[1] + "}", t)
    t = t.replace("", "").replace("", "")
    t = re.sub(r"<br\s*/?>", "\x00", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = re.sub(r"[ \t\r\n\f]+", " ", t.replace("&nbsp;", " "))
    import html as _h
    return _h.unescape(t).replace("\x00", "\n").strip()

def _inline_para_markup(c, pid, text, font_name="Carlito"):
    """Render validated character style ranges saved by the live paragraph toolbar."""
    raw = c.d.get("pinline__" + pid)
    try:
        runs = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        runs = []
    if not isinstance(runs, list) or not runs:
        return None
    source = str(text)
    families = {"carlito": "Carlito", "helvetica": "Helvetica", "times": "Times-Roman", "courier": "Courier"}
    base = c.d.get("pstyle__" + pid)
    base = base if isinstance(base, dict) else {}
    base_fn = font_name
    base_family = base.get("font") if base.get("font") in families else next((name for name, values in _FAMILIES.items() if base_fn in values), "carlito")
    base_bold = base.get("bold") if isinstance(base.get("bold"), bool) else base_fn.endswith(("Bold", "BoldItalic", "BoldOblique"))
    base_italic = base.get("italic") if isinstance(base.get("italic"), bool) else base_fn.endswith(("Italic", "Oblique"))
    base_underline = base.get("underline") is True
    valid = []
    for run in runs[:500]:
        if not isinstance(run, dict) or not isinstance(run.get("style"), dict):
            continue
        try:
            start, end = int(run.get("start")), int(run.get("end"))
        except (TypeError, ValueError):
            continue
        if start < 0 or end <= start or start >= len(source):
            continue
        st = run["style"]
        clean = {}
        if st.get("font") in families: clean["font"] = st["font"]
        try:
            size = float(st.get("size"))
            if 6 <= size <= 36: clean["size"] = size
        except (TypeError, ValueError):
            pass
        for key in ("bold", "italic", "underline", "strike"):
            if isinstance(st.get(key), bool): clean[key] = st[key]
        if st.get("script") in ("super", "sub"): clean["script"] = st["script"]
        for key in ("color", "bg"):
            if isinstance(st.get(key), str) and _HEX.fullmatch(st[key]): clean[key] = st[key]
        if clean: valid.append((start, min(end, len(source)), clean))
    if not valid:
        return None
    tokens = list(re.finditer(r"\{([A-Za-z0-9_-]+)\}", source))
    points = {0, len(source)}
    for start, end, _ in valid: points.update((start, end))
    for token in tokens:
        points.update((token.start(), token.end()))
        points = {point for point in points if not token.start() < point < token.end()}
    points = sorted(points)
    token_at = {token.start(): token for token in tokens}
    out = []
    for start, end in zip(points, points[1:]):
        if end <= start: continue
        token = token_at.get(start)
        is_token = bool(token and token.end() == end)
        st = {}
        for a, b, style in valid:
            overlaps = a < end and b > start if is_token else a <= start and b >= end
            if overlaps:
                st.update(style)
        if is_token:
            body = c.v(token.group(1)) if token.group(1) in c.labels or token.group(1) in c.d else escape(token.group(0))
        else:
            body = escape(source[start:end]).replace("\n", "<br/>")
        attrs = []
        family = st.get("font", base_family)
        bold = st.get("bold", base_bold)
        italic = st.get("italic", base_italic)
        attrs.append(f'name="{_FAMILIES[family][int(bool(bold)) + 2 * int(bool(italic))]}"')
        if "size" in st: attrs.append(f'size="{st["size"]:g}"')
        if "color" in st: attrs.append(f'color="{st["color"]}"')
        if "bg" in st: attrs.append(f'backColor="{st["bg"]}"')
        if attrs: body = f"<font {' '.join(attrs)}>{body}</font>"
        if bold: body = f"<b>{body}</b>"
        if italic: body = f"<i>{body}</i>"
        if st.get("underline", base_underline): body = f"<u>{body}</u>"
        if st.get("strike"): body = f"<strike>{body}</strike>"
        if st.get("script") == "super": body = f"<super>{body}</super>"
        if st.get("script") == "sub": body = f"<sub>{body}</sub>"
        out.append(body)
    return "".join(out)


def _anchored_blanks(c):
    """Blank pages added in the editor: {id, title, at:{k: before|after, t: p|i, v: paragraph id | image id}}."""
    if getattr(c, "_blank_pending", None) is None:
        try:
            o = json.loads(c.d.get("pgops")) if isinstance(c.d.get("pgops"), str) else (c.d.get("pgops") or {})
        except (TypeError, ValueError):
            o = {}
        pend = {}
        for x in (o.get("blank") if isinstance(o, dict) and isinstance(o.get("blank"), list) else []):
            at = x.get("at") if isinstance(x, dict) else None
            if isinstance(at, dict) and at.get("k") in ("before", "after") and at.get("t") in ("p", "i") and at.get("v") and x.get("id"):
                pend.setdefault((at["k"], at["t"], str(at["v"])), []).append(x)
        c._blank_pending = pend
    return c._blank_pending

def _blank_page(c, sid, op):
    """A blank page: a report-style heading (editable, same style as the section titles) that figures can be added under."""
    p = Paragraph(escape(str(op.get("title", "Add a title here") or "")), c.s["h16"])
    p.rg_main = True; p.rg_sec = str(sid)
    p.rg_imgs = any(x["id"] == sid and x["images"] for x in SECTIONS) or bool(re.fullmatch(r"(?:a|analysis-)\d+", str(sid), re.I))
    p.rg_fixed_pid = f"{sid}__blank_{op['id']}"
    return [PageBreak(), PageMarker(f"blank:{op['id']}", toc=True), p, PageBreak()]

def _slot_ids(f):
    if isinstance(f, Slot): return [f.sid] if f.sid else []
    if isinstance(f, KeepTogether): return [i for x in f._content for i in _slot_ids(x)]
    return []

def _take_toc(out):
    """Index markers that sit right before a paragraph belong to that paragraph's page, not to a blank page inserted ahead of it."""
    moved = []
    while out and isinstance(out[-1], PageMarker) and out[-1].toc and not str(out[-1].key).startswith("blank:"):
        moved.insert(0, out.pop())
    return moved

def _para_overrides(c, sid, flowables):
    """Give a section's top-level paragraphs stable ids; data["para__<id>"] replaces that paragraph's text,
    para_align__/pstyle__<id> restyle it. A paragraph whose fixed wording changes (e.g. a verdict flipping)
    gets a new id, so its edits stop applying rather than landing on another paragraph."""
    out, seen = [], {}
    pend = _anchored_blanks(c)
    queue = collections.deque(flowables)
    def blanks(kind, t, v):
        ops = pend.pop((kind, t, str(v)), [])
        return [x for op in ops for x in _blank_page(c, sid, op)]
    while queue:
        f = queue.popleft()
        if isinstance(f, Table) and getattr(f, "rg_math", None):
            cells, align, size = f.rg_math
            sig = "math:" + repr((cells, align, size))
            h = hashlib.md5(sig.encode()).hexdigest()[:8]
            pid = f"{sid}__math_{h}"
            if c.d.get("para_hidden__" + pid):
                continue
            f.rg_pid = pid
            out.append(f)
            continue
        if pend and not getattr(f, "_rg_blank_done", False) and not hasattr(f, "rg_fixed_pid"):
            pre = [x for i in _slot_ids(f) for x in blanks("before", "i", i)]
            if pre:
                f._rg_blank_done = True; queue.extendleft(reversed(pre + _take_toc(out) + [f])); continue
        if isinstance(f, Paragraph):
            # id from the default wording with values reduced to {field}/{#}: stays with its paragraph when
            # others are added/removed (e.g. compliance rows) or when values change
            sig = re.sub("\ue006[^\ue007]*\ue007", "{#}", re.sub("\ue000([^\ue003]*)\ue003[^\ue001]*\ue001[^\ue002]*\ue002", r"{\1}", f.text))
            h = hashlib.md5(sig.encode()).hexdigest()[:8]
            # Image captions carry an explicit cap__<image-id> identity so the
            # editor's pinline__cap__<image-id> formatting is stable. Keep that
            # identity instead of replacing it with a generated paragraph hash.
            explicit_pid = getattr(f, "rg_pid", None)
            fixed = getattr(f, "rg_fixed_pid", None) or (explicit_pid if str(explicit_pid or "").startswith("cap__") else None)
            if not fixed: seen[h] = seen.get(h, 0) + 1
            pid = fixed or f"{sid}__{h}" + (f"_{seen[h]}" if seen[h] > 1 else "")
            if pend and not getattr(f, "_rg_blank_done", False):   # also applies to another blank page's heading (page added next to it)
                pre = blanks("before", "p", pid)
                if pre:
                    f._rg_blank_done = True; queue.extendleft(reversed(pre + _take_toc(out) + [f]))
                    if not fixed: seen[h] -= 1
                    continue
            if c.d.get("para_hidden__" + pid):
                continue
            bullet_override = c.d.get("para_bullet__" + pid)
            if str(bullet_override).lower() in ("1", "true", "on") and not f.bulletText:
                bullet_style = f.style
                if bullet_style.leftIndent <= 0:
                    bullet_style = bullet_style.clone(f"{bullet_style.name}_{pid}_bullet", leftIndent=14, firstLineIndent=0, bulletIndent=0)
                f = _keep_marks(f, Paragraph(f.text, bullet_style, bulletText="•"))
            elif str(bullet_override).lower() in ("0", "false", "off") and f.bulletText:
                bullet_style = f.style.clone(f"{f.style.name}_{pid}_plain", leftIndent=0, firstLineIndent=0, bulletIndent=0)
                f = _keep_marks(f, Paragraph(f.text, bullet_style, bulletText=None))
            text = c.d.get("para__" + pid)
            if fixed and "__blank_" in fixed and isinstance(text, str) and not text.strip():
                # Keep a zero-height anchor for figures and page identity when the title is cleared.
                style = f.style.clone(f"{f.style.name}_empty_{pid}", leading=0, spaceBefore=0, spaceAfter=0)
                f = _keep_marks(f, Paragraph("", style))
            elif isinstance(text, str) and text.strip():
                # {field} tokens stay live: they are filled from the report data like the default wording
                inline = _inline_para_markup(c, pid, text.strip(), f.style.fontName)
                body = inline if inline is not None else re.sub(r"\{([A-Za-z0-9_-]+)\}", lambda m: c.v(m[1]) if m[1] in c.labels or m[1] in c.d else m[0],
                              escape(text.strip()).replace("\n", "<br/>"))
                g = Paragraph(body, f.style, bulletText=f.bulletText)
                f = _keep_marks(f, g)
            elif c.d.get("pinline__" + pid):
                # characters formatted (bold, underline, ...) in the live editor without changing the wording:
                # apply the saved ranges to the default text, keeping {field} values live
                inline = _inline_para_markup(c, pid, _plain_tokens(f.text), f.style.fontName)
                if inline is not None:
                    f = _keep_marks(f, Paragraph(inline, f.style, bulletText=f.bulletText))
            f = _para_style(c, pid, f)
            align = str(c.d.get("para_align__" + pid) or "").lower()
            if align in ("left", "center", "right", "justify"):
                g = Paragraph(f.text, f.style.clone(f"{f.style.name}_{pid}", alignment=_align(align)), bulletText=f.bulletText)
                f = _keep_marks(f, g)
            f.rg_pid = pid
            out.extend((c.anchored.get(sid) or {}).pop(sid + "__before__" + pid.split(sid + "__", 1)[-1], []))
            # Each entered bullet line is its own flowable/block. Child ids let
            # the live editor change or remove one item without replacing its
            # siblings; the PDF uses the same one-paragraph-per-item layout.
            bullet_lines = re.split(r"<br\s*/?>", f.text, flags=re.I) if f.bulletText else []
            if len(bullet_lines) > 1:
                def expand_bullet_line(markup, item_pid, depth=0):
                    if depth > 12:
                        return [(item_pid, markup)]
                    saved = c.d.get("para__" + item_pid)
                    if isinstance(saved, str):
                        inline = _inline_para_markup(c, item_pid, saved, f.style.fontName)
                        markup = inline if inline is not None else re.sub(r"\{([A-Za-z0-9_-]+)\}", lambda m: c.v(m[1]) if m[1] in c.labels or m[1] in c.d else m[0], escape(saved).replace("\n", "<br/>"))
                    parts = re.split(r"<br\s*/?>", markup, flags=re.I)
                    if len(parts) == 1:
                        return [(item_pid, markup)]
                    expanded = []
                    for part_index, part in enumerate(parts):
                        if part_index:
                            part = re.sub(r"^(?:<span\b[^>]*>)?•(?:&nbsp;|\u00a0|\s)*(?:</span>)?", "", part)
                        expanded.extend(expand_bullet_line(part, f"{item_pid}__part_{part_index}", depth + 1))
                    return expanded

                for line_index, line in enumerate(bullet_lines):
                    child_pid = f"{pid}__line_{line_index}"
                    if line_index:
                        line = re.sub(r"^(?:<span\b[^>]*>)?•(?:&nbsp;|\u00a0|\s)*(?:</span>)?", "", line)
                    for line_pid, part in expand_bullet_line(line, child_pid):
                        if c.d.get("para_hidden__" + line_pid):
                            continue
                        if not part.strip():
                            continue
                        item = _keep_marks(f, Paragraph(part, f.style, bulletText=f.bulletText))
                        item = _para_style(c, line_pid, item)
                        item_align = str(c.d.get("para_align__" + line_pid) or "").lower()
                        if item_align in ("left", "center", "right", "justify"):
                            item = _keep_marks(item, Paragraph(item.text, item.style.clone(f"{item.style.name}_{line_pid}", alignment=_align(item_align)), bulletText=item.bulletText))
                        item.rg_pid = line_pid
                        out.append(item)
            else:
                out.append(f)
            out.extend((c.anchored.get(sid) or {}).pop(pid, []))
            if pend:
                post = blanks("after", "p", pid)
                if post: queue.extendleft(reversed(post))
            continue
        out.append(f)
        if pend:
            post = [x for i in _slot_ids(f) for x in blanks("after", "i", i)]
            if post: queue.extendleft(reversed(post))
    # anchors whose paragraph no longer exists (wording changed, paragraph hidden) fall back to the end of the section
    left = [x for lst in (c.anchored.pop(sid, None) or {}).values() for x in lst]
    return _add_tail(out, left) if left else out


def _story(c, ids, template):
    story = []
    analysis_ids = {s["id"] for s in SECTIONS if re.fullmatch(r"a\d+", str(s["id"]), re.I)}
    dyn = [] if template else _analysis_sections_for_report(c)

    def analysis_story():
        out = []
        for k, a in enumerate(dyn):
            did, n = a["id"], a["analysis_number"]
            c.active, c.dyn_heading = did, escape(a["title"])
            head = [PageMarker(did)]
            if k == 0:
                head += [PageMarker("ana", toc=True), c.P(HN("5.", "Analysis & Results"), "h1")]
            custom = c.raw("body__" + did)
            if custom:
                body = [PageMarker(f"ana{n}", toc=True), c.main(c.dyn_heading, "h16")] + _body_flowables(c, custom)
                calc = a.get("calculation_template") or ""
                if calc in CALC:
                    body += [f for f in BUILD[calc](c) if not isinstance(f, PageMarker) and not getattr(f, "rg_main", False)]
                else:
                    for im in a.get("images", []):
                        body += c.slot(im["id"], im["label"], im["h"])
                    body.append(PageBreak())
            else:
                body = _build_compliance_analysis(c, a)
            sec = _add_tail(head + body, c.extra_slots(did))
            sub = _subsection_story(c, did, n)
            if sub:
                sec = _add_tail(sec, sub + [PageBreak()])
            out += _para_overrides(c, did, sec)
        return out

    inserted = False
    for s in SECTIONS:
        if s["id"] in analysis_ids and not template:
            if not inserted:
                story += analysis_story(); inserted = True
            continue
        if s["id"] not in ids:
            continue
        c.active, c.dyn_heading = s["id"], ""
        custom = c.raw("body__" + s["id"])
        if custom and not template:
            sec = [PageMarker(s["id"]), c.main(escape(s["title"]))] + _body_flowables(c, custom)
            for im in s["images"]:
                sec += c.slot(im["id"], im["label"], im["h"])
            sec.append(PageBreak())
        else:
            sec = [PageMarker(s["id"])] + BUILD[s["id"]](c)
        story += _para_overrides(c, s["id"], _add_tail(sec, c.extra_slots(s["id"])))
    if dyn and not inserted:
        story += analysis_story()
    left = [(op) for ops in (_anchored_blanks(c) or {}).values() for op in ops]
    if left and not template:   # anchor vanished (paragraph reworded / hidden): keep the page at the end rather than lose it
        story += _para_overrides(c, "tail", [x for op in left for x in _blank_page(c, "tail", op)])
        _anchored_blanks(c).clear()
    return _squash(story) or [Spacer(1, 1)]


_MARKS = re.compile("\ue000[^\ue003]*\ue003[^\ue001]*\ue001|[\ue002\ue006\ue007]")


def _unmark(f):
    """Remove the value markers (used only for paragraph ids) before the PDF is drawn."""
    if isinstance(f, Paragraph):
        if _MARKS.search(f.text):
            return _keep_marks(f, Paragraph(_MARKS.sub("", f.text), f.style, bulletText=f.bulletText))
    elif isinstance(f, Table):
        f._cellvalues = [[_unmark(x) for x in row] for row in f._cellvalues]
    elif isinstance(f, KeepTogether):
        f._content = [_unmark(x) for x in f._content]
    return f


def _render(data, images, ids, template, layout, extras, removed, toc):
    c = Ctx(data, images, template, layout, extras, removed); c.toc = toc
    c.mark = True
    section_pages, toc_pages = {}, {}
    story = [_unmark(f) for f in _story(c, ids, template)]
    cover = "cert" in ids
    buf = io.BytesIO()
    doc = BaseDocTemplate(buf, pagesize=letter, title=c.raw("project_name") or "Trailer Certification Report", author="CSA Engineering")
    doc._cover = cover
    doc.addPageTemplates([PageTemplate("p", frames=[Frame(FX, FRAME_BOT, FW, FRAME_TOP - FRAME_BOT, leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)],
                                       onPage=first_page_watermark)])
    def part(key, label):
        v = c.raw(key)
        return (v, True) if v else None
    default_qr = not images.get("qr")
    if "qr" in c.removed:
        qr = None
    elif default_qr:
        with open(DEFAULT_QR, "rb") as qr_file:
            qr = qr_file.read()
    else:
        qr = images["qr"]
    footer_title = str(c.raw("footer_title") or "Certification Report").strip() or "Certification Report"
    footer_parts = [part(key, label) for key, label in (("rae_no", "RAE No."), ("applicant", "Applicant"), ("project_name", "Project name"))]
    meta = {"footer": [item for item in footer_parts if item] + [(footer_title, True)],
            "cover": cover, "qr": qr, "default_qr": default_qr, "cert_title": c.raw("cert_title")}
    canvas = functools.partial(NumCanvas, meta=meta, section_pages=section_pages, toc_pages=toc_pages,
                               ops=_page_ops(c.d.get("pgops"), c.d))
    doc.build(story, canvasmaker=canvas)
    return buf.getvalue(), c.warn, section_pages, toc_pages


def build(data=None, images=None, selected=None, template=False, layout=None, extras=None, removed=None):
    """Returns (pdf_bytes, warnings, section_pages). template=True -> blank placeholders everywhere."""
    data = {} if template else (data or {})
    images = images or {}
    ids = selected if selected is not None else [s["id"] for s in SECTIONS]
    out, warns, section_pages, toc = _render(data, images, ids, template, layout, extras, removed, {})
    if not template and "index" in ids and toc:
        # second pass so the Report Index shows real page numbers
        out, warns, section_pages, _ = _render(data, images, ids, template, layout, extras, removed, toc)
    if template:
        from pypdf import PdfReader, PdfWriter
        writer = PdfWriter(clone_from=PdfReader(io.BytesIO(out)))
        cleaned = io.BytesIO(); writer.write(cleaned); out = cleaned.getvalue()
    return out, warns, section_pages


# ----------------------------------------------------------------- live HTML preview
class _TocTokens(dict):
    """Index page numbers are only known after the browser paginates: emit a token per entry."""
    def get(self, key, default=None):
        return f"{key}"


def _html_markup(text):
    """ReportLab paragraph markup -> HTML; field tags -> spans the browser patches on each keystroke."""
    def font_span(match):
        attrs = dict(re.findall(r'(\w+)="([^"]*)"', match.group(1)))
        styles = []
        if _HEX.fullmatch(attrs.get("color", "")): styles.append(f'color:{attrs["color"]}')
        if _HEX.fullmatch(attrs.get("backColor", "")): styles.extend((f'background-color:{attrs["backColor"]}', 'color:#000;padding:0 2pt;border-radius:2pt'))
        if attrs.get("name"):
            name = attrs["name"]
            family = next((key for key, fonts in _FAMILIES.items() if name in fonts), None)
            stacks = {"carlito": "Carlito,Calibri,Arial,sans-serif", "helvetica": "Helvetica,Arial,sans-serif", "times": "'Times New Roman',serif", "courier": "Courier,monospace"}
            if family: styles.append(f'font-family:{stacks[family]}')
        try:
            size = float(attrs.get("size", ""))
            if 6 <= size <= 36: styles.append(f'font-size:{size:g}pt')
        except (TypeError, ValueError):
            pass
        style_attr = ";".join(styles)
        return '<span' + (f' style="{style_attr}"' if style_attr else '') + '>'
    t = re.sub(r'<font\s+([^>]*)>', font_span, str(text)).replace("</font>", "</span>")
    t = t.replace("<super>", "<sup>").replace("</super>", "</sup>")
    t = re.sub(r'<font\s+name="Times-Italic">', "<span style=\"font-family:'Cambria Math',Cambria,'Times New Roman',serif;font-style:italic\">", t)
    t = re.sub("([^]*)([^]*)",
               lambda m: f'<span data-f="{escape(m[1], {chr(34): "&quot;"})}" data-l="{escape(m[2], {chr(34): "&quot;"})}">', t)
    t = t.replace("", "</span>").replace("\ue006", "").replace("\ue007", "")
    return re.sub("([^]*)", r'<span data-toc="\1"></span>', t)


def _html_style(st):
    fn = st.fontName
    fam = "h" if fn.startswith("Helvetica") else "t" if fn.startswith("Times") else "m" if fn.startswith("Courier") else "c"
    return dict(fam=fam, size=st.fontSize, lead=st.leading, bg="#" + st.backColor.hexval()[2:] if st.backColor else None,
                color="#" + st.textColor.hexval()[2:], align={TA_CENTER: "center", TA_RIGHT: "right", TA_JUSTIFY: "justify"}.get(st.alignment, "left"),
                li=st.leftIndent, fi=st.firstLineIndent, sb=st.spaceBefore, sa=st.spaceAfter,
                b=fn.endswith(("Bold", "BoldItalic", "BoldOblique")), i=fn.endswith(("Italic", "Oblique")))


def _html_block(f):
    if isinstance(f, Paragraph):
        out = dict(t="p", html=_html_markup(f.text), st=_html_style(f.style), pid=getattr(f, "rg_pid", None))
        if getattr(f, "rg_main", False):
            out.update(main=True, sec=getattr(f, "rg_sec", ""), imgs=getattr(f, "rg_imgs", False))
        if f.bulletText:
            out.update(bullet=f.bulletText, bi=f.style.bulletIndent, bmono=f.style.bulletFontName == "Courier")
        return out
    if isinstance(f, Table) and getattr(f, "rg_math", None):
        return _math_html(*f.rg_math, pid=getattr(f, "rg_pid", None))
    if isinstance(f, Table):
        nr, nc = len(f._cellvalues), len(f._argW)
        fills = []
        for cmd, (sc, sr), (ec, er), color in getattr(f, "_bkgrndcmds", []):
            if cmd == "BACKGROUND":
                fills.append([sc % nc, sr % nr, ec % nc, er % nr, "#" + color.hexval()[2:]])
        cell = lambda x: _html_block(x) if isinstance(x, Paragraph) else dict(t="p", html=escape(str(x or "")) if isinstance(x, str) else "", st=None)
        return dict(t="table", rows=[[cell(x) for x in row] for row in f._cellvalues], widths=list(f._argW),
                    pad=getattr(f, "rg_pad", 3), grid=hasattr(f, "rg_pad"), fills=fills,
                    rowHeights=getattr(f, "rg_row_heights", None),
                    border=getattr(f, "rg_border_color", "#00205B"),
                    borderW=getattr(f, "rg_border_width", .6),
                    sectionCellPadding=getattr(f, "rg_section_cell_padding", None),
                    kind=getattr(f, "rg_kind", None), removable=getattr(f, "rg_removable", False))
    if isinstance(f, KeepTogether):
        return dict(t="keep", items=[b for b in map(_html_block, f._content) if b])
    if isinstance(f, Slot):
        return dict(t="img", id=f.sid or "fatigue", h=f.h, align=str(f.align), dx=f.offset_x)
    if isinstance(f, Spacer):
        return dict(t="sp", h=f.height)
    if isinstance(f, PageMarker):
        return dict(t="mark", key=f.key, toc=f.toc)
    if isinstance(f, PageBreak):
        return dict(t="br")
    return None


def build_html(data=None, selected=None, layout=None, extras=None, removed=None, image_ids=()):
    """The report story as JSON blocks for the browser's live preview (same wording/styles as build())."""
    ids = selected if selected is not None else [s["id"] for s in SECTIONS]
    # Slots only need to know an image exists; the browser shows its own local copy.
    c = Ctx(data or {}, {i: b"1" for i in image_ids}, False, layout, extras, removed)
    c.html, c.toc = True, _TocTokens()
    return [b for b in map(_html_block, _story(c, ids, False)) if b]
def overlay_runs_markup(text, runs, family="", bold=False, italic=False, underline=False):
    """ReportLab paragraph markup for an added text box (data["txt__<id>"]).
    `runs` = [{"start", "end", "style": {bold, italic, underline, font, size, color, bg}}], offsets into `text`.
    Returns None when there are no valid runs (the caller then draws the plain text)."""
    source = str(text or "")
    fam0 = {"he": "helvetica", "ti": "times", "co": "courier"}.get(family, family if family in _FAMILIES else "carlito")
    valid = []
    for run in (runs if isinstance(runs, list) else [])[:500]:
        if not isinstance(run, dict) or not isinstance(run.get("style"), dict):
            continue
        try:
            start, end = int(run.get("start")), int(run.get("end"))
        except (TypeError, ValueError):
            continue
        if start < 0 or end <= start or start >= len(source):
            continue
        st, clean = run["style"], {}
        if st.get("font") in _FAMILIES: clean["font"] = st["font"]
        try:
            size = float(st.get("size"))
            if 6 <= size <= 36: clean["size"] = size
        except (TypeError, ValueError):
            pass
        for key in ("bold", "italic", "underline"):
            if isinstance(st.get(key), bool): clean[key] = st[key]
        for key in ("color", "bg"):
            if isinstance(st.get(key), str) and _HEX.fullmatch(st[key]): clean[key] = st[key]
        if clean:
            valid.append((start, min(end, len(source)), clean))
    if not valid:
        return None
    points = sorted({0, len(source)} | {p for a, b, _ in valid for p in (a, b)})
    out = []
    for start, end in zip(points, points[1:]):
        if end <= start:
            continue
        st = {}
        for a, b, style in valid:
            if a <= start and b >= end:
                st.update(style)
        fam = st.get("font", fam0)
        bd, it = st.get("bold", bold), st.get("italic", italic)
        attrs = [f'name="{_FAMILIES[fam][int(bool(bd)) + 2 * int(bool(it))]}"']
        if "size" in st: attrs.append(f'size="{st["size"]:g}"')
        if "color" in st: attrs.append(f'color="{st["color"]}"')
        if "bg" in st: attrs.append(f'backColor="{st["bg"]}"')
        body = f"<font {' '.join(attrs)}>{escape(source[start:end]).replace(chr(10), '<br/>')}</font>"
        if bd: body = f"<b>{body}</b>"
        if it: body = f"<i>{body}</i>"
        if st.get("underline", underline): body = f"<u>{body}</u>"
        out.append(body)
    return "".join(out)

# ----------------------------------------------------------------- preserved Word/export and dynamic-report helpers

def make_qr_png(text, size_mm):
    """Generate a QR code PNG image as bytes."""
    qr = qrcode.QRCode(version=1, box_size=4, border=2)
    qr.add_data(text)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def HN(number, title):
    """Return a safely formatted numbered heading for the fixed report template."""
    return f"<b>{escape(str(number))}</b> {escape(str(title))}"


def add_word_first_page_watermark(doc, section):
    """Add the silhouette as a behind-text watermark in Word's first-page header."""
    if not os.path.isfile(AUSTRALIA_WATERMARK):
        return
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Mm

    section.different_first_page_header_footer = True
    paragraph = section.first_page_header.paragraphs[0]
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    inline = paragraph.add_run().add_picture(AUSTRALIA_WATERMARK, width=Mm(176))._inline

    # python-docx creates an inline image. Convert it to a page-anchored,
    # behind-text DrawingML shape so it behaves as a real watermark.
    anchor = OxmlElement("wp:anchor")
    for name, value in {
        "distT": "0", "distB": "0", "distL": "0", "distR": "0",
        "simplePos": "0", "relativeHeight": "0", "behindDoc": "1",
        "locked": "0", "layoutInCell": "1", "allowOverlap": "1",
    }.items():
        anchor.set(name, value)
    simple_pos = OxmlElement("wp:simplePos")
    simple_pos.set("x", "0")
    simple_pos.set("y", "0")
    position_h = OxmlElement("wp:positionH")
    position_h.set("relativeFrom", "page")
    pos_h_offset = OxmlElement("wp:posOffset")
    pos_h_offset.text = str(17 * 36000)
    position_h.append(pos_h_offset)
    position_v = OxmlElement("wp:positionV")
    position_v.set("relativeFrom", "page")
    pos_v_offset = OxmlElement("wp:posOffset")
    pos_v_offset.text = str(96 * 36000)
    position_v.append(pos_v_offset)
    effect_extent = OxmlElement("wp:effectExtent")
    for name in ("l", "t", "r", "b"):
        effect_extent.set(name, "0")
    wrap_none = OxmlElement("wp:wrapNone")
    children = {child.tag: child for child in inline}
    anchor.extend([
        simple_pos,
        position_h,
        position_v,
        children[qn("wp:extent")],
        effect_extent,
        wrap_none,
        children[qn("wp:docPr")],
        children[qn("wp:cNvGraphicFramePr")],
        children[qn("a:graphic")],
    ])
    inline.getparent().replace(inline, anchor)


def _inline_report_markup(value):
    """Escape user content while supporting a small, safe Markdown subset."""
    text = escape(str(value or ""))
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<i>\1</i>", text)
    return text.replace("  ", " &nbsp;")


def _body_flowables(c, body):
    """Convert editable section text into flowing paragraphs, headings, lists and tables."""
    lines = str(body or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out, paragraph = [], []

    def flush_paragraph():
        if paragraph:
            text = "<br/>".join(_inline_report_markup(line) for line in paragraph).strip()
            if text:
                out.append(c.P(text))
            paragraph.clear()

    def table_cells(line):
        return [cell.strip() for cell in line.strip().strip("|").split("|")]

    i = 0
    while i < len(lines):
        line = lines[i].strip()
        if not line:
            flush_paragraph()
            i += 1
            continue

        if "|" in line and i + 1 < len(lines) and re.match(
            r"^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$", lines[i + 1]
        ):
            flush_paragraph()
            raw_rows = [table_cells(line)]
            i += 2
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                raw_rows.append(table_cells(lines[i]))
                i += 1
            column_count = max((len(row) for row in raw_rows), default=1)
            normalized = [row + [""] * (column_count - len(row)) for row in raw_rows]
            rows = [[Paragraph(_inline_report_markup(cell), c.s["cell"]) for cell in row] for row in normalized]
            table = Table(rows, colWidths=[FW / column_count] * column_count, repeatRows=1, hAlign="LEFT")
            table.setStyle(TableStyle([
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#8b9baa")),
                ("BACKGROUND", (0, 0), (-1, 0), HEAD),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]))
            out.extend([Spacer(1, 3), table, Spacer(1, 6)])
            continue

        if line.startswith("### "):
            flush_paragraph()
            out.append(c.P(_inline_report_markup(line[4:]), "h2"))
        elif line.startswith("## "):
            flush_paragraph()
            out.append(c.P(_inline_report_markup(line[3:]), "h2"))
        elif line.startswith("# "):
            flush_paragraph()
            out.append(c.P(_inline_report_markup(line[2:]), "h1"))
        elif line.startswith(("- ", "* ")):
            flush_paragraph()
            out.append(c.P(f"&#8226;&nbsp;{_inline_report_markup(line[2:])}", "li"))
        else:
            paragraph.append(line)
        i += 1

    flush_paragraph()
    return out


def _resolve_calculation_template(standard, requirement):
    """Match only calculation cases already implemented by this report engine."""
    source = f"{standard or ''} {requirement or ''}".lower()
    # Clause numbers are the most specific evidence, so they are tried first. Wording alone is only a fallback,
    # and the generic "longitudinal tension" wording comes last: the safety-chain clause text also contains it.
    patterns = [
        ("a1", r"(?<![\d.])14\.2\.1\.1\.1"),
        ("a2", r"(?<![\d.])14\.2\.1\.2\.1"),
        ("a3", r"(?<![\d.])14\.2\.1\.3\.1"),
        ("a4", r"(?<![\d.])14\.2\.2\.1"),
        ("a6", r"(?<![\d.])14\.4(?![\d])"),
        ("a4", r"drawbar dynamic|d-value"),
        ("a6", r"safety chain"),
        ("a7", r"analysis\s*7|coupling attachment|coupling plate|coupling bolts"),
        ("a5", r"as\s*4100|structural strength"),
        ("a1", r"longitudinal tension"),
        ("a2", r"transverse thrust"),
        ("a3", r"vertical tension"),
    ]
    for template_id, pattern in patterns:
        if re.search(pattern, source):
            return template_id
    return ""


def _dynamic_analysis_heading(number, standard, requirement):
    """Format an analysis heading without repeating the standard or clause."""
    supplied_titles = {
        1: "5.1 ANALYSIS 1 - Longitudinal Tension and Compression",
        2: "5.2 ANALYSIS 2 - Transverse thrust",
        3: "5.3 ANALYSIS 3 - Vertical Tension and Compression",
        4: "5.4 ANALYSIS 4 - Drawbar Dynamic Test",
        5: "5.5 ANALYSIS 5 - Structural strength of the trailer",
        6: "5.6 ANALYSIS 6 - Drawbar Safety Chain Attachment Points ",
        7: "5.7 ANALYSIS 7 - Coupling",
    }
    if number in supplied_titles:
        return supplied_titles[number]
    standard = re.sub(r"^standard\s*:\s*", "", str(standard or "").strip(), flags=re.I)
    requirement = str(requirement or "").strip().replace("\r\n", "\n")
    lines = [line.strip() for line in requirement.split("\n") if line.strip()]

    description = ""
    for line in lines:
        candidate = re.sub(
            r"^\s*(?:clause\s*)?\d+(?:\.\d+)+\s*[:\-–—.)]?\s*",
            "",
            line,
            flags=re.I,
        )
        candidate = re.sub(
            r"^\s*(?:ADR\s*62/02|AS\s*4100(?:-\d{4})?)\s*[-:–—]?\s*",
            "",
            candidate,
            flags=re.I,
        )
        candidate = re.sub(r"^\s*[-:–—]\s*", "", candidate).strip()
        # keep only the clause title: drop the formula text ("Longitudinal tension (N) = 9.81 x 'ATM' (kg)...")
        candidate = re.split(r"\s+(?:Longitudinal|Transverse|Vertical)\s+(?:tension|thrust)\b|\s*\(N\)\s*=|\s=\s", candidate, maxsplit=1, flags=re.I)[0].strip(" -–—;,")
        candidate = re.sub(r"\s+For (?:the )?trailers?\b[\s\S]*$", "", candidate, flags=re.I).strip(" -")
        candidate = re.sub(r"^\s*[^A-Za-z0-9]*\d+(?:\.\d+)+[^A-Za-z0-9]*", "", candidate)
        if candidate and not re.match(
            r"^(?:standard|selected standard|selected clause requirement)\s*:",
            candidate,
            re.I,
        ):
            description = candidate
            break

    if description:
        return f"5.{number} ANALYSIS {number} - {description}"
    return f"5.{number} ANALYSIS {number}"


def _subsections(c, section_id):
    """Read user-added Analysis subsections safely from the report data."""
    try:
        entries = json.loads(c.raw("subsections__" + str(section_id)) or "[]")
    except (TypeError, ValueError, json.JSONDecodeError):
        return []
    if not isinstance(entries, list):
        return []
    out = []
    for entry in entries[:30]:
        if not isinstance(entry, dict):
            continue
        title = str(entry.get("title") or "").strip()[:250]
        body = str(entry.get("body") or "").strip()[:20000]
        if title:
            out.append({"title": title, "body": body})
    return out


def _analysis_sections_for_report(c):
    """Build one analysis section per selected Summary of Compliance row."""
    rows = c.standards()
    templates = {}
    for section in SECTIONS:
        match = re.fullmatch(r"a(\d+)", str(section.get("id", "")), re.I)
        if match:
            templates[int(match.group(1))] = section

    sections = []
    for number, row in enumerate(rows, start=1):
        template_section = templates.get(number, {})
        section_id = template_section.get("id") or f"analysis-{number}"
        requirement = str(row.get("requirement") or "").strip()
        standard = str(row.get("standard") or "").strip()
        calculation_template = _resolve_calculation_template(standard, requirement)
        calculation_section = templates.get(int(calculation_template[1:]), {}) if calculation_template else template_section
        heading = _dynamic_analysis_heading(number, standard, requirement)
        images = calculation_section.get("images") or analysis_images(number)
        images = [
            {**image, "id": re.sub(r"^a\d+_", f"{section_id}_", str(image.get("id") or ""), count=1, flags=re.I)}
            for image in images
        ]
        sections.append({
            "id": section_id,
            "title": heading,
            "compliance_standard": standard,
            "compliance_requirement": requirement,
            "calculation_template": calculation_template,
            "images": images,
            "analysis_number": number,
        })
    return sections


def build_word(data=None, images=None, selected=None, template=False, layout=None, extras=None, removed=None):
    """Create a visually faithful Word companion by embedding PDF pages.

    Word's pagination engine cannot reliably reproduce ReportLab's flowable
    layout (especially its fixed sidebar, form fields and figure placement).
    The controlled PDF therefore remains the single layout source.  Each PDF
    page is rendered at 200 DPI and anchored to an US Letter Word page, preserving
    every mark, font, image, footer and page number exactly as issued.

    This is deliberately a page-faithful, non-editable DOCX fallback.  The
    report data and the PDF generation path are shared; the PDF itself is not
    changed or post-processed.
    """
    import fitz  # PyMuPDF
    from docx import Document
    from docx.enum.section import WD_SECTION_START
    from docx.shared import Mm, Pt
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    # Use precisely the same input and builder as the ordinary PDF download.
    pdf_bytes, warnings, section_pages = build(
        data=data, images=images, selected=selected, template=template,
        layout=layout, extras=extras, removed=removed,
    )
    if not template:
        from report_overlays import apply_editor_overlays
        pdf_bytes, _ = apply_editor_overlays(pdf_bytes, section_pages, data or {}, images, layout)
    pdf = fitz.open(stream=pdf_bytes, filetype="pdf")
    document = Document()

    def configure(section):
        section.page_width, section.page_height = Mm(215.9), Mm(279.4)
        section.left_margin = section.right_margin = Mm(0)
        section.top_margin = section.bottom_margin = Mm(0)
        section.header_distance = section.footer_distance = Mm(0)

    def anchor_to_page(run, picture):
        """Convert python-docx's inline drawing into a fixed page drawing."""
        inline = picture._inline
        inline.tag = qn("wp:anchor")
        inline.set("distT", "0")
        inline.set("distB", "0")
        inline.set("distL", "0")
        inline.set("distR", "0")
        inline.set("simplePos", "0")
        inline.set("relativeHeight", "0")
        inline.set("behindDoc", "0")
        inline.set("locked", "1")
        inline.set("layoutInCell", "1")
        inline.set("allowOverlap", "1")
        simple_pos = OxmlElement("wp:simplePos")
        simple_pos.set("x", "0")
        simple_pos.set("y", "0")
        pos_h = OxmlElement("wp:positionH")
        pos_h.set("relativeFrom", "page")
        pos_h.append(OxmlElement("wp:posOffset"))
        pos_h[0].text = "0"
        pos_v = OxmlElement("wp:positionV")
        pos_v.set("relativeFrom", "page")
        pos_v.append(OxmlElement("wp:posOffset"))
        pos_v[0].text = "0"
        inline.insert(0, simple_pos)
        inline.insert(1, pos_h)
        inline.insert(2, pos_v)

    for index, page in enumerate(pdf):
        section = document.sections[0] if index == 0 else document.add_section(WD_SECTION_START.NEW_PAGE)
        configure(section)
        # A new section has no body paragraph until one is explicitly added.
        # The image is anchored, so this carrier paragraph never participates
        # in the visible page layout.
        paragraph = document.add_paragraph()
        paragraph.paragraph_format.space_before = Pt(0)
        paragraph.paragraph_format.space_after = Pt(0)
        paragraph.paragraph_format.line_spacing = Pt(1)
        # 200 DPI keeps engineering diagrams and small report text sharp while
        # producing a practical download size.
        png = page.get_pixmap(matrix=fitz.Matrix(200 / 72, 200 / 72), alpha=False).tobytes("png")
        run = paragraph.add_run()
        picture = run.add_picture(io.BytesIO(png), width=Mm(215.9), height=Mm(279.4))
        anchor_to_page(run, picture)

    pdf.close()
    result = io.BytesIO()
    document.core_properties.title = (data or {}).get("project_name") or "Trailer Certification Report"
    document.core_properties.subject = "Page-faithful PDF companion"
    document.core_properties.comments = "Pages are embedded from the controlled PDF to preserve the issued layout."
    document.save(result)
    return result.getvalue(), warnings


def build_word_template(data, images, selected, layout, extras, removed):
    """Build a blank Word template matching the PDF template layout exactly."""
    from docx import Document
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Mm, Pt, RGBColor
    from docx.oxml.ns import qn
    from docx.oxml import OxmlElement

    doc = Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Mm(215.9), Mm(279.4)
    section.left_margin, section.right_margin = Mm(22), Mm(22)
    section.top_margin, section.bottom_margin = Mm(20), Mm(18)
    add_word_first_page_watermark(doc, section)

    normal = doc.styles["Normal"]
    normal.font.name = "Arial"
    normal.font.size = Pt(9.5)

    CENTER = WD_ALIGN_PARAGRAPH.CENTER
    LEFT = WD_ALIGN_PARAGRAPH.LEFT
    NAVY = RGBColor(0x1F, 0x38, 0x64)
    WHITE = RGBColor(0xFF, 0xFF, 0xFF)

    def set_cell_bg(cell, color_hex):
        tcPr = cell._tc.get_or_add_tcPr()
        shd = OxmlElement("w:shd")
        shd.set(qn("w:val"), "clear")
        shd.set(qn("w:color"), "auto")
        shd.set(qn("w:fill"), color_hex)
        tcPr.append(shd)

    def set_cell_margins(cell, top=40, bottom=40, left=80, right=80):
        tcPr = cell._tc.get_or_add_tcPr()
        tcMar = OxmlElement("w:tcMar")
        for m, v in (("top", top), ("bottom", bottom), ("start", left), ("end", right), ("left", left), ("right", right)):
            node = OxmlElement(f"w:{m}")
            node.set(qn("w:w"), str(v))
            node.set(qn("w:type"), "dxa")
            tcMar.append(node)
        tcPr.append(tcMar)

    # ---------- 1. Logo + CERTIFICATE OF CONFORMITY heading table ----------
    t = doc.add_table(rows=1, cols=2)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    for row in t.rows:
        row.cells[0].width = Mm(40)
        row.cells[1].width = Mm(127)

    cell0 = t.rows[0].cells[0]
    set_cell_margins(cell0)
    p0 = cell0.paragraphs[0]
    p0.alignment = CENTER
    logo_path = os.path.join(HERE, "assets", "logo.png")
    if os.path.exists(logo_path):
        r0 = p0.add_run()
        r0.add_picture(logo_path, width=Mm(22), height=Mm(22))

    cell1 = t.rows[0].cells[1]
    set_cell_margins(cell1)
    p1 = cell1.paragraphs[0]
    p1.alignment = CENTER
    cert_title = " ".join(str(data.get("cert_title") or "Certificate of Conformity").split()).upper()
    run = p1.add_run(cert_title)
    run.bold = True
    run.font.size = Pt(16 if len(cert_title) <= 28 else max(8.0, 16 * 28 / len(cert_title)))  # shrink long titles to stay on one line
    run.font.color.rgb = NAVY

    # ---------- 2. Spacer ----------
    doc.add_paragraph()

    # ---------- 3. RAE No (centered) ----------
    p_rae = doc.add_paragraph()
    p_rae.alignment = CENTER
    run = p_rae.add_run("RAE No: ")
    run.bold = True
    run.font.size = Pt(16)
    run.font.color.rgb = NAVY
    run2 = p_rae.add_run(data.get("rae_no") or "")
    run2.font.size = Pt(16)

    # ---------- 4. Applicant / project info (key-value pairs) ----------
    def kv(label, value):
        p = doc.add_paragraph()
        p.alignment = LEFT
        r1 = p.add_run(f"{label} ")
        r1.bold = True
        r2 = p.add_run(value or "")
        return p

    kv("Name and address of Applicant:", data.get("applicant", ""))
    kv("Project Name:", data.get("project_name", ""))
    kv("Product Classification:", "Trailer Certification")
    kv("Certification was carried within following scope", "")
    kv("Australian Standards:", "")

    p_std = doc.add_paragraph()
    p_std.alignment = LEFT
    r = p_std.add_run("Standards are entered in the Summary of Compliance section.")
    r.font.size = Pt(9.5)

    p_note = doc.add_paragraph()
    p_note.alignment = LEFT
    r = p_note.add_run("The assessment process has been carried out in accordance with the individual rules and conditions agreed with the applicant.")
    r.font.size = Pt(9.5)

    kv("Valid till: 5 Years From issue date (Yearly Inspection required)", "")

    # ---------- 5. Revision table ----------
    rev_t = doc.add_table(rows=1, cols=4)
    rev_t.alignment = WD_TABLE_ALIGNMENT.CENTER
    rev_t.autofit = False
    headers = ["Revision", "Date", "Revision Details", "Prepared By"]
    for i, h in enumerate(headers):
        cell = rev_t.rows[0].cells[i]
        set_cell_margins(cell)
        set_cell_bg(cell, "95B3D7")
        p = cell.paragraphs[0]
        p.alignment = CENTER
        run = p.add_run(h)
        run.bold = True
        run.font.size = Pt(9)
        run.font.color.rgb = WHITE

    row = rev_t.add_row()
    for i in range(4):
        cell = row.cells[i]
        set_cell_margins(cell)
        cell.paragraphs[0].add_run("")

    # ---------- 6. 3-column table: CSA Engineering | Noel Singh | QR code ----------
    qr_png = make_qr_png("https://csaengineering.com.au/verify", 22)
    qr_buf = io.BytesIO(qr_png)

    info_t = doc.add_table(rows=1, cols=3)
    info_t.alignment = WD_TABLE_ALIGNMENT.CENTER
    info_t.autofit = False
    for row in info_t.rows:
        row.cells[0].width = Mm(58)
        row.cells[1].width = Mm(62)
        row.cells[2].width = Mm(47)

    c1 = info_t.rows[0].cells[0]
    set_cell_margins(c1)
    p = c1.paragraphs[0]
    p.alignment = LEFT
    r = p.add_run("CSA Engineering\nwww.csaengineering.com.au\ninfo@csaengineering.com.au\n8/8 Christensen Road, Stapylton Qld 4207.\nP: 0452 292 355")
    r.font.size = Pt(9)

    c2 = info_t.rows[0].cells[1]
    set_cell_margins(c2)
    p = c2.paragraphs[0]
    p.alignment = LEFT
    r = p.add_run("Noel Singh\nFellow IEAustCPEng RPEQ\n23862 NER")
    r.font.size = Pt(9)

    c3 = info_t.rows[0].cells[2]
    set_cell_margins(c3, top=0, bottom=0)
    p = c3.paragraphs[0]
    p.alignment = CENTER
    run = p.add_run()
    run.add_picture(qr_buf, width=Mm(22), height=Mm(22))

    qr_head_p = doc.add_paragraph()
    qr_head_p.alignment = CENTER
    r = qr_head_p.add_run("QR / verification code")
    r.bold = True
    r.font.size = Pt(9)

    # Keep the template editable: these rows are intentionally blank rather
    # than copying historic requirements into every newly downloaded report.
    doc.add_page_break()
    heading = doc.add_heading("Summary of Compliance", level=1)
    heading.alignment = LEFT
    summary = doc.add_table(rows=1, cols=4)
    summary.alignment = WD_TABLE_ALIGNMENT.CENTER
    summary.autofit = False
    summary_headers = ["No.", "Standard", "Compliance requirement", "Conformity"]
    summary_widths = [Mm(10), Mm(38), Mm(89), Mm(30)]
    for i, label in enumerate(summary_headers):
        cell = summary.rows[0].cells[i]
        cell.width = summary_widths[i]
        set_cell_margins(cell)
        set_cell_bg(cell, "95B3D7")
        p = cell.paragraphs[0]
        p.alignment = CENTER
        run = p.add_run(label)
        run.bold = True
        run.font.size = Pt(9)
    for number in range(1, 9):
        row = summary.add_row()
        values = [str(number), "", "", "Full Compliance"]
        for i, value in enumerate(values):
            cell = row.cells[i]
            cell.width = summary_widths[i]
            set_cell_margins(cell)
            p = cell.paragraphs[0]
            p.alignment = CENTER if i in (0, 3) else LEFT
            p.add_run(value)

    doc.add_page_break()
    heading = doc.add_heading("Requirements", level=1)
    heading.alignment = LEFT
    doc.add_paragraph("The following requirements apply for the trailer structural compliance as selected in the Summary of Compliance.")
    for number in range(1, 9):
        doc.add_paragraph(f"{number}. ")

    out = io.BytesIO()
    doc.save(out)
    return out.getvalue(), []
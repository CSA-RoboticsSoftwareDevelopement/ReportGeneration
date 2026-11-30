import unittest

import pymupdf
from fastapi import HTTPException

from pdf_studio import _insert_editable_text, _system_font_file


class PdfTextEditTests(unittest.TestCase):
    def test_edit_preserves_original_font_size(self):
        doc = pymupdf.open()
        try:
            page = doc.new_page(width=200, height=100)
            page.insert_text((20, 30), "Old value", fontsize=11, fontname="helv")
            rect = pymupdf.Rect(20, 17, 140, 33)

            replacement = "New value"
            _insert_editable_text(
                doc,
                page,
                rect,
                replacement,
                font_size=11,
                fit_to_rect=True,
            )

            lines = [
                line
                for block in page.get_text("dict")["blocks"]
                for line in block.get("lines", [])
            ]
            self.assertEqual(len(lines), 1)
            self.assertEqual(lines[0]["spans"][0]["text"], replacement)
            self.assertEqual(lines[0]["spans"][0]["size"], 11)
            self.assertLessEqual(lines[0]["bbox"][3], rect.y0 + 11 * 1.6 + 0.5)
        finally:
            doc.close()

    def test_bullet_character_is_not_replaced_with_question_mark(self):
        doc = pymupdf.open()
        try:
            page = doc.new_page(width=200, height=100)
            page.insert_text((20, 30), "Old value", fontsize=11, fontname="helv")
            _insert_editable_text(
                doc,
                page,
                pymupdf.Rect(20, 17, 180, 33),
                "• New item",
                font_size=11,
                font_name="Helvetica",
                fit_to_rect=True,
            )

            text = page.get_text().replace("\xa0", " ")
            self.assertTrue(
                any(text.startswith(prefix) for prefix in ("• New item", "· New item", "\ufffd New item"))
            )
            self.assertNotIn("? New item", text)
        finally:
            doc.close()

    def test_unicode_edit_keeps_embedded_font_size_and_uses_unicode_font(self):
        font_file = _system_font_file("Calibri", False, False)
        if not font_file or not pymupdf.Font(fontfile=font_file).has_glyph(ord("•")):
            self.skipTest("No installed Unicode font supports the bullet character")

        doc = pymupdf.open()
        try:
            page = doc.new_page(width=220, height=100)
            page.insert_text(
                (20, 30),
                "Old item",
                fontsize=10.5,
                fontname="OriginalFont",
                fontfile=font_file,
            )
            _insert_editable_text(
                doc,
                page,
                pymupdf.Rect(20, 18, 180, 34),
                "• New item",
                font_size=10.5,
                font_name="Calibri",
                fit_to_rect=True,
            )

            spans = [
                span
                for block in page.get_text("dict")["blocks"]
                for line in block.get("lines", [])
                for span in line.get("spans", [])
            ]
            self.assertEqual(len(spans), 1)
            self.assertEqual(spans[0]["size"], 10.5)
            self.assertIn("New item", page.get_text().replace("\xa0", " "))
            self.assertNotIn("? New item", page.get_text())
            self.assertTrue(
                any(font[2] == "Type0" and font[4].startswith("Edit_") for font in page.get_fonts(full=True))
            )
        finally:
            doc.close()

    def test_text_that_cannot_fit_is_rejected_without_erasing_original(self):
        doc = pymupdf.open()
        try:
            page = doc.new_page(width=200, height=100)
            page.insert_text((20, 30), "Old value", fontsize=11, fontname="helv")
            rect = pymupdf.Rect(20, 17, 66, 33)

            with self.assertRaises(HTTPException) as error:
                _insert_editable_text(
                    doc,
                    page,
                    rect,
                    "A significantly longer replacement",
                    font_size=11,
                    fit_to_rect=True,
                )

            self.assertEqual(error.exception.status_code, 400)
            self.assertEqual(page.get_text().strip(), "Old value")
        finally:
            doc.close()


if __name__ == "__main__":
    unittest.main()

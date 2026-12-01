"""Paragraph edits/formatting must stay with their paragraph (ids come from wording, not position)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import engine  # noqa: E402


def rows(n):
    return [{"standard": f"S{i}", "requirement": f"Requirement {i}", "conformity": "Full Compliant"} for i in range(1, n + 1)]


def pid(blocks, text):
    return next(b["pid"] for b in blocks if b.get("pid") and text in b["html"])


class ParagraphIds(unittest.TestCase):
    def test_id_survives_removing_earlier_rows(self):
        self.assertEqual(pid(engine.build_html({"standards": rows(7)}), "Requirement 7"),
                         pid(engine.build_html({"standards": rows(7)[2:]}), "Requirement 7"))

    def test_id_survives_value_changes(self):
        self.assertEqual(pid(engine.build_html({"atm": "3500"}), "This report has been prepared"),
                         pid(engine.build_html({"atm": "4000"}), "This report has been prepared"))

    def test_edit_reaches_pdf_without_markers(self):
        key = pid(engine.build_html({"standards": rows(3)}), "Requirement 3")
        pdf, _, _ = engine.build({"standards": rows(3), "para__" + key: "Edited wording"})
        import pymupdf
        text = "".join(page.get_text() for page in pymupdf.open(stream=pdf, filetype="pdf"))
        self.assertIn("Edited wording", text)
        self.assertFalse(any(ch in text for ch in ""))


if __name__ == "__main__":
    unittest.main()

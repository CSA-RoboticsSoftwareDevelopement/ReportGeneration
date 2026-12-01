"""Moved blocks, inserted headings and selection formatting reach the PDF the same way as the live template."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import engine  # noqa: E402


def flat(blocks):
    for b in blocks:
        yield b
        if b.get("t") == "keep":
            yield from flat(b["items"])


class Blocks(unittest.TestCase):
    def setUp(self):
        blocks = list(flat(engine.build_html({})))
        self.pid = next(b["pid"] for b in blocks if b.get("pid"))
        self.tid = next(b["bid"] for b in blocks if b.get("bid"))

    def test_move_paragraph_and_table(self):
        d = {"move_x__" + self.pid: "10", "move_y__" + self.pid: "20", "move_y__" + self.tid: "5"}
        out = {b.get("pid") or b.get("bid"): b for b in flat(engine.build_html(d))}
        self.assertAlmostEqual(out[self.pid]["mx"], 10 * engine.mm)
        self.assertAlmostEqual(out[self.pid]["my"], 20 * engine.mm)
        self.assertAlmostEqual(out[self.tid]["my"], 5 * engine.mm)
        engine.build(d)  # draws without error

    def test_insert_heading_and_cycle_guard(self):
        d = {"ins__" + self.pid: "h3:ins_abcd", "ins__ins_abcd": "h1:ins_abcd", "para__ins_abcd": "Extra check"}
        hits = [b for b in flat(engine.build_html(d)) if b.get("pid") == "ins_abcd"]
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]["ins"], "h3")
        self.assertIn("Extra check", hits[0]["html"])

    def test_inline_markup_is_whitelisted(self):
        self.assertEqual(engine._inline_markup('a <b>b</b> <font color="#B00020" onload="x">c</font> <script>'),
                         'a <b>b</b> <font color="#B00020">c</font> &lt;script&gt;')
        d = {"para__" + self.pid: "broken <b>bold"}  # unbalanced: words kept, no crash
        html = next(b["html"] for b in flat(engine.build_html(d)) if b.get("pid") == self.pid)
        self.assertEqual(html, "broken bold")


if __name__ == "__main__":
    unittest.main()

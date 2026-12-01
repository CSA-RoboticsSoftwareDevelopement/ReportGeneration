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

    def test_inserted_heading_listed_in_index_with_page(self):
        bg = next(b["pid"] for b in flat(engine.build_html({})) if b.get("pid", "").startswith("background__"))
        d = {"ins__" + bg: "h2:ins_wxyz", "para__ins_wxyz": "Wheel check", "cover_title": "Certificate of Compliance"}
        index = next(b for b in flat(engine.build_html(d)) if b.get("kind") == "index")
        self.assertIn("ins_wxyz", index["keys"])
        import pymupdf
        pdf, _, _ = engine.build(d)
        doc = pymupdf.open(stream=pdf, filetype="pdf")
        self.assertIn("ERTIFICATE OF COMPLIANCE", doc[0].get_text())
        self.assertRegex(doc[1].get_text(), r"Wheel check\s*\n\s*\d+")  # index row with its page number

    def test_chapter_order_renumbers_and_reorders(self):
        d = {"chapter_order": "concl,bg,summary,req,pre,ana,ref"}
        blocks = list(flat(engine.build_html(d)))
        heads = [b["html"] for b in blocks if b.get("main")]
        self.assertTrue(any(h.startswith("<b>1.</b> CONCLUSION") for h in heads))
        self.assertTrue(any(h.startswith("<b>2.</b> Background") for h in heads))
        self.assertTrue(any(h.startswith("5.4 Meshing") for h in heads))
        self.assertEqual(next(b for b in blocks if b.get("kind") == "index")["keys"][1:3], ["concl", "bg"])

    def test_table_header_cell_edit(self):
        table = next(b for b in flat(engine.build_html({})) if b.get("t") == "table" and b.get("kind") != "index")
        cid = table["rows"][0][0]["pid"]
        out = next(b for b in flat(engine.build_html({"para__" + cid: "Rev. No."})) if b.get("bid") == table["bid"])
        self.assertIn("Rev. No.", out["rows"][0][0]["html"])

    def test_table_rows_edit_and_insert_keep_colours(self):
        st = [{"standard": f"S{i}", "requirement": f"Req {i}", "conformity": "Full Compliant"} for i in (1, 2)]
        t = next(b for b in flat(engine.build_html({"standards": st})) if b.get("kind") == "compliance")
        bid, (_, r1, r2) = t["bid"], t["rowkeys"]
        d = {"standards": st, "tblins__" + bid: f"{r1}:ins_row1", f"para__{bid}__ins_row1.2": "Added", f"para__{bid}__{r2}.2": "Edited"}
        out = next(b for b in flat(engine.build_html(d)) if b.get("kind") == "compliance")
        self.assertEqual(out["rowkeys"], ["h", r1, "ins_row1", r2])
        self.assertIn("Added", out["rows"][2][2]["html"])
        self.assertIn("Edited", out["rows"][3][2]["html"])
        self.assertIn([3, 3, 3, 3, "#32cd32"], out["fills"])  # row 2's colour moved down with it
        # removing row 1 keeps row 2's edit (ids come from the row's wording, not its position)
        alone = next(b for b in flat(engine.build_html({"standards": st[1:], f"para__{bid}__{r2}.2": "Edited"})) if b.get("kind") == "compliance")
        self.assertIn("Edited", alone["rows"][1][2]["html"])

    def test_blank_page(self):
        n = lambda d: len(__import__("pymupdf").open(stream=engine.build(d)[0], filetype="pdf"))
        tid = next(b["bid"] for b in flat(engine.build_html({})) if b.get("bid"))  # cover's last block
        self.assertEqual(n({"ins__" + tid: "pg:ins_page1"}), n({}) + 1)

    def test_delete_page_blocks_and_cover(self):
        import pymupdf
        pages = lambda d: [p.get_text() for p in pymupdf.open(stream=engine.build(d)[0], filetype="pdf")]
        base = pages({})
        bg = [b["pid"] for b in flat(engine.build_html({})) if b.get("pid", "").startswith("background__")]
        self.assertNotIn("Background & Scope", "".join(pages({"hidden_blocks": ",".join(bg)})[2:]))
        no_cover = pages({"cover_hidden": "1"})
        self.assertEqual(len(no_cover), len(base) - 1)
        self.assertNotIn("CONFORMITY", no_cover[0])

    def test_deleted_chapter_leaves_index_and_renumbers(self):
        ids = [b["pid"] for b in flat(engine.build_html({})) if b.get("pid", "").startswith("summary__")]
        blocks = list(flat(engine.build_html({"hidden_blocks": ",".join(ids + ["toc:summary"])})))
        index = next(b for b in blocks if b.get("kind") == "index")
        self.assertNotIn("summary", index["keys"])
        self.assertTrue(any(b["html"].startswith("<b>2.</b> Requirements") for b in blocks if b.get("main")))

    def test_deleted_analysis_page_renumbers_the_rest(self):
        st = [{"standard": "ADR 62/02", "requirement": f"14.2.1.{i}.1 Req {i}", "conformity": "Full Compliant"} for i in (1, 2, 3)]
        blocks = list(flat(engine.build_html({"standards": st})))
        ids = [b["pid"] for b in blocks if b.get("pid", "").startswith("a2__")]
        h3 = next(b["pid"] for b in blocks if b.get("main") and "ANALYSIS 3" in b["html"])
        d = {"standards": st, "hidden_blocks": ",".join(ids + ["toc:@a2"]), "para__" + h3: "Renamed"}
        out = list(flat(engine.build_html(d)))
        heads = [b["html"] for b in out if b.get("main") and b.get("sec", "").startswith("a")]
        self.assertEqual(len(heads), 2)
        self.assertIn("Renamed", heads[1])  # edits survive the renumbering
        index = next(b for b in out if b.get("kind") == "index")
        self.assertEqual(index["anapos"], {"ana1": 0, "ana2": 2})  # reorder arrows still target the right rows
        self.assertTrue(any(r[0]["html"] == "5.2" and "Req 3" in r[1]["html"] for r in index["rows"]))

    def test_inline_markup_is_whitelisted(self):
        self.assertEqual(engine._inline_markup('a <b>b</b> <font color="#B00020" onload="x">c</font> <script>'),
                         'a <b>b</b> <font color="#B00020">c</font> &lt;script&gt;')
        d = {"para__" + self.pid: "broken <b>bold"}  # unbalanced: words kept, no crash
        html = next(b["html"] for b in flat(engine.build_html(d)) if b.get("pid") == self.pid)
        self.assertEqual(html, "broken bold")


if __name__ == "__main__":
    unittest.main()

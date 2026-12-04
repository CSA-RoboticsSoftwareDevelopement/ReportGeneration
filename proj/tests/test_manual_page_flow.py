import json
import unittest
from io import BytesIO

from PIL import Image
from pypdf import PdfReader

import engine


class ManualPageFlowTests(unittest.TestCase):
    def test_figures_on_added_page_flow_without_shrinking(self):
        section = "background"
        anchor = next(block["pid"] for block in engine.build_html(selected=[section]) if block.get("pid"))
        data = {
            "pgops": json.dumps({"blank": [{"id": "manual1", "at": {"k": "after", "t": "p", "v": anchor}}]}),
            "img_after__first": "background__blank_manual1",
            "img_after__second": "background__blank_manual1",
        }
        extras = {section: [{"id": "first", "label": "First", "h": 100}, {"id": "second", "label": "Second", "h": 100}]}
        image = BytesIO()
        Image.new("RGB", (400, 400), "red").save(image, format="PNG")
        images = {"first": image.getvalue(), "second": image.getvalue()}

        blocks = engine.build_html(data, selected=[section], extras=extras, image_ids=images)
        heading = next(i for i, block in enumerate(blocks) if block.get("pid") == "background__blank_manual1")
        self.assertEqual([blocks[heading + i]["items"][0]["id"] for i in (1, 2)], ["first", "second"])

        pdf, _, pages = engine.build(data, images, [section], extras=extras)
        boxes = pages["__images"]
        self.assertGreaterEqual(len(PdfReader(BytesIO(pdf)).pages), 3)
        self.assertEqual(boxes["second"]["page"], boxes["first"]["page"] + 1)
        self.assertAlmostEqual(boxes["first"]["h"], 100 * 72 / 25.4, places=2)
        self.assertAlmostEqual(boxes["second"]["h"], boxes["first"]["h"], places=2)


if __name__ == "__main__":
    unittest.main()

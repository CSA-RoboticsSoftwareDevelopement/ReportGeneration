import unittest
from io import BytesIO

from PIL import Image

import engine


class DefaultQrTests(unittest.TestCase):
    def test_default_preserves_source_aspect_ratio_inside_quiet_zone(self):
        with Image.open(engine.DEFAULT_QR) as image:
            aspect = image.width / image.height
        _, _, pages = engine.build(data={}, images={}, selected=["cert"])
        box = pages["__images"]["qr"]
        self.assertAlmostEqual(box["w"] / box["h"], aspect)
        self.assertLessEqual(box["w"], 53)
        self.assertLessEqual(box["h"], 53)

    def test_custom_and_removed_codes_keep_existing_behavior(self):
        image = BytesIO()
        Image.new("RGB", (100, 100), "black").save(image, format="PNG")
        _, _, pages = engine.build(data={}, images={"qr": image.getvalue()}, selected=["cert"])
        self.assertEqual(pages["__images"]["qr"]["w"], 63)
        _, _, pages = engine.build(data={}, images={"qr": image.getvalue()}, selected=["cert"], removed=["qr"])
        self.assertNotIn("qr", pages.get("__images", {}))


if __name__ == "__main__":
    unittest.main()

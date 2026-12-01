"""Image vertical position: img_offset_y is free space above the image, same as the live template."""
import io
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import engine  # noqa: E402


class ImageOffset(unittest.TestCase):
    def test_offset_adds_space_above(self):
        with open(os.path.join(os.path.dirname(engine.__file__), "assets", "logo.png"), "rb") as f:
            data = f.read()
        plain = engine.Slot(data, "x", 60, snap=True).wrap(400, 800)[1]
        moved = engine.Slot(data, "x", 60, offset_y=30, snap=True)
        self.assertAlmostEqual(moved.wrap(400, 800)[1], plain + 30 * engine.mm, places=3)
        self.assertEqual(engine._html_block(moved)["dy"], moved.offset_y)


if __name__ == "__main__":
    unittest.main()

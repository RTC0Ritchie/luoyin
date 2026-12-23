import math
import unittest
from unittest.mock import patch

from chartgen.layout import layout
from chartgen.select import Head
from chartgen.validate import validate_chart


class LayoutTests(unittest.TestCase):
    def test_hold_clipping_near_corner(self):
        # 左下角向外的直线夹回后只剩 50、80 或约 94。已有圈心挡住向内的方向。
        # 首个圈心右移时，右下方另有一条夹回后仍够长的轨迹。
        for kind, first_x, expected in (("hold", 450, "hold"), ("hold", 350, "tap"),
                                        ("slide", 350, "tap")):
            with self.subTest(kind=kind, first_x=first_x):
                positions = [(first_x, 740), (350, 570), (150, 570), (150, 740), (550, 400)]
                heads = [Head(i * 2, t, group=1, label=i + 1)
                         for i, t in enumerate((1.0, 1.2, 1.4))]
                heads.append(Head(6, 1.6, kind, length=4, end=2.1, ticks=[1.85], group=1, label=4))
                # 退回 tap 后，下一音符无需与原 end 相距 150 毫秒。
                heads.append(Head(12, 2.2 if expected == "tap" else 2.3, group=1, label=5))
                with patch("chartgen.layout._position", side_effect=positions):
                    notes = layout(heads, "hard", "20261220")
                chart = {"formatVersion": 1, "difficulty": "hard", "level": 5,
                         "approachMs": 700, "notes": notes}
                self.assertEqual(validate_chart(chart), [])
                note = notes[3]
                self.assertEqual(note["type"], expected)
                if expected == "tap":
                    self.assertTrue({"end", "ticks", "path"}.isdisjoint(note))
                else:
                    path = note["path"]
                    self.assertEqual(path[-1][1], 790)
                    self.assertTrue(100 <= sum(map(math.dist, path, path[1:])) <= 1600)

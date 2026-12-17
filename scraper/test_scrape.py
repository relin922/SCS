import unittest
from scrape import (
    GE_DEPT_CODE,
    catalog_content_equal,
    format_slots,
    normalize_search_key,
    normalize_text,
    parse_credits,
    parse_grade,
    parse_raw_time,
)


class TestScraper(unittest.TestCase):
    def test_normalize_text_nfc_and_dots(self):
        # U+F97C 相容漢字正規化
        self.assertEqual(normalize_text("趙明\uf97c"), "趙明良")
        # 數字小數點不轉間隔號
        self.assertEqual(normalize_text("2.0"), "2.0")
        self.assertEqual(normalize_text("2．0"), "2．0")
        # 文字間隔號統一
        self.assertEqual(normalize_text("體育生活‧羽球"), "體育生活・羽球")

    def test_normalize_search_key(self):
        self.assertEqual(
            normalize_search_key("中文閱讀與表達（一） "),
            "中文閱讀與表達(一)",
        )

    def test_parse_raw_time_skips_period_10(self):
        slots = parse_raw_time("二 9-11 / 四 1 2")
        self.assertEqual(
            slots,
            [
                {"day": 2, "period": 9},
                {"day": 2, "period": 11},
                {"day": 4, "period": 1},
                {"day": 4, "period": 2},
            ],
        )
        self.assertEqual(format_slots(slots), "週二 9, 11 / 週四 1-2")

    def test_parse_grade(self):
        self.assertEqual(parse_grade("四技電機電資一甲", "02"), 1)
        self.assertEqual(parse_grade("夜四技機械自控二甲", "04"), 2)
        self.assertIsNone(parse_grade("人文藝術領域", GE_DEPT_CODE))
        self.assertIsNone(parse_grade("四技資工一甲等合開", "06"))

    def test_parse_credits(self):
        self.assertEqual(parse_credits("2.0"), 2)
        self.assertEqual(parse_credits("1.5"), 1.5)

    def test_catalog_content_equal(self):
        base = {
            "semester": "115-1",
            "semesterLabel": "115學年 上學期",
            "fetchedAt": "2026-12-17 12:00:00 (UTC+8)",
            "facets": {"types": ["必修"], "categories": [], "departments": [["02", "電機系"]]},
            "courses": [{"id": "01D12R13", "name": "中文閱讀與表達(一)"}],
        }
        same_diff_time = dict(base, fetchedAt="2026-12-18 12:00:00 (UTC+8)")
        diff_courses = dict(base, courses=[{"id": "01D12R13", "name": "中文閱讀與表達(二)"}])
        self.assertTrue(catalog_content_equal(base, same_diff_time))
        self.assertFalse(catalog_content_equal(base, diff_courses))


if __name__ == "__main__":
    unittest.main()

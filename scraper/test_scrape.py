import json
import tempfile
import unittest
from pathlib import Path
from bs4 import BeautifulSoup

from scrape import (
    GE_DEPT_CODE,
    _extract_hidden_fields,
    _extract_js_alert,
    _parse_course_table,
    build_semester_meta,
    catalog_content_equal,
    format_slots,
    is_safe_http_url,
    normalize_search_key,
    normalize_text,
    parse_credits,
    parse_grade,
    parse_raw_time,
    semester_sort_key,
    write_json_atomic,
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

    def test_parse_raw_time_variants(self):
        # 全形數字、全形破折號、第X節、星期天與反向區間
        slots = parse_raw_time("星期一 第１－３節 / 星期天 14~12")
        self.assertEqual(
            slots,
            [
                {"day": 1, "period": 1},
                {"day": 1, "period": 2},
                {"day": 1, "period": 3},
                {"day": 7, "period": 12},
                {"day": 7, "period": 13},
                {"day": 7, "period": 14},
            ],
        )
        self.assertEqual(format_slots(slots), "週一 1-3 / 週日 12-14")
        self.assertEqual(parse_raw_time(""), [])
        self.assertEqual(format_slots([]), "無排課節次")
        self.assertEqual(format_slots([{"day": 1, "period": 10}]), "無排課節次")

    def test_parse_grade(self):
        self.assertEqual(parse_grade("四技電機電資一甲", "02"), 1)
        self.assertEqual(parse_grade("夜四技機械自控二甲", "04"), 2)
        self.assertEqual(parse_grade("碩研資工一", "06"), 1)
        self.assertEqual(parse_grade("博研電機二", "02"), 2)
        self.assertIsNone(parse_grade("人文藝術領域", GE_DEPT_CODE))
        self.assertIsNone(parse_grade("四技資工一甲等合開", "06"))

    def test_parse_credits(self):
        self.assertEqual(parse_credits("2.0"), 2)
        self.assertEqual(parse_credits("1.5"), 1.5)
        self.assertEqual(parse_credits("３．０"), 3)
        self.assertEqual(parse_credits("無效"), 0)
        self.assertEqual(parse_credits("-1"), 0)

    def test_is_safe_http_url(self):
        self.assertTrue(is_safe_http_url("https://webap.stust.edu.tw/courinfo/test"))
        self.assertTrue(is_safe_http_url("http://example.com"))
        self.assertFalse(is_safe_http_url("javascript:alert(1)"))
        self.assertFalse(is_safe_http_url(""))
        self.assertFalse(is_safe_http_url(None))

    def test_extract_hidden_fields_and_alert(self):
        html = """
        <form>
          <input type="hidden" name="__VIEWSTATE" value="abc123" />
          <input type="text" name="txt_subname" value="ignored" />
        </form>
        <script>alert('查無資料\\n請重新查詢');</script>
        """
        soup = BeautifulSoup(html, "html.parser")
        self.assertEqual(_extract_hidden_fields(soup), {"__VIEWSTATE": "abc123"})
        self.assertEqual(_extract_js_alert(html), "查無資料 請重新查詢")

    def test_parse_course_table_and_pager(self):
        html = """
        <table id="ContentPlaceHolder1_gv_course">
          <tbody>
            <tr>
              <td><span id="ContentPlaceHolder1_gv_course_lbl_subcode_0">06D12345</span></td>
              <td><a id="ContentPlaceHolder1_gv_course_gv_hyl_subname_0" href="detail.aspx?id=1">[寒]人工智慧導論(AI鏡像)</a></td>
              <td><span id="ContentPlaceHolder1_gv_course_Label3_0">3.0</span></td>
              <td><span id="ContentPlaceHolder1_gv_course_Label4_0">必修</span></td>
              <td><span id="ContentPlaceHolder1_gv_course_lbl_classname_0">四技資工一甲</span></td>
              <td><span id="ContentPlaceHolder1_gv_course_lbl_teaname_0">趙明\uf97c</span></td>
              <td><span id="ContentPlaceHolder1_gv_course_lbl_time_0">一 1-3</span></td>
            </tr>
            <tr>
              <td><span id="ContentPlaceHolder1_gv_course_lbl_subcode_1">13G00001</span></td>
              <td><a id="ContentPlaceHolder1_gv_course_gv_hyl_subname_1" href="javascript:void(0)">音樂欣賞</a></td>
              <td><span id="ContentPlaceHolder1_gv_course_Label3_1">2.0</span></td>
              <td><span id="ContentPlaceHolder1_gv_course_Label4_1">必修</span></td>
              <td><span id="ContentPlaceHolder1_gv_course_lbl_classname_1">人文藝術領域</span></td>
              <td><span id="ContentPlaceHolder1_gv_course_lbl_teaname_1">王老師</span></td>
              <td><span id="ContentPlaceHolder1_gv_course_lbl_time_1">三 5-6</span></td>
            </tr>
            <tr>
              <td colspan="7">
                <a href="javascript:__doPostBack('ctl00$ContentPlaceHolder1$gv_course','Page$2')">2</a>
                <a href="javascript:__doPostBack('ctl00$ContentPlaceHolder1$gv_course','Page$3')">3</a>
              </td>
            </tr>
          </tbody>
        </table>
        """
        soup = BeautifulSoup(html, "html.parser")
        rows, pages = _parse_course_table(soup, "06", "資訊工程系")
        self.assertEqual(pages, [2, 3])
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["detailUrl"], "https://webap.stust.edu.tw/courinfo/detail.aspx?id=1")
        self.assertTrue(rows[0]["isWinter"])
        self.assertTrue(rows[0]["isAiMirror"])
        self.assertEqual(rows[0]["teacher"], "趙明良")
        self.assertEqual(rows[0]["grade"], 1)
        # javascript: URL 應被過濾為空字串
        self.assertEqual(rows[1]["detailUrl"], "")

    def test_semester_sort_key(self):
        order_map = {"115-1": 0, "114-2": 1}
        ids = ["111-1", "114-2", "112-2", "115-1", "112-1"]
        sorted_ids = sorted(ids, key=lambda sid: semester_sort_key(sid, order_map))
        self.assertEqual(sorted_ids, ["115-1", "114-2", "112-2", "112-1", "111-1"])

    def test_catalog_content_equal_and_atomic_write(self):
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
        self.assertEqual(
            build_semester_meta(base),
            {
                "id": "115-1",
                "label": "115學年 上學期",
                "count": 1,
                "fetchedAt": "2026-12-17 12:00:00 (UTC+8)",
            },
        )

        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "sub" / "test.json"
            write_json_atomic(p, base)
            self.assertEqual(json.loads(p.read_text(encoding="utf-8")), base)


if __name__ == "__main__":
    unittest.main()
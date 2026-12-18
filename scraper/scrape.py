#!/usr/bin/env python3
"""
南臺科技大學開課總表爬蟲（GitHub Actions 靜態 JSON 產出用）
目標：https://webap.stust.edu.tw/courinfo/
"""

import argparse
import json
import os
import random
import re
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urljoin

import requests
import urllib3
from bs4 import BeautifulSoup

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BASE_URL = "https://webap.stust.edu.tw/courinfo/"
ORIGIN_URL = "https://webap.stust.edu.tw"
GE_DEPT_CODE = "13"

# 南臺有效節次（無第 10 節）
VALID_PERIODS = (1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14)
VALID_PERIOD_SET = set(VALID_PERIODS)

DAY_NAMES: dict[int, str] = {
    1: "週一",
    2: "週二",
    3: "週三",
    4: "週四",
    5: "週五",
    6: "週六",
    7: "週日",
}

DAY_CHAR_MAP: dict[str, int] = {
    "一": 1,
    "二": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "日": 7,
    "天": 7,
}

GRADE_CHAR_MAP: dict[str, int] = {
    "一": 1,
    "二": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "七": 7,
}

FULLWIDTH_DIGIT_TRANS = str.maketrans("０１２３４５６７８９", "0123456789")
TZ_TAIPEI = timezone(timedelta(hours=8))


def now_taipei_str() -> str:
    return datetime.now(TZ_TAIPEI).strftime("%Y-%m-%d %H:%M:%S (UTC+8)")


def normalize_text(text: Optional[str]) -> str:
    """Unicode NFC 正規化、空白統一與間隔號統一（避開數字小數點）。"""
    if not text:
        return ""
    s = unicodedata.normalize("NFC", str(text))
    s = s.replace("\u3000", " ").replace("\u00a0", " ")
    s = re.sub(r"(?<!\d)[‧．・·]|[‧．・·](?!\d)", "・", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def normalize_search_key(text: Optional[str]) -> str:
    """搜尋比對專用鍵：套用正規化、統一全半形括號、去空白並轉小寫。"""
    s = normalize_text(text)
    s = s.replace("（", "(").replace("）", ")")
    s = re.sub(r"\s+", "", s).lower()
    return s


def parse_credits(raw: Optional[str]) -> int | float:
    s = normalize_text(raw).translate(FULLWIDTH_DIGIT_TRANS).replace("．", ".")
    try:
        val = float(s)
        if val < 0:
            return 0
        return int(val) if val.is_integer() else round(val, 2)
    except (ValueError, TypeError):
        return 0


def parse_grade(class_name: str, dept_code: str) -> Optional[int]:
    """從班級名稱推斷年級；通識教育中心（13）與合開課程固定回傳 None。"""
    if dept_code == GE_DEPT_CODE:
        return None
    s = normalize_text(class_name)
    if not s or "合開" in s:
        return None
    m = re.search(r"([一二三四五六七])(?:[甲乙丙丁戊己庚辛壬癸A-Za-z]|班|$)", s)
    if m:
        return GRADE_CHAR_MAP.get(m.group(1))
    m2 = re.search(r"[碩博]([一二三四])", s)
    if m2:
        return GRADE_CHAR_MAP.get(m2.group(1))
    return None


def parse_raw_time(raw_time: Optional[str]) -> list[dict[str, int]]:
    """
    解析原始時間字串（支援 一二三四五六日天、星期/週/周、第X節、全形數字、單節與 -/~/～/－ 區間），
    嚴格過濾南臺有效節次（排除第 10 節），回傳排序去重後的 slots。
    """
    s = normalize_text(raw_time).translate(FULLWIDTH_DIGIT_TRANS)
    if not s:
        return []

    s = re.sub(r"(星期|週|周)", "", s)
    s = re.sub(r"[第節]", " ", s)
    s = re.sub(r"[()\[\]【】{}.,，、/;；:：]+", " ", s)
    s = re.sub(r"\s*([-~～－–—])\s*", r"\1", s)
    s = re.sub(r"([一二三四五六日天])(?=\d)", r"\1 ", s)
    s = re.sub(r"(\d)(?=[一二三四五六日天])", r"\1 ", s)

    slots_set: set[tuple[int, int]] = set()
    current_day: Optional[int] = None

    for token in s.split():
        if token in DAY_CHAR_MAP:
            current_day = DAY_CHAR_MAP[token]
            continue
        if current_day is None:
            continue

        m_range = re.fullmatch(r"(\d{1,2})[-~～－–—](\d{1,2})", token)
        if m_range:
            start_p = int(m_range.group(1))
            end_p = int(m_range.group(2))
            lo, hi = min(start_p, end_p), max(start_p, end_p)
            for p in range(lo, hi + 1):
                if p in VALID_PERIOD_SET:
                    slots_set.add((current_day, p))
            continue

        if re.fullmatch(r"\d{1,2}", token):
            p = int(token)
            if p in VALID_PERIOD_SET:
                slots_set.add((current_day, p))

    return [{"day": d, "period": p} for d, p in sorted(slots_set, key=lambda x: (x[0], x[1]))]


def format_slots(slots: list[dict[str, int]]) -> str:
    if not slots:
        return "無排課節次"
    by_day: dict[int, list[int]] = {}
    for sl in slots:
        d, p = sl["day"], sl["period"]
        if p in VALID_PERIOD_SET:
            by_day.setdefault(d, []).append(p)
    if not by_day:
        return "無排課節次"
    parts: list[str] = []
    for d in sorted(by_day.keys()):
        periods = sorted(set(by_day[d]))
        ranges: list[str] = []
        start = prev = periods[0]
        for p in periods[1:]:
            if p == prev + 1:
                prev = p
            else:
                ranges.append(str(start) if start == prev else f"{start}-{prev}")
                start = prev = p
        ranges.append(str(start) if start == prev else f"{start}-{prev}")
        parts.append(f"{DAY_NAMES.get(d, f'週{d}')} {', '.join(ranges)}")
    return " / ".join(parts)


def is_safe_http_url(url: Optional[str]) -> bool:
    if not url or not isinstance(url, str):
        return False
    return url.startswith("https://") or url.startswith("http://")


def semester_sort_key(semes_id: str, order_map: dict[str, int]) -> tuple[int, int, int, str]:
    """
    優先依學校下拉選單順序排序；若不在選單中（舊學期），則依「學年度 DESC、學期 DESC」排在後方。
    """
    if semes_id in order_map:
        return (0, order_map[semes_id], 0, semes_id)
    m = re.match(r"^(\d+)-(\d+)$", semes_id.strip())
    if m:
        return (1, -int(m.group(1)), -int(m.group(2)), semes_id)
    return (2, 0, 0, semes_id)


def _extract_hidden_fields(soup: BeautifulSoup) -> dict[str, str]:
    fields: dict[str, str] = {}
    for inp in soup.find_all("input"):
        inp_type = (inp.get("type") or "").strip().lower()
        name = inp.get("name")
        if inp_type == "hidden" and name:
            fields[name] = inp.get("value") or ""
    return fields


def _extract_js_alert(html_text: str) -> Optional[str]:
    m = re.search(r"alert\s*\(\s*(['\"])(.*?)\1\s*\)", html_text, re.DOTALL | re.IGNORECASE)
    if not m:
        return None
    msg = m.group(2).replace("\\n", "\n").replace("\\'", "'").replace('\\"', '"')
    return normalize_text(msg)


def _request_with_retry(
    session: requests.Session,
    method: str,
    url: str,
    data: Optional[dict[str, str]] = None,
    max_retries: int = 3,
    timeout: tuple[int, int] = (10, 25),
) -> requests.Response:
    last_err: Optional[Exception] = None
    for attempt in range(max_retries):
        try:
            if method.upper() == "GET":
                resp = session.get(url, timeout=timeout)
            else:
                resp = session.post(url, data=data, timeout=timeout)
            resp.raise_for_status()
            resp.encoding = "utf-8"
            return resp
        except requests.RequestException as exc:
            last_err = exc
            if attempt < max_retries - 1:
                time.sleep(0.8 * (2**attempt) + random.uniform(0.05, 0.3))
    raise RuntimeError(f"連線學校系統失敗（已重試 {max_retries} 次）：{last_err}")


def _polite_sleep(delay: float) -> None:
    if delay > 0:
        time.sleep(delay + random.uniform(0.0, min(0.15, delay * 0.35)))


def _parse_course_table(
    soup: BeautifulSoup,
    dept_code: str,
    dept_name: str,
) -> tuple[list[dict[str, Any]], list[int]]:
    table = soup.find("table", id="ContentPlaceHolder1_gv_course")
    if not table:
        return [], []

    tbody = table.find("tbody", recursive=False)
    rows = tbody.find_all("tr", recursive=False) if tbody else table.find_all("tr", recursive=False)

    parsed_rows: list[dict[str, Any]] = []
    page_nums: list[int] = []

    for tr in rows:
        pager_td = tr.find("td", attrs={"colspan": True}, recursive=False)
        if pager_td:
            for a_tag in pager_td.find_all("a", href=True):
                m_page = re.search(r"Page\$(\d+)", a_tag["href"])
                if m_page:
                    page_nums.append(int(m_page.group(1)))
            continue

        subcode_el = tr.select_one('span[id^="ContentPlaceHolder1_gv_course_lbl_subcode_"]')
        if not subcode_el:
            continue

        cid = normalize_text(subcode_el.get_text())
        if not cid:
            continue

        name_el = tr.select_one('a[id^="ContentPlaceHolder1_gv_course_gv_hyl_subname_"]')
        name = normalize_text(name_el.get_text()) if name_el else ""
        href = name_el.get("href", "").strip() if name_el else ""
        detail_url = urljoin(BASE_URL, href) if href else ""
        if not is_safe_http_url(detail_url):
            detail_url = ""

        credits_el = tr.select_one('span[id^="ContentPlaceHolder1_gv_course_Label3_"]')
        credits = parse_credits(credits_el.get_text() if credits_el else "0")

        type_el = tr.select_one('span[id^="ContentPlaceHolder1_gv_course_Label4_"]')
        course_type = normalize_text(type_el.get_text() if type_el else "")

        class_el = tr.select_one('span[id^="ContentPlaceHolder1_gv_course_lbl_classname_"]')
        class_name = normalize_text(class_el.get_text() if class_el else "")

        teacher_el = tr.select_one('span[id^="ContentPlaceHolder1_gv_course_lbl_teaname_"]')
        teacher = normalize_text(teacher_el.get_text() if teacher_el else "")

        time_el = tr.select_one('span[id^="ContentPlaceHolder1_gv_course_lbl_time_"]')
        raw_time = normalize_text(time_el.get_text() if time_el else "")

        slots = parse_raw_time(raw_time)
        category = class_name if dept_code == GE_DEPT_CODE else ""
        grade = parse_grade(class_name, dept_code)

        name_lower = name.lower()
        is_winter = name.startswith("[寒]") or name.startswith("［寒］")
        is_advisor = "導師時間" in name
        is_ai_mirror = "(ai鏡像)" in name_lower or "（ai鏡像）" in name_lower
        search_blob = " ".join([cid, name, teacher, class_name, dept_name, category])

        parsed_rows.append(
            {
                "id": cid,
                "name": name,
                "detailUrl": detail_url,
                "credits": credits,
                "type": course_type,
                "deptCode": dept_code,
                "department": dept_name,
                "className": class_name,
                "category": category,
                "grade": grade,
                "teacher": teacher,
                "rawTime": raw_time,
                "slots": slots,
                "timeDisplay": format_slots(slots),
                "isWinter": is_winter,
                "isAdvisor": is_advisor,
                "isAiMirror": is_ai_mirror,
                "searchKey": normalize_search_key(search_blob),
            }
        )

    return parsed_rows, sorted(set(page_nums))


def fetch_semester_list(session: requests.Session) -> tuple[list[tuple[str, str]], dict[str, str]]:
    r0 = _request_with_retry(session, "GET", BASE_URL)
    soup0 = BeautifulSoup(r0.text, "html.parser")
    hidden0 = _extract_hidden_fields(soup0)

    semes_select = soup0.find("select", id="ContentPlaceHolder1_ddl_semes")
    if not semes_select:
        raise RuntimeError("無法解析學年期下拉選單（select#ContentPlaceHolder1_ddl_semes）。")

    semes_options: list[tuple[str, str]] = []
    for opt in semes_select.find_all("option"):
        val = (opt.get("value") or "").strip()
        lbl = normalize_text(opt.get_text())
        if val:
            semes_options.append((val, lbl or val))

    if not semes_options:
        raise RuntimeError("學校系統未回傳任何有效學年期選項。")

    return semes_options, hidden0


def scrape_one_semester(
    session: requests.Session,
    hidden0: Optional[dict[str, str]],
    semes_val: str,
    semes_label: str,
    delay: float = 0.3,
) -> dict[str, Any]:
    print(f"==> 開始抓取學期：{semes_label} ({semes_val})")
    if hidden0 is None:
        _polite_sleep(delay)
        r_init = _request_with_retry(session, "GET", BASE_URL)
        hidden0 = _extract_hidden_fields(BeautifulSoup(r_init.text, "html.parser"))

    _polite_sleep(delay)
    payload_semes = dict(hidden0)
    payload_semes.update(
        {
            "__EVENTTARGET": "ctl00$ContentPlaceHolder1$ddl_semes",
            "__EVENTARGUMENT": "",
            "ctl00$ContentPlaceHolder1$ddl_semes": semes_val,
        }
    )
    r1 = _request_with_retry(session, "POST", BASE_URL, data=payload_semes)
    alert1 = _extract_js_alert(r1.text)
    if alert1:
        raise RuntimeError(f"切換學年期時系統回傳訊息：{alert1}")

    soup1 = BeautifulSoup(r1.text, "html.parser")
    hidden_semes = _extract_hidden_fields(soup1)

    dept_select = soup1.find("select", id="ContentPlaceHolder1_ddl_dept")
    if not dept_select:
        raise RuntimeError("無法解析開課單位下拉選單（select#ContentPlaceHolder1_ddl_dept）。")

    dept_options: list[tuple[str, str]] = []
    for opt in dept_select.find_all("option"):
        val = (opt.get("value") or "").strip()
        lbl = normalize_text(opt.get_text())
        if val:
            dept_options.append((val, lbl or val))

    if not dept_options:
        raise RuntimeError(f"學期 {semes_val} 未取得任何開課單位。")

    courses_by_id: dict[str, dict[str, Any]] = {}
    total_depts = len(dept_options)

    for idx, (dept_code, dept_name) in enumerate(dept_options, start=1):
        print(f"  ({idx}/{total_depts}) [{dept_code}] {dept_name}", flush=True)
        _polite_sleep(delay)
        payload_query = dict(hidden_semes)
        payload_query.update(
            {
                "__EVENTTARGET": "",
                "__EVENTARGUMENT": "",
                "ctl00$ContentPlaceHolder1$ddl_semes": semes_val,
                "ctl00$ContentPlaceHolder1$ddl_dept": dept_code,
                "ctl00$ContentPlaceHolder1$ddl_class": "",
                "ctl00$ContentPlaceHolder1$ddl_rs": "",
                "ctl00$ContentPlaceHolder1$txt_subname": "",
                "ctl00$ContentPlaceHolder1$txt_teaname": "",
                "ctl00$ContentPlaceHolder1$btn_search": "開始查詢",
            }
        )
        r_dept = _request_with_retry(session, "POST", BASE_URL, data=payload_query)
        alert_dept = _extract_js_alert(r_dept.text)
        if alert_dept:
            print(f"    [略過] {alert_dept}")
            continue

        soup_page = BeautifulSoup(r_dept.text, "html.parser")
        rows_page, avail_pages = _parse_course_table(soup_page, dept_code, dept_name)

        seen_dept_ids: set[str] = set()
        for c in rows_page:
            seen_dept_ids.add(c["id"])
            courses_by_id[c["id"]] = c

        visited_pages = {1}
        current_page = 1
        max_pages = 100
        hidden_page = _extract_hidden_fields(soup_page)

        while len(visited_pages) < max_pages:
            candidates = [p for p in avail_pages if p not in visited_pages]
            if not candidates:
                break
            next_candidates = [p for p in candidates if p > current_page]
            next_page = min(next_candidates) if next_candidates else min(candidates)

            _polite_sleep(delay)
            payload_next = dict(hidden_page)
            payload_next.pop("ctl00$ContentPlaceHolder1$btn_search", None)
            payload_next.update(
                {
                    "__EVENTTARGET": "ctl00$ContentPlaceHolder1$gv_course",
                    "__EVENTARGUMENT": f"Page${next_page}",
                    "ctl00$ContentPlaceHolder1$ddl_semes": semes_val,
                    "ctl00$ContentPlaceHolder1$ddl_dept": dept_code,
                    "ctl00$ContentPlaceHolder1$ddl_class": "",
                    "ctl00$ContentPlaceHolder1$ddl_rs": "",
                    "ctl00$ContentPlaceHolder1$txt_subname": "",
                    "ctl00$ContentPlaceHolder1$txt_teaname": "",
                }
            )
            r_next = _request_with_retry(session, "POST", BASE_URL, data=payload_next)
            alert_next = _extract_js_alert(r_next.text)
            if alert_next:
                print(f"    [第 {next_page} 頁提示] {alert_next}")
                break

            soup_next = BeautifulSoup(r_next.text, "html.parser")
            next_rows, next_avail_pages = _parse_course_table(soup_next, dept_code, dept_name)

            new_ids_on_page = [c["id"] for c in next_rows if c["id"] not in seen_dept_ids]
            for c in next_rows:
                seen_dept_ids.add(c["id"])
                courses_by_id[c["id"]] = c

            visited_pages.add(next_page)
            current_page = next_page
            hidden_page = _extract_hidden_fields(soup_next)
            avail_pages = sorted(set(avail_pages) | set(next_avail_pages))

            if not next_rows or not new_ids_on_page:
                break

    courses = [courses_by_id[k] for k in sorted(courses_by_id.keys())]
    if len(courses) < 100:
        raise RuntimeError(f"學期 {semes_val} 僅抓取到 {len(courses)} 筆課程（異常偏低）。")

    types_facet = sorted({c["type"] for c in courses if c["type"]})
    categories_facet = sorted({c["category"] for c in courses if c["category"]})
    depts_facet = sorted(
        [(code, name) for code, name in {(c["deptCode"], c["department"]) for c in courses}],
        key=lambda x: x[0],
    )

    return {
        "semester": semes_val,
        "semesterLabel": semes_label,
        "fetchedAt": now_taipei_str(),
        "facets": {
            "types": types_facet,
            "categories": categories_facet,
            "departments": depts_facet,
        },
        "courses": courses,
    }


def catalog_content_equal(old_cat: dict[str, Any], new_cat: dict[str, Any]) -> bool:
    """比對兩份學期總表的實質內容是否完全相同（忽略 fetchedAt）。"""
    return (
        old_cat.get("semester") == new_cat.get("semester")
        and old_cat.get("semesterLabel") == new_cat.get("semesterLabel")
        and old_cat.get("facets") == new_cat.get("facets")
        and old_cat.get("courses") == new_cat.get("courses")
    )


def build_semester_meta(catalog: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": catalog["semester"],
        "label": catalog["semesterLabel"],
        "count": len(catalog.get("courses", [])),
        "fetchedAt": catalog.get("fetchedAt", ""),
    }


def write_json_atomic(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    os.replace(tmp_path, path)


def main() -> None:
    parser = argparse.ArgumentParser(description="抓取南臺科大開課總表並輸出靜態 JSON")
    parser.add_argument("--out-dir", default="docs/data", help="JSON 輸出資料夾（預設 docs/data）")
    parser.add_argument("--semes", default="", help="指定單一學期代碼（如 115-1），留空則抓最新 N 個學期")
    parser.add_argument("--count", type=int, default=8, help="未指定 --semes 時抓取前 N 個有效學期（預設 8）")
    parser.add_argument(
        "--refresh-latest",
        type=int,
        default=0,
        help="若大於 0，僅重抓最新 N 個學期；其餘較舊學期若本機 JSON 已存在則直接略過（搭配 --force 可強制重抓）",
    )
    parser.add_argument("--delay", type=float, default=0.3, help="請求間隔秒數（預設 0.3）")
    parser.add_argument("--force", action="store_true", help="即使資料無異動也強制覆寫 JSON 時間戳")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)

    with requests.Session() as session:
        session.verify = False
        session.headers.update(
            {
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/128.0.0.0 Safari/537.36"
                ),
                "Referer": BASE_URL,
                "Origin": ORIGIN_URL,
            }
        )

        semes_options, hidden0 = fetch_semester_list(session)
        semes_map = dict(semes_options)

        if args.semes.strip():
            target = args.semes.strip()
            targets = [(target, semes_map.get(target, target))]
        else:
            targets = semes_options[: max(1, args.count)]

        # 讀取既有 index.json 以保留其他已抓好的學期資料
        index_path = out_dir / "index.json"
        existing_metas: dict[str, dict[str, Any]] = {}
        if index_path.exists():
            try:
                old_index = json.loads(index_path.read_text(encoding="utf-8"))
                for item in old_index.get("semesters", []):
                    sid = item.get("id")
                    if sid and (out_dir / f"{sid}.json").exists():
                        existing_metas[sid] = item
            except Exception as exc:
                print(f"[警告] 讀取既有 index.json 失敗，將重建索引：{exc}")

        succeeded_count = 0
        changed_count = 0
        for idx, (semes_val, semes_label) in enumerate(targets):
            semes_path = out_dir / f"{semes_val}.json"

            # 可選：跳過已有完整檔案的較舊歷史學期，節省排程時間並減輕校方伺服器負擔
            if (
                not args.force
                and not args.semes.strip()
                and args.refresh_latest > 0
                and idx >= args.refresh_latest
                and semes_path.exists()
            ):
                try:
                    cached_cat = json.loads(semes_path.read_text(encoding="utf-8"))
                    if len(cached_cat.get("courses", [])) >= 100:
                        if semes_val not in existing_metas:
                            existing_metas[semes_val] = build_semester_meta(cached_cat)
                            changed_count += 1
                        print(f"==> {semes_label}：歷史學期已存在本機快取，略過重抓")
                        succeeded_count += 1
                        continue
                except Exception:
                    pass

            try:
                # 僅第一學期沿用初始 hidden0，後續學期重新 GET 取得最新 ViewState 避免過期
                catalog = scrape_one_semester(
                    session=session,
                    hidden0=hidden0 if idx == 0 else None,
                    semes_val=semes_val,
                    semes_label=semes_label,
                    delay=args.delay,
                )
                old_cat: Optional[dict[str, Any]] = None
                is_unchanged = False
                if not args.force and semes_path.exists():
                    try:
                        old_cat = json.loads(semes_path.read_text(encoding="utf-8"))
                        if catalog_content_equal(old_cat, catalog):
                            is_unchanged = True
                    except Exception:
                        old_cat = None

                if is_unchanged and old_cat is not None:
                    # 若既有 index.json 遺失或未登錄此學期，仍補齊索引中繼資料
                    if semes_val not in existing_metas:
                        existing_metas[semes_val] = build_semester_meta(old_cat)
                        changed_count += 1
                    print(f"==> {semes_label}：課程資料無異動，保留既有檔案")
                else:
                    write_json_atomic(semes_path, catalog)
                    existing_metas[semes_val] = build_semester_meta(catalog)
                    changed_count += 1
                    print(f"==> 已更新 {semes_label}：共 {len(catalog['courses'])} 門課程")
                succeeded_count += 1
            except Exception as exc:
                print(f"[警告] 抓取學期 {semes_val} 失敗，已略過：{exc}")

    if succeeded_count == 0 or not existing_metas:
        raise SystemExit("錯誤：本次未成功抓取任何學期的開課總表！")

    # 依學校下拉選單順序排序學期清單（選單外的舊學期依學年度/學期由新到舊排序）
    order_map = {val: i for i, (val, _) in enumerate(semes_options)}
    sorted_semesters = sorted(
        existing_metas.values(),
        key=lambda item: semester_sort_key(item["id"], order_map),
    )

    if changed_count > 0 or not index_path.exists() or args.force:
        index_data = {
            "updatedAt": now_taipei_str(),
            "defaultSemester": sorted_semesters[0]["id"],
            "semesters": sorted_semesters,
        }
        write_json_atomic(index_path, index_data)
        print(f"==> 已寫入索引檔：{index_path}（共 {len(sorted_semesters)} 個學期）")
    else:
        print("==> 所有學期資料皆無異動，略過寫入 index.json")


if __name__ == "__main__":
    main()
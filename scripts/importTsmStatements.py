"""Build the checked-in TSM quarterly snapshot from official TSMC PDFs.

Download each quarter's Financial Statements PDF into a folder named
YYYY-qN.pdf, then run this script with the PDF folder and output JSON paths.
Requires PyMuPDF locally; it is not used by the Vercel runtime.
"""

import json
import re
import sys
import calendar
from datetime import date
from pathlib import Path

import fitz


def amount(text):
    text = text.replace(",", "").strip()
    if text in {"-", "–", "—"}:
        return 0
    negative = text.startswith("(") and text.endswith(")")
    text = text.strip("()")
    if not re.fullmatch(r"\d+(?:\.\d+)?", text):
        return None
    value = float(text)
    return -value if negative else value


def page_lines(page, label_limit):
    groups = []
    for word in sorted(page.get_text("words"), key=lambda item: (item[1], item[0])):
        x0, y0, x1, _, text = word[:5]
        # TSMC PDFs shift label and amount baselines by fractions of a point.
        if not groups or y0 - groups[-1]["y"] > 1.5:
            groups.append({"y": y0, "label": [], "words": []})
        row = groups[-1]
        row["y"] = (row["y"] + y0) / 2
        row["words"].append((x0, x1, text))
        if x0 < label_limit:
            row["label"].append((x0, text))
    return [
        {
            "y": row["y"],
            "label": " ".join(text for _, text in sorted(row["label"])).lower(),
            "words": row["words"],
        }
        for row in groups
    ]


def line_value(lines, matcher, x_min, x_max):
    for row in lines:
        if matcher(row["label"]):
            candidates = sorted(
                ((x, text) for x, _, text in row["words"] if x_min <= x <= x_max and amount(text) is not None),
                key=lambda item: item[0],
            )
            if candidates:
                return amount(candidates[0][1])
    return None


def first_ntd_column(lines):
    headers = [
        row for row in lines
        if sum(1 for _, _, text in row["words"] if text.upper() == "NTD") >= 3
    ]
    if not headers:
        raise ValueError("Could not find NTD table column")
    return min(x for x, _, text in headers[0]["words"] if text.upper() == "NTD")


def quarter_column(lines, quarter, year):
    quarter_number = int(quarter[1:])
    fiscal_label = f"{quarter_number}Q"
    target = f"{fiscal_label} {year}"
    header_y = None
    quarter_center = None
    for row in lines:
        words = row["words"]
        for i, (x0, _, text) in enumerate(words):
            if text.upper() == fiscal_label and any(other == str(year) for _, _, other in words):
                year_word = min((w for w in words if w[2] == str(year)), key=lambda w: abs(w[0] - x0), default=None)
                if year_word:
                    header_y = row["y"]
                    quarter_center = (x0 + year_word[0]) / 2
                    break
        if quarter_center is not None:
            break
    if quarter_center is not None:
        unit_headers = [
            (x0, text.upper())
            for row in lines
            if header_y < row["y"] <= header_y + 18
            for x0, _, text in row["words"]
            if text.upper() == "NTD"
        ]
        next_ntd = [x for x, _ in unit_headers if x >= quarter_center - 30]
        if next_ntd:
            return min(next_ntd)
        return quarter_center
    # TSMC can print the quarter and year as one token in later layouts.
    for row in lines:
        for x0, _, text in row["words"]:
            if re.sub(r"\s+", "", text).upper() == re.sub(r"\s+", "", target).upper():
                return x0
    raise ValueError(f"Could not find {target} cash-flow column")


def quarter_value(lines, matcher, column_x):
    for row in lines:
        if matcher(row["label"]):
            candidates = sorted(
                ((abs((x0 + x1) / 2 - column_x), text) for x0, x1, text in row["words"] if amount(text) is not None),
                key=lambda item: item[0],
            )
            if candidates and candidates[0][0] < 38:
                return amount(candidates[0][1])
    return None


def financing_match(label):
    return label.startswith("net cash") and "financing activities" in label


def parent_net_income(lines, x_min, x_max):
    # TSMC reports consolidated net income and parent-attributable net income
    # separately. The latter reconciles to ordinary-share EPS and valuation.
    return line_value(
        lines,
        lambda label: label.startswith("shareholders of the parent"),
        x_min,
        x_max,
    )


def net_change_match(label):
    return "cash and cash equivalents" in label and ("net increase" in label or "net decrease" in label)


def value(pdf, page_index, matcher, bounds, label_limit=210):
    return line_value(page_lines(pdf[page_index], label_limit), matcher, *bounds)


def parse_quarter(pdf_path, year, quarter):
    pdf = fitz.open(pdf_path)
    q_number = int(quarter[1:])
    end_month = q_number * 3
    end = date(year, end_month, calendar.monthrange(year, end_month)[1])

    balance = page_lines(pdf[0], 430)
    income = page_lines(pdf[1], 430)
    cashflow_page = 2 if q_number == 1 else 3
    cashflow = page_lines(pdf[cashflow_page], 500)
    q_column = first_ntd_column(cashflow) if q_number == 1 else quarter_column(cashflow, quarter, year)
    balance_ntd = first_ntd_column(balance)
    income_ntd = first_ntd_column(income)

    def inc(starts, excludes=()):
        return line_value(income, lambda label: label.startswith(starts) and not any(x in label for x in excludes), income_ntd - 25, income_ntd + 70)

    def bal(starts):
        return line_value(balance, lambda label: label.startswith(starts), balance_ntd - 25, balance_ntd + 70)

    def cf(starts):
        return quarter_value(cashflow, lambda label: label.startswith(starts), q_column)

    capex_y = next((r["y"] for r in cashflow if r["label"].startswith("acquisitions of")), None)
    disposal_y = next((r["y"] for r in cashflow if r["label"].startswith("proceeds from disposal")), None)
    capex_rows = [r for r in cashflow if r["label"].startswith("property, plant and equipment") and capex_y and capex_y < r["y"] and (not disposal_y or r["y"] < disposal_y)]
    capex = quarter_value(capex_rows, lambda label: label.startswith("property, plant and equipment"), q_column) if capex_rows else None

    cash = bal("cash and cash equivalents")
    short_investments = bal("investments in marketable financial instruments")
    current_debt = bal("short-term loans")
    current_bonds = bal("current portion of bonds payable")
    long_bonds = bal("bonds payable")
    debt_values = [value for value in (current_debt, current_bonds, long_bonds) if value is not None]
    ocf = cf("net cash generated by operating activities")
    operating_income = inc("income from operations")
    depreciation = cf("depreciation & amortization")
    rows = {
        "income": {
            "revenue": inc("net revenue"),
            "grossProfit": inc("gross profit"),
            "rnd": abs(inc("research and development expenses")) if inc("research and development expenses") is not None else None,
            "operatingIncome": operating_income,
            "pretaxIncome": inc("income before income tax"),
            "tax": abs(inc("income tax expenses")) if inc("income tax expenses") is not None else None,
            "netIncome": parent_net_income(income, income_ntd - 25, income_ntd + 70),
            "eps": inc("earnings per share - diluted"),
            "shares": inc("weighted average outstanding shares"),
            "ebitda": operating_income + depreciation if operating_income is not None and depreciation is not None else None,
        },
        "balance": {
            "cash": (cash or 0) + (short_investments or 0) if cash is not None or short_investments is not None else None,
            "receivables": bal("accounts receivable"),
            "inventory": bal("inventories"),
            "currentAssets": bal("total current assets"),
            "totalAssets": bal("total assets"),
            "currentLiabilities": bal("total current liabilities"),
            "totalDebt": sum(debt_values) if debt_values else None,
            "totalLiabilities": bal("total liabilities"),
            "equity": bal("equity attributable to shareholders of the parent"),
            "minorityInterest": bal("noncontrolling interests"),
            "retainedEarnings": bal("unappropriated earnings"),
        },
        "cashflow": {
            "operatingCF": ocf,
            "capex": capex,
            "freeCF": ocf + capex if ocf is not None and capex is not None else None,
            "investingCF": cf("net cash used in investing activities"),
            "financingCF": quarter_value(cashflow, financing_match, q_column),
            "dividendsPaid": cf("cash dividends paid for common stock"),
            "netChange": quarter_value(cashflow, net_change_match, q_column),
        },
    }
    if rows["income"]["revenue"] is None or rows["income"]["netIncome"] is None or rows["cashflow"]["operatingCF"] is None:
        raise ValueError(f"Core figure missing in {pdf_path}: {rows}")
    # TSMC reports statement values in NTD millions. Store NTD units, matching
    # SEC Company Facts monetary values and existing UI scaling.
    for section in rows.values():
        for key, value in list(section.items()):
            if value is not None and key not in {"eps", "shares"}:
                section[key] = int(round(value * 1_000_000))
            elif key == "shares" and value is not None:
                section[key] = int(round(value * 1_000_000))

    return {"end": end.isoformat(), "label": f"{quarter.upper()} {year}", "sourceUrl": f"https://investor.tsmc.com/english/quarterly-results/{year}/{quarter.lower()}", **rows}


def parse_annual(pdf_path, year):
    pdf = fitz.open(pdf_path)
    balance = page_lines(pdf[0], 430)
    income = page_lines(pdf[2], 430)
    cashflow = page_lines(pdf[3], 500)
    income_ntd = first_ntd_column(income)
    cashflow_ntd = first_ntd_column(cashflow)

    def inc(starts, excludes=()):
        return line_value(income, lambda label: label.startswith(starts) and not any(x in label for x in excludes), income_ntd - 25, income_ntd + 70)

    def bal(starts):
        return line_value(balance, lambda label: label.startswith(starts), first_ntd_column(balance) - 25, first_ntd_column(balance) + 70)

    def cf(starts):
        return quarter_value(cashflow, lambda label: label.startswith(starts), cashflow_ntd)

    capex_y = next((row["y"] for row in cashflow if row["label"].startswith("acquisitions of")), None)
    disposal_y = next((row["y"] for row in cashflow if row["label"].startswith("proceeds from disposal")), None)
    capex_rows = [row for row in cashflow if row["label"].startswith("property, plant and equipment") and capex_y and capex_y < row["y"] and (not disposal_y or row["y"] < disposal_y)]
    capex = quarter_value(capex_rows, lambda label: label.startswith("property, plant and equipment"), cashflow_ntd) if capex_rows else None

    cash = bal("cash and cash equivalents")
    short_investments = bal("investments in marketable financial instruments")
    debt = [bal("short-term loans"), bal("current portion of bonds payable"), bal("bonds payable")]
    debt = [value for value in debt if value is not None]
    operating_income = inc("income from operations")
    ocf = cf("net cash generated by operating activities")
    depreciation = cf("depreciation & amortization")
    rows = {
        "income": {
            "revenue": inc("net revenue"),
            "grossProfit": inc("gross profit"),
            "rnd": abs(inc("research and development expenses")) if inc("research and development expenses") is not None else None,
            "operatingIncome": operating_income,
            "pretaxIncome": inc("income before income tax"),
            "tax": abs(inc("income tax expenses")) if inc("income tax expenses") is not None else None,
            "netIncome": parent_net_income(income, income_ntd - 25, income_ntd + 70),
            "eps": inc("earnings per share - diluted"),
            "shares": inc("weighted average outstanding shares"),
            "ebitda": operating_income + depreciation if operating_income is not None and depreciation is not None else None,
        },
        "balance": {
            "cash": (cash or 0) + (short_investments or 0) if cash is not None or short_investments is not None else None,
            "receivables": bal("accounts receivable"),
            "inventory": bal("inventories"),
            "currentAssets": bal("total current assets"),
            "totalAssets": bal("total assets"),
            "currentLiabilities": bal("total current liabilities"),
            "totalDebt": sum(debt) if debt else None,
            "totalLiabilities": bal("total liabilities"),
            "equity": bal("equity attributable to shareholders of the parent"),
            "minorityInterest": bal("noncontrolling interests"),
            "retainedEarnings": bal("unappropriated earnings"),
        },
        "cashflow": {
            "operatingCF": ocf,
            "capex": capex,
            "freeCF": ocf + capex if ocf is not None and capex is not None else None,
            "investingCF": cf("net cash used in investing activities"),
            "financingCF": quarter_value(cashflow, financing_match, cashflow_ntd),
            "dividendsPaid": cf("cash dividends paid for common stock"),
            "netChange": quarter_value(cashflow, net_change_match, cashflow_ntd),
        },
    }
    if rows["income"]["revenue"] is None or rows["income"]["netIncome"] is None or rows["cashflow"]["operatingCF"] is None:
        raise ValueError(f"Core annual figure missing in {pdf_path}: {rows}")
    for section in rows.values():
        for key, value in list(section.items()):
            if value is not None and key not in {"eps", "shares"}:
                section[key] = int(round(value * 1_000_000))
            elif key == "shares" and value is not None:
                section[key] = int(round(value * 1_000_000))
    return {"end": f"{year}-12-31", "label": f"FY {year}", "sourceUrl": f"https://investor.tsmc.com/english/quarterly-results/{year}/q4", **rows}


def main():
    if len(sys.argv) != 4:
        raise SystemExit("Usage: python scripts/importTsmStatements.py <official-pdf-folder> <quarterly-json> <annual-json>")
    folder, quarterly_output, annual_output = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    periods = []
    annual_periods = []
    years = sorted({
        int(match.group(1))
        for path in folder.glob("????-q[1-4].pdf")
        if (match := re.fullmatch(r"(\d{4})-q[1-4]\.pdf", path.name))
        if int(match.group(1)) >= 2015
    })
    for year in years:
        for quarter in ("q1", "q2", "q3", "q4"):
            pdf = folder / f"{year}-{quarter}.pdf"
            if pdf.exists():
                periods.append(parse_quarter(pdf, year, quarter))
        annual_pdf = folder / f"{year}-q4.pdf"
        if annual_pdf.exists():
            annual_periods.append(parse_annual(annual_pdf, year))
    periods.sort(key=lambda row: row["end"], reverse=True)
    annual_periods.sort(key=lambda row: row["end"], reverse=True)
    labels = {
        "revenue": "รายได้รวม", "grossProfit": "กำไรขั้นต้น", "rnd": "ค่าวิจัยและพัฒนา",
        "operatingIncome": "กำไรจากการดำเนินงาน", "pretaxIncome": "กำไรก่อนภาษี",
        "tax": "ภาษีเงินได้", "netIncome": "กำไรสุทธิส่วนของบริษัทใหญ่", "eps": "กำไรต่อหุ้น (EPS)",
        "shares": "จำนวนหุ้นเฉลี่ย", "ebitda": "EBITDA (คำนวณจากกำไรดำเนินงาน + ค่าเสื่อมฯ)",
        "cash": "เงินสดและเงินลงทุนระยะสั้น", "receivables": "ลูกหนี้การค้า", "inventory": "สินค้าคงเหลือ",
        "currentAssets": "สินทรัพย์หมุนเวียน", "totalAssets": "สินทรัพย์รวม", "currentLiabilities": "หนี้สินหมุนเวียน",
        "totalDebt": "หนี้ที่มีดอกเบี้ยรวม", "totalLiabilities": "หนี้สินรวม", "equity": "ส่วนของผู้ถือหุ้น (บริษัทใหญ่)",
        "minorityInterest": "ส่วนได้เสียที่ไม่มีอำนาจควบคุม", "retainedEarnings": "กำไรสะสม",
        "operatingCF": "เงินสดจากการดำเนินงาน", "capex": "ลงทุนในสินทรัพย์ (CapEx)", "freeCF": "กระแสเงินสดอิสระ (FCF)",
        "investingCF": "เงินสดจากการลงทุน", "financingCF": "เงินสดจากการจัดหาเงิน", "dividendsPaid": "เงินปันผลจ่าย",
        "netChange": "เงินสดเปลี่ยนแปลงสุทธิ",
    }
    def document(rows, period_type, output, source_url):
        keys = {section: sorted({key for item in rows for key in item[section]}) for section in ("income", "balance", "cashflow")}
        result = {
            "symbol": "TSM", "currency": "TWD", "period": period_type,
            "source": "TSMC Investor Relations (Consolidated Financial Statements)",
            "sourceUrl": source_url, "asOf": date.today().isoformat(),
            "periods": [{k: item[k] for k in ("end", "label", "sourceUrl")} for item in rows],
        }
        for section in keys:
            result[section] = [{"key": key, "label": labels[key], "values": [item[section].get(key) for item in rows]} for key in keys[section]]
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Wrote {len(rows)} official TSM {period_type} periods to {output}")

    document(periods, "quarterly", quarterly_output, "https://investor.tsmc.com/english/financial-reports")
    document(annual_periods, "annual", annual_output, "https://investor.tsmc.com/english/financial-reports")


if __name__ == "__main__":
    main()

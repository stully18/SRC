"""Read dated Excel DPR files and reconcile Sales rows against the sheet total."""
import argparse
import json
import re
from datetime import date
from decimal import Decimal
from pathlib import Path
from zipfile import BadZipFile

from openpyxl import load_workbook

HEADERS = ("member id number", "first name", "last name", "type of membership",
           "amount", "method of payment", "uam rep")
MONTHS = "january february march april may june july august september october november december".split()


def filename_date(path):
    match = re.fullmatch(r"(\d{1,2})\s+([a-z]+)\s+(\d{4}|\d{2})", path.stem.lower())
    if not match or match[2] not in MONTHS:
        raise ValueError("Expected a filename such as 8 October 2026.xlsx")
    year = int(match[3]) + (2000 if len(match[3]) == 2 else 0)
    return date(year, MONTHS.index(match[2]) + 1, int(match[1])).isoformat()


def clean(value):
    return "" if value is None else " ".join(str(value).split())


def amount_cents(value):
    token = clean(value).replace("$", "").replace(",", "").replace(" ", "")
    if token in {"-", "–", "—"}:
        return 0
    if not re.fullmatch(r"-?\d+(?:\.\d{1,2}0*)?", token):
        raise ValueError("Missing or invalid amount")
    cents = int(Decimal(token) * 100)
    if not -2147483648 <= cents <= 2147483647:
        raise ValueError("Amount exceeds database range")
    return cents


def read_report(path, report_date):
    book = load_workbook(path, read_only=True, data_only=True)
    entries = []
    issues = []
    try:
        sales = [tab for tab in book if re.fullmatch(r"Sales(?:\s*\(\d+\))?", tab.title, re.I)]
        if not sales:
            raise ValueError("Sales tab missing")
        for tab in sales:
            rows = enumerate(tab.iter_rows(min_col=2, max_col=8), 1)
            for _, cells in rows:
                if tuple(clean(cell.value).lower() for cell in cells) == HEADERS:
                    break
            else:
                issues.append(f"{tab.title}: Sales headers were not found")
                continue
            next(rows, None)  # Instructions directly below the headers.
            subtotal = 0
            for line, cells in rows:
                member, first, last, kind, amount, method, rep = (clean(cell.value) for cell in cells)
                if kind.lower() == "total":
                    try:
                        if amount_cents(amount) != subtotal:
                            issues.append(f"{tab.title}!{line}: Total does not match parsed rows")
                    except ValueError:
                        issues.append(f"{tab.title}!{line}: Total is unavailable or invalid")
                    break
                if not any((member, first, last, kind, method, rep)):
                    if amount:
                        try:
                            if amount_cents(amount):
                                issues.append(f"{tab.title}!{line}: Amount without member details")
                        except ValueError:
                            issues.append(f"{tab.title}!{line}: Invalid standalone amount")
                    continue
                try:
                    raw_id = cells[0].value
                    if isinstance(raw_id, int) and re.fullmatch(r"0+", cells[0].number_format or ""):
                        member = str(raw_id).zfill(len(cells[0].number_format))
                    elif not isinstance(raw_id, str):
                        raise ValueError("Member ID is numeric without a zero-padding format")
                    if not all((member, first, last, kind, method)) or not re.fullmatch(r"[A-Za-z]{1,8}", rep):
                        raise ValueError("Missing required field or invalid rep initials")
                    cents = 0 if not amount and method.upper() == "N/A" else amount_cents(amount)
                    entries.append(dict(report_date=report_date, member_number=member, first_name=first,
                                        last_name=last, membership_type=kind, amount_cents=cents,
                                        payment_method=method, rep_initials=rep.upper(),
                                        source_document=path.name, source_row=f"{tab.title}!{line}"))
                    subtotal += cents
                except ValueError as error:
                    issues.append(f"{tab.title}!{line}: {error}")
            else:
                issues.append(f"{tab.title}: Total row missing")
    finally:
        book.close()
    return entries, issues


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="+", type=Path, help="Excel workbooks or folders to scan recursively")
    args = parser.parse_args()
    reports, issues, seen = [], [], set()
    workbooks = set()
    for path in args.paths:
        if path.is_dir():
            found = {file.resolve() for file in path.rglob("*")
                     if file.is_file() and file.suffix.lower() == ".xlsx"
                     and not file.name.startswith("~$")}
            if not found:
                issues.append(f"{path}: No Excel workbooks found")
            workbooks.update(found)
        elif path.is_file() and path.suffix.lower() == ".xlsx" and not path.name.startswith("~$"):
            workbooks.add(path.resolve())
        else:
            issues.append(f"{path}: Expected an existing folder or .xlsx workbook")
    for path in sorted(workbooks):
        try:
            report_date = filename_date(path)
            if report_date in seen:
                raise ValueError("More than one workbook for this report date")
            seen.add(report_date)
            entries, problems = read_report(path, report_date)
            reports.append(dict(file=path.name, date=report_date, rows=len(entries),
                                amount_cents=sum(entry["amount_cents"] for entry in entries)))
            issues.extend(f"{path.name}: {problem}" for problem in problems)
        except (ValueError, OSError, BadZipFile) as error:
            issues.append(f"{path.name}: {error}")
    print(json.dumps(dict(reports=reports, issues=issues), indent=2))
    return int(bool(issues))


if __name__ == "__main__":
    raise SystemExit(main())

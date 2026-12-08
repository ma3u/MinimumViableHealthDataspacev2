# ADR-109: A lab table is read by its columns, and the page decides between two readers

Date: 2026-12-08

**Status:** Proposed (2026-12-08). In use since Klarbefund build 22; the maintainer accepts or supersedes it.
**Relates to:** [ADR-033](ADR-033-lab-report-extraction-pipeline.md) (the extraction pipeline; its constraints stand: the printed range is kept, every value cites its place on the page, the unit selects the code)

## Context

Klarbefund reads a lab report on the phone: two Vision passes, [`DocumentReconciler`](../../clients/ios/Sources/Shared/DocumentReconciler.swift), then [`LabLineParser`](../../clients/ios/Sources/Shared/LabLineParser.swift). The parser reads a line of text with a grammar that expects `name value unit range`, left to right. [`TableRoles`](../../clients/ios/Sources/Shared/TableRoles.swift) infers column roles, but only for a table the document recogniser returned, and only when that table has a unit column.

Every sheet that printed its columns differently needed its own rule: `parseUnitFirst`, `joiningWrappedUnits`, `reassemblingShiftedRows`, `unitFromLabel`, the loop that skips the first number. Each was written after a tester's sheet failed. In December 2026 a practice system's list with three columns, name, normal range, result, with the unit in square brackets after the name, read as nothing at all: 0 of 10 values, and two lines of a footnote offered as values. The recogniser found no table, so the grammar read the range as the result or refused the line.

The assumption that broke is the same each time: what a number is was decided from its position in a line of text, after the geometry that says which column it stands in had been thrown away.

## Decision

1. **Columns come from geometry.** [`SheetLayout`](../../clients/ios/Sources/Shared/SheetLayout.swift) takes the recognised pieces of text with their boxes and finds the columns from the gutters no piece covers, within the table's own lines (a letterhead or footer does not count). A page turned by a few degrees is straightened first, from the slope the rows themselves show.
2. **Roles come from the page, decided once per table.** A column is the result, the unit or the range because its heading says so (`Ergebnis`, `Einheit`, `Normwert`, a date), or because of what stands in it: bare numbers, units, intervals and bounds. The name column is the one in which the analyte dictionary knows the names. The order of the columns plays no part.
3. **The unit is looked for in every place a sheet prints it:** its own column, after the value, in square brackets after the name, behind the range. The dictionary arbitrates, as in ADR-033.
4. **What cannot be decided is refused.** Two columns of bare numbers and no heading are not guessed at; the table is then left to the established reader. A known name with no value becomes an unread line the person sees, never a value.
5. **Two readers, one arbiter.** [`PageExtraction`](../../clients/ios/Sources/Shared/PageExtraction.swift) runs the established reader and `SheetLayout` on every page. Where a printed heading names the result column and the two readings give most of the analytes they share a different result, they read different columns and the heading's reading stands, however many rows the other codes: the grammar reads a cumulative report's oldest visit, every row of it. Otherwise it keeps the reading that codes more values; on equal counts the one that offers fewer rows it could not code; then the reading by columns where a printed heading names the result column, and otherwise the established one unless the other leaves fewer lines unread. A line reported as unread does not count against the reading that reports it. The import, the replay, the replay tool, the benchmark and the scanning tests all call this one function.
6. **The property is tested, not the sheet.** `SheetLayoutTests` prints one panel in every column order, with the unit in each of its four places, with and without headings (84 layouts), turned up to three degrees, with extra columns, and asserts the same eight values each time. A synthetic practice sheet with 22 results is kept as a PDF and as a scan (`Tools/SampleSheet`, `SamplePracticeSheetTests`).
7. **A PDF's text is cut at the column gaps.** PDFKit returns a table row as one line of text. [`PDFTextRows.fragments`](../../clients/ios/Sources/Shared/PDFTextRows.swift) takes each word's box and joins words that stand a word space apart, so a PDF with a text layer is read by the same columns as a photograph. Before, the grammar took `< 200` in `Cholesterin [mg/dl] < 200 mg/dl 228` for the result, and a PDF's values are filed as `final`.

## Consequences

- A new layout no longer needs a new rule, as long as it is a table: columns, one name per row, a result per name.
- The established reader is unchanged and still reads what is not a table: free text, sheets with one value per paragraph, the device reports (ABPM, ECG, CGM).
- Every page is read twice. Both readers work on text already recognised; the cost is milliseconds next to the recognition, since the dictionary is indexed by label (a page took a second before that, 2026-12-08).
- Measured on this Mac (macOS 27.2) with the accuracy benchmark's nine scan conditions: 49 of 72 rows exact where `main` had 24, and no coded wrong value where `main` had one (page turned by two degrees).
- What the recogniser does not return cannot be read: a name it loses leaves a result with a range and no name, which is now reported as an unread line.
- A cumulative report with several dated result columns is read for its newest date only. The older columns are carried, not filed. A test not repeated at the newest visit has no value in this report; its row is reported as unread, with its older result left where it is.
- Five further layouts are kept as files, each as a PDF with its text, as a scan and with a truth file ([`Tests/SharedTests/Fixtures/sample-reports`](../../clients/ios/Tests/SharedTests/Fixtures/sample-reports), drawn by [`Tools/SampleSheet/Sheets.swift`](../../clients/ios/Tools/SampleSheet/Sheets.swift)): the classic laboratory layout, the unit first, a cumulative report, two pages with the unit last, and an English report. Measured on this Mac on 2026-12-08: the five PDFs read 131 of 131 rows exact (`main`: 73, and 19 coded wrong, 16 of them the cumulative report's oldest column); the five scans read 83 of 131 exact and none wrong (`main`: 31, and 9 wrong).
- Still on the device: nothing in this decision sends a report anywhere.

## Alternatives considered

- **Another rule in the grammar for this sheet.** It is what was done for every sheet before; the next sheet would need the next rule.
- **A language model reads the page.** It would generalise, and it would send a health record to a server or need a model on the phone, and it can invent a value. ADR-033 keeps the extraction deterministic and verifiable against the page.
- **Trust the document recogniser's tables alone.** It found no table on the sheet that started this, and it drops a lone `%`.
- **Replace the established reader.** It reads every fixture collected since September 2026 correctly; the arbiter lets the new reader prove itself page by page.

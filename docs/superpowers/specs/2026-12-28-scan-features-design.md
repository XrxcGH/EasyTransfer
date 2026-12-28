# Scan features design

**Why:** before a copy of 10 to 500 GB, people want to see what takes the space and leave out what they don't need. The ideas come from disk-space tools such as WizTree. The code, names, and look are our own.

**Approved by the owner:** size view, running total, largest files, file types, search with filters, possible duplicates, block map, and CSV export of the scan.

## Approaches

1. **One scan kept in memory by the main process, with small requests from the window (chosen).** Fast to sort and filter, and the window never holds the whole list. A scan is lost when the app closes.
2. Save scans in the database. They would survive a restart but show old sizes as if they were current.
3. Send the whole scan to the window. Least code, but slow with hundreds of thousands of files.

## What people see

**Choose** keeps its title, account, and destination card. The left side gets a **Scan sizes** button and tabs.

- The button scans the ticked items, or the whole account if nothing is ticked, and says which. It shows a count while it runs, and can be canceled. **Scan again** replaces the result.
- **Folders:** the tree as now. After a scan, each folder also shows its size, its share of the folder above as a bar and a percentage, and its number of files. **Sort by** offers Name, Size, and Newest.
- **Files:** a list with checkboxes, largest first. Filters: name (with `*` and `?`), smallest and largest size, changed after and before, and type.
- **Types:** each type with its size, share, and number of files. **Show files** opens the Files tab with that type. **Leave out** skips the type in this copy.
- **Duplicates:** groups of files with the same contents, by the service's own checksum and size. Files without a checksum are grouped by name and size and marked **Might match**. Each file has a checkbox. Nothing is unticked automatically.
- **Map:** blocks sized by content. Choosing a folder opens it, and a path above the map leads back. Every block has a text label or tooltip, and works with the keyboard.
- **Export scan** saves a CSV file.
- The tabs other than Folders say to scan first when there is no scan.

**Destination card:** **Chosen** shows the total size of the ticked items next to the free space, once sizes are known. Google files have no size until they are converted, so the total says "at least" when any are included. **Leave out** takes name patterns such as `*.tmp`, separated by commas, plus the types left out.

## Rules

- A scan only lists folders. It never changes or downloads anything.
- An item reached by two paths, such as a Google shortcut, is counted once in each place it would be copied to.
- Folders that can't be opened are counted and shown, and their sizes are not guessed.
- Left-out files are part of the plan as skipped, with the reason "Left out by your filter". The review, the report, and the CSV count them separately from "Already copied".
- **Copy again** uses the same left-out patterns as the first copy.
- Patterns match file names, not folders, and ignore upper and lower case.
- The copy still lists the source again when it is planned. A scan is never the source of truth for a copy.
- Changing the account or closing the app discards the scan. A scan and a plan do not run at the same time.
- CSV cells that Excel could run as formulas are made plain text, as in the report.

## Size

With 200,000 files, each tab opens in under one second, and lists load 200 rows at a time.

## Not included

Deleting or renaming at the source, saving scans, comparing scans, and reading a disk's file index.

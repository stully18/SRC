# SRC Shift Board

A local schedule dashboard. It shows who's scheduled now, who starts next for each position, and the first and last scheduled shifts tomorrow. The board uses Eastern time and shows published shifts.

## Run with sample data

Install Node.js 22 or newer. In PowerShell, open the extracted project folder and run:

```powershell
npm.cmd ci
npm.cmd start
```

Open http://127.0.0.1:3000. Configure the dashboard settings below in .env first, even for sample schedules. Press Ctrl+C to stop the server. On macOS or Linux, use `npm` in place of `npm.cmd`.

## Test the real API from your computer

1. In WhenToWork, the main manager can open **Settings → Pro → Configure** and enable API access. Under General Endpoints, copy the **AssignedShiftList** URL with **Include key in URL** unchecked.
2. In this project directory, run:

   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```

3. Paste the endpoint after `W2W_ASSIGNED_SHIFT_URL=` and the API key after `W2W_API_KEY=`. Keep this file on your computer. The app supplies the dates and sends the key in the `key` header. If WhenToWork restricts API access by IP, run the test from an approved network.
4. Run:

   ```powershell
   npm.cmd run check:api
   ```

   The check prints counts and keeps staff details and the key out of terminal output. A successful response with zero shifts still confirms the request went through.
5. Restart with `npm.cmd start`.

The server binds to loopback for local use. WhenToWork is read-only, and scheduled staffing reflects assignments rather than attendance. The app makes one request per page load and looks back one day to include typical overnight shifts.

## Deploy to Vercel

The **Employees** page shows one phone number per employee and offers a print layout. It groups employees by published shift positions in a 30-day window ending tomorrow, includes MOD+ under MOD, and lists employees without a matching shift under Other employees. The roster defaults to active employees and uses the existing API key for Employee List and Assigned Shift List.

Import this GitHub repository as a Vercel project. The repository includes the routing configuration and uses Node.js 22 or newer.

In the Vercel project settings, add these environment variables before deploying:

- `DASHBOARD_PASSWORD` is the shared dashboard password. Sign in with username `src`.
- `DATABASE_URL` is the sensitive pooled Neon connection string for `neondb`. If you use a dedicated role, grant schema and sequence usage and SELECT, INSERT, and DELETE on the Production Log table.
- `W2W_ASSIGNED_SHIFT_URL`: the HTTPS AssignedShiftList endpoint, with the key excluded from the URL.
- `W2W_API_KEY`: the WhenToWork read-only API key.

A missing dashboard password block all dashboard routes. Missing database configuration blocks the Production Log. Without the two WhenToWork variables, an authenticated user can view sample data. If the API key is restricted by IP address, confirm that the deployment can reach WhenToWork before relying on live schedules.

## Production Log rollout

Migration 001 is applied on jolly-tooth-40477721, branch br-muddy-lake-avm39adn. For isolated testing, use a separate database with the same migration and fake receipts only. Run npm test for local password and SQL tests.

Apply migration 006 to the target database before deploying the guest entry form. It allows paid unaffiliated guests to have a blank member number in linked receipts.

For a Vercel preview, configure the shared password and isolated database for Preview. Sign in as src, save a fake receipt, check daily totals and member search, and select Delete. Cancel the first confirmation and verify the receipt remains. Accept the second confirmation and verify it disappears. Confirm signed-out visits and direct API requests cannot read or change the log.

Receipt times default to Eastern time when the page opens. Saved time comes from Postgres. Member lookup spans all dates. Import CSV identifier columns as text in spreadsheets to retain leading zeros.

## Backfill DPR reports

Sign into SRC and open **DPR**. Choose the year or month folder and click **Preview**. Review the count, total, and issues for each workbook. **Import reports** writes the eligible reports one workbook at a time. Keep the page open until it finishes. If interrupted, preview the same folder again. Dates already imported will be skipped.

The filename provides the report date. The Excel Sales tab or text-based PDF Sales table provides DPR rows, including zero-dollar entries. Recognized positive card payments also create linked receipt rows. Only the last four card digits are accepted in payment cells. Missing receipt times, batch, sequence, invoice, and card digits are left blank. The Production Log includes historical card entries under their report date. Scanned PDFs need OCR before import. When both formats pass validation for one date, Preview compares the extracted rows and imports only the Excel copy. Differences are warnings. If the Excel copy fails validation, resolve that report before importing it.

Preview compares Sales tabs and PDF pages across dates in the selected folder. It flags identical sections with nonzero sales and sections that share at least two identical nonzero rows even when zero-dollar or incomplete rows differ. A date with repeated Excel rows is normally held for review. If every populated Excel tab repeats and the matching PDF contains that repeated section plus separate pages with distinct rows, Preview can offer just those separate PDF pages. Importing them marks the date imported. A later month or year import skips that date.

Apply migrations 002 through 005 before enabling this revision against a fresh database. Each file can be up to 2 MB. Multiple valid copies in the preferred format for one date require selecting the correct copy before importing.

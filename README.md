# BizTracker — Expense & Salary Manager

A full-stack web app for **expense tracking** and **employee salary management**. Development uses Google Sheets; production defaults to MongoDB.

## Features

| Module | Capabilities |
|---|---|
| Dashboard | Live stats, expense-by-category chart, 6-month trend chart |
| Expenses | Add / edit / delete, approve / reject, filter by date / category / status |
| Employees | Add / edit / deactivate / delete, salary stored per employee |
| Salaries | One-click monthly processing, allowances & deductions, mark as Paid |
| Restaurant Holidays | Superuser closure calendar with inclusive dates, reason and audit details; unpaid days excluded from salary and petta |

---

## Restaurant holidays and payroll

**Employee period settlements:** Settle Period defaults to **Close period and carry
unpaid balance forward**. Regular employees retain unpaid salary or advance in
the latest period, including immediately after closing through today. Daily-pay
and dynamic daily-pay staff can archive periods with no additional salary payment
and remain settled; optional bonuses are paid separately in full for these staff
too. Bonus-only and zero-payment closure records are not extra dynamic work days or
expenses. For regular employees, **Pay pending salary now** remains available for
an actual payout. Optional employee bonuses are paid separately in full
and do not offset carried pending/advance balances. Historical records remain in
View history; payments can still be recorded separately in the new period.

Open **Settings → Restaurant Holidays** as a superuser. Enter the first and last
closed dates (both included) and a festival/closure reason. Use the history table
to edit or delete a closure. Overlapping dates are rejected.

- All recorded restaurant holidays are **unpaid** for every employee: no regular
   salary is earned and no daily petta is deducted on those dates.
- Closures are global; they also apply to newly added employees from their joining
   date. Personal leave overlapping a closure is never deducted twice.
- Recorded salary payments and additional bonuses remain intact. Temporary staff
   still earn according to actual recorded payments, not automatic daily accrual.
- Employee Detail, Salary Overview, salary summaries, settlements, directory PDFs,
   dashboard salary balances and profit-and-loss salary accrual use the calendar.
- Employee leave history labels these entries **Restaurant holiday · Unpaid**;
   manage them centrally in Settings rather than deleting individual employee leaves.
- Editing past closures recalculates historical salary and carried balances,
   including settled periods. The UI asks for confirmation before changes.

Restart the server after deploying this feature. Normal sheet initialization adds
the **RestaurantHolidays** calendar with ID, StartDate, EndDate, Reason, CreatedBy,
CreatedAt, UpdatedBy and UpdatedAt columns. Existing employee leave/payment rows
are not rewritten or duplicated.

---

## Quick Start

### 1 — Google Cloud setup

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and create (or select) a project.
2. Enable **Google Sheets API** (`APIs & Services → Library`).
3. Create a **Service Account** (`IAM & Admin → Service Accounts → Create`).
4. On the service account, go to **Keys → Add Key → Create new key → JSON**.  
   A `*.json` file will download — keep it safe.
5. Open your Google Spreadsheet and **Share** it with the service account email  
   (`...@....iam.gserviceaccount.com`) as **Editor**.
6. Copy the Spreadsheet ID from the URL:  
   `https://docs.google.com/spreadsheets/d/**SPREADSHEET_ID**/edit`

### 2 — Project setup

```bash
# Install dependencies
cd app
npm install
```

### 3 — Configuration

```bash
# Copy the template
copy .env.example .env    # Windows
cp .env.example .env      # Mac/Linux
```

Open `.env` and fill in two values:

| Variable | Where to find it |
|---|---|
| `SPREADSHEET_ID` | From your Google Sheet URL |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | Paste the JSON key file contents as **one line** |

**Convert the JSON key to a single line (PowerShell):**
```powershell
(Get-Content .\service-account.json -Raw) -replace '\r?\n','' | Set-Clipboard
```
Then paste the clipboard value as `GOOGLE_SERVICE_ACCOUNT_KEY=<paste here>`.

### 4 — Run

```bash
# Development (auto-restart on changes)
npm run dev

# Development (single run)
npm run start:dev

# Production
npm start

# Local production-mode test using .env.production
npm run start:prod
```

Open **http://localhost:3000** in your browser.

### Development and production spreadsheets

Configure separate spreadsheet IDs for each environment:

```env
NODE_ENV=development
SPREADSHEET_ID_DEVELOPMENT=your_development_spreadsheet_id
SPREADSHEET_ID_PRODUCTION=your_production_spreadsheet_id
```

Development uses only `SPREADSHEET_ID_DEVELOPMENT`; production uses only `SPREADSHEET_ID_PRODUCTION` and will refuse to start Google Sheets access if it is missing. Share both spreadsheets with the service-account email. The legacy `SPREADSHEET_ID` variable is supported only as a development fallback.

For local production-mode testing, fill in the ignored `.env.production` file and run:

```powershell
$env:DOTENV_CONFIG_PATH='.env.production'
node -r dotenv/config server.js
```

Use a separate terminal for this command, and stop the development server first if both use port `3000`.

The app automatically creates the three sheets (`Expenses`, `Employees`, `Salaries`) with headers on first run.

---

## Google Sheets structure

| Sheet | Columns |
|---|---|
| **Expenses** | ID, Date, Category, Description, Amount, EmployeeID, EmployeeName, Status, CreatedAt |
| **Employees** | ID, Name, Email, Department, Position, BaseSalary, JoinDate, Status |
| **Salaries** | ID, EmployeeID, EmployeeName, Month, Year, BaseSalary, Allowances, Deductions, NetSalary, PaymentDate, Status |

---

## API Reference

### Expenses `/api/expenses`
| Method | Path | Description |
|---|---|---|
| GET | `/` | List all expenses |
| POST | `/` | Create expense |
| PUT | `/:id` | Update expense |
| DELETE | `/:id` | Delete expense |

### Employees `/api/employees`
| Method | Path | Description |
|---|---|---|
| GET | `/` | List all employees |
| POST | `/` | Create employee |
| PUT | `/:id` | Update employee |
| DELETE | `/:id` | Delete employee |

### Salaries `/api/salaries`
| Method | Path | Description |
|---|---|---|
| GET | `/` | List all salary records |
| POST | `/process` | Bulk-create records for active employees |
| POST | `/` | Create single salary record |
| PUT | `/:id` | Update salary record |
| DELETE | `/:id` | Delete salary record |

---

## Project structure

```
app/
├── server.js               # Express entry point
├── .env.example            # Environment variable template
├── services/
│   └── googleSheets.js     # Google Sheets API wrapper
├── routes/
│   ├── expenses.js
│   ├── employees.js
│   └── salaries.js
└── public/
    ├── index.html          # Dashboard
    ├── expenses.html
    ├── employees.html
    ├── salaries.html
    ├── css/styles.css
    └── js/
        ├── main.js         # Shared utilities
        ├── dashboard.js
        ├── expenses.js
        ├── employees.js
        └── salaries.js
```

// pinned because @latest on npm points at a dev build and could change the engine with no deploy
import * as duckdb from "https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.32.0/+esm";

let db;
let conn;

async function initDB() {
  const output = document.getElementById("output-init");
  output.textContent = "Initializing DuckDB...";

  // use WASM bundles from CDN to avoid bundling binary files
  const JSDELIVR_BUNDLES = duckdb.getJsDelivrBundles();
  const bundle = await duckdb.selectBundle(JSDELIVR_BUNDLES);

  // worker requires blob URL since we're loading from CDN
  const worker_url = URL.createObjectURL(
    new Blob([`importScripts("${bundle.mainWorker}");`], {
      type: "text/javascript",
    })
  );
  const worker = new Worker(worker_url);
  const logger = new duckdb.ConsoleLogger();
  db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  URL.revokeObjectURL(worker_url);

  conn = await db.connect();

  output.textContent = "DuckDB initialized!";
  document.getElementById("output-container").style.display = "block";
}

// format cell value based on column name and data type
function formatCellValue(value, columnName) {
  if (value === null || value === undefined) {
    return "";
  }

  const lowerCol = columnName.toLowerCase();

  // duckdb returns dates as UTC midnight, so format in UTC or US time zones
  // show the previous day

  // format Date objects (e.g. from date_trunc) regardless of column name
  if (value instanceof Date) {
    return value.toLocaleDateString(undefined, { timeZone: "UTC" });
  }

  // format dates
  if (lowerCol.includes("date")) {
    const date = new Date(value);
    if (!isNaN(date.getTime())) {
      return date.toLocaleDateString(undefined, { timeZone: "UTC" });
    }
    return value;
  }

  // strip commas from string values before number conversion
  const cleanValue =
    typeof value === "string" ? value.replace(/,/g, "") : value;

  // format mileage as integer
  if (lowerCol.includes("mileage")) {
    const numValue = Number(cleanValue);
    if (isNaN(numValue)) {
      return "";
    }
    return Math.round(numValue).toLocaleString();
  }

  // format days_between as integer
  if (lowerCol.includes("days")) {
    const numValue = Number(cleanValue);
    if (isNaN(numValue)) {
      return "";
    }
    return Math.round(numValue).toLocaleString();
  }

  // format other numbers to 2 decimal places
  if (typeof value === "number") {
    if (isNaN(value)) {
      return "";
    }
    return value.toFixed(2);
  }

  return value;
}

// convert DuckDB result to HTML table
function resultToTable(result) {
  const rows = result.toArray();

  if (rows.length === 0) {
    return '<pre class="qr-msg"><code>No results.</code></pre>';
  }

  const columns = Object.keys(rows[0]);

  let html = '<div class="table-scroll"><table><thead><tr>';
  columns.forEach((col) => {
    html += `<th>${col}</th>`;
  });
  html += "</tr></thead><tbody>";

  rows.forEach((row) => {
    html += "<tr>";
    columns.forEach((col) => {
      html += `<td>${formatCellValue(row[col], col)}</td>`;
    });
    html += "</tr>";
  });

  html += "</tbody></table></div>";
  return html;
}

async function runQuery(outputId, query) {
  const outputContainer = document.getElementById(outputId);
  const codeElements = outputContainer.querySelectorAll("code");

  try {
    const result = await conn.query(query);

    codeElements[0].textContent = query;

    // replace parent to remove <code> wrapper around table
    const resultsContainer = codeElements[1].parentElement;
    resultsContainer.innerHTML = resultToTable(result);
  } catch (error) {
    const resultsContainer = codeElements[1].parentElement;
    resultsContainer.innerHTML = `<pre class="qr-msg"><code>error: ${error.message}</code></pre>`;
  }
}

async function runCreateTable(outputId, query) {
  const outputContainer = document.getElementById(outputId);
  const codeElements = outputContainer.querySelectorAll("code");

  try {
    await conn.query(query);

    codeElements[0].textContent = query;

    // show success message for CREATE TABLE statements
    const resultsContainer = codeElements[1].parentElement;
    resultsContainer.innerHTML =
      '<pre class="qr-msg"><code>Table created successfully.</code></pre>';
  } catch (error) {
    const resultsContainer = codeElements[1].parentElement;
    resultsContainer.innerHTML = `<pre class="qr-msg"><code>error: ${error.message}</code></pre>`;
  }
}

// sample queries offered to the user in the interactive section.
// the first group inspects database metadata; the rest analyze the data.
const SAMPLE_QUERIES = [
  {
    label: "List tables",
    sql: `SHOW TABLES;`,
  },
  {
    label: "Describe vehicles",
    sql: `DESCRIBE vehicles;`,
  },
  {
    label: "All columns",
    sql: `SELECT
    table_name,
    column_name,
    data_type
FROM information_schema.columns
ORDER BY table_name, ordinal_position;`,
  },
  {
    label: "DuckDB version",
    sql: `PRAGMA version;`,
  },
  {
    label: "DuckDB settings",
    sql: `SELECT name, value, description
FROM duckdb_settings()
ORDER BY name
LIMIT 25;`,
  },
  {
    label: "Records per vehicle",
    sql: `SELECT
    Vehicle_ID,
    COUNT(*) AS record_count,
    COUNT(*) FILTER (WHERE Is_Fill_Up = 'TRUE') AS fill_ups
FROM vehicles
GROUP BY Vehicle_ID
ORDER BY record_count DESC;`,
  },
  {
    label: "Top providers by spend",
    sql: `SELECT
    Provider,
    COUNT(*) AS visits,
    SUM(TRY_CAST(REPLACE(Cost, '$', '') AS DOUBLE)) AS total_spent
FROM vehicles
WHERE Is_Fill_Up = 'TRUE'
GROUP BY Provider
ORDER BY total_spent DESC
LIMIT 10;`,
  },
  {
    label: "Monthly spend (Vehicle 34)",
    sql: `SELECT
    strftime(Log_Date, '%Y-%m') AS month,
    COUNT(*) AS fill_ups,
    SUM(TRY_CAST(REPLACE(Cost, '$', '') AS DOUBLE)) AS monthly_spend
FROM vehicles
WHERE Vehicle_ID = 34
    AND Is_Fill_Up = 'TRUE'
GROUP BY month
ORDER BY month
LIMIT 12;`,
  },
  {
    label: "Most expensive fill-ups",
    sql: `SELECT
    Log_Date,
    Vehicle_ID,
    Provider,
    Cost
FROM vehicles
WHERE Is_Fill_Up = 'TRUE'
ORDER BY TRY_CAST(REPLACE(Cost, '$', '') AS DOUBLE) DESC
LIMIT 10;`,
  },
];

// run an arbitrary user-supplied query and render the result table
async function runUserQuery() {
  const textarea = document.getElementById("user-query");
  const resultsContainer = document.getElementById("user-query-results");
  const query = textarea.value.trim();

  if (!query) {
    resultsContainer.innerHTML =
      '<pre class="qr-msg"><code>Enter a query to run.</code></pre>';
    return;
  }

  try {
    const result = await conn.query(query);
    const rows = result.toArray();

    if (rows.length === 0) {
      resultsContainer.innerHTML =
        '<pre class="qr-msg"><code>Query executed successfully (no rows returned).</code></pre>';
      return;
    }

    resultsContainer.innerHTML = resultToTable(result);
  } catch (error) {
    resultsContainer.innerHTML = `<pre class="qr-msg"><code>error: ${error.message}</code></pre>`;
  }
}

// render the sample query buttons and wire up the interactive runner
function initUserQuerySection() {
  const sampleContainer = document.getElementById("sample-queries");

  SAMPLE_QUERIES.forEach(({ label, sql }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sample-btn";
    button.textContent = label;
    button.addEventListener("click", () => {
      document.getElementById("user-query").value = sql;
    });
    sampleContainer.appendChild(button);
  });

  document
    .getElementById("run-query-btn")
    .addEventListener("click", runUserQuery);
}

// initialize and run queries after DOM loads
document.addEventListener("DOMContentLoaded", async () => {
  await initDB();

  // load CSV file and register in DuckDB's virtual filesystem
  const response = await fetch("/public/vehicle-log-sample.csv");
  const csvData = await response.arrayBuffer();
  await db.registerFileBuffer(
    "vehicle-log-sample.csv",
    new Uint8Array(csvData)
  );

  // create base vehicles table from CSV
  await runCreateTable(
    "output-create-01",
    `CREATE TABLE vehicles AS
SELECT * FROM read_csv_auto('vehicle-log-sample.csv')`
  );

  // preview loaded data
  await runQuery(
    "output-preview-01",
    `SELECT *
FROM vehicles
LIMIT 5`
  );

  // create intermediate filtered_log table for Vehicle_ID = 34 fill-ups
  await runCreateTable(
    "output-create-02",
    `CREATE TABLE filtered_log AS
SELECT
    Log_ID,
    Vehicle_ID,
    Record_Type,
    Mileage,
    Is_Fill_Up,
    Log_Date,
    Provider,
    Cost
FROM vehicles
WHERE Vehicle_ID = 34
    AND Record_Type = '1'
    AND Is_Fill_Up = 'TRUE'
ORDER BY Log_Date ASC`
  );
  ("fill-up");
  // preview filtered data
  await runQuery(
    "output-preview-02",
    `SELECT *
FROM filtered_log
LIMIT 5`
  );

  // create intermediate fillup_differences table with window functions
  await runCreateTable(
    "output-create-03",
    `CREATE TABLE fillup_differences AS
SELECT
    Log_Date,
    Mileage,
    LAG(Log_Date) OVER (ORDER BY Log_Date) AS prev_date,
    LAG(Mileage) OVER (ORDER BY Log_Date) AS prev_mileage,
    DATEDIFF('day', LAG(Log_Date) OVER (ORDER BY Log_Date), Log_Date) AS days_between,
    TRY_CAST(REPLACE(Mileage, ',', '') AS DOUBLE) -
        TRY_CAST(REPLACE(LAG(Mileage) OVER (ORDER BY Log_Date), ',', '') AS DOUBLE) AS mileage_difference
FROM filtered_log
ORDER BY Log_Date ASC`
  );

  // preview fill-up differences
  await runQuery(
    "output-preview-03",
    `SELECT *
FROM fillup_differences
LIMIT 5`
  );

  // query 4: average fill-up statistics (from intermediate table)
  runQuery(
    "output-04",
    `SELECT
    AVG(days_between) AS avg_days_between_fillups,
    AVG(mileage_difference) AS avg_mileage_between_fillups
FROM fillup_differences
WHERE days_between IS NOT NULL
    AND mileage_difference IS NOT NULL`
  );

  // query 5: yearly fill-up statistics (from intermediate table)
  runQuery(
    "output-05",
    `SELECT
    YEAR(Log_Date) AS year,
    AVG(days_between) AS avg_days_between_fillups,
    AVG(mileage_difference) AS avg_mileage_between_fillups
FROM fillup_differences
WHERE days_between IS NOT NULL
    AND mileage_difference IS NOT NULL
GROUP BY YEAR(Log_Date)
ORDER BY year
LIMIT 5`
  );

  // wire up the interactive "Try It Yourself" query section
  initUserQuerySection();
});

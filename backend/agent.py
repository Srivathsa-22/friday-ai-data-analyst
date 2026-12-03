
import ast
import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Tuple

from dotenv import load_dotenv
from groq import AsyncGroq


# ============================================================
# 1. CONFIGURATION
# ============================================================

PROJECT_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = PROJECT_ROOT / ".env"

load_dotenv(dotenv_path=ENV_PATH)

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()

if not GROQ_API_KEY:
    raise RuntimeError(
        f"Groq API key missing. Please check your .env file: {ENV_PATH}"
    )

client = AsyncGroq(
    api_key=GROQ_API_KEY,
    timeout=90.0,
    max_retries=1,
)

MODEL_CANDIDATES = [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
]

MAX_ANALYSIS_TASKS = 8
MAX_RESULT_CHARS_PER_TASK = 12000

print("[F.R.I.D.A.Y.] Core Active")


# ============================================================
# 2. SQL SAFETY
# ============================================================

BLOCKED_SQL_KEYWORDS = [
    "INSERT", "UPDATE", "DELETE", "DROP", "CREATE", "ALTER",
    "TRUNCATE", "REPLACE", "COPY", "ATTACH", "DETACH",
    "INSTALL", "LOAD", "EXPORT", "IMPORT", "CALL", "PRAGMA",
    "SET", "RESET", "USE", "VACUUM", "CHECKPOINT",
]

BLOCKED_SQL_FUNCTIONS = [
    "read_csv", "read_csv_auto", "read_parquet", "read_json",
    "parquet_scan", "csv_scan", "glob", "sqlite_scan",
    "postgres_scan", "httpfs",
]


def _mask_sql_literals_and_comments(sql: str) -> str:
    pattern = re.compile(
        r"""--[^\r\n]*|/\*[\s\S]*?\*/|'(?:''|\\.|[^'])*'|"(?:""|\\.|[^"])*" """,
        flags=re.DOTALL | re.VERBOSE,
    )

    return pattern.sub(
        lambda match: " " * len(match.group(0)),
        sql,
    )


def validate_sql(sql: str) -> str:
    if not isinstance(sql, str) or not sql.strip():
        raise ValueError("The SQL query cannot be empty.")

    cleaned = sql.strip()

    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].rstrip()

    masked = _mask_sql_literals_and_comments(cleaned).strip()

    if ";" in masked:
        raise ValueError("Multiple SQL statements are not allowed.")

    if not re.match(r"^(SELECT|WITH)\b", masked, re.IGNORECASE):
        raise ValueError(
            "Only read-only SELECT or WITH queries are allowed."
        )

    for keyword in BLOCKED_SQL_KEYWORDS:
        if re.search(rf"\b{re.escape(keyword)}\b", masked, re.IGNORECASE):
            raise ValueError(f"Blocked SQL operation detected: {keyword}")

    for function_name in BLOCKED_SQL_FUNCTIONS:
        if re.search(
            rf"\b{re.escape(function_name)}\s*\(",
            masked,
            re.IGNORECASE,
        ):
            raise ValueError(
                f"External data access is not allowed: {function_name}"
            )

    if re.search(r"\bINTO\s+(OUTFILE|DUMPFILE)\b", masked, re.IGNORECASE):
        raise ValueError("Writing query output to files is not allowed.")

    return cleaned


# ============================================================
# 3. MODEL RESPONSE HELPERS
# ============================================================

def _extract_json_object(content: str) -> Dict[str, Any]:
    if not content:
        raise ValueError("The model returned an empty response.")

    text = content.strip()

    text = re.sub(
        r"^\s*```(?:json)?\s*",
        "",
        text,
        flags=re.IGNORECASE,
    )

    text = re.sub(r"\s*```\s*$", "", text)

    decoder = json.JSONDecoder()

    for index, character in enumerate(text):
        if character == "{":
            try:
                parsed, _ = decoder.raw_decode(text[index:])
                if isinstance(parsed, dict):
                    return parsed
            except json.JSONDecodeError:
                continue

    raise ValueError(
        "Could not read the SQL task plan returned by the model."
    )


def _is_direct_sql_request(question: str) -> bool:
    if not isinstance(question, str):
        return False

    question = question.strip()

    patterns = [
        r"^SELECT\b",
        r"^WITH\b",
        r"^INSERT\s+INTO\b",
        r"^UPDATE\s+\w+\s+SET\b",
        r"^DELETE\s+FROM\b",
        r"^DROP\s+(TABLE|VIEW|SCHEMA|DATABASE|INDEX)\b",
        r"^CREATE\s+(OR\s+REPLACE\s+)?(TEMP(?:ORARY)?\s+)?(TABLE|VIEW|SCHEMA|DATABASE|INDEX)\b",
        r"^ALTER\s+(TABLE|VIEW|SCHEMA|DATABASE)\b",
        r"^TRUNCATE\s+TABLE\b",
        r"^REPLACE\s+INTO\b",
        r"^COPY\b",
        r"^ATTACH\b",
        r"^DETACH\b",
        r"^INSTALL\b",
        r"^LOAD\b",
        r"^EXPORT\b",
        r"^IMPORT\b",
        r"^CALL\b",
        r"^PRAGMA\b",
        r"^SET\b",
        r"^RESET\b",
        r"^USE\b",
        r"^VACUUM\b",
        r"^CHECKPOINT\b",
    ]

    return any(
        re.match(pattern, question, re.IGNORECASE)
        for pattern in patterns
    )


def _is_chart_request(question: str) -> bool:
    patterns = [
        r"\bchart\b",
        r"\bplot\b",
        r"\bgraph\b",
        r"\bvisuali[sz]e\b",
        r"\bvisuali[sz]ation\b",
        r"\bhistogram\b",
        r"\bheatmap\b",
        r"\bdata\s+labels\b",
    ]

    return any(
        re.search(pattern, question, re.IGNORECASE)
        for pattern in patterns
    )


def _extract_table_name(schema: str) -> str:
    match = re.search(
        r"TABLE\s*:\s*([A-Za-z_][A-Za-z0-9_]*)",
        schema,
        re.IGNORECASE,
    )

    if not match:
        raise ValueError(
            "Could not identify a dataset table in the schema."
        )

    return match.group(1)


# ============================================================
# 4. DETERMINISTIC COUNTRY SQL
# ============================================================

def _build_country_chart_task(
    question: str,
    schema: str,
) -> List[Dict[str, str]]:

    table_name = _extract_table_name(schema)

    if not re.search(r"\bcountry\b", schema, re.IGNORECASE):
        raise ValueError(
            "The uploaded dataset does not contain a country column."
        )

    limit_match = re.search(
        r"\btop\s+(\d+)\b",
        question,
        re.IGNORECASE,
    )

    limit = int(limit_match.group(1)) if limit_match else 10
    limit = max(1, min(limit, 100))

    sql = f"""
SELECT
    TRIM(country_name) AS country,
    COUNT(*) AS title_count
FROM {table_name},
UNNEST(STRING_SPLIT(country, ',')) AS t(country_name)
WHERE country IS NOT NULL
  AND TRIM(country_name) <> ''
GROUP BY TRIM(country_name)
ORDER BY title_count DESC
LIMIT {limit}
""".strip()

    return [{
        "title": f"Top {limit} countries by title count",
        "sql": validate_sql(sql),
    }]


# ============================================================
# 5. RESULT NORMALIZATION
# ============================================================

def _parse_result_string(value: str) -> Any:
    if not isinstance(value, str):
        return value

    text = value.strip()

    if not text:
        return None

    try:
        return json.loads(text)
    except (json.JSONDecodeError, TypeError):
        pass

    try:
        return ast.literal_eval(text)
    except (ValueError, SyntaxError):
        pass

    return None


def _normalize_chart_rows(raw: Any) -> List[Dict[str, Any]]:
    """
    Convert SQL results from DataTools into chart-ready records.
    """

    if raw is None:
        return []

    if isinstance(raw, str):
        parsed = _parse_result_string(raw)

        if parsed is not None:
            return _normalize_chart_rows(parsed)

        return []

    if isinstance(raw, dict):

        rows = raw.get("rows")

        if isinstance(rows, list):
            normalized = []

            for row in rows:
                if isinstance(row, dict):
                    normalized.append(dict(row))

                elif isinstance(row, (list, tuple)):
                    columns = raw.get("columns", [])
                    if columns:
                        normalized.append(dict(zip(columns, row)))

            return normalized

        columns = (
            raw.get("columns")
            or raw.get("column_names")
            or raw.get("headers")
        )

        data = raw.get("data", raw.get("results"))

        if isinstance(data, list) and columns:
            return [
                dict(zip(columns, row))
                for row in data
                if isinstance(row, (list, tuple))
            ]

        if raw and all(
            not isinstance(value, (list, dict))
            for value in raw.values()
        ):
            return [raw]

        return []

    if isinstance(raw, tuple) and len(raw) == 2:
        columns, rows = raw

        if isinstance(columns, (list, tuple)):
            return _normalize_chart_rows({
                "columns": list(columns),
                "rows": rows,
            })

    if isinstance(raw, list):

        if not raw:
            return []

        if isinstance(raw[0], dict):
            return [
                dict(row)
                for row in raw
                if isinstance(row, dict)
            ]

        if isinstance(raw[0], (list, tuple)):
            return [
                {
                    f"column_{index + 1}": value
                    for index, value in enumerate(row)
                }
                for row in raw
            ]

    if hasattr(raw, "to_dict"):
        try:
            return _normalize_chart_rows(
                raw.to_dict(orient="records")
            )
        except Exception:
            pass

    if hasattr(raw, "fetchall") and hasattr(raw, "description"):
        try:
            columns = [item[0] for item in raw.description]

            return [
                dict(zip(columns, row))
                for row in raw.fetchall()
            ]
        except Exception:
            pass

    return []


# ============================================================
# 6. CHART HELPERS
# ============================================================

def _get_chart_type(question: str) -> str:
    question = question.lower()

    if "donut" in question or "doughnut" in question:
        return "donut"

    if "pie" in question:
        return "pie"

    if "scatter" in question:
        return "scatter"

    if "histogram" in question:
        return "histogram"

    if "heatmap" in question:
        return "heatmap"

    if "area" in question:
        return "area"

    if "line" in question:
        return "line"

    return "bar"


def _find_column(
    row: Dict[str, Any],
    preferred_names: List[str],
    exclude: List[str] = None,
):
    exclude = exclude or []

    lowered = {
        str(key).lower(): key
        for key in row.keys()
    }

    for name in preferred_names:
        if name.lower() in lowered:
            key = lowered[name.lower()]

            if key not in exclude:
                return key

    for key, value in row.items():
        if key not in exclude and isinstance(value, (int, float)):
            return key

    for key in row.keys():
        if key not in exclude:
            return key

    return None


def _build_chart_block(
    question: str,
    results: List[Dict[str, Any]],
) -> str:

    successful = [
        item for item in results
        if item.get("status") == "success"
    ]

    if not successful:
        print("[F.R.I.D.A.Y.] No successful SQL result for chart.")
        return ""

    selected = None
    rows = []

    # Try every successful result until structured rows are found.
    for item in successful:

        candidate_rows = item.get("chart_rows")

        if not isinstance(candidate_rows, list) or not candidate_rows:
            candidate_rows = _normalize_chart_rows(
                item.get("raw_result")
            )

        candidate_rows = [
            row for row in candidate_rows
            if isinstance(row, dict)
        ]

        if candidate_rows:
            selected = item
            rows = candidate_rows
            break

    if selected is None or not rows:
        print(
            "[F.R.I.D.A.Y.] Chart generation failed: "
            "No structured SQL rows available."
        )
        return ""

    first_row = rows[0]

    label_column = _find_column(
        first_row,
        [
            "country",
            "genre",
            "category",
            "type",
            "label",
            "name",
            "year",
            "release_year",
            "date",
            "month",
            "rating",
            "title",
        ],
    )

    value_column = _find_column(
        first_row,
        [
            "title_count",
            "count",
            "count_star()",
            "total",
            "value",
            "frequency",
            "amount",
            "sales",
        ],
        exclude=[label_column] if label_column else [],
    )

    if label_column is None or value_column is None:
        print(
            "[F.R.I.D.A.Y.] Could not identify chart columns.",
            list(first_row.keys()),
        )
        return ""

    labels = []
    values = []

    for row in rows:

        label = row.get(label_column)
        value = row.get(value_column)

        if label is None or value is None:
            continue

        try:
            numeric_value = float(value)

            if not (numeric_value == numeric_value):
                continue

            if numeric_value in (float("inf"), float("-inf")):
                continue

            if numeric_value.is_integer():
                numeric_value = int(numeric_value)

        except (ValueError, TypeError):
            continue

        labels.append(str(label))
        values.append(numeric_value)

    if not labels:
        print("[F.R.I.D.A.Y.] No valid chart values found.")
        return ""

    chart_type = _get_chart_type(question)

    horizontal = (
        chart_type == "bar"
        and bool(
            re.search(
                r"\bhorizontal\b",
                question,
                re.IGNORECASE,
            )
        )
    )

    show_values = bool(
        re.search(
            r"\b(show|display|include)\b.*\b(values?|labels?)\b",
            question,
            re.IGNORECASE,
        )
        or re.search(
            r"\b(values?|data\s+labels?)\b",
            question,
            re.IGNORECASE,
        )
    )

    if horizontal:
        x_label = str(value_column).replace("_", " ").title()
        y_label = str(label_column).replace("_", " ").title()
    else:
        x_label = str(label_column).replace("_", " ").title()
        y_label = str(value_column).replace("_", " ").title()

    chart = {
        "type": chart_type,
        "title": selected.get(
            "title",
            "Data Visualization",
        ),
        "xLabel": x_label,
        "yLabel": y_label,
        "labels": labels,
        "values": values,
        "seriesName": str(value_column).replace("_", " ").title(),
        "horizontal": horizontal,
        "orientation": "h" if horizontal else "v",
        "showValues": show_values,
    }

    chart_json = json.dumps(
        chart,
        ensure_ascii=False,
        allow_nan=False,
    )

    print("[F.R.I.D.A.Y.] Chart JSON generated successfully.")
    print(f"[F.R.I.D.A.Y.] Chart rows: {len(labels)}")
    print(f"[F.R.I.D.A.Y.] Chart columns: {label_column}, {value_column}")
    print(f"[F.R.I.D.A.Y.] Horizontal: {horizontal}")
    print(f"[F.R.I.D.A.Y.] Show values: {show_values}")

    return f"\n\n```chart\n{chart_json}\n```"


# ============================================================
# 7. F.R.I.D.A.Y. ANALYSIS AGENT
# ============================================================

class AnalysisAgent:

    def __init__(self, tools):
        self.tools = tools

    # ========================================================
    # GROQ MODEL CALL
    # ========================================================

    async def _call_groq(
        self,
        messages: List[Dict[str, str]],
        temperature: float = 0.1,
        max_tokens: int = 5000,
    ) -> str:

        last_error = None

        for model_name in MODEL_CANDIDATES:
            try:
                response = await client.chat.completions.create(
                    model=model_name,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                )

                content = response.choices[0].message.content

                if not content:
                    raise RuntimeError(
                        "Groq returned an empty message."
                    )

                return content.strip()

            except Exception as exc:
                last_error = exc

                print(
                    f"[F.R.I.D.A.Y.] Model {model_name} failed: {exc}"
                )

        raise RuntimeError(
            f"All configured Groq models failed. Last error: {last_error}"
        )

    # ========================================================
    # SQL PLAN GENERATION
    # ========================================================

    async def _generate_sql_plan(
        self,
        question: str,
        schema: str,
    ) -> List[Dict[str, str]]:

        is_country_chart = (
            _is_chart_request(question)
            and re.search(r"\bcountr(?:y|ies)\b", question, re.I)
            and re.search(
                r"\b(top|most|highest|count|number)\b",
                question,
                re.I,
            )
        )

        if is_country_chart:
            print(
                "[F.R.I.D.A.Y.] Using optimized country chart SQL."
            )

            return _build_country_chart_task(question, schema)

        system_prompt = """
You are F.R.I.D.A.Y., a careful senior data analyst
working with DuckDB.

Translate the user's analytics request into independent SQL
queries using ONLY the supplied database schema.

Return ONLY one valid JSON object:

{
  "tasks": [
    {
      "title": "Short descriptive task title",
      "sql": "One SQL SELECT query"
    }
  ]
}

RULES:

1. Each task must contain exactly ONE SQL statement.
2. Every query must be read-only and begin with SELECT or WITH.
3. Never use destructive SQL or file-reading functions.
4. Use only tables and columns present in the schema.
5. Break multi-part analysis into useful separate queries.
6. Do not create unnecessary duplicate queries.
7. Maximum 8 tasks.
8. For missing-value analysis, count NULL values and empty strings.
9. For time trends, use suitable date fields and chronological order.
10. For top-N requests, use ORDER BY and LIMIT.
11. Use DuckDB-compatible SQL.
12. Do not put markdown fences or explanations outside JSON.
13. For chart requests, return aggregated data required by the chart.
14. Do not unnecessarily limit complete chart trends.
15. Use meaningful aliases for chart labels and values.
16. Return valid JSON even if the request cannot be answered.
17. For comma-separated values, use DuckDB-compatible
    UNNEST(STRING_SPLIT(column, ',')) syntax.
"""

        user_prompt = (
            f"AVAILABLE DATABASE SCHEMA:\n{schema}\n\n"
            f"USER ANALYSIS REQUEST:\n{question}\n\n"
            "Create the SQL task plan now."
        )

        raw = await self._call_groq(
            [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.1,
            max_tokens=5000,
        )

        plan = _extract_json_object(raw)
        raw_tasks = plan.get("tasks")

        if not isinstance(raw_tasks, list) or not raw_tasks:
            raise ValueError(
                "The model did not provide any SQL analysis tasks."
            )

        tasks = []

        for item in raw_tasks[:MAX_ANALYSIS_TASKS]:

            if not isinstance(item, dict):
                continue

            title = str(
                item.get("title", "")
            ).strip() or f"Analysis {len(tasks) + 1}"

            sql = validate_sql(
                str(item.get("sql", ""))
            )

            tasks.append({
                "title": title[:160],
                "sql": sql,
            })

        if not tasks:
            raise ValueError(
                "No valid SQL tasks were generated."
            )

        return tasks

    # ========================================================
    # SQL EXECUTION
    # ========================================================

    async def _execute_sql_tasks(
        self,
        tasks: List[Dict[str, str]],
    ) -> List[Dict[str, Any]]:

        results = []

        for index, task in enumerate(tasks, start=1):

            title = task["title"]
            sql = task["sql"]

            print(
                f"[F.R.I.D.A.Y.] Executing analysis "
                f"{index}/{len(tasks)}: {title}"
            )

            print(
                f"[F.R.I.D.A.Y.] SQL generated:\n{sql}"
            )

            try:
                sql = validate_sql(sql)

                raw_result = self.tools.query_database(sql)

                if isinstance(raw_result, dict):

                    markdown = raw_result.get("markdown", "")

                    chart_rows = _normalize_chart_rows(raw_result)

                    readable_result = (
                        markdown
                        or json.dumps(
                            raw_result,
                            ensure_ascii=False,
                            default=str,
                        )
                    )

                else:
                    chart_rows = _normalize_chart_rows(raw_result)
                    readable_result = str(raw_result)

                results.append({
                    "title": title,
                    "sql": sql,
                    "result": readable_result[
                        :MAX_RESULT_CHARS_PER_TASK
                    ],
                    "raw_result": raw_result,
                    "chart_rows": chart_rows,
                    "status": "success",
                })

                print(
                    f"[F.R.I.D.A.Y.] Query executed successfully. "
                    f"Rows available: {len(chart_rows)}"
                )

                if isinstance(raw_result, dict):
                    print(
                        "[F.R.I.D.A.Y.] Result columns:",
                        raw_result.get("columns", []),
                    )

            except Exception as exc:

                error_text = str(exc)

                results.append({
                    "title": title,
                    "sql": sql,
                    "result": error_text,
                    "raw_result": None,
                    "chart_rows": [],
                    "status": "error",
                })

                print(
                    f"[F.R.I.D.A.Y.] Query failed: {error_text}"
                )

        if not any(
            item["status"] == "success"
            for item in results
        ):

            errors = "\n".join(
                f"- {item['title']}: {item['result']}"
                for item in results
            )

            raise RuntimeError(
                f"All SQL analysis tasks failed:\n{errors}"
            )

        return results

    # ========================================================
    # FINAL ANALYSIS AND CHART GENERATION
    # ========================================================

    async def _generate_analysis(
        self,
        question: str,
        results: List[Dict[str, Any]],
    ) -> str:

        chart_requested = _is_chart_request(question)

        result_sections = []

        for index, item in enumerate(results, start=1):
            result_sections.append(
                f"ANALYSIS {index}: {item['title']}\n"
                f"STATUS: {item['status']}\n"
                f"SQL:\n{item['sql']}\n"
                f"RESULT:\n{item['result']}"
            )

        combined_results = "\n\n".join(result_sections)

        system_prompt = """
You are F.R.I.D.A.Y., an expert AI data analyst.

Answer the user's request using the executed SQL results.

RULES:

1. Treat SQL results as the source of truth.
2. Never invent figures or records.
3. Clearly report important numbers, comparisons and trends.
4. If a task failed, disclose that limitation.
5. If results are empty, say so.
6. Use readable headings and bullet points.
7. Explain data-quality issues only when supported.
8. Do not invent columns, records or business explanations.
9. Do not generate chart JSON or markdown chart blocks.
10. Keep the response concise and useful.
"""

        user_prompt = (
            f"USER REQUEST:\n{question}\n\n"
            f"EXECUTED SQL RESULTS:\n{combined_results}\n\n"
            "Write the final analysis using only the supplied results."
        )

        answer = await self._call_groq(
            [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.1,
            max_tokens=5000,
        )

        if chart_requested:

            # Remove any model-generated chart blocks.
            answer = re.sub(
                r"```chart[\s\S]*?```",
                "",
                answer,
                flags=re.IGNORECASE,
            ).strip()

            chart_block = _build_chart_block(
                question,
                results,
            )

            if chart_block:
                answer += chart_block
            else:
                answer += (
                    "\n\n**Chart unavailable:** "
                    "The SQL query succeeded, but its structured "
                    "result could not be converted into chart data. "
                    "Check the backend console for chart-generation details."
                )

        return answer

    # ========================================================
    # MAIN ANALYSIS METHOD
    # ========================================================

    async def run_analysis(
        self,
        question: str,
        schema: str,
    ) -> Tuple[str, str]:

        print(
            "[F.R.I.D.A.Y.] Processing user request..."
        )

        if not question or not question.strip():
            raise ValueError(
                "Please enter an analysis question."
            )

        if not schema or not schema.strip():
            raise ValueError(
                "No dataset schema was provided. Upload a CSV file first."
            )

        question = question.strip()
        schema = schema.strip()

        # ----------------------------------------------------
        # DIRECT SQL REQUEST HANDLING
        # ----------------------------------------------------

        if _is_direct_sql_request(question):

            print(
                "[F.R.I.D.A.Y.] Direct SQL request detected."
            )

            try:
                validated_sql = validate_sql(question)

            except ValueError as exc:

                return (
                    "### SQL Operation Blocked\n\n"
                    f"**Reason:** {exc}\n\n"
                    "Your dataset has not been modified. "
                    "Only read-only SELECT and WITH queries are allowed.",
                    f"-- BLOCKED SQL REQUEST\n-- {question}"
                )

            try:
                result = self.tools.query_database(validated_sql)

                if isinstance(result, dict):
                    display_result = result.get(
                        "markdown",
                        json.dumps(
                            result,
                            ensure_ascii=False,
                            default=str,
                        ),
                    )
                else:
                    display_result = str(result)

                print(
                    "[F.R.I.D.A.Y.] Direct SQL executed successfully."
                )

                return (
                    "### SQL Query Result\n\n"
                    f"{display_result}",
                    validated_sql,
                )

            except Exception as exc:

                print(
                    f"[F.R.I.D.A.Y.] Direct SQL execution failed: {exc}"
                )

                return (
                    "### SQL Execution Failed\n\n"
                    f"**Reason:** {exc}",
                    validated_sql,
                )

        # ----------------------------------------------------
        # NATURAL LANGUAGE ANALYSIS
        # ----------------------------------------------------

        tasks = await self._generate_sql_plan(
            question,
            schema,
        )

        results = await self._execute_sql_tasks(tasks)

        answer = await self._generate_analysis(
            question,
            results,
        )

        sql_sections = []

        for index, item in enumerate(results, start=1):
            sql_sections.append(
                f"-- {index}. {item['title']} "
                f"[{item['status'].upper()}]\n"
                f"{item['sql']}"
            )

        combined_sql = "\n\n".join(sql_sections)

        print(
            "[F.R.I.D.A.Y.] Analysis completed."
        )

        return answer, combined_sql

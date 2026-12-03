
import duckdb
import io
import re
import threading
import pandas as pd

from typing import Any, Dict, List, Optional


class DataTools:
    """
    Independent in-memory DuckDB workspace.
    Each session receives its own workspace.
    """

    BLOCKED_FUNCTIONS = [
        "read_csv", "read_csv_auto", "read_parquet", "parquet_scan",
        "read_json", "read_json_auto", "read_blob", "read_text",
        "read_file", "glob", "http_get", "http_post", "sqlite_scan",
        "postgres_scan", "mysql_scan", "iceberg_scan", "delta_scan",
        "arrow_scan", "query",
    ]

    def __init__(self):
        self.con = duckdb.connect(database=":memory:")
        self.tables: Dict[str, str] = {}
        self.schema_cache: Dict[str, str] = {}
        self.table_metadata: Dict[str, Dict[str, Any]] = {}
        self.last_table_name = ""
        self.lock = threading.RLock()
        self.closed = False

    def _ensure_open(self):
        if self.closed:
            raise RuntimeError(
                "This dataset workspace has expired. "
                "Please start a new session and upload your CSV files again."
            )

    def _parse_csv(self, contents: bytes, filename: str) -> pd.DataFrame:
        try:
            try:
                df = pd.read_csv(
                    io.BytesIO(contents), encoding="utf-8-sig",
                    sep=",", engine="c", on_bad_lines="skip"
                )
            except UnicodeDecodeError:
                df = pd.read_csv(
                    io.BytesIO(contents), encoding="cp1252",
                    sep=",", engine="c", on_bad_lines="skip"
                )

            if len(df.columns) == 1 and contents:
                sample = contents[:8192].decode("utf-8", errors="replace")
                if any(d in sample for d in [";", "\t", "|"]):
                    df = pd.read_csv(
                        io.BytesIO(contents), encoding="utf-8-sig",
                        sep=None, engine="python", on_bad_lines="skip"
                    )

            if len(df.columns) == 0:
                raise ValueError("The CSV contains no readable columns.")

            return df
        except Exception as exc:
            raise ValueError(f"Could not parse '{filename}': {exc}") from exc

    def _clean_column_names(self, df: pd.DataFrame) -> pd.DataFrame:
        cleaned, seen = [], {}

        for index, column in enumerate(df.columns):
            name = re.sub(
                r"[^a-z0-9_]", "_", str(column).strip().lower()
            ).strip("_")

            if not name:
                name = f"col_{index}"

            count = seen.get(name, 0)
            seen[name] = count + 1

            if count:
                name = f"{name}_{count + 1}"

            cleaned.append(name)

        df.columns = cleaned
        return df

    def register_csv_bytes(
        self,
        contents: bytes,
        table_name: str,
        original_filename: Optional[str] = None,
    ) -> str:
        filename = original_filename or f"{table_name}.csv"

        if not contents:
            raise ValueError(f"'{filename}' is empty.")

        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", table_name):
            raise ValueError("Invalid table name.")

        df = self._clean_column_names(self._parse_csv(contents, filename))

        # Capture metadata from the uploaded DataFrame itself.
        # No DuckDB system catalog or information_schema query is used.
        metadata = {
            "table_name": table_name,
            "filename": filename,
            "row_count": int(len(df)),
            "column_count": int(len(df.columns)),
            "columns": [
                {
                    "name": str(column),
                    "dtype": str(df[column].dtype),
                    "missing_count": int(df[column].isna().sum()),
                }
                for column in df.columns
            ],
        }

        with self.lock:
            self._ensure_open()

            if table_name in self.tables:
                try:
                    self.con.unregister(table_name)
                except Exception:
                    pass

            self.con.register(table_name, df)
            self.tables[table_name] = filename
            self.last_table_name = table_name
            self.table_metadata[table_name] = metadata

            schema_snippet = (
                f"--- TABLE: {table_name} ---\n"
                "column_name column_type\n"
                + "\n".join(
                    f"{column} {dtype}"
                    for column, dtype in zip(
                        df.columns, df.dtypes.astype(str)
                    )
                )
            )
            self.schema_cache[table_name] = schema_snippet

        return schema_snippet

    def get_complete_schema(self) -> str:
        with self.lock:
            self._ensure_open()
            snippets = [
                self.schema_cache[name]
                for name in self.tables
                if name in self.schema_cache
            ]
            return "\n\n".join(snippets) if snippets else "[NO ACTIVE TABLES]"

    def get_table_names(self) -> List[str]:
        with self.lock:
            self._ensure_open()
            return list(self.tables.keys())

    def get_dataset_inventory(self) -> List[Dict[str, Any]]:
        """Return uploaded dataset metadata without executing SQL."""
        with self.lock:
            self._ensure_open()
            return [
                {
                    **self.table_metadata[name],
                    "columns": list(self.table_metadata[name]["columns"]),
                }
                for name in self.tables
                if name in self.table_metadata
            ]

    def get_dataset_summary(self) -> Dict[str, Any]:
        """Return a compact workspace-level inventory."""
        with self.lock:
            self._ensure_open()
            datasets = self.get_dataset_inventory()
            return {
                "dataset_count": len(datasets),
                "total_rows": sum(d["row_count"] for d in datasets),
                "total_columns": sum(d["column_count"] for d in datasets),
                "datasets": datasets,
            }

    def _remove_comments_and_literals(self, sql: str) -> str:
        sql = re.sub(r"/\*.*?\*/", " ", sql, flags=re.DOTALL)
        sql = re.sub(r"--[^\r\n]*", " ", sql)
        sql = re.sub(r"'(?:''|[^'])*'", "''", sql)
        return sql

    def _validate_metadata_access(self, sql: str):
        cleaned = self._remove_comments_and_literals(sql)
        lowered = cleaned.lower()

        blocked_patterns = [
            r"\binformation_schema\b",
            r"\bpg_catalog\b",
            r"\bduckdb_[a-z0-9_]*\b",
            r"\bpragma_[a-z0-9_]*\b",
        ]

        for pattern in blocked_patterns:
            if re.search(pattern, lowered):
                raise ValueError(
                    "Access to internal database metadata and system catalogs is restricted."
                )

        for function in self.BLOCKED_FUNCTIONS:
            if re.search(rf"\b{re.escape(function)}\s*\(", lowered):
                raise ValueError(f"The database function '{function}' is restricted.")

    def _validate_table_access(self, sql: str):
        cleaned = self._remove_comments_and_literals(sql)
        cte_names = set()

        cte_pattern = re.compile(
            r"(?:\bWITH\b|,)\s*(?:RECURSIVE\s+)?"
            r'(?:\"([^\"]+)\"|([a-zA-Z_][a-zA-Z0-9_]*))'
            r"\s+AS\s*\(",
            re.IGNORECASE,
        )

        for match in cte_pattern.finditer(cleaned):
            cte_names.add((match.group(1) or match.group(2)).lower())

        table_pattern = re.compile(
            r"\b(?:FROM|JOIN)\s+"
            r'(?:\"([^\"]+)\"|([a-zA-Z_][a-zA-Z0-9_]*))'
            r"(?:\.([a-zA-Z_][a-zA-Z0-9_]*))?",
            re.IGNORECASE,
        )

        uploaded_tables = {name.lower() for name in self.tables}

        for match in table_pattern.finditer(cleaned):
            first = match.group(1) or match.group(2)
            second = match.group(3)

            if second:
                raise ValueError(
                    "Schema-qualified and external table access is restricted."
                )

            if first.lower() in cte_names:
                continue

            if first.lower() not in uploaded_tables:
                raise ValueError(
                    f"Table '{first}' is not an uploaded dataset. "
                    "Only uploaded dataset tables can be queried."
                )

            if cleaned[match.end():].lstrip().startswith("("):
                raise ValueError("Table-valued functions are restricted.")

    def _validate_sql(self, sql: str):
        if not isinstance(sql, str) or not sql.strip():
            raise ValueError("SQL query cannot be empty.")

        if len(sql) > 50000:
            raise ValueError("SQL query is too long.")

        statements = self.con.extract_statements(sql)
        if len(statements) != 1:
            raise ValueError("Only one SQL statement is allowed.")

        statement_type = getattr(
            statements[0].type, "name", str(statements[0].type)
        ).upper()

        if statement_type != "SELECT":
            raise ValueError(
                "Only read-only SELECT queries are allowed. "
                "INSERT, UPDATE, DELETE, DROP, ALTER, CREATE and other operations are restricted."
            )

        self._validate_metadata_access(sql)
        self._validate_table_access(sql)

    @staticmethod
    def _clean_value(value: Any) -> Any:
        if value is None:
            return None

        try:
            if pd.isna(value):
                return None
        except (TypeError, ValueError):
            pass

        if hasattr(value, "item"):
            try:
                value = value.item()
            except (ValueError, TypeError):
                pass

        if hasattr(value, "isoformat"):
            return value.isoformat()

        if isinstance(value, (str, int, float, bool)):
            return value

        return str(value)

    def query_database(self, sql: str) -> Dict[str, Any]:
        with self.lock:
            self._ensure_open()

            try:
                self._validate_sql(sql)
                df = self.con.execute(sql).df()
                columns = [str(column) for column in df.columns]
                total_rows = len(df)
                result_df = df.head(100)

                rows = [
                    {
                        str(column): self._clean_value(value)
                        for column, value in row.items()
                    }
                    for row in result_df.to_dict(orient="records")
                ]

                try:
                    markdown = (
                        result_df.to_markdown(index=False)
                        if not result_df.empty
                        else "Query executed successfully — result set is empty."
                    )
                except ImportError:
                    markdown = (
                        result_df.to_string(index=False)
                        if not result_df.empty
                        else "Query executed successfully — result set is empty."
                    )

                return {
                    "success": True,
                    "columns": columns,
                    "rows": rows,
                    "row_count": total_rows,
                    "returned_rows": len(rows),
                    "markdown": markdown,
                }

            except Exception as exc:
                raise RuntimeError(
                    f"SQL execution blocked or failed: {exc}"
                ) from exc

    def close(self):
        with self.lock:
            if self.closed:
                return

            try:
                self.con.close()
            finally:
                self.tables.clear()
                self.schema_cache.clear()
                self.table_metadata.clear()
                self.last_table_name = ""
                self.closed = True

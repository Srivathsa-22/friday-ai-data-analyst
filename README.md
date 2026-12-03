# F.R.I.D.A.Y. --- AI Data Analyst Agent

An AI-powered data analyst agent that lets users explore datasets using
natural-language questions. F.R.I.D.A.Y. converts questions into SQL,
executes read-only queries against uploaded data, and presents insights
through interactive visualizations.

## Overview

F.R.I.D.A.Y. is designed to make data exploration more accessible by
connecting a conversational interface with a SQL-powered analytics
workflow.

**Core workflow**

1.  Upload a CSV dataset.
2.  Inspect the dataset schema.
3.  Ask a question in plain English.
4.  Generate and execute a corresponding SQL query.
5.  Review the result and explore visualizations.

## Features

-   **Natural-language analytics:** Ask questions about a dataset in
    plain English.
-   **Text-to-SQL:** Generate SQL queries from user prompts.
-   **Dataset exploration:** Upload CSV files and inspect their
    structure.
-   **SQL execution:** Query data using DuckDB.
-   **Interactive charts:** Visualize analytical results in the
    frontend.
-   **Session handling:** Keep user analysis sessions separate.
-   **Read-only query guardrails:** Restrict generated queries to
    `SELECT` and `WITH` statements.

## Tech Stack

  Layer             Technologies
  ----------------- -------------------------
  Frontend          React, Vite, JavaScript
  Backend           Python, FastAPI
  LLM integration   Groq API
  Query engine      DuckDB
  Data handling     Pandas
  Visualization     Plotly
  Data format       CSV

## Project Structure

``` text
AI-DATA-ANALYST-AGENT/
├── backend/
│   ├── main.py
│   ├── agent.py
│   ├── tools.py
│   ├── test_models.py
│   ├── requirements.txt
│   └── uploads/
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx
│       ├── ChartRenderer.jsx
│       └── main.jsx
├── .gitignore
├── launch_friday.bat
├── render.yaml
├── package.json
└── package-lock.json
```

## Getting Started

### Prerequisites

-   Python 3.10 or later
-   Node.js and npm
-   A Groq API key

### 1. Clone the repository

``` bash
git clone https://github.com/Srivathsa-22/friday-ai-data-analyst.git
cd friday-ai-data-analyst
```

### 2. Configure the backend

Create and activate a virtual environment:

``` bash
python -m venv venv
```

On Windows:

``` bat
venv\Scripts\activate
```

Install backend dependencies:

``` bash
pip install -r backend/requirements.txt
```

Create a `.env` file in the project root and add your API key:

``` env
GROQ_API_KEY=your_groq_api_key
```

Never commit `.env` or expose API keys in source code.

### 3. Configure the frontend

``` bash
cd frontend
npm install
cd ..
```

### 4. Run the application

Start the backend from the project root:

``` bash
uvicorn backend.main:app --reload --host 127.0.0.1 --port 8001
```

In a second terminal, start the frontend:

``` bash
cd frontend
npm run dev
```

Open the local URL printed by Vite in your browser.

## Security Notes

-   Keep API keys in environment variables.
-   Do not commit `.env` files or credentials.
-   The application is designed to restrict generated SQL to read-only
    `SELECT` and `WITH` queries. Review and test any changes to query
    validation before deploying.

## Future Improvements

-   Expand supported file formats and data sources.
-   Improve chart recommendations and analytical explanations.
-   Add more robust validation, error handling, and automated tests.
-   Enhance deployment, monitoring, and documentation.

## Author

**Srivathsa Karanam**\
GitHub: [@Srivathsa-22](https://github.com/Srivathsa-22)

------------------------------------------------------------------------

If you find this project useful, consider giving the repository a ⭐.

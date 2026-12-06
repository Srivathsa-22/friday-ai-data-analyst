# 🤖 F.R.I.D.A.Y. - AI Data Analyst Agent

### From Natural Language to SQL. From Data to Insights.

F.R.I.D.A.Y. is a GenAI-powered AI Data Analyst Agent that enables users to explore datasets through natural-language conversations. It converts questions into SQL queries, executes read-only analytics against uploaded CSV data, and presents results through interactive visualizations and meaningful insights.

<PRIVATE_PERSON> 

🚀 **Officially listed on the Agensi marketplace!**

[Explore F.R.I.D.A.Y. on Agensi](https://www.agensi.io/skills/f-r-i-d-a-y-ai-data-analyst)

---

## 🌟 Overview

Traditional data analysis often requires users to understand SQL, write queries, and manually interpret results.

F.R.I.D.A.Y. simplifies this process by combining conversational AI with a SQL-powered analytics workflow.

Users can upload a dataset, ask questions in plain English, and receive analytical results without manually writing SQL queries.

### 🔄 Core Workflow

1. Upload a CSV dataset.
2. Automatically inspect the dataset schema.
3. Ask analytical questions in natural language.
4. Generate SQL queries using an LLM.
5. Validate and execute read-only queries using DuckDB.
6. Review analytical results and interactive visualizations.

---

## ✨ Key Features

- **Natural Language Analytics:** Ask questions about datasets using plain English.
- **Text-to-SQL Generation:** Convert natural-language prompts into SQL queries.
- **Dataset Exploration:** Upload CSV files and inspect their structure and column types.
- **SQL Query Execution:** Analyze uploaded data using DuckDB.
- **Interactive Visualizations:** Explore analytical results through charts powered by Plotly.
- **Session Management:** Maintain separate user analysis sessions.
- **SQL Safety Guardrails:** Restrict generated queries to read-only `SELECT` and `WITH` statements.
- **AI-Powered Insights:** Interpret analytical results and communicate meaningful findings.

---

## 🧠 System Architecture

```text
       USER
        |
        v
   React Frontend
        |
        v
    FastAPI Backend
        |
        v
   Dataset Upload
        |
        v
   Schema Explorer
        |
        v
 Natural Language Question
        |
        v
    Groq LLM API
        |
        v
    SQL Generation
        |
        v
   SQL Validation
        |
        v
   DuckDB Execution
        |
        v
 Analytical Results
        |
        v
 Plotly Visualizations
        |
        v
   Business Insights
```

---

## 🛠️ Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, Vite, JavaScript |
| Backend | Python, FastAPI |
| LLM Integration | Groq API |
| Query Engine | DuckDB |
| Data Processing | Pandas |
| Visualization | Plotly |
| Data Format | CSV |
| Session Handling | Session-based architecture |

---

## 📁 Project Structure

```text
AI-DATA-ANALYST-AGENT/
│
├── backend/
│   ├── main.py
│   ├── agent.py
│   ├── tools.py
│   ├── test_models.py
│   ├── requirements.txt
│   └── uploads/
│
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx
│       ├── ChartRenderer.jsx
│       └── main.jsx
│
├── .gitignore
├── launch_friday.bat
├── render.yaml
├── package.json
└── package-lock.json
```

---

## ⚙️ Getting Started

### Prerequisites

Make sure you have the following installed:

- Python 3.10 or later
- Node.js and npm
- A Groq API key

### 1. Clone the Repository

```bash
git clone https://github.com/Srivathsa-22/friday-ai-data-analyst.git

cd friday-ai-data-analyst
```

### 2. Configure the Backend

Create a Python virtual environment:

```bash
python -m venv venv
```

Activate the virtual environment on Windows:

```powershell
.\venv\Scripts\Activate.ps1
```

Install the required dependencies:

```bash
pip install -r backend/requirements.txt
```

Create a `.env` file in the project root:

```env
GROQ_API_KEY=your_groq_api_key
```

**Important:** Never commit your `.env` file or expose API credentials in your source code.

### 3. Configure the Frontend

Install frontend dependencies:

```bash
npm install --prefix frontend
```

### 4. Run the Application

**Terminal 1 — Backend**

```powershell
cd backend

uvicorn main:app --host 127.0.0.1 --port 8001 --reload
```

**Terminal 2 — Frontend**

From the project root:

```bash
npm run dev --prefix frontend
```

Open the local URL provided by Vite in your browser.

---

## 🔐 Security

- API credentials are stored using environment variables.
- Generated SQL is restricted to read-only `SELECT` and `WITH` statements.
- Session-based handling separates user analysis sessions.
- SQL validation is performed before query execution.

---

## 🚀 Future Enhancements

- Support for additional file formats and data sources.
- Advanced data cleaning and preprocessing.
- Improved chart recommendations.
- More comprehensive analytical capabilities.
- Enhanced error handling and automated testing.
- Improved deployment and monitoring.

---

## 🌐 Project Links

| Resource | Link |
|---|---|
| Agensi Marketplace | [Try F.R.I.D.A.Y.](https://www.agensi.io/skills/f-r-i-d-a-y-ai-data-analyst) |
| GitHub Repository | [View Source Code](https://github.com/Srivathsa-22/friday-ai-data-analyst) |

---

## 👨‍💻 Author

**Srivathsa Karanam**

Computer Science & Engineering - Data Science

[GitHub Profile](https://github.com/Srivathsa-22)

---

⭐ If you find this project interesting, consider giving the repository a star!

*Built with Python, SQL, GenAI, and a passion for making data analytics smarter.*

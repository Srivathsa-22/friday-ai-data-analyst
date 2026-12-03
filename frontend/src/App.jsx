
import React, { useEffect, useRef, useState } from "react";
import ChartRenderer from "./ChartRenderer";

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://127.0.0.1:8001"
).replace(/\/+$/, "");

const SESSION_KEY = "friday_session_id";
const TABLES_KEY = "friday_loaded_tables";
const SCHEMA_KEY = "friday_schema";

function parseJSON(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function extractChartData(answer) {
  if (!answer) return null;

  if (typeof answer === "object") {
    return answer.chart || answer.visualization || answer;
  }

  if (typeof answer !== "string") return null;

  const fenced = answer.match(
    /```(?:chart|json)?\s*([\s\S]*?)```/i
  );

  if (fenced) {
    const parsed = parseJSON(fenced[1]);
    if (parsed) return parsed;
  }

  const direct = parseJSON(answer.trim());
  if (direct) return direct;

  const firstBrace = answer.indexOf("{");
  const lastBrace = answer.lastIndexOf("}");

  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return parseJSON(answer.slice(firstBrace, lastBrace + 1));
  }

  return null;
}

function MessageContent({ content }) {
  const rawContent =
    typeof content === "string" ? content : "";

  let cleanContent = rawContent
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:chart|json)\s*[\s\S]*?```/gi, "")
    .trim();

  const extractedChart = extractChartData(rawContent);

  if (extractedChart) {
    const direct = parseJSON(rawContent.trim());

    if (direct) {
      cleanContent = "";
    } else {
      const firstBrace = rawContent.indexOf("{");
      const lastBrace = rawContent.lastIndexOf("}");

      if (firstBrace !== -1 && lastBrace > firstBrace) {
        cleanContent = (
          rawContent.slice(0, firstBrace) +
          rawContent.slice(lastBrace + 1)
        )
          .replace(/<think>[\s\S]*?<\/think>/gi, "")
          .trim();
      }
    }
  }

  return (
    <div className="message-content">
      {cleanContent}
      <ChartRenderer answer={rawContent} />
    </div>
  );
}

// Detect errors that indicate the backend no longer recognizes a session.
function isSessionError(status, message = "") {
  const text = String(message).toLowerCase();

  return (
    status === 401 ||
    status === 403 ||
    status === 404 ||
    text.includes("session expired") ||
    text.includes("invalid session") ||
    text.includes("session not found") ||
    text.includes("unknown session") ||
    text.includes("session does not exist") ||
    text.includes("invalid or expired")
  );
}

async function createNewSession() {
  const response = await fetch(`${API_BASE}/session`, {
    method: "POST",
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.session_id) {
    throw new Error(
      data.detail ||
      data.message ||
      "Could not create a new F.R.I.D.A.Y. session."
    );
  }

  sessionStorage.setItem(SESSION_KEY, data.session_id);

  return data.session_id;
}

async function getErrorMessage(response) {
  const data = await response.json().catch(() => ({}));

  return (
    data.answer ||
    data.detail ||
    data.message ||
    `Server error (${response.status})`
  );
}

export default function App() {
  const [schema, setSchema] = useState(
    () => sessionStorage.getItem(SCHEMA_KEY) || ""
  );

  const [sessionId, setSessionId] = useState(
    () => sessionStorage.getItem(SESSION_KEY) || ""
  );

  const [sessionReady, setSessionReady] = useState(false);

  const [loadedTables, setLoadedTables] = useState(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem(TABLES_KEY) || "[]"
      );
    } catch {
      return [];
    }
  });

  const [chat, setChat] = useState([
    {
      role: "assistant",
      content:
        "Good evening, Operator. I’m F.R.I.D.A.Y., your Stark A.R.C. intelligence system. Upload a CSV dataset and I’ll help you investigate trends, anomalies, relationships, and SQL-backed insights.",
      time: "SYSTEM ONLINE",
    },
  ]);

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [displayMode, setDisplayMode] = useState("chat");
  const [chartGallery, setChartGallery] = useState([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const chatEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const sessionRef = useRef(sessionId);
  const sessionRecoveryRef = useRef(false);

  // Keep the session ID synchronized with React state and storage.
  const updateSession = (newSessionId) => {
    sessionRef.current = newSessionId;
    setSessionId(newSessionId);
    sessionStorage.setItem(SESSION_KEY, newSessionId);
    setSessionReady(true);
  };

  // Create a new session and clear stale dataset information.
  const recoverSession = async () => {
    if (sessionRecoveryRef.current) {
      // Avoid creating multiple sessions simultaneously.
      while (sessionRecoveryRef.current) {
        await new Promise((resolve) =>
          setTimeout(resolve, 100)
        );
      }

      const existing = sessionRef.current;

      if (existing) return existing;
    }

    sessionRecoveryRef.current = true;
    setSessionReady(false);

    try {
      const newSessionId = await createNewSession();

      updateSession(newSessionId);

      setSchema("");
      setLoadedTables([]);

      sessionStorage.removeItem(SCHEMA_KEY);
      sessionStorage.removeItem(TABLES_KEY);

      setChat((messages) => [
        ...messages,
        {
          role: "system",
          content:
            "F.R.I.D.A.Y. has automatically restored your workspace connection. The previous temporary dataset is no longer available. Please upload your CSV file again to continue your analysis.",
          time: new Date().toLocaleTimeString(),
        },
      ]);

      return newSessionId;
    } finally {
      sessionRecoveryRef.current = false;
    }
  };

  // Initialize the session when the application opens.
  useEffect(() => {
    let cancelled = false;

    const initializeSession = async () => {
      try {
        let currentSession = sessionStorage.getItem(SESSION_KEY);

        if (!currentSession) {
          currentSession = await createNewSession();
        }

        if (cancelled) return;

        updateSession(currentSession);
      } catch (error) {
        if (!cancelled) {
          setSessionReady(false);

          setChat((messages) => [
            ...messages,
            {
              role: "system",
              content: `Connection error: ${error.message}. Please check that the F.R.I.D.A.Y. backend is running.`,
              time: new Date().toLocaleTimeString(),
            },
          ]);
        }
      }
    };

    initializeSession();

    return () => {
      cancelled = true;
    };
  }, []);

  // Automatically scroll to the latest message.
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "end",
    });
  }, [chat, loading, isUploading]);

  // Save dataset information across browser refreshes.
  useEffect(() => {
    sessionStorage.setItem(SCHEMA_KEY, schema);
  }, [schema]);

  useEffect(() => {
    sessionStorage.setItem(
      TABLES_KEY,
      JSON.stringify(loadedTables)
    );
  }, [loadedTables]);

  // Upload files, automatically recovering an expired session once.
  const handleUpload = async (eventOrFiles) => {
    const files = Array.from(
      eventOrFiles?.target?.files ||
      eventOrFiles?.dataTransfer?.files ||
      eventOrFiles ||
      []
    );

    if (eventOrFiles?.target) {
      eventOrFiles.target.value = "";
    }

    if (!files.length) return;

    const csvFiles = files.filter((file) =>
      file.name?.toLowerCase().endsWith(".csv")
    );

    const rejected = files.filter(
      (file) => !file.name?.toLowerCase().endsWith(".csv")
    );

    if (rejected.length) {
      window.alert(
        `Only CSV files are supported:\n${rejected
          .map((file) => `• ${file.name}`)
          .join("\n")}`
      );
    }

    if (!csvFiles.length) return;

    if (!sessionReady || !sessionRef.current) {
      window.alert(
        "F.R.I.D.A.Y. is still connecting. Please try again in a moment."
      );
      return;
    }

    setIsUploading(true);

    const uploadFiles = async (currentSession) => {
      const formData = new FormData();

      csvFiles.forEach((file) => {
        formData.append("files", file);
      });

      return fetch(`${API_BASE}/upload`, {
        method: "POST",
        headers: {
          "X-Session-ID": currentSession,
        },
        body: formData,
      });
    };

    try {
      let currentSession = sessionRef.current;
      let response = await uploadFiles(currentSession);

      if (!response.ok) {
        const errorMessage = await getErrorMessage(response);

        if (isSessionError(response.status, errorMessage)) {
          currentSession = await recoverSession();

          // Retry the same upload using the newly created session.
          response = await uploadFiles(currentSession);
        } else {
          throw new Error(errorMessage);
        }
      }

      if (!response.ok) {
        throw new Error(await getErrorMessage(response));
      }

      const data = await response.json();

      const tables = data.tables || [];
      const returnedSchema = data.schema || "";

      setLoadedTables(tables);
      setSchema(returnedSchema);

      sessionStorage.setItem(
        TABLES_KEY,
        JSON.stringify(tables)
      );

      sessionStorage.setItem(
        SCHEMA_KEY,
        returnedSchema
      );

      setChat((messages) => [
        ...messages,
        {
          role: "system",
          content:
            `Dataset upload complete\n` +
            `${csvFiles
              .map((file) => `• ${file.name}`)
              .join("\n")}\n\n` +
            (returnedSchema
              ? `Schema overview:\n${returnedSchema}`
              : "The server did not return schema details."),
          time: new Date().toLocaleTimeString(),
        },
      ]);

      setSidebarOpen(false);
    } catch (error) {
      setChat((messages) => [
        ...messages,
        {
          role: "system",
          content: `Upload failed: ${error.message}`,
          time: new Date().toLocaleTimeString(),
        },
      ]);

      window.alert(`Upload failed: ${error.message}`);
    } finally {
      setIsUploading(false);
    }
  };

  // Send a question to F.R.I.D.A.Y.
  const askAgent = async (customQuery) => {
    const query = String(customQuery ?? input).trim();

    if (!query || loading || isUploading) return;

    if (!sessionReady || !sessionRef.current) {
      setChat((messages) => [
        ...messages,
        {
          role: "assistant",
          content:
            "F.R.I.D.A.Y. is connecting. Please wait a moment and try again.",
          time: new Date().toLocaleTimeString(),
        },
      ]);
      return;
    }

    setChat((messages) => [
      ...messages,
      {
        role: "user",
        content: query,
        time: new Date().toLocaleTimeString(),
      },
    ]);

    setInput("");
    setLoading(true);

    try {
      const sendChatRequest = async (currentSession) => {
        return fetch(`${API_BASE}/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Session-ID": currentSession,
          },
          body: JSON.stringify({
            message: query,
            schema,
            userName: "Operator",
          }),
        });
      };

      let response = await sendChatRequest(sessionRef.current);

      if (!response.ok) {
        const errorMessage = await getErrorMessage(response);

        if (isSessionError(response.status, errorMessage)) {
          await recoverSession();

          setChat((messages) => [
            ...messages,
            {
              role: "assistant",
              content:
                "My previous workspace session had expired. I have automatically created a new session, but the backend no longer has your uploaded dataset. Please upload your CSV file again, then repeat your question.",
              time: new Date().toLocaleTimeString(),
            },
          ]);

          return;
        }

        throw new Error(errorMessage);
      }

      const data = await response.json().catch(() => ({}));

      const answer =
        typeof data.answer === "string"
          ? data.answer
          : "No answer was returned.";

      const chart =
        data.chart || extractChartData(answer);

      if (chart) {
        setChartGallery((items) => [
          ...items,
          {
            id: `${Date.now()}-${items.length}`,
            chartData: chart,
            timestamp: new Date().toLocaleTimeString(),
          },
        ]);
      }

      setChat((messages) => [
        ...messages,
        {
          role: "assistant",
          content: answer,
          sql: data.sql || data.executed_sql || null,
          chart,
          time: new Date().toLocaleTimeString(),
        },
      ]);
    } catch (error) {
      setChat((messages) => [
        ...messages,
        {
          role: "assistant",
          content: `I couldn’t complete that request: ${error.message}`,
          time: new Date().toLocaleTimeString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const quickPrompts = [
    {
      icon: "↗",
      label: "Summarize my data",
      query:
        "Summarize the loaded dataset with key metrics and findings.",
    },
    {
      icon: "⌁",
      label: "Find anomalies",
      query:
        "Find anomalies and statistical outliers in numerical columns.",
    },
    {
      icon: "▥",
      label: "Explore relationships",
      query:
        "Analyze correlations and relationships between numerical columns.",
    },
    {
      icon: "▤",
      label: "Generate a chart",
      query:
        "Query the dataset and generate a suitable chart using actual query results. Return a chart JSON block with title, type, labels, and values.",
    },
  ];

  return (
    <div className="app-shell">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@400;500;600;700&display=swap');

        :root {
          color-scheme: dark;
          --bg: #080d15;
          --panel: #0e1724;
          --line: #223349;
          --text: #edf5ff;
          --muted: #8ea2b9;
          --accent: #63d9ff;
          --accent-2: #a7ecff;
          --green: #74e6bd;
        }

        * { box-sizing: border-box; }
        html, body, #root { margin: 0; min-height: 100%; width: 100%; }
        body { background: var(--bg); color: var(--text); font-family: 'DM Sans', sans-serif; }
        button, input { font: inherit; }
        button { cursor: pointer; }
        button:disabled { cursor: not-allowed; opacity: .45; }

        .app-shell {
          min-height: 100vh;
          background:
            radial-gradient(ellipse at 60% -15%, #147bb51c, transparent 45%),
            var(--bg);
        }

        .topbar {
          height: 76px;
          border-bottom: 1px solid var(--line);
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 18px;
          padding: 0 30px;
          background: #080d15e8;
          position: sticky;
          top: 0;
          z-index: 20;
          backdrop-filter: blur(18px);
        }

        .brand { display: flex; align-items: center; gap: 13px; min-width: 0; }
        .brand-mark {
          width: 52px;
          height: 42px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 1px;
          border: 1px solid #45cfff80;
          border-radius: 10px;
          background: linear-gradient(145deg, #12334b, #091522);
          color: #78e2ff;
          font-family: 'Space Grotesk', sans-serif;
          font-size: 16px;
          font-weight: 800;
          letter-spacing: -1.5px;
          box-shadow: 0 0 22px #20c5ff25, inset 0 0 12px #20c5ff12;
          flex-shrink: 0;
        }

        .brand-mark span:nth-child(2) { color: #ffffff; }
        .brand-mark span:nth-child(3) { color: #43bfff; }

        .brand-name { font: 700 16px 'Space Grotesk', sans-serif; letter-spacing: .3px; }
        .brand-subtitle { color: var(--muted); font-size: 10px; margin-top: 4px; letter-spacing: 1.2px; }

        .topbar-actions { display: flex; align-items: center; gap: 9px; }
        .connection { display: flex; align-items: center; gap: 8px; color: #b5c7d8; font-size: 12px; margin-right: 10px; }
        .connection-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--green); box-shadow: 0 0 0 4px #74d9b014; }

        .btn {
          border: 1px solid var(--line);
          color: var(--text);
          background: #122033;
          padding: 10px 13px;
          border-radius: 9px;
          font-size: 12px;
          font-weight: 600;
          transition: .18s ease;
        }

        .btn:hover { border-color: var(--accent); background: #183047; }
        .btn-primary { color: #07121d; background: var(--accent); border-color: var(--accent); }
        .btn-primary:hover { background: var(--accent-2); }
        .btn-quiet { background: transparent; }

        .workspace {
          max-width: 1700px;
          min-height: calc(100vh - 76px);
          margin: 0 auto;
          display: grid;
          grid-template-columns: 290px minmax(0, 1fr);
        }

        .sidebar {
          border-right: 1px solid var(--line);
          padding: 25px 18px;
          display: flex;
          flex-direction: column;
          gap: 24px;
          background: #0b1420b8;
          min-width: 0;
        }

        .section-label {
          color: #8da7bd;
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 1.5px;
          text-transform: uppercase;
          margin-bottom: 12px;
        }

        .upload-card {
          border: 1px dashed #36556c;
          border-radius: 14px;
          padding: 22px 14px 18px;
          text-align: center;
          background: linear-gradient(145deg, #122338, #0d1725);
        }

        .upload-card:hover { border-color: var(--accent); }
        .upload-icon { font-size: 27px; color: var(--accent); margin-bottom: 12px; }
        .upload-title { font-size: 13px; font-weight: 700; margin-bottom: 6px; }
        .upload-note { font-size: 11px; line-height: 1.6; color: var(--muted); margin-bottom: 15px; }
        .file-type { font-size: 10px; color: #728ba1; margin-top: 10px; }

        .loaded-list { margin-top: 17px; display: flex; flex-direction: column; gap: 7px; text-align: left; }
        .loaded-item { display: flex; gap: 8px; background: #10251f; border: 1px solid #285444; border-radius: 8px; color: #a8e6ce; padding: 9px; font-size: 11px; overflow-wrap: anywhere; }

        .schema-panel { border: 1px solid var(--line); border-radius: 12px; background: #0d1724; overflow: hidden; }
        .schema-panel-head { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--line); padding: 12px; color: #c2d4e5; font-size: 11px; font-weight: 700; }
        .schema-body { max-height: 300px; overflow: auto; padding: 12px; }
        .schema-body pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; color: #a8c0d5; font: 11px/1.65 ui-monospace, monospace; }
        .schema-empty { color: #728ba1; font-size: 11px; line-height: 1.65; text-align: center; padding: 20px 5px; }

        .side-tip { border: 1px solid var(--line); border-radius: 12px; padding: 14px; background: #101d2b; }
        .side-tip-title { font-size: 11px; font-weight: 700; margin-bottom: 7px; color: #dcecf8; }
        .side-tip p { margin: 0; color: var(--muted); font-size: 11px; line-height: 1.65; }

        .main-panel { min-width: 0; min-height: calc(100vh - 76px); display: flex; flex-direction: column; }

        .main-heading {
          padding: 28px 32px 21px;
          border-bottom: 1px solid var(--line);
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 20px;
        }

        .eyebrow { color: var(--accent); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; font-weight: 700; }
        .main-heading h1 { font: 600 clamp(22px, 2vw, 29px) 'Space Grotesk', sans-serif; margin: 8px 0 7px; }
        .main-heading p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }

        .mode-switch { display: flex; gap: 3px; border: 1px solid var(--line); border-radius: 10px; padding: 4px; background: #0b1521; flex-shrink: 0; }
        .mode-switch button { border: 0; background: transparent; color: #91a6bb; padding: 8px 11px; border-radius: 7px; font-size: 11px; font-weight: 700; }
        .mode-switch button.active { background: #18354b; color: var(--accent-2); }

        .chat-feed { flex: 1; min-height: 340px; padding: 25px 32px; display: flex; flex-direction: column; gap: 18px; }
        .message { max-width: 1000px; width: 100%; border: 1px solid var(--line); border-radius: 13px; background: #0e1927; overflow: hidden; align-self: flex-start; }
        .message.user { align-self: flex-end; max-width: 760px; background: #122338; border-color: #28516d; }
        .message.system { border-color: #285444; background: #0d1d1a; }

        .message-meta { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px 0; gap: 10px; }
        .message-role { display: flex; align-items: center; gap: 8px; font-size: 10px; letter-spacing: .7px; font-weight: 700; text-transform: uppercase; color: #c2d4e5; }
        .role-icon { display: grid; place-items: center; width: 23px; height: 23px; border-radius: 7px; background: #12384b; color: var(--accent); font-size: 12px; }
        .message-time { color: #728ba1; font-size: 10px; }

        .message-content { padding: 12px 16px 17px; color: #d6e4f1; font-size: 13px; line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }

        .sql-block { margin: 0 16px 16px; border: 1px solid #294259; border-radius: 9px; overflow: hidden; }
        .sql-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; background: #152638; color: #aebfd0; padding: 10px 12px; font-size: 10px; font-weight: 700; letter-spacing: .7px; }
        .sql-head button { border: 0; background: transparent; color: var(--accent); font-size: 10px; }
        .sql-block pre { margin: 0; padding: 14px; background: #09111b; color: #a8e6ce; font: 11px/1.7 ui-monospace, monospace; overflow: auto; }

        .loading-row { display: flex; align-items: center; gap: 11px; color: #c2d7e8; font-size: 12px; padding: 12px 15px; border: 1px solid #294259; border-radius: 10px; background: #101f2e; width: fit-content; }
        .spinner { width: 15px; height: 15px; border: 2px solid #3c627b; border-top-color: var(--accent); border-radius: 50%; animation: spin .8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }

        .quick-area { border-top: 1px solid var(--line); padding: 14px 32px; display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
        .quick-label { color: #8299ad; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; margin-right: 4px; }
        .quick-prompt { border: 1px solid #294259; background: #101c29; color: #bed0df; padding: 8px 11px; border-radius: 999px; font-size: 11px; }
        .quick-prompt:hover { border-color: var(--accent); color: #e2f6ff; }

        .composer-wrap { padding: 0 32px 24px; }
        .composer { display: flex; gap: 10px; padding: 7px; border: 1px solid #345168; border-radius: 14px; background: #101c29; }
        .composer:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px #63d9ff12; }
        .composer input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text); padding: 11px 12px; font-size: 13px; }
        .composer input::placeholder { color: #7890a5; }
        .send-button { min-width: 115px; border: 0; border-radius: 9px; background: var(--accent); color: #07121d; padding: 0 16px; font-size: 12px; font-weight: 700; }

        .dashboard { padding: 28px 32px; }
        .dashboard-header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; margin-bottom: 20px; }
        .dashboard-header h2 { font: 600 22px 'Space Grotesk', sans-serif; margin: 7px 0 5px; }
        .dashboard-header p { margin: 0; color: var(--muted); font-size: 12px; }
        .gallery-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 16px; }
        .gallery-grid .friday-chart { min-width: 0; }
        .gallery-empty { border: 1px dashed #294259; border-radius: 13px; padding: 60px 20px; text-align: center; color: var(--muted); font-size: 12px; line-height: 1.7; }
        .mobile-menu { display: none; }

        @media (max-width: 1000px) {
          .topbar { padding: 0 20px; }
          .workspace { grid-template-columns: 260px minmax(0, 1fr); }
          .sidebar { padding: 22px 15px; }
          .main-heading, .chat-feed, .quick-area { padding-left: 24px; padding-right: 24px; }
          .composer-wrap { padding-left: 24px; padding-right: 24px; }
          .connection { display: none; }
        }

        @media (max-width: 760px) {
          .topbar { height: 66px; padding: 0 15px; }
          .brand-mark { width: 34px; height: 34px; }
          .brand-name { font-size: 14px; }
          .brand-subtitle { font-size: 9px; }
          .topbar-actions .btn-quiet { display: none; }
          .workspace { display: block; min-height: calc(100vh - 66px); }
          .sidebar { display: none; border-right: 0; border-bottom: 1px solid var(--line); }
          .sidebar.open { display: flex; }
          .mobile-menu { display: inline-flex; }
          .main-panel { min-height: calc(100vh - 66px); }
          .main-heading { align-items: flex-start; flex-direction: column; padding: 23px 18px 18px; }
          .mode-switch { align-self: stretch; }
          .mode-switch button { flex: 1; }
          .chat-feed { padding: 20px 14px; }
          .message { max-width: 100%; }
          .quick-area { padding: 13px 14px; }
          .quick-label { width: 100%; }
          .composer-wrap { padding: 0 14px 18px; }
          .send-button { min-width: 78px; padding: 0 10px; }
          .dashboard { padding: 20px 14px; }
          .dashboard-header { align-items: flex-start; flex-direction: column; }
        }

        @media print {
          body, .app-shell { background: white !important; color: black !important; }
          .topbar-actions, .sidebar, .quick-area, .composer-wrap, .mode-switch, .mobile-menu { display: none !important; }
          .workspace { display: block; }
          .main-heading { padding: 15px; }
          .main-heading p, .message-content { color: black !important; }
          .message, .friday-chart, .sql-block { background: white !important; border-color: #ccc !important; break-inside: avoid; }
          .message-meta, .message-content, .sql-block pre { color: black !important; }
        }
      `}</style>

      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-label="ARC logo">
            <span>A</span>
            <span>R</span>
            <span>C</span>
          </div>

          <div>
            <div className="brand-name">
              STARK <span style={{ color: "var(--accent)" }}>A.R.C.</span>
            </div>

            <div className="brand-subtitle">
              F.R.I.D.A.Y. · INTELLIGENCE SYSTEM
            </div>
          </div>
        </div>

        <div className="topbar-actions">
          <div className="connection">
            <span className="connection-dot" />
            {sessionReady
              ? "Workspace session active"
              : "Connecting to F.R.I.D.A.Y."}
          </div>

          <button
            className="btn btn-quiet"
            onClick={() => window.print()}
          >
            Export report ↗
          </button>

          <button
            className="btn mobile-menu"
            onClick={() => setSidebarOpen((open) => !open)}
          >
            {sidebarOpen ? "Close data panel" : "Data panel"}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
          <section>
            <div className="section-label">Data sources</div>

            <div
              className="upload-card"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                handleUpload(event);
              }}
            >
              <div className="upload-icon">↑</div>
              <div className="upload-title">Bring your data in</div>

              <div className="upload-note">
                Drag CSV files here or browse your computer.
              </div>

              <button
                className="btn btn-primary"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading || isUploading || !sessionReady}
              >
                {isUploading ? "Uploading…" : "Choose CSV files"}
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                multiple
                hidden
                onChange={handleUpload}
                disabled={loading || isUploading || !sessionReady}
              />

              <div className="file-type">
                CSV format · Multiple files supported
              </div>

              {loadedTables.length > 0 && (
                <div className="loaded-list">
                  {loadedTables.map((table) => (
                    <div className="loaded-item" key={table}>
                      <span>●</span>
                      <span>{table}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section>
            <div className="section-label">Dataset schema</div>

            <div className="schema-panel">
              <div className="schema-panel-head">
                <span>Schema explorer</span>
                <span>{schema ? "● Loaded" : "○ Waiting"}</span>
              </div>

              <div className="schema-body">
                {schema ? (
                  <pre>{schema}</pre>
                ) : (
                  <div className="schema-empty">
                    Table and column details appear here after uploading a CSV.
                  </div>
                )}
              </div>
            </div>
          </section>

          <div className="side-tip">
            <div className="side-tip-title">
              F.R.I.D.A.Y. recommends
            </div>

            <p>
              Start with a dataset summary, then explore anomalies,
              relationships, trends, and distributions.
            </p>
          </div>
        </aside>

        <main className="main-panel">
          <div className="main-heading">
            <div>
              <div className="eyebrow">
                STARK INDUSTRIES · AI INTERFACE
              </div>

              <h1>Your data. My analysis, Operator.</h1>

              <p>
                Ask questions in plain language. Explore SQL-backed findings
                and interactive visualizations.
              </p>
            </div>

            <div className="mode-switch" aria-label="Workspace view">
              <button
                className={displayMode === "chat" ? "active" : ""}
                onClick={() => setDisplayMode("chat")}
              >
                F.R.I.D.A.Y. chat
              </button>

              <button
                className={displayMode === "gallery" ? "active" : ""}
                onClick={() => setDisplayMode("gallery")}
              >
                Chart gallery{" "}
                {chartGallery.length
                  ? `(${chartGallery.length})`
                  : ""}
              </button>
            </div>
          </div>

          {displayMode === "chat" ? (
            <div className="chat-feed">
              {chat.map((message, index) => (
                <article
                  className={`message ${message.role}`}
                  key={`${message.role}-${index}`}
                >
                  <div className="message-meta">
                    <div className="message-role">
                      <span className="role-icon">
                        {message.role === "user"
                          ? "↗"
                          : message.role === "system"
                            ? "✓"
                            : "✳"}
                      </span>

                      {message.role === "user"
                        ? "Operator"
                        : message.role === "system"
                          ? "Data workspace"
                          : "F.R.I.D.A.Y."}
                    </div>

                    <span className="message-time">
                      {message.time ||
                        (index === 0 ? "SYSTEM ONLINE" : "")}
                    </span>
                  </div>

                  <MessageContent content={message.content} />

                  {message.sql && (
                    <div className="sql-block">
                      <div className="sql-head">
                        <span>EXECUTED SQL</span>

                        <button
                          onClick={() =>
                            navigator.clipboard?.writeText(message.sql)
                          }
                        >
                          Copy SQL
                        </button>
                      </div>

                      <pre>{message.sql}</pre>
                    </div>
                  )}
                </article>
              ))}

              {(loading || isUploading) && (
                <div className="loading-row">
                  <span className="spinner" />

                  {isUploading
                    ? "Preparing your dataset…"
                    : "F.R.I.D.A.Y. is analyzing your request…"}
                </div>
              )}

              <div ref={chatEndRef} />
            </div>
          ) : (
            <div className="dashboard">
              <div className="dashboard-header">
                <div>
                  <div className="eyebrow">
                    SAVED VISUALIZATIONS
                  </div>

                  <h2>Analysis gallery</h2>

                  <p>
                    Review charts generated during your dataset exploration.
                  </p>
                </div>

                <button
                  className="btn btn-quiet"
                  onClick={() => setChartGallery([])}
                  disabled={!chartGallery.length}
                >
                  Clear gallery
                </button>
              </div>

              {chartGallery.length ? (
                <div className="gallery-grid">
                  {chartGallery.map((item) => (
                    <div key={item.id}>
                      <ChartRenderer answer={item.chartData} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="gallery-empty">
                  No charts yet. Ask F.R.I.D.A.Y. to generate a chart from
                  your uploaded dataset.
                </div>
              )}
            </div>
          )}

          {displayMode === "chat" && (
            <>
              <div className="quick-area">
                <span className="quick-label">Quick commands</span>

                {quickPrompts.map((prompt) => (
                  <button
                    className="quick-prompt"
                    key={prompt.label}
                    onClick={() => askAgent(prompt.query)}
                    disabled={loading || isUploading || !sessionReady}
                  >
                    <span
                      style={{
                        color: "var(--accent)",
                        marginRight: 6,
                      }}
                    >
                      {prompt.icon}
                    </span>

                    {prompt.label}
                  </button>
                ))}
              </div>

              <div className="composer-wrap">
                <form
                  className="composer"
                  onSubmit={(event) => {
                    event.preventDefault();
                    askAgent();
                  }}
                >
                  <input
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    placeholder={
                      loading
                        ? "F.R.I.D.A.Y. is analyzing…"
                        : "Ask F.R.I.D.A.Y. about your dataset…"
                    }
                    disabled={loading || isUploading || !sessionReady}
                    aria-label="Ask F.R.I.D.A.Y."
                  />

                  <button
                    className="send-button"
                    type="submit"
                    disabled={
                      loading ||
                      isUploading ||
                      !sessionReady ||
                      !input.trim()
                    }
                  >
                    {loading ? "Working…" : "Execute ↑"}
                  </button>
                </form>

                <div className="composer-hint">
                  Enter to send · Upload CSV files to provide dataset context
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

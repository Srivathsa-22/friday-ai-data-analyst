
import { useEffect, useMemo, useState } from "react";
import Plot from "react-plotly.js";

const PALETTES = {
  Viridis: ["#440154", "#31688e", "#35b779", "#fde725"],
  Plasma: ["#0d0887", "#9c179e", "#ed7953", "#f0f921"],
  Set1: ["#e41a1c", "#377eb8", "#4daf4a", "#984ea3"],
  Set2: ["#66c2a5", "#fc8d62", "#8da0cb", "#e78ac3"],
  "Colorblind-safe": ["#0072B2", "#E69F00", "#009E73", "#CC79A7"],
  Monochrome: ["#d8e6f3", "#a8c4df", "#7398bd", "#456b91"],
};

const CHART_TYPES = [
  "bar",
  "line",
  "scatter",
  "box",
  "histogram",
  "pie",
  "donut",
  "area",
];

function parseJSON(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function extractChart(answer) {
  if (!answer) return null;

  if (typeof answer === "object") {
    return answer.chart || answer.visualization || answer;
  }

  if (typeof answer !== "string") return null;

  const fenced = answer.match(/```(?:chart|json)?\s*([\s\S]*?)```/i);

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

function normalizeType(type) {
  const value = String(type || "bar").toLowerCase().trim();

  const aliases = {
    "bar chart": "bar",
    "horizontal bar": "bar",
    "horizontal bar chart": "bar",
    "line chart": "line",
    "scatter plot": "scatter",
    "box plot": "box",
    "pie chart": "pie",
    "donut chart": "donut",
    doughnut: "donut",
    "area chart": "area",
  };

  return aliases[value] || (CHART_TYPES.includes(value) ? value : "bar");
}

function isHorizontalChart(chart) {
  if (chart.horizontal === true) return true;

  const orientation = String(chart.orientation || "").toLowerCase();

  if (orientation === "h" || orientation === "horizontal") {
    return true;
  }

  const xLabel = String(chart.xLabel || chart.x_label || "").toLowerCase();
  const yLabel = String(chart.yLabel || chart.y_label || "").toLowerCase();

  // Netflix country-count chart: categories on Y, numeric counts on X.
  if (
    xLabel.includes("country") ||
    yLabel.includes("country")
  ) {
    return true;
  }

  if (
    xLabel.includes("title count") &&
    yLabel.includes("country")
  ) {
    return true;
  }

  return false;
}

function normalizeChart(chart) {
  if (!chart || typeof chart !== "object") return null;

  // Plotly-style data array.
  if (
    Array.isArray(chart.data) &&
    chart.data.length &&
    typeof chart.data[0] === "object"
  ) {
    const firstTrace = chart.data[0];

    return {
      ...chart,
      type: normalizeType(
        chart.type || chart.chartType || firstTrace.type || "bar"
      ),
      traces: chart.data,
      horizontal:
        chart.horizontal === true ||
        chart.orientation === "h" ||
        chart.orientation === "horizontal" ||
        firstTrace.orientation === "h",
    };
  }

  // Chart.js-style configuration.
  if (
    chart.data &&
    Array.isArray(chart.data.labels) &&
    Array.isArray(chart.data.datasets)
  ) {
    const labels = chart.data.labels;
    const options = chart.options || {};
    const horizontal = options.indexAxis === "y";

    const traces = chart.data.datasets.map((dataset, index) => {
      const type = normalizeType(dataset.type || chart.type || "bar");
      const values = dataset.data || [];
      const color =
        dataset.borderColor ||
        PALETTES.Viridis[index % PALETTES.Viridis.length];

      if (type === "pie" || type === "donut") {
        return {
          type: "pie",
          labels,
          values,
          name: dataset.label || "Dataset",
          hole: type === "donut" ? 0.52 : 0,
        };
      }

      if (type === "line" || type === "area") {
        return {
          type: "scatter",
          mode: "lines+markers",
          x: labels,
          y: values,
          name: dataset.label || "Dataset",
          fill: type === "area" ? "tozeroy" : "none",
          line: { color, width: 2.5 },
        };
      }

      if (type === "scatter") {
        return {
          type: "scatter",
          mode: "markers",
          x: labels,
          y: values,
          name: dataset.label || "Dataset",
        };
      }

      return {
        type: "bar",
        x: horizontal ? values : labels,
        y: horizontal ? labels : values,
        orientation: horizontal ? "h" : "v",
        name: dataset.label || `Dataset ${index + 1}`,
      };
    });

    return {
      ...chart,
      type: normalizeType(chart.type || "bar"),
      traces,
      horizontal,
      title: chart.title || options.plugins?.title?.text,
      xLabel: horizontal
        ? scalesTitle(options, "x", "Title Count")
        : "",
      yLabel: horizontal
        ? scalesTitle(options, "y", "Country")
        : "",
      showLegend: options.plugins?.legend?.display !== false,
      showValues: true,
      barmode: "group",
    };
  }

  const type = normalizeType(chart.type || chart.chartType || "bar");

  return {
    ...chart,
    type,
    horizontal:
      type === "bar" ? isHorizontalChart(chart) : false,
  };
}

function scalesTitle(options, axis, fallback) {
  return options.scales?.[axis]?.title?.text || fallback;
}

function makeTraces(chart, selectedType, palette) {
  const colors = PALETTES[palette] || PALETTES.Viridis;
  const type = normalizeType(selectedType);

  if (Array.isArray(chart.traces) && chart.traces.length) {
    return chart.traces.map((trace, index) => {
      const color = colors[index % colors.length];

      const labels = trace.labels || trace.x || [];
      const values = trace.values || trace.y || [];

      if (type === "pie" || type === "donut") {
        return {
          type: "pie",
          labels,
          values,
          name: trace.name || "Dataset",
          hole: type === "donut" ? 0.52 : 0,
          marker: { colors },
          textinfo: "label+value",
        };
      }

      if (type === "bar") {
        const horizontal =
          chart.horizontal === true ||
          chart.orientation === "h" ||
          chart.orientation === "horizontal" ||
          trace.orientation === "h";

        const x = trace.x || (horizontal ? values : labels);
        const y = trace.y || (horizontal ? labels : values);

        const numericValues = horizontal ? x : y;

        return {
          type: "bar",
          x,
          y,
          orientation: horizontal ? "h" : "v",
          name: trace.name || chart.seriesName || "Title Count",
          marker: { color },
          text:
            chart.showValues === false
              ? undefined
              : numericValues.map(String),
          textposition: "outside",
          cliponaxis: false,
        };
      }

      if (type === "line" || type === "area") {
        return {
          type: "scatter",
          mode: "lines+markers",
          x: trace.x || labels,
          y: trace.y || values,
          name: trace.name || `Dataset ${index + 1}`,
          fill: type === "area" ? "tozeroy" : "none",
          line: { color, width: 2.5 },
          marker: { color },
        };
      }

      if (type === "scatter") {
        return {
          type: "scatter",
          mode: "markers",
          x: trace.x || labels,
          y: trace.y || values,
          name: trace.name || `Dataset ${index + 1}`,
          marker: { color, size: 9 },
        };
      }

      if (type === "histogram") {
        return {
          type: "histogram",
          x: values.length ? values : labels,
          name: trace.name || "Dataset",
          marker: { color },
          nbinsx: chart.bins || 20,
        };
      }

      if (type === "box") {
        return {
          type: "box",
          y: values,
          name: trace.name || `Dataset ${index + 1}`,
          boxpoints:
            chart.showOutliers === false ? false : "outliers",
          boxmean: chart.showMean ? "sd" : false,
          marker: { color },
        };
      }

      return {
        ...trace,
        type: "scatter",
        mode: "lines+markers",
        x: trace.x || labels,
        y: trace.y || values,
        marker: { color },
        line: { color, width: 2.5 },
      };
    });
  }

  const labels = chart.labels || [];
  const values = chart.values || [];

  if (type === "pie" || type === "donut") {
    return [
      {
        type: "pie",
        labels,
        values,
        hole: type === "donut" ? 0.52 : 0,
        marker: { colors },
        textinfo: "label+value",
      },
    ];
  }

  if (type === "bar") {
    const horizontal = isHorizontalChart(chart);

    const x = horizontal
      ? values
      : chart.x || labels;

    const y = horizontal
      ? labels
      : chart.y || values;

    const numericValues = horizontal ? x : y;

    return [
      {
        type: "bar",
        x,
        y,
        orientation: horizontal ? "h" : "v",
        name: chart.seriesName || "Title Count",
        marker: { color: colors[1] },
        text:
          chart.showValues === false
            ? undefined
            : numericValues.map(String),
        textposition: "outside",
        cliponaxis: false,
      },
    ];
  }

  if (type === "histogram") {
    return [
      {
        type: "histogram",
        x: values,
        marker: { color: colors[1] },
        nbinsx: chart.bins || 20,
      },
    ];
  }

  if (type === "box") {
    return (chart.groups || []).map((group, index) => ({
      type: "box",
      name: group.name || `Group ${index + 1}`,
      y: group.values || [],
      boxpoints:
        chart.showOutliers === false ? false : "outliers",
      boxmean: chart.showMean ? "sd" : false,
      marker: { color: colors[index % colors.length] },
    }));
  }

  if (type === "scatter") {
    return [
      {
        type: "scatter",
        mode: chart.mode || "markers",
        x: chart.x || labels,
        y: chart.y || values,
        marker: { color: colors[1], size: 9 },
      },
    ];
  }

  return [
    {
      type: "scatter",
      mode: "lines+markers",
      x: chart.x || labels,
      y: chart.y || values,
      name: chart.seriesName || "Dataset",
      fill: type === "area" ? "tozeroy" : "none",
      line: { color: colors[1], width: 2.5 },
      marker: { color: colors[1] },
    },
  ];
}

export default function ChartRenderer({ answer }) {
  const chart = useMemo(() => {
    const extracted = extractChart(answer);
    return extracted ? normalizeChart(extracted) : null;
  }, [answer]);

  const [typeOverride, setTypeOverride] = useState("");
  const [palette, setPalette] = useState("Viridis");
  const [theme, setTheme] = useState("dark");
  const [showGrid, setShowGrid] = useState(true);
  const [showLegend, setShowLegend] = useState(true);
  const [logScale, setLogScale] = useState(false);

  useEffect(() => {
    if (!chart) return;

    setTypeOverride("");
    setShowLegend(chart.showLegend ?? true);
    setLogScale(false);
  }, [chart]);

  if (!chart) return null;

  const type = normalizeType(
    typeOverride || chart.type || chart.chartType || "bar"
  );

  const horizontal =
    type === "bar" && isHorizontalChart(chart);

  const traces = makeTraces(chart, type, palette);

  const dark = theme === "dark";
  const isPie = type === "pie" || type === "donut";

  const layout = {
    title: {
      text: chart.title || "F.R.I.D.A.Y. — Data Visualization",
      font: {
        color: dark ? "#e8f4ff" : "#182230",
        size: 17,
      },
      x: 0.02,
      xanchor: "left",
    },

    paper_bgcolor: dark ? "#071321" : "#ffffff",
    plot_bgcolor: dark ? "#071321" : "#ffffff",

    font: {
      color: dark ? "#c7d8e8" : "#334155",
    },

    
xaxis: {
  title: horizontal
    ? chart.xLabel || "Title Count"
    : chart.xLabel || chart.x_label || "",
  showgrid: showGrid && !isPie,
  gridcolor: dark ? "#1c3448" : "#e2e8f0",
  automargin: true,
  type: horizontal && logScale ? "log" : "linear",
  autorange: true,
  rangemode: horizontal && !logScale ? "tozero" : undefined,
  zeroline: false,
  fixedrange: false
},

yaxis: {
  title: horizontal
    ? chart.yLabel || "Country"
    : chart.yLabel || chart.y_label || "",
  type: horizontal ? "category" : (logScale ? "log" : "linear"),
  showgrid: showGrid && !isPie && !horizontal,
  gridcolor: dark ? "#1c3448" : "#e2e8f0",
  automargin: true,
  autorange: horizontal ? "reversed" : true,
  zeroline: false,
  fixedrange: false
},

    showlegend: showLegend && !isPie,

    legend: {
      orientation: "h",
      y: -0.22,
    },

    margin: {
      l: horizontal ? 145 : 65,
      r: horizontal ? 85 : 25,
      t: 65,
      b: 85,
    },

    autosize: true,
    barmode: chart.barmode || "group",
    hovermode: "closest",
  };

  return (
    <section className="friday-chart">
      <div className="chart-toolbar">
        <label>
          Chart type
          <select
            value={type}
            onChange={(e) => setTypeOverride(e.target.value)}
          >
            {CHART_TYPES.map((item) => (
              <option value={item} key={item}>
                {item.charAt(0).toUpperCase() + item.slice(1)}
              </option>
            ))}
          </select>
        </label>

        <label>
          Palette
          <select
            value={palette}
            onChange={(e) => setPalette(e.target.value)}
          >
            {Object.keys(PALETTES).map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>

        <label>
          Theme
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value)}
          >
            <option value="dark">Stark Dark</option>
            <option value="light">Light</option>
          </select>
        </label>

        <label className="chart-check">
          <input
            type="checkbox"
            checked={showGrid}
            onChange={(e) => setShowGrid(e.target.checked)}
          />
          Grid
        </label>

        <label className="chart-check">
          <input
            type="checkbox"
            checked={showLegend}
            onChange={(e) => setShowLegend(e.target.checked)}
          />
          Legend
        </label>

        <label className="chart-check">
          <input
            type="checkbox"
            checked={logScale}
            onChange={(e) => setLogScale(e.target.checked)}
          />
          Log Y
        </label>
      </div>

      <div className="chart-canvas">
        <Plot
          data={traces}
          layout={layout}
          config={{
            responsive: true,
            displaylogo: false,
            scrollZoom: true,
            toImageButtonOptions: {
              format: "png",
              filename: "stark-arc-chart",
              scale: 2,
            },
            modeBarButtonsToRemove: [
              "select2d",
              "lasso2d",
            ],
          }}
          useResizeHandler
          style={{
            width: "100%",
            height: "430px",
          }}
        />
      </div>
    </section>
  );
}

import React from "react";

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            padding: 24,
            margin: 20,
            background: "#fff",
            border: "1px solid #d3dde4",
            borderRadius: 6,
            color: "#182026",
            fontFamily: "sans-serif",
          }}
        >
          <h3 style={{ color: "#db3737", marginTop: 0 }}>An error occurred in this view</h3>
          <p style={{ color: "#182026", fontSize: 13, fontWeight: "bold" }}>
            {this.state.error?.message || "An unexpected error occurred."}
          </p>
          {this.state.error?.stack && (
            <details style={{ marginBottom: 12 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, color: "#5c7080", fontWeight: 600 }}>
                Technical Stack Trace
              </summary>
              <pre style={{ color: "#5c7080", fontSize: 11, whiteSpace: "pre-wrap", background: "#f5f8fa", padding: 10, borderRadius: 4, maxHeight: 250, overflowY: "auto", marginTop: 6 }}>
                {this.state.error.stack}
              </pre>
            </details>
          )}
          <button
            onClick={() => this.setState({ hasError: false, error: null })}
            style={{
              padding: "6px 14px",
              background: "#106ba3",
              color: "#fff",
              border: "none",
              borderRadius: 4,
              cursor: "pointer",
              fontWeight: 600,
            }}
          >
            Retry
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

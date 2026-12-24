import { useState } from "react";
import { Activity, ArrowRight, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useNavigate } from "react-router-dom";

const API_BASE = import.meta.env.DEV ? "http://localhost:5003/api/auth" : "/api/auth";
const bars = [23, 31, 26, 42, 38, 50, 46, 66, 59, 74, 67, 92, 80, 96];

export default function AuthPage() {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const signingUp = mode === "signup";

  function changeMode(next) {
    setMode(next);
    setError("");
    setShowPassword(false);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Authentication failed. Check your details and try again.");
        return;
      }
      if (data.accessToken) localStorage.setItem("accessToken", data.accessToken);
      if (data.apiKey) localStorage.setItem("apiKey", data.apiKey);
      navigate("/dashboard", { replace: true });
    } catch {
      setError("Could not reach the authentication service. Try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-layout">
      <div className="auth-story">
        <div className="brand"><span className="brand-mark"><Activity size={21} /></span> Event Analytics</div>
        <div className="auth-story-copy">
          <h2>See what happens in your product.</h2>
          <p>Track events, compare periods, and follow recent activity from one dashboard.</p>
        </div>
        <div className="auth-bars" aria-hidden="true">
          {bars.map((height, index) => <span key={index} style={{ height: `${height}%` }} />)}
        </div>
      </div>
      <div className="auth-form-area">
        <section className="auth-form" aria-labelledby="auth-title">
          <div className="segments" role="group" aria-label="Authentication mode">
            <button type="button" disabled={loading} aria-pressed={!signingUp} onClick={() => changeMode("login")}>Sign in</button>
            <button type="button" disabled={loading} aria-pressed={signingUp} onClick={() => changeMode("signup")}>Create account</button>
          </div>
          <h1 id="auth-title">{signingUp ? "Create your account" : "Sign in to your dashboard"}</h1>
          <form onSubmit={handleSubmit}>
            <label htmlFor="email">Email address</label>
            <input id="email" name="email" type="email" autoComplete="email" placeholder="you@company.com" value={email}
              onChange={(event) => setEmail(event.target.value)} required />
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input id="password" name="password" type={showPassword ? "text" : "password"}
                autoComplete={signingUp ? "new-password" : "current-password"} value={password}
                onChange={(event) => setPassword(event.target.value)} required />
              <button type="button" aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {error && <p className="notice" role="alert">{error}</p>}
            <button className="submit" type="submit" disabled={loading}>
              {loading ? "Please wait…" : signingUp ? "Create account" : "Sign in"}
              {loading ? <LoaderCircle size={18} className="spinner" /> : <ArrowRight size={18} />}
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
} from "firebase/auth";
import { firebaseAuth } from "@/lib/firebase";
import { authErrorMessage, isUnknownAccountError } from "@/lib/auth-errors";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // Ref guard, not the busy state: two submits in one tick both
  // saw busy=false (state had not flushed) and fired two auth
  // calls; every other guarded action here already uses a ref.
  const busyRef = useRef(false);
  const router = useRouter();

  // Already signed in: showing the form again let a second submit
  // silently switch accounts instead of going to the dashboard.
  useEffect(() => {
    const unsub = onAuthStateChanged(firebaseAuth(), (u) => {
      if (u) router.replace("/dashboard");
    });
    return unsub;
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // The disabled button does not stop Enter-key resubmits.
    if (busyRef.current) return;
    busyRef.current = true;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const auth = firebaseAuth();
      // A pasted email often carries surrounding spaces, which
      // Firebase rejects as invalid; the password is not trimmed.
      const trimmedEmail = email.trim();
      if (mode === "in") {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      } else {
        await createUserWithEmailAndPassword(auth, trimmedEmail, password);
      }
      router.push("/dashboard");
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function resetPassword() {
    // There was no reset path at all: a forgotten password locked
    // the owner out of their boards permanently. The answer is
    // identical whether or not the email has an account.
    if (busyRef.current) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("Enter your email above, then choose Forgot password.");
      return;
    }
    busyRef.current = true;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await sendPasswordResetEmail(firebaseAuth(), trimmedEmail);
      setNotice("If an account exists for that email, a password reset link is on its way.");
    } catch (err) {
      if (isUnknownAccountError(err)) {
        setNotice("If an account exists for that email, a password reset link is on its way.");
      } else {
        setError(authErrorMessage(err));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="wrap">
      <div className="card auth-card">
        <h1>FeedLoop</h1>
        <p className="sub">
          {mode === "in" ? "Sign in to manage your feedback boards." : "Create your account to get started."}
        </p>
        {error && <div className="toast err" role="alert">{error}</div>}
        {notice && <div className="toast" role="status">{notice}</div>}
        <form onSubmit={submit}>
          <label className="lbl" htmlFor="login-email">Email</label>
          <input
            id="login-email"
            className="input" type="email" required value={email}
            onChange={(e) => setEmail(e.target.value)} autoComplete="email"
            autoCapitalize="none" autoCorrect="off" spellCheck={false}
          />
          <label className="lbl" htmlFor="login-password">Password</label>
          <input
            id="login-password"
            className="input" type={showPassword ? "text" : "password"} required value={password}
            // Firebase's 6-character minimum only surfaced after a
            // round-trip; state it up front on sign-up.
            minLength={mode === "up" ? 6 : undefined}
            aria-describedby={mode === "up" ? "login-password-hint" : undefined}
            onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "in" ? "current-password" : "new-password"}
          />
          <div className="auth-switch" style={{ textAlign: "left", marginTop: 6 }}>
            <button type="button" aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
              {showPassword ? "Hide password" : "Show password"}
            </button>
          </div>
          {mode === "up" && (
            <p id="login-password-hint" className="sub" style={{ marginTop: 6 }}>
              At least 6 characters.
            </p>
          )}
          <div style={{ height: 18 }} />
          <button className="btn btn-accent" style={{ width: "100%" }} disabled={busy}>
            {busy ? "…" : mode === "in" ? "Sign in" : "Create account"}
          </button>
        </form>
        {mode === "in" && (
          <div className="auth-switch">
            <button type="button" disabled={busy} onClick={resetPassword}>
              Forgot password?
            </button>
          </div>
        )}
        <div className="auth-switch">
          <button type="button" disabled={busy} onClick={() => { setMode(mode === "in" ? "up" : "in"); setShowPassword(false); setError(""); setNotice(""); }}>
            {mode === "in" ? "New here? Create an account" : "Already have an account? Sign in"}
          </button>
        </div>
      </div>
    </div>
  );
}

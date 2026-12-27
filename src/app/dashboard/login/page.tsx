"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
} from "firebase/auth";
import { firebaseAuth } from "@/lib/firebase";
import { authErrorMessage } from "@/lib/auth-errors";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
    if (busy) return;
    setError("");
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
        {error && <div className="toast err">{error}</div>}
        <form onSubmit={submit}>
          <label className="lbl">Email</label>
          <input
            className="input" type="email" required value={email}
            onChange={(e) => setEmail(e.target.value)} autoComplete="email"
          />
          <label className="lbl">Password</label>
          <input
            className="input" type="password" required value={password}
            onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "in" ? "current-password" : "new-password"}
          />
          <div style={{ height: 18 }} />
          <button className="btn btn-accent" style={{ width: "100%" }} disabled={busy}>
            {busy ? "…" : mode === "in" ? "Sign in" : "Create account"}
          </button>
        </form>
        <div className="auth-switch">
          <button type="button" disabled={busy} onClick={() => { setMode(mode === "in" ? "up" : "in"); setError(""); }}>
            {mode === "in" ? "New here? Create an account" : "Already have an account? Sign in"}
          </button>
        </div>
      </div>
    </div>
  );
}

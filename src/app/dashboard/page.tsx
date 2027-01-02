"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import {
  addDoc,
  collection,
  getDocs,
  query,
  serverTimestamp,
  where,
} from "firebase/firestore";
import { firebaseAuth, firebaseDb, newPublicKey } from "@/lib/firebase";
import { normalizeProject } from "@/lib/project";
import { compareProjects } from "@/lib/dashboard";
import { capGraphemes, cleanTitle } from "@/lib/public-api-helpers";
import type { Project } from "@/lib/types";

export default function DashboardHome() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const loadGen = useRef(0);
  const loadedUid = useRef<string | null>(null);
  const createInFlight = useRef(false);
  const signOutInFlight = useRef(false);
  const router = useRouter();

  useEffect(() => {
    const unsub = onAuthStateChanged(firebaseAuth(), async (u) => {
      // Generation guard: a slow load for the previous account
      // must not overwrite the current account's list, and a
      // user switch must not flash the previous user's projects.
      const gen = ++loadGen.current;
      if (!u) { router.push("/dashboard/login"); return; }
      if (loadedUid.current !== u.uid) {
        loadedUid.current = u.uid;
        setProjects([]);
        setError("");
        setLoading(true);
      }
      setUser(u);
      try {
        const snap = await getDocs(
          query(collection(firebaseDb(), "projects"), where("owner_id", "==", u.uid))
        );
        if (loadGen.current !== gen) return;
        const list: Project[] = snap.docs.map((d) => normalizeProject(d.id, d.data()));
        list.sort(compareProjects);
        setProjects(list);
      } catch {
        if (loadGen.current !== gen) return;
        // A rejected query (offline, rules) left the page on
        // "Loading…" forever with an unhandled rejection.
        setError("Could not load your projects. Check your connection and reload.");
      } finally {
        if (loadGen.current === gen) setLoading(false);
      }
    });
    return unsub;
  }, [router]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    // Ref guard, not the creating state: two Enter presses in one
    // tick both saw creating=false and created two projects.
    // cleanTitle, not trim: a bidi-only name passed trim and
    // created a project that reads back nameless everywhere.
    const cleanName = cleanTitle(name, 80);
    if (!user || createInFlight.current) return;
    if (!cleanName) {
      setError("Project name cannot be blank.");
      return;
    }
    createInFlight.current = true;
    setCreating(true);
    setError("");
    try {
      const ref = await addDoc(collection(firebaseDb(), "projects"), {
        name: cleanName,
        owner_id: user.uid,
        public_key: newPublicKey(),
        accent_color: "#111111",
        widget_position: "bottom-right",
        theme: "light",
        language: "en",
        hide_badge: false,
        // Server clock: a fast owner clock dated projects in
        // the future and pinned them atop the list.
        created_at: serverTimestamp(),
      });
      // Only clear the submitted name: text typed for the next
      // project while this create was in flight was wiped.
      setName((v) => (v === name ? "" : v));
      router.push(`/dashboard/${ref.id}`);
    } catch {
      // Without this, a failed create left the button stuck on "…"
      // (setCreating(false) was after the await) with no explanation.
      setError("Could not create the project. Check your connection and try again.");
    } finally {
      createInFlight.current = false;
      setCreating(false);
    }
  }

  async function doSignOut() {
    // Ref guard like create: a double-click in one tick both saw
    // signingOut=false and fired two sign-outs.
    if (signOutInFlight.current) return;
    signOutInFlight.current = true;
    setSigningOut(true);
    try {
      await signOut(firebaseAuth());
      router.push("/dashboard/login");
    } catch {
      // Unhandled rejection left the button looking dead with no
      // explanation while the session was still alive.
      setError("Could not sign out. Check your connection and try again.");
      signOutInFlight.current = false;
      setSigningOut(false);
    }
  }

  if (loading) return <div className="dash-wrap"><p role="status">Loading…</p></div>;

  return (
    <div className="dash-wrap">
      <div className="dash-top">
        <h1>Your projects</h1>
        <span className="spacer" />
        <button className="mini-btn" disabled={signingOut} onClick={doSignOut}>{signingOut ? "Signing out…" : "Sign out"}</button>
      </div>

      {error && <div className="toast err" role="alert">{error}</div>}

      <div className="card" style={{ marginBottom: 24 }}>
        <form onSubmit={create} style={{ display: "flex", gap: 10 }}>
          <input
            className="input"
            aria-label="New project name"
            placeholder="My awesome product"
            value={name}
            onChange={(e) => setName(capGraphemes(e.target.value, 80))}
          />
          <button className="btn btn-accent btn-sm" disabled={creating || !cleanTitle(name, 80)}>
            {creating ? "…" : "New project"}
          </button>
        </form>
      </div>

      {projects.length === 0 && !error ? (
        <div className="empty">No projects yet. Create one to get your install snippet.</div>
      ) : projects.length > 0 ? (
        <div className="proj-grid">
          {projects.map((p) => (
            <div className="proj-card" key={p.id}>
              <h3>{p.name || "Untitled project"}</h3>
              <div className="meta">
                <code style={{ fontSize: 12 }}>{p.public_key || "no public key"}</code>
              </div>
              <div className="row">
                <a className="btn btn-sm" aria-label={`Open ${p.name || "untitled project"}`} href={`/dashboard/${p.id}`}>Open</a>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

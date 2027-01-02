"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { firebaseAuth, firebaseDb, appUrl } from "@/lib/firebase";
import { formatDateLabel, formatDateTimeLabel } from "@/lib/time";
import { installSnippet, normalizeProject, normalizeSettings, settingsDirty } from "@/lib/project";
import { chunked, FIRESTORE_BATCH_LIMIT, FIRESTORE_IN_LIMIT } from "@/lib/batch";
import { canLinkToChangelog, compareChangelog, compareSuggestions, mergeNotes, publicChangelogEntry, publicNote, publicSuggestion, resolveNewsLink } from "@/lib/public-rows";
import { copyText, createLatestWins, isDeleteConfirmed, nextRoadmapStatus, nextTabIndex, suggestionsCsv } from "@/lib/dashboard";
import { capGraphemes, cleanStr, cleanTitle } from "@/lib/public-api-helpers";
import { ROADMAP_STATUSES, STATUSES, type ChangelogEntry, type InternalNote, type Project, type Status, type Suggestion } from "@/lib/types";

type Tab = "suggestions" | "roadmap" | "changelog" | "settings";

const STATUS_ORDER: Status[] = ["open", "planned", "in_progress", "launched", "discarded"];

export default function ProjectDetail() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [entries, setEntries] = useState<ChangelogEntry[]>([]);
  const [notes, setNotes] = useState<Record<string, InternalNote[]>>({});
  const [openNotes, setOpenNotes] = useState<Record<string, boolean>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<Tab>("suggestions");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");

  // changelog form
  const [newsTitle, setNewsTitle] = useState("");
  const [newsBody, setNewsBody] = useState("");
  const [newsLink, setNewsLink] = useState("");

  // settings form
  const [form, setForm] = useState({ name: "", accent_color: "#111111", widget_position: "bottom-right", theme: "light", language: "en", hide_badge: false });
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publishInFlight = useRef(false);
  const noteInFlight = useRef<Set<string>>(new Set());
  const notesLoaded = useRef<Set<string>>(new Set());
  const notesFetching = useRef<Set<string>>(new Set());
  const statusSeq = useRef(createLatestWins());
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deleteInFlight = useRef(false);
  const rowDeleteInFlight = useRef<Set<string>>(new Set());
  const [deletingRows, setDeletingRows] = useState<Set<string>>(new Set());
  const loadGen = useRef(0);
  const loadedUid = useRef<string | null>(null);

  const load = useCallback(async () => {
    // Generation guard: navigating to another project (or an
    // account switch) while a load is in flight let the stale
    // load overwrite the new project, and its settings form
    // could then save into the new project id.
    const gen = ++loadGen.current;
    try {
    const db = firebaseDb();
    const projSnap = await getDoc(doc(db, "projects", id));
    if (loadGen.current !== gen) return;
    if (!projSnap.exists()) { router.push("/dashboard"); return; }
    const proj = normalizeProject(projSnap.id, projSnap.data());
    setProject(proj);
    setForm({
      name: proj.name,
      accent_color: proj.accent_color,
      widget_position: proj.widget_position,
      theme: proj.theme,
      language: proj.language,
      hide_badge: proj.hide_badge,
    });
    const [sgSnap, neSnap] = await Promise.all([
      getDocs(query(collection(db, "suggestions"), where("project_id", "==", id))),
      getDocs(query(collection(db, "changelog_entries"), where("project_id", "==", id))),
    ]);
    if (loadGen.current !== gen) return;
    // Same normalisation as the public API: hand-edited documents
    // must not put NaN votes or a non-string title into the dashboard
    // sort/render (the casts here trusted stored types blindly).
    const sg: Suggestion[] = sgSnap.docs.map((d) => ({
      ...publicSuggestion(d.id, d.data()),
      project_id: id,
    }));
    sg.sort(compareSuggestions);
    setSuggestions(sg);
    const ne: ChangelogEntry[] = neSnap.docs.map((d) => ({
      ...publicChangelogEntry(d.id, d.data()),
      project_id: id,
      suggestion_id: typeof d.data().suggestion_id === "string" ? d.data().suggestion_id : null,
    }));
    ne.sort(compareChangelog);
    setEntries(ne);
    setLoading(false);
    } catch (err) {
      // A superseded load's failure must not error the new page.
      if (loadGen.current === gen) throw err;
    }
  }, [id, router]);

  // Reset per-project state the moment the id changes, before
  // the auth callback reloads: the old project must not stay
  // rendered (or actionable) under the new id.
  useEffect(() => {
    loadGen.current += 1;
    setProject(null);
    setSuggestions([]);
    setEntries([]);
    setNotes({});
    setOpenNotes({});
    setNoteDrafts({});
    // The whole changelog draft, not just its link: a title/body
    // typed for the previous project stayed in the form and could
    // be published into this one. Tab and settings form reset too,
    // so the new project never opens on the old one's Settings.
    setNewsTitle("");
    setNewsBody("");
    setNewsLink("");
    setTab("suggestions");
    setForm({ name: "", accent_color: "#111111", widget_position: "bottom-right", theme: "light", language: "en", hide_badge: false });
    setDeleteConfirm("");
    setSaved(false);
    setCopied(false);
    setActionError("");
    setLoadError("");
    setLoading(true);
    notesLoaded.current.clear();
    notesFetching.current.clear();
  }, [id]);

  useEffect(() => {
    const unsub = onAuthStateChanged(firebaseAuth(), (u) => {
      if (!u) { router.push("/dashboard/login"); return; }
      if (loadedUid.current !== u.uid) {
        loadedUid.current = u.uid;
        setLoading(true);
      }
      setUser(u);
      // A permission-denied getDoc (someone else's project id, or a
      // stale link) rejected unhandled and left "Loading…" forever.
      load().catch(() => {
        setLoadError("Could not load this project. It may not exist, or you may not have access to it.");
        setLoading(false);
      });
    });
    return unsub;
  }, [load, router]);

  useEffect(() => () => {
    if (savedTimer.current) clearTimeout(savedTimer.current);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  const dirty = project ? settingsDirty(form, project) : false;
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  // Reload / tab close with unsaved settings edits discarded
  // them silently; the browser prompt is the only guard there.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  function switchTab(next: Tab): boolean {
    // Leaving Settings with unsaved edits: warn instead of
    // silently keeping a form the owner thinks was saved.
    if (tab === "settings" && next !== "settings" && dirty &&
        !confirm("You have unsaved settings changes. Leave without saving?")) {
      return false;
    }
    setTab(next);
    return true;
  }

  async function copySnippet(text: string) {
    const ok = await copyText(text, {
      writeText: navigator.clipboard?.writeText?.bind(navigator.clipboard),
      // Legacy path for insecure origins / denied permission:
      // select from a temporary textarea and execCommand("copy").
      fallbackCopy: (t) => {
        const ta = document.createElement("textarea");
        ta.value = t;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          return document.execCommand("copy");
        } finally {
          ta.remove();
        }
      },
    });
    if (ok) {
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    } else {
      setActionError("Could not copy the snippet. Select it and copy manually.");
    }
  }

  async function setStatus(suggId: string, status: Status) {
    setActionError("");
    const token = statusSeq.current.begin(suggId);
    const prev = suggestions.find((x) => x.id === suggId)?.status;
    // Optimistic: roadmap double-click read the pre-move status
    // twice and moved one stage instead of two. Latest-wins
    // keeps an out-of-order response from overwriting a newer
    // choice; a failed newest attempt rolls back.
    setSuggestions((p) => p.map((x) => (x.id === suggId ? { ...x, status } : x)));
    try {
      await updateDoc(doc(firebaseDb(), "suggestions", suggId), { status });
    } catch {
      if (!statusSeq.current.isLatest(suggId, token)) return;
      if (prev) {
        setSuggestions((p) =>
          p.map((x) => (x.id === suggId && x.status === status ? { ...x, status: prev } : x))
        );
      }
      setActionError("Could not update the status. Check your connection and try again.");
    }
  }

  // Votes and internal notes key off suggestion_id; deleting the
  // suggestion (or the whole project) left them orphaned forever,
  // despite the danger-zone copy promising notes are removed.
  async function deleteSuggestionChildren(suggIds: string[]) {
    const db = firebaseDb();
    const refs = [];
    for (const idChunk of chunked(suggIds, FIRESTORE_IN_LIMIT)) {
      const [voteSnap, noteSnap] = await Promise.all([
        getDocs(query(collection(db, "votes"), where("suggestion_id", "in", idChunk))),
        getDocs(query(collection(db, "internal_notes"), where("suggestion_id", "in", idChunk))),
      ]);
      refs.push(...voteSnap.docs.map((d) => d.ref), ...noteSnap.docs.map((d) => d.ref));
    }
    for (const chunk of chunked(refs, FIRESTORE_BATCH_LIMIT)) {
      const batch = writeBatch(db);
      chunk.forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
  }

  async function removeSuggestion(suggId: string) {
    // Double-click opened two confirms and ran concurrent child
    // deletions for the same suggestion.
    if (rowDeleteInFlight.current.has(suggId)) return;
    if (!confirm("Delete this suggestion?")) return;
    rowDeleteInFlight.current.add(suggId);
    setDeletingRows((p) => new Set(p).add(suggId));
    setActionError("");
    try {
      await deleteSuggestionChildren([suggId]);
      await deleteDoc(doc(firebaseDb(), "suggestions", suggId));
      setSuggestions((p) => p.filter((x) => x.id !== suggId));
    } catch {
      setActionError("Could not delete the suggestion. Check your connection and try again.");
    } finally {
      rowDeleteInFlight.current.delete(suggId);
      setDeletingRows((p) => { const n = new Set(p); n.delete(suggId); return n; });
    }
  }

  async function toggleNotes(suggId: string) {
    const open = !openNotes[suggId];
    setOpenNotes((p) => ({ ...p, [suggId]: open }));
    // Loaded flag, not list presence: adding a note while the
    // fetch is in flight creates a local list, which used to count
    // as "loaded" and hide every existing note behind a count of 1.
    // Refetch on every reopen (merge keeps local additions): the
    // loaded flag alone meant a teammate's later notes never
    // appeared until a full page reload.
    if (open && !notesFetching.current.has(suggId)) {
      notesFetching.current.add(suggId);
      setActionError("");
      try {
      const snap = await getDocs(
        query(collection(firebaseDb(), "internal_notes"), where("suggestion_id", "==", suggId))
      );
      const list: InternalNote[] = snap.docs.map((d) => publicNote(d.id, suggId, d.data()));
      notesLoaded.current.add(suggId);
      setNotes((p) => ({ ...p, [suggId]: mergeNotes(list, p[suggId]) }));
      } catch {
        setActionError("Could not load notes. Check your connection and try again.");
      } finally {
        notesFetching.current.delete(suggId);
      }
    }
  }

  async function addNote(suggId: string) {
    const draft = noteDrafts[suggId] || "";
    // Canonicalise like publicNote reads it back: control/bidi
    // characters stored raw rendered in the notes box.
    const body = cleanStr(draft, 2000);
    // Enter + click (or double Enter) posted the note twice.
    if (!body || !user || noteInFlight.current.has(suggId)) return;
    noteInFlight.current.add(suggId);
    setActionError("");
    try {
    const ref = await addDoc(collection(firebaseDb(), "internal_notes"), {
      suggestion_id: suggId,
      author_id: user.uid,
      body,
      created_at: serverTimestamp(),
    });
    // mergeNotes keeps date order (a future-dated note stays
    // last) instead of blind append.
    setNotes((p) => ({
      ...p,
      [suggId]: mergeNotes(
        [{ id: ref.id, suggestion_id: suggId, body, created_at: new Date().toISOString() }],
        p[suggId]
      ),
    }));
    // Do not wipe a follow-up note typed while this one saved.
    setNoteDrafts((p) => (p[suggId] === draft ? { ...p, [suggId]: "" } : p));
    } catch {
      setActionError("Could not add the note. Check your connection and try again.");
    } finally {
      noteInFlight.current.delete(suggId);
    }
  }

  async function publishNews(e: React.FormEvent) {
    e.preventDefault();
    // Double-click published the update twice. Canonicalise like
    // the public rows do: a bidi/newline title stored raw, and a
    // link whose suggestion was deleted/discarded after choosing
    // it published a dangling suggestion_id.
    const title = cleanTitle(newsTitle, 140);
    const body = cleanStr(newsBody, 5000);
    const link = resolveNewsLink(newsLink, suggestions);
    if (!title || publishInFlight.current) return;
    publishInFlight.current = true;
    setActionError("");
    const submitted = { title: newsTitle, body: newsBody, link: newsLink };
    try {
    const now = new Date();
    const ref = await addDoc(collection(firebaseDb(), "changelog_entries"), {
      project_id: id,
      title,
      body,
      suggestion_id: link,
      // Server clock: a fast owner clock dated the entry in the
      // future, and the widget hides future entries as
      // unpublished, so the update silently never appeared.
      published_at: serverTimestamp(),
    });
    // Sorted insert, not prepend: a future-dated entry must stay
    // above a just-published one until its date arrives.
    setEntries((p) =>
      [
        { id: ref.id, project_id: id, title, body, suggestion_id: link, published_at: now.toISOString() },
        ...p,
      ].sort(compareChangelog)
    );
    // Only clear fields the owner has not already reused for the
    // next update while this publish was in flight.
    setNewsTitle((v) => (v === submitted.title ? "" : v));
    setNewsBody((v) => (v === submitted.body ? "" : v));
    setNewsLink((v) => (v === submitted.link ? "" : v));
    } catch {
      setActionError("Could not publish the update. Check your connection and try again.");
      return;
    } finally {
      publishInFlight.current = false;
    }
    // The update is published at this point; a failed status flip
    // must not report "could not publish" (that invited a duplicate
    // publish on retry). setStatus surfaces its own error.
    if (link) await setStatus(link, "launched");
  }

  async function removeEntry(entryId: string) {
    if (rowDeleteInFlight.current.has(entryId)) return;
    if (!confirm("Delete this update?")) return;
    rowDeleteInFlight.current.add(entryId);
    setDeletingRows((p) => new Set(p).add(entryId));
    setActionError("");
    try {
      await deleteDoc(doc(firebaseDb(), "changelog_entries", entryId));
      setEntries((p) => p.filter((x) => x.id !== entryId));
    } catch {
      setActionError("Could not delete the update. Check your connection and try again.");
    } finally {
      rowDeleteInFlight.current.delete(entryId);
      setDeletingRows((p) => { const n = new Set(p); n.delete(entryId); return n; });
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    const update = normalizeSettings(form);
    if (!update) {
      setActionError("Project name cannot be blank.");
      return;
    }
    // Enter-key resubmits bypass the disabled button, and the old
    // reload-after-save reset the form, clobbering edits typed
    // while it was in flight (and silently kept a stale header
    // when the reload failed).
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    setActionError("");
    try {
    await updateDoc(doc(firebaseDb(), "projects", id), update);
    setProject((p) => (p ? { ...p, ...update } : p));
    setSaved(true);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSaved(false), 2500);
    } catch {
      setActionError("Could not save settings. Check your connection and try again.");
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  async function deleteProject() {
    // Double-click ran two concurrent chunked deletions; the
    // loser could surface an error after the winner navigated away.
    if (!isDeleteConfirmed(deleteConfirm) || deleteInFlight.current) return;
    deleteInFlight.current = true;
    setDeleting(true);
    setActionError("");
    try {
    const db = firebaseDb();
    const [sgSnap, neSnap] = await Promise.all([
      getDocs(query(collection(db, "suggestions"), where("project_id", "==", id))),
      getDocs(query(collection(db, "changelog_entries"), where("project_id", "==", id))),
    ]);
    // One batch for everything rejected past Firestore's 500-write
    // cap, deleting nothing. Commit in chunks, project doc last so
    // a mid-way failure leaves the project visible for a retry.
    await deleteSuggestionChildren(sgSnap.docs.map((d) => d.id));
    const refs = [...sgSnap.docs, ...neSnap.docs].map((d) => d.ref);
    for (const chunk of chunked(refs, FIRESTORE_BATCH_LIMIT)) {
      const batch = writeBatch(db);
      chunk.forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
    await deleteDoc(doc(db, "projects", id));
    router.push("/dashboard");
    } catch {
      setActionError("Could not delete the project. Check your connection and try again.");
    } finally {
      deleteInFlight.current = false;
      setDeleting(false);
    }
  }

  function moveRoadmap(suggId: string, dir: -1 | 1) {
    const sugg = suggestions.find((x) => x.id === suggId);
    if (!sugg) return;
    const next = nextRoadmapStatus(sugg.status, dir);
    if (next) setStatus(suggId, next);
  }

  if (loadError) {
    return (
      <div className="dash-wrap">
        <div className="toast err" role="alert">{loadError}</div>
        <p><a href="/dashboard">← All projects</a></p>
      </div>
    );
  }
  if (loading || !project) return <div className="dash-wrap"><p role="status">Loading…</p></div>;

  const snippet = installSnippet(appUrl(), project.public_key);
  const linkable = suggestions.filter((x) => canLinkToChangelog(x.status));

  return (
    <div className="dash-wrap">
      <div className="dash-top">
        <a href="/dashboard" style={{ textDecoration: "none", color: "var(--ink-faint)", fontSize: 14 }}>← All projects</a>
      </div>
      <div className="dash-top" style={{ marginTop: -12 }}>
        <h1>{project.name || "Untitled project"}</h1>
        <span className="spacer" />
        <code style={{ fontSize: 12, color: "var(--ink-faint)" }}>{project.public_key || "no public key"}</code>
      </div>

      <div className="dash-tabs" role="tablist" aria-label="Project sections">
        {(["suggestions", "roadmap", "changelog", "settings"] as Tab[]).map((tb, i, all) => (
          <button key={tb} id={`tab-${tb}`} role="tab" aria-selected={tab === tb} aria-controls={`panel-${tb}`} tabIndex={tab === tb ? 0 : -1} className={`tab ${tab === tb ? "active" : ""}`} onClick={() => switchTab(tb)} onKeyDown={(e) => {
            const next = nextTabIndex(i, all.length, e.key);
            if (next === null) return;
            e.preventDefault();
            if (switchTab(all[next])) {
              document.getElementById(`tab-${all[next]}`)?.focus();
            }
          }}>
            {tb === "suggestions" && `Suggestions (${suggestions.filter((x) => x.status !== "discarded").length})`}
            {tb === "roadmap" && "Roadmap"}
            {tb === "changelog" && "Changelog"}
            {tb === "settings" && "Settings"}
          </button>
        ))}
      </div>

      {actionError && <div className="toast err" role="alert">{actionError}</div>}

      {tab === "suggestions" && (
        <div role="tabpanel" id="panel-suggestions" aria-labelledby="tab-suggestions">
          {suggestions.length > 0 && (
            <div style={{ marginBottom: 12, textAlign: "right" }}>
              <button
                type="button"
                className="mini-btn"
                onClick={() => {
                  const blob = new Blob([suggestionsCsv(suggestions)], {
                    type: "text/csv;charset=utf-8",
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "feedloop-suggestions.csv";
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                Export CSV
              </button>
            </div>
          )}
          {suggestions.length === 0 && (
            <div className="empty">No suggestions yet. Share your install snippet (Settings tab) to start collecting feedback.</div>
          )}
          {suggestions.map((sg) => (
            <div className="sugg-row" key={sg.id}>
              <div className="vcount">{sg.votes}</div>
              <div className="body">
                <h4>{sg.title || "(untitled suggestion)"}</h4>
                {sg.description && <p>{sg.description}</p>}
                <div className="actions">
                  <select className="mini-select" aria-label={`Status of ${sg.title || "untitled suggestion"}`} value={sg.status} onChange={(e) => setStatus(sg.id, e.target.value as Status)}>
                    {STATUS_ORDER.map((st) => (
                      <option key={st} value={st}>{st.replace("_", " ")}</option>
                    ))}
                  </select>
                  <button className="mini-btn" aria-expanded={!!openNotes[sg.id]} aria-label={`Notes for ${sg.title || "untitled suggestion"}`} onClick={() => toggleNotes(sg.id)}>
                    {notesLoaded.current.has(sg.id) && notes[sg.id] ? `Notes (${notes[sg.id].length})` : "Notes"}
                  </button>
                  <button className="mini-btn danger" disabled={deletingRows.has(sg.id)} aria-label={`Delete suggestion ${sg.title || "(untitled)"}`} onClick={() => removeSuggestion(sg.id)}>{deletingRows.has(sg.id) ? "Deleting…" : "Delete"}</button>
                </div>
                {openNotes[sg.id] && (
                  <div className="notes-box">
                    {(notes[sg.id] || []).map((n) => (
                      <div className="note" key={n.id}>
                        {n.body}
                        <div className="d">{formatDateTimeLabel(n.created_at)}</div>
                      </div>
                    ))}
                    <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                      <input
                        className="input"
                        aria-label={`New private note for ${sg.title || "untitled suggestion"}`}
                        placeholder="Write a private note for your team…"
                        value={noteDrafts[sg.id] || ""}
                        onChange={(e) => setNoteDrafts((p) => ({ ...p, [sg.id]: capGraphemes(e.target.value, 2000) }))}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) addNote(sg.id); }}
                      />
                      <button className="btn btn-sm" disabled={!cleanStr(noteDrafts[sg.id] || "", 2000)} onClick={() => addNote(sg.id)}>Add</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "roadmap" && (
        <div className="roadmap-cols" role="tabpanel" id="panel-roadmap" aria-labelledby="tab-roadmap">
          {ROADMAP_STATUSES.map((st) => (
            <div className="roadmap-col" key={st}>
              <h3>{st.replace("_", " ")}</h3>
              {suggestions.filter((x) => x.status === st).map((sg) => (
                <div className="roadmap-card" key={sg.id}>
                  <h4>{sg.title || "(untitled suggestion)"}</h4>
                  <div style={{ fontSize: 12, color: "var(--ink-faint)" }}>{sg.votes} {sg.votes === 1 ? "vote" : "votes"}</div>
                  <div className="mv">
                    <button className="mini-btn" disabled={!nextRoadmapStatus(sg.status, -1)} aria-label={`Move ${sg.title} to previous roadmap stage`} onClick={() => moveRoadmap(sg.id, -1)}>←</button>
                    <button className="mini-btn" disabled={!nextRoadmapStatus(sg.status, 1)} aria-label={`Move ${sg.title} to next roadmap stage`} onClick={() => moveRoadmap(sg.id, 1)}>→</button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {tab === "changelog" && (
        <div role="tabpanel" id="panel-changelog" aria-labelledby="tab-changelog">
          <div className="card" style={{ marginBottom: 24 }}>
            <h3 style={{ marginTop: 0 }}>Publish an update</h3>
            <form onSubmit={publishNews}>
              <input className="input" aria-label="Update title" placeholder="What shipped?" value={newsTitle} onChange={(e) => setNewsTitle(capGraphemes(e.target.value, 140))} />
              <div style={{ height: 10 }} />
              <textarea className="textarea" aria-label="Update details" placeholder="Tell the story…" value={newsBody} onChange={(e) => setNewsBody(capGraphemes(e.target.value, 5000))} />
              <div style={{ height: 10 }} />
              <select className="select" aria-label="Linked suggestion" value={newsLink} onChange={(e) => setNewsLink(e.target.value)}>
                <option value="">No suggestion — standalone update</option>
                {linkable.map((sg) => (
                  <option key={sg.id} value={sg.id}>{sg.title}</option>
                ))}
              </select>
              <div style={{ height: 14 }} />
              <button className="btn btn-accent btn-sm" disabled={!cleanTitle(newsTitle, 140)}>Publish</button>
            </form>
          </div>
          {entries.length === 0 && <div className="empty">No updates published yet.</div>}
          {entries.map((e) => (
            <div className="sugg-row" key={e.id}>
              <div className="body">
                <h4>{e.title || "(untitled update)"}</h4>
                <div style={{ fontSize: 12, color: "var(--ink-faint)", marginBottom: 6 }}>
                  {formatDateLabel(e.published_at)}
                </div>
                {e.body && <p style={{ whiteSpace: "pre-wrap" }}>{e.body}</p>}
                <div className="actions">
                  <button className="mini-btn danger" disabled={deletingRows.has(e.id)} aria-label={`Delete update ${e.title || "(untitled)"}`} onClick={() => removeEntry(e.id)}>{deletingRows.has(e.id) ? "Deleting…" : "Delete"}</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "settings" && (
        <div role="tabpanel" id="panel-settings" aria-labelledby="tab-settings">
          <div className="card" style={{ marginBottom: 24 }}>
            <h3 style={{ marginTop: 0 }}>Install snippet</h3>
            <p style={{ color: "var(--ink-soft)", fontSize: 14 }}>Paste once, anywhere on your site.</p>
            {!project.public_key && (
              <div className="toast err" role="alert">
                This project has no public key, so the snippet below will not load your board. Delete and recreate the project, or restore its public_key in Firestore.
              </div>
            )}
            <div className="snippet">{snippet}</div>
            <div style={{ height: 12 }} />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => copySnippet(snippet)}>
              {copied ? "Copied" : "Copy snippet"}
            </button>
            <span role="status" aria-live="polite" style={{ marginLeft: 10, fontSize: 13, color: "var(--ink-soft)" }}>
              {copied ? "Snippet copied to clipboard." : ""}
            </span>
          </div>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Appearance</h3>
            {saved && <div className="toast" role="status">Saved.</div>}
            <form onSubmit={saveSettings}>
              <label className="lbl" htmlFor="settings-name">Project name</label>
              <input id="settings-name" className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: capGraphemes(e.target.value, 80) }))} />
              <div className="form-row">
                <div>
                  <label className="lbl" htmlFor="settings-accent">Accent color</label>
                  <input id="settings-accent" type="color" value={form.accent_color} onChange={(e) => setForm((f) => ({ ...f, accent_color: e.target.value }))} style={{ width: 64, height: 40 }} />
                </div>
                <div>
                  <label className="lbl" htmlFor="settings-position">Button position</label>
                  <select id="settings-position" className="select" value={form.widget_position} onChange={(e) => setForm((f) => ({ ...f, widget_position: e.target.value }))}>
                    <option value="bottom-right">Bottom right</option>
                    <option value="bottom-left">Bottom left</option>
                  </select>
                </div>
                <div>
                  <label className="lbl" htmlFor="settings-theme">Theme</label>
                  <select id="settings-theme" className="select" value={form.theme} onChange={(e) => setForm((f) => ({ ...f, theme: e.target.value }))}>
                    <option value="light">Light</option>
                    <option value="dark">Dark</option>
                  </select>
                </div>
                <div>
                  <label className="lbl" htmlFor="settings-language">Widget language</label>
                  <select id="settings-language" className="select" value={form.language} onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))}>
                    <option value="en">English</option>
                    <option value="es">Español</option>
                  </select>
                </div>
              </div>
              <label className="check-row">
                <input type="checkbox" checked={form.hide_badge} onChange={(e) => setForm((f) => ({ ...f, hide_badge: e.target.checked }))} />
                Hide “Powered by FeedLoop” badge
              </label>
              <div style={{ height: 18 }} />
              <button className="btn btn-accent btn-sm" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
              {dirty && <span role="status" style={{ marginLeft: 10, fontSize: 13, color: "var(--ink-soft)" }}>Unsaved changes</span>}
            </form>
          </div>
          <div className="danger-zone">
            <h3>Danger zone</h3>
            <p style={{ fontSize: 14, color: "var(--ink-soft)" }}>
              Deleting a project removes its suggestions, roadmap, changelog and notes forever.
            </p>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <input
                className="input"
                style={{ maxWidth: 220 }}
                placeholder="Type DELETE to confirm"
                aria-label="Type DELETE to confirm project deletion"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                disabled={deleting}
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
              />
              <button className="mini-btn danger" disabled={!isDeleteConfirmed(deleteConfirm) || deleting} onClick={deleteProject}>
                {deleting ? "Deleting…" : "Delete project"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getStrings, statusLabel, t } from "@/lib/i18n";
import { ROADMAP_STATUSES, type ChangelogEntry, type Suggestion } from "@/lib/types";
import { isValidVoterId, makeVoterId } from "@/lib/voter";
import { graphemeLength } from "@/lib/public-api-helpers";
import { nextTabIndex } from "@/lib/dashboard";
import { applyVoteDelta, confirmedVoteCount, countUnread, formatEntryDate, matchesSearch, mergeWidgetCfg, normalizeWidgetCfg, parseEntries, parseSeenAt, parseSimilar, parseSuggestions, parseVoted, sectionJson, submitSucceeded } from "@/lib/widget-state";

type Cfg = import("@/lib/widget-state").WidgetCfg;

function voterIdFor(key: string): string {
  const k = `feedloop_voter_${key}`;
  try {
    const stored = localStorage.getItem(k);
    // A stored id the server would reject (corrupted, or minted by
    // the old short fallback) must be replaced, not reused forever.
    if (isValidVoterId(stored)) return stored;
    const v = makeVoterId();
    localStorage.setItem(k, v);
    return v;
  } catch {
    return makeVoterId();
  }
}

export default function Widget({ projKey, init }: { projKey: string; init: Partial<Cfg> }) {
  const [cfg, setCfg] = useState<Cfg>(() => normalizeWidgetCfg(init));
  const s = getStrings(cfg.language);
  const [tab, setTab] = useState<"board" | "roadmap" | "news">("board");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [entries, setEntries] = useState<ChangelogEntry[]>([]);
  const [voted, setVoted] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [email, setEmail] = useState("");
  const [similar, setSimilar] = useState<Suggestion[]>([]);
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);
  const [unread, setUnread] = useState(0);
  const [broken, setBroken] = useState(false);
  const [loading, setLoading] = useState(true);
  const voter = useMemo(() => voterIdFor(projKey), [projKey]);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const similarSeq = useRef(0);
  const voteInFlight = useRef<Set<string>>(new Set());
  // Latest voted map, readable synchronously: two votes on
  // different suggestions in parallel both spread the same stale
  // `voted` state, so the second persist erased the first flag
  // (and a revert could resurrect the other's pre-vote state).
  const votedRef = useRef<Record<string, boolean>>({});
  const submitInFlight = useRef(false);
  const honeypotRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setBroken(false);
    try {
      // Only config is essential: a suggestions/changelog failure
      // (e.g. a non-JSON 500, where .json() rejects) degrades that
      // section to empty via sectionJson instead of rejecting the
      // whole load and marking the widget broken.
      const [c, sg, ne] = await Promise.all([
        sectionJson<Cfg>(fetch(`/api/public/config?key=${encodeURIComponent(projKey)}`)),
        sectionJson<{ suggestions?: Suggestion[] }>(
          fetch(`/api/public/suggestions?key=${encodeURIComponent(projKey)}`)
        ),
        sectionJson<{ entries?: ChangelogEntry[] }>(
          fetch(`/api/public/changelog?key=${encodeURIComponent(projKey)}`)
        ),
      ]);
      if (!c) { setBroken(true); return; }
      setCfg(mergeWidgetCfg(c, init));
      setSuggestions(parseSuggestions(sg));
      const list: ChangelogEntry[] = parseEntries(ne);
      setEntries(list);
      try {
        const seen = parseSeenAt(localStorage.getItem(`feedloop_seen_${projKey}`));
        setUnread(countUnread(list.map((e) => e.published_at), seen));
      } catch { /* ignore */ }
      try {
        const stored = parseVoted(localStorage.getItem(`feedloop_voted_${projKey}`));
        votedRef.current = stored;
        setVoted(stored);
      } catch { /* ignore */ }
    } catch {
      setBroken(true);
    } finally {
      setLoading(false);
    }
  }, [projKey, init]);

  useEffect(() => { load(); }, [load]);

  // Toasts never cleared: a "thanks" (or an old error) stayed
  // pinned above the board for the whole session.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // The iframe document inherits the root layout's lang="en"; a
  // Spanish board was read aloud with English pronunciation rules.
  useEffect(() => {
    document.documentElement.lang = cfg.language;
  }, [cfg.language]);

  // Escape closes the panel: keydowns inside this iframe never
  // reach the parent loader, so ask it to close via postMessage.
  // The loader verifies the message source is its own frame.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        window.parent.postMessage({ type: "feedloop:close" }, "*");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    // Sequence guard: clearing the timer does not cancel a fetch
    // already in flight, so a slow response for an old title could
    // land after the user typed (or cleared) a new one and show
    // stale similar ideas.
    const seq = ++similarSeq.current;
    if (title.trim().length < 3) { setSimilar([]); return; }
    searchTimer.current = setTimeout(async () => {
      try {
        const payload: unknown = await fetch(
          `/api/public/similar?key=${encodeURIComponent(projKey)}&q=${encodeURIComponent(title)}`
        ).then((r) => r.json()).catch(() => null);
        if (similarSeq.current === seq) {
          setSimilar(parseSimilar(payload, title) as Suggestion[]);
        }
      } catch { /* ignore */ }
    }, 350);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [title, projKey]);

  function persistVoted(next: Record<string, boolean>) {
    votedRef.current = next;
    setVoted(next);
    try { localStorage.setItem(`feedloop_voted_${projKey}`, JSON.stringify(next)); } catch { /* ignore */ }
  }

  async function toggleVote(sugg: Suggestion) {
    // Ignore rapid repeat clicks while a vote is in flight; without
    // this a double-click sends up+down and the two optimistic
    // updates race each other.
    if (voteInFlight.current.has(sugg.id)) return;
    voteInFlight.current.add(sugg.id);
    const isVoted = !!votedRef.current[sugg.id];
    const delta = isVoted ? -1 : 1;
    // Optimistic update.
    setSuggestions((prev) =>
      prev.map((x) => (x.id === sugg.id ? { ...x, votes: applyVoteDelta(x.votes, delta) } : x))
    );
    persistVoted({ ...votedRef.current, [sugg.id]: !isVoted });
    try {
      const res = await fetch("/api/public/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: projKey,
          suggestion_id: sugg.id,
          voter_id: voter,
          action: isVoted ? "down" : "up",
        }),
      });
      const payload: unknown = await res.json().catch(() => null);
      const confirmed = res.ok ? confirmedVoteCount(payload) : null;
      if (confirmed === null) throw new Error("vote_failed");
      setSuggestions((prev) => prev.map((x) => (x.id === sugg.id ? { ...x, votes: confirmed } : x)));
    } catch {
      // Revert on network failure AND on API error responses (429,
      // bad_voter, ...), which fetch() resolves normally. Previously
      // the optimistic vote and persisted voted flag stayed, so the
      // UI claimed a vote the server never recorded.
      setSuggestions((prev) =>
        prev.map((x) => (x.id === sugg.id ? { ...x, votes: applyVoteDelta(x.votes, -delta) } : x))
      );
      persistVoted({ ...votedRef.current, [sugg.id]: isVoted });
      setToast({ msg: s["widget.error"], err: true });
    } finally {
      voteInFlight.current.delete(sugg.id);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // A double-click / double Enter posted the suggestion twice;
    // the vote path already guards this, the submit path did not.
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    setSubmitting(true);
    setToast(null);
    try {
      const r = await fetch("/api/public/suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: projKey,
          title: title.trim(),
          description: desc.trim(),
          email: email.trim(),
          // Actually send the honeypot value: it was hardcoded "",
          // so a bot filling the hidden field was never trapped.
          company_website: honeypotRef.current?.value ?? "",
        }),
      });
      const payload: unknown = await r.json().catch(() => null);
      if (!submitSucceeded(r.ok, payload)) throw new Error("submit_failed");
      setTitle(""); setDesc(""); setEmail(""); setSimilar([]); setShowForm(false);
      setToast({ msg: s["widget.thanks"] });
      load();
    } catch {
      setToast({ msg: s["widget.error"], err: true });
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  }

  function openNews() {
    setTab("news");
    setUnread(0);
    try { localStorage.setItem(`feedloop_seen_${projKey}`, String(Date.now())); } catch { /* ignore */ }
  }

  const filtered = suggestions.filter((x) => matchesSearch(x, search));

  if (broken) {
    return (
      <div className="widget-shell" data-theme={cfg.theme}>
        <div className="widget-body">
          <div className="toast err" role="alert">{s["widget.broken"]}</div>
          <button className="btn btn-ghost btn-sm" disabled={loading} onClick={() => load()}>
            {loading ? s["widget.loading"] : s["widget.retry"]}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="widget-shell" data-theme={cfg.theme}>
      <div className="widget-head">
        <span className="ttl">{cfg.name}</span>
      </div>
      <div className="tabs" role="tablist" aria-label={cfg.name}>
        {(["board", "roadmap", "news"] as const).map((tb, i, all) => (
          <button
            key={tb}
            id={`wtab-${tb}`}
            role="tab"
            aria-selected={tab === tb}
            tabIndex={tab === tb ? 0 : -1}
            className={`tab ${tab === tb ? "active" : ""}`}
            onClick={() => (tb === "news" ? openNews() : setTab(tb))}
            onKeyDown={(e) => {
              const next = nextTabIndex(i, all.length, e.key);
              if (next === null) return;
              e.preventDefault();
              if (all[next] === "news") openNews(); else setTab(all[next]);
              document.getElementById(`wtab-${all[next]}`)?.focus();
            }}
          >
            {s[`widget.tabs.${tb}`]}
            {tb === "news" && unread > 0 && <span className="pill">{unread} {s["widget.unread"]}</span>}
          </button>
        ))}
      </div>

      <div className="widget-body">
        {toast && <div className={`toast ${toast.err ? "err" : ""}`} role={toast.err ? "alert" : "status"}>{toast.msg}</div>}

        {tab === "board" && (
          <>
            <div className="search-row">
              <input
                className="input"
                placeholder={s["widget.search"]}
                aria-label={s["widget.search"]}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {!showForm ? (
              <button className="fab-new" onClick={() => setShowForm(true)}>
                + {s["widget.suggest"]}
              </button>
            ) : (
              <form className="form-card" onSubmit={submit}>
                <input
                  className="input"
                  placeholder={s["widget.title.ph"]}
                  aria-label={s["widget.title.ph"]}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={140}
                  autoFocus
                />
                {similar.length > 0 && (
                  <div className="similar-box">
                    <div style={{ marginBottom: 6, color: "var(--ink-soft)" }}>{s["widget.similar"]}</div>
                    {similar.map((x) => (
                      <button
                        type="button"
                        className="sugg"
                        key={x.id}
                        onClick={() => {
                          // Clear the whole draft, not just the title:
                          // reopening showed the abandoned description
                          // and email under a blank title.
                          setShowForm(false); setTitle(""); setDesc(""); setEmail(""); setSimilar([]);
                          // "Vote instead of duplicating": if this voter
                          // already voted, toggling would remove their
                          // vote, the opposite of the prompt's intent.
                          if (!votedRef.current[x.id]) toggleVote(x);
                        }}
                      >
                        <h4>{x.title}</h4>
                        <span className="status-tag">{x.votes} {s["widget.votes"]}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div style={{ height: 8 }} />
                <textarea
                  className="textarea"
                  placeholder={s["widget.desc.ph"]}
                  aria-label={s["widget.desc.ph"]}
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  maxLength={2000}
                />
                <div style={{ height: 8 }} />
                <input
                  className="input"
                  placeholder={s["widget.email.ph"]}
                  aria-label={s["widget.email.ph"]}
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  type="email"
                  maxLength={254}
                />
                <input ref={honeypotRef} type="text" name="company_website" style={{ display: "none" }} tabIndex={-1} autoComplete="off" aria-hidden="true" />
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button type="submit" className="btn btn-accent btn-sm" style={{ flex: 1 }} disabled={submitting || graphemeLength(title.trim()) < 3}>
                    {s["widget.submit"]}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowForm(false)}>
                    {s["widget.cancel"]}
                  </button>
                </div>
              </form>
            )}
            {loading ? (
              <div className="empty">{s["widget.loading"]}</div>
            ) : filtered.length === 0 ? (
              <div className="empty">{search ? s["widget.emptySearch"] : s["widget.empty"]}</div>
            ) : (
              filtered.map((x) => (
              <div className="sugg" key={x.id}>
                <div className="sugg-top">
                  <button
                    className={`vote-btn ${voted[x.id] ? "on" : ""}`}
                    onClick={() => toggleVote(x)}
                    aria-label={`${voted[x.id] ? s["widget.voted"] : s["widget.vote"]}: ${x.title}`}
                    aria-pressed={!!voted[x.id]}
                    style={voted[x.id] ? { background: cfg.accent_color, borderColor: cfg.accent_color } : undefined}
                  >
                    <span className="c">{x.votes}</span>
                    <span className="l">{voted[x.id] ? s["widget.voted"] : s["widget.vote"]}</span>
                  </button>
                  <div>
                    <h4>{x.title}</h4>
                    {x.description && <p>{x.description}</p>}
                    {x.status !== "open" && (
                      <span className={`status-tag st-${x.status}`}>{statusLabel(cfg.language, x.status)}</span>
                    )}
                  </div>
                </div>
              </div>
            )))}
          </>
        )}

        {tab === "roadmap" && (
          <>
            {loading ? (
              <div className="empty">{s["widget.loading"]}</div>
            ) : (
              ROADMAP_STATUSES.map((st) => {
              const items = suggestions.filter((x) => x.status === st);
              return (
                <div key={st} style={{ marginBottom: 18 }}>
                  <h4 style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--ink-soft)" }}>
                    {statusLabel(cfg.language, st)}
                  </h4>
                  {items.length === 0 && <div style={{ fontSize: 13, color: "var(--ink-faint)" }}>{s["widget.roadmap.empty"]}</div>}
                  {items.map((x) => (
                    <div className="sugg" key={x.id}>
                      <h4>{x.title}</h4>
                      <span className="status-tag">{x.votes} {s["widget.votes"]}</span>
                    </div>
                  ))}
                </div>
              );
            }))}
          </>
        )}

        {tab === "news" && (
          <>
            {loading ? (
              <div className="empty">{s["widget.loading"]}</div>
            ) : entries.length === 0 ? (
              <div className="empty">{s["widget.news.empty"]}</div>
            ) : (
              entries.map((e) => (
              <div className="news-item" key={e.id}>
                <div className="date">{formatEntryDate(e.published_at, cfg.language)}</div>
                <h4>{e.title}</h4>
                {e.body && <p>{e.body}</p>}
              </div>
            )))}
          </>
        )}
      </div>

      {!cfg.hide_badge && (
        <div className="widget-foot">
          <a href="https://feedloop.app" target="_blank" rel="noreferrer">{s["widget.powered"]}</a>
        </div>
      )}
    </div>
  );
}

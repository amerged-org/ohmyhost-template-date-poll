import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

interface PollOption {
  id: number;
  poll_id: number;
  label: string;
  votes: number;
  position: number;
  percentage: number;
}

interface Poll {
  id: number;
  slug: string;
  question: string;
  allow_multiple: boolean;
  closed: boolean;
  created_at: string;
  total_votes: number;
  options: PollOption[];
}

type FilterStatus = "all" | "open" | "closed";

function getSlugFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/p\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function formatDate(raw: string): string {
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const PRESETS: { label: string; question: string; allowMultiple: boolean; options: string[] }[] = [
  {
    label: "Meeting time",
    question: "Which slot works best for our sync?",
    allowMultiple: true,
    options: [
      "Tue · 10:00 AM",
      "Wed · 2:00 PM",
      "Thu · 11:00 AM",
      "Fri · 9:30 AM",
    ],
  },
  {
    label: "Live Q&A",
    question: "Which topic should we deep-dive first?",
    allowMultiple: false,
    options: [
      "Architecture & scaling",
      "Product roadmap Q1",
      "Live customer demo",
    ],
  },
  {
    label: "Yes / No / Maybe",
    question: "Should we ship this update on Friday?",
    allowMultiple: false,
    options: ["Yes, ship it", "Wait until Monday", "Need more testing"],
  },
];

function PollCard({
  poll,
  focused,
  onUpdated,
  onDeleted,
  onOpenSlug,
}: {
  poll: Poll;
  focused?: boolean;
  onUpdated: (updated: Poll) => void;
  onDeleted: (id: number) => void;
  onOpenSlug: (slug: string) => void;
}) {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [togglingClose, setTogglingClose] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [justVoted, setJustVoted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const maxVotes = useMemo(
    () => Math.max(0, ...poll.options.map((o) => o.votes)),
    [poll.options],
  );

  function toggleOption(optionId: number) {
    if (poll.closed) return;
    setError(null);
    if (poll.allow_multiple) {
      setSelectedIds((prev) =>
        prev.includes(optionId)
          ? prev.filter((id) => id !== optionId)
          : [...prev, optionId],
      );
    } else {
      setSelectedIds([optionId]);
    }
  }

  async function handleVote() {
    if (poll.closed || selectedIds.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = poll.allow_multiple
        ? { option_ids: selectedIds }
        : { option_id: selectedIds[0] };
      const res = await fetch(`/api/polls/${poll.id}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Unable to submit vote.");
        if (res.status === 409) {
          onUpdated({ ...poll, closed: true });
        }
        return;
      }
      onUpdated(data as Poll);
      setSelectedIds([]);
      setJustVoted(true);
      setTimeout(() => setJustVoted(false), 3000);
    } catch {
      setError("Network error while recording vote.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleClosed() {
    setTogglingClose(true);
    setError(null);
    try {
      const res = await fetch(`/api/polls/${poll.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ closed: !poll.closed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Failed to update poll status.");
        return;
      }
      onUpdated(data as Poll);
      if (data.closed) {
        setSelectedIds([]);
      }
    } catch {
      setError("Network error updating poll.");
    } finally {
      setTogglingClose(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/polls/${poll.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.message || "Failed to delete poll.");
        return;
      }
      onDeleted(poll.id);
    } catch {
      setError("Network error deleting poll.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleCopyLink() {
    const shareUrl = `${window.location.origin}/p/${poll.slug}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      window.prompt("Copy shareable poll link:", shareUrl);
    }
  }

  return (
    <article className="card poll-card">
      <div className="poll-header">
        <div>
          <div className="poll-badges">
            <span className={`badge ${poll.closed ? "badge-closed" : "badge-open"}`}>
              {poll.closed ? "Closed" : "Live"}
            </span>
            <span className="badge badge-mode">
              {poll.allow_multiple ? "Multi-select" : "Single choice"}
            </span>
            <span className="badge badge-slug">/p/{poll.slug}</span>
          </div>
          <h3 className="poll-question">{poll.question}</h3>
          <div className="poll-meta">
            {poll.total_votes} {poll.total_votes === 1 ? "vote" : "votes"} · Created{" "}
            {formatDate(poll.created_at)}
          </div>
        </div>
      </div>

      {poll.closed && (
        <div className="alert alert-warning">
          Voting is closed for this poll. Final results are displayed below.
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}
      {justVoted && (
        <div className="alert alert-info">
          Vote recorded! Live results updated.
        </div>
      )}

      <div className="poll-options-list" role={poll.allow_multiple ? "group" : "radiogroup"}>
        {poll.options.map((opt) => {
          const isSelected = selectedIds.includes(opt.id);
          const isLeader = maxVotes > 0 && opt.votes === maxVotes;
          const pct = Math.max(0, Math.min(100, opt.percentage));

          return (
            <button
              key={opt.id}
              type="button"
              disabled={poll.closed}
              onClick={() => toggleOption(opt.id)}
              className={[
                "poll-option-item",
                isSelected ? "is-selected" : "",
                isLeader ? "is-leader" : "",
                poll.closed ? "is-disabled" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <div
                className="poll-option-bar"
                style={{ width: `${pct}%` }}
                aria-hidden="true"
              />
              <div className="poll-option-content">
                <div className="poll-option-top">
                  <div className="poll-option-left">
                    {!poll.closed && (
                      <span
                        className={`selector-indicator ${
                          poll.allow_multiple ? "is-multi" : ""
                        }`}
                      >
                        {isSelected && <span className="selector-dot" />}
                      </span>
                    )}
                    <span className="poll-option-label">{opt.label}</span>
                  </div>
                  <div className="poll-option-stats">
                    {isLeader && <span className="leader-pill">Leading</span>}
                    <span>{pct.toFixed(1)}%</span>
                    <span>({opt.votes})</span>
                  </div>
                </div>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="poll-footer">
        <div className="poll-footer-actions">
          {!poll.closed && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={selectedIds.length === 0 || submitting}
              onClick={handleVote}
            >
              {submitting
                ? "Submitting..."
                : selectedIds.length > 0
                  ? `Submit vote (${selectedIds.length})`
                  : "Select an option to vote"}
            </button>
          )}
          <button type="button" className="icon-btn" onClick={handleCopyLink}>
            {copied ? "Copied!" : "Share /p/" + poll.slug}
          </button>
          {!focused && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => onOpenSlug(poll.slug)}
            >
              Open poll
            </button>
          )}
        </div>

        <div className="poll-footer-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={togglingClose}
            onClick={handleToggleClosed}
          >
            {togglingClose
              ? "Updating..."
              : poll.closed
                ? "Reopen poll"
                : "Close poll"}
          </button>
          <button
            type="button"
            className="icon-btn danger"
            disabled={deleting}
            onClick={handleDelete}
          >
            {deleting ? "Deleting..." : "Delete"}
          </button>
        </div>
      </div>
    </article>
  );
}

export function App() {
  const [activeSlug, setActiveSlug] = useState<string | null>(() =>
    getSlugFromPath(window.location.pathname),
  );
  const [polls, setPolls] = useState<Poll[]>([]);
  const [focusedPoll, setFocusedPoll] = useState<Poll | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<FilterStatus>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [liveSync, setLiveSync] = useState(true);

  // Composer form state
  const [question, setQuestion] = useState("");
  const [customSlug, setCustomSlug] = useState("");
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [optionInputs, setOptionInputs] = useState<string[]>(["", "", ""]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    function onPopState() {
      setActiveSlug(getSlugFromPath(window.location.pathname));
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigateTo = useCallback((nextPath: string) => {
    window.history.pushState({}, "", nextPath);
    setActiveSlug(getSlugFromPath(nextPath));
  }, []);

  const fetchPolls = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      if (activeSlug) {
        const res = await fetch(`/api/polls/${encodeURIComponent(activeSlug)}`);
        if (res.status === 404) {
          setFocusedPoll(null);
          setLoadError(`Poll "/p/${activeSlug}" was not found.`);
          return;
        }
        const data = await res.json();
        if (!res.ok) {
          setLoadError(data.message || "Failed to load poll.");
          return;
        }
        setFocusedPoll(data as Poll);
      } else {
        const res = await fetch("/api/polls");
        const data = await res.json();
        if (!res.ok) {
          setLoadError(data.message || "Failed to load polls.");
          return;
        }
        setPolls(Array.isArray(data.polls) ? (data.polls as Poll[]) : []);
      }
    } catch {
      setLoadError("Unable to reach the polls API.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [activeSlug]);

  useEffect(() => {
    void fetchPolls(false);
  }, [fetchPolls]);

  useEffect(() => {
    if (!liveSync) return;
    const timer = window.setInterval(() => {
      void fetchPolls(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [liveSync, fetchPolls]);

  function applyPreset(preset: (typeof PRESETS)[number]) {
    setQuestion(preset.question);
    setAllowMultiple(preset.allowMultiple);
    setOptionInputs([...preset.options]);
    setCreateError(null);
  }

  function updateOptionInput(index: number, value: string) {
    setOptionInputs((prev) => prev.map((v, i) => (i === index ? value : v)));
  }

  function addOptionInput() {
    if (optionInputs.length >= 12) return;
    setOptionInputs((prev) => [...prev, ""]);
  }

  function removeOptionInput(index: number) {
    if (optionInputs.length <= 2) return;
    setOptionInputs((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleCreatePoll(event: FormEvent) {
    event.preventDefault();
    setCreateError(null);

    const trimmedQuestion = question.trim();
    const cleanedOptions = optionInputs.map((o) => o.trim()).filter(Boolean);
    if (!trimmedQuestion) {
      setCreateError("Please enter a poll question.");
      return;
    }
    if (cleanedOptions.length < 2) {
      setCreateError("Add at least 2 non-empty voting options.");
      return;
    }

    setCreating(true);
    try {
      const res = await fetch("/api/polls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trimmedQuestion,
          allow_multiple: allowMultiple,
          slug: customSlug.trim() || undefined,
          options: cleanedOptions,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateError(data.message || "Could not create poll.");
        return;
      }

      const created = data as Poll;
      setPolls((prev) => [created, ...prev]);
      setQuestion("");
      setCustomSlug("");
      setAllowMultiple(false);
      setOptionInputs(["", "", ""]);
    } catch {
      setCreateError("Network error while creating poll.");
    } finally {
      setCreating(false);
    }
  }

  function handlePollUpdated(updated: Poll) {
    setPolls((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    if (focusedPoll && focusedPoll.id === updated.id) {
      setFocusedPoll(updated);
    }
  }

  function handlePollDeleted(id: number) {
    setPolls((prev) => prev.filter((p) => p.id !== id));
    if (focusedPoll && focusedPoll.id === id) {
      setFocusedPoll(null);
      navigateTo("/");
    }
  }

  const visiblePolls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return polls.filter((poll) => {
      if (filterStatus === "open" && poll.closed) return false;
      if (filterStatus === "closed" && !poll.closed) return false;
      if (q) {
        const matchQuestion = poll.question.toLowerCase().includes(q);
        const matchSlug = poll.slug.toLowerCase().includes(q);
        const matchOption = poll.options.some((o) =>
          o.label.toLowerCase().includes(q),
        );
        if (!matchQuestion && !matchSlug && !matchOption) return false;
      }
      return true;
    });
  }, [polls, filterStatus, searchQuery]);

  const stats = useMemo(() => {
    const openCount = polls.filter((p) => !p.closed).length;
    const totalVotes = polls.reduce((sum, p) => sum + p.total_votes, 0);
    return {
      totalPolls: polls.length,
      openPolls: openCount,
      totalVotes,
    };
  }, [polls]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <button
            type="button"
            className="brand"
            onClick={() => navigateTo("/")}
          >
            <span className="brand-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <rect x="3" y="10" width="4" height="10" rx="1.5" fill="currentColor" />
                <rect x="10" y="4" width="4" height="16" rx="1.5" fill="currentColor" />
                <rect x="17" y="7" width="4" height="13" rx="1.5" fill="currentColor" />
              </svg>
            </span>
            <span>
              <span className="brand-title">PulsePoll</span>
              <span className="brand-sub">Live Polls &amp; Meeting Availability</span>
            </span>
          </button>

          <div className="topbar-actions">
            <button
              type="button"
              className={`live-pill ${liveSync ? "is-active" : ""}`}
              onClick={() => setLiveSync((v) => !v)}
              title="Toggle 5s automatic result sync"
            >
              <span className="live-dot" />
              {liveSync ? "Live Sync On" : "Live Sync Paused"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void fetchPolls(false)}
            >
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {activeSlug ? (
          <div className="single-poll-wrap">
            <div className="back-row">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => navigateTo("/")}
              >
                ← All Polls
              </button>
              <span className="badge badge-slug">Direct Share View</span>
            </div>

            {loading ? (
              <div className="card empty-state">Loading poll...</div>
            ) : loadError ? (
              <div className="card empty-state">
                <p>{loadError}</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => navigateTo("/")}
                >
                  Browse all polls
                </button>
              </div>
            ) : focusedPoll ? (
              <PollCard
                poll={focusedPoll}
                focused
                onUpdated={handlePollUpdated}
                onDeleted={handlePollDeleted}
                onOpenSlug={(slug) => navigateTo(`/p/${encodeURIComponent(slug)}`)}
              />
            ) : null}
          </div>
        ) : (
          <>
            <section className="hero-stats" aria-label="Workspace overview">
              <div className="stat-card">
                <div className="stat-label">Total Polls</div>
                <div className="stat-value">{stats.totalPolls}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Live &amp; Open</div>
                <div className="stat-value">{stats.openPolls}</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Votes Cast</div>
                <div className="stat-value">{stats.totalVotes}</div>
              </div>
            </section>

            <div className="workspace-grid">
              <section className="card composer-card" aria-label="Create a poll">
                <div className="section-header">
                  <h2 className="section-title">Create a Live Poll</h2>
                </div>

                <div className="preset-row">
                  {PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="chip-btn"
                      onClick={() => applyPreset(preset)}
                    >
                      + {preset.label}
                    </button>
                  ))}
                </div>

                {createError && (
                  <div className="alert alert-error">{createError}</div>
                )}

                <form onSubmit={handleCreatePoll}>
                  <div className="form-field">
                    <label className="field-label" htmlFor="poll-question">
                      Question or Meeting Topic
                    </label>
                    <input
                      id="poll-question"
                      className="text-input"
                      type="text"
                      maxLength={240}
                      placeholder="e.g. When should we hold Friday's design review?"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                    />
                  </div>

                  <div className="form-field">
                    <label className="field-label">
                      Options ({optionInputs.length}/12)
                    </label>
                    <div className="options-stack">
                      {optionInputs.map((opt, idx) => (
                        <div key={idx} className="option-input-row">
                          <input
                            className="text-input"
                            type="text"
                            maxLength={140}
                            placeholder={`Option ${idx + 1}`}
                            value={opt}
                            onChange={(e) =>
                              updateOptionInput(idx, e.target.value)
                            }
                          />
                          <button
                            type="button"
                            className="icon-btn danger"
                            disabled={optionInputs.length <= 2}
                            onClick={() => removeOptionInput(idx)}
                            aria-label={`Remove option ${idx + 1}`}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                    {optionInputs.length < 12 && (
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ marginTop: 8 }}
                        onClick={addOptionInput}
                      >
                        + Add option
                      </button>
                    )}
                  </div>

                  <label className="switch-row">
                    <span>
                      <span className="switch-title" style={{ display: "block" }}>
                        Allow multiple choices
                      </span>
                      <span className="switch-desc">
                        Ideal for meeting availability voting
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={allowMultiple}
                      onChange={(e) => setAllowMultiple(e.target.checked)}
                    />
                  </label>

                  <div className="form-field">
                    <label className="field-label" htmlFor="poll-slug">
                      Custom Share Slug (optional)
                    </label>
                    <input
                      id="poll-slug"
                      className="text-input"
                      type="text"
                      maxLength={48}
                      placeholder="e.g. friday-sync"
                      value={customSlug}
                      onChange={(e) => setCustomSlug(e.target.value)}
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary btn-full"
                    disabled={creating}
                  >
                    {creating ? "Creating Poll..." : "Launch Poll"}
                  </button>
                </form>
              </section>

              <section aria-label="Polls feed">
                <div className="toolbar">
                  <div className="tabs" role="tablist">
                    {(["all", "open", "closed"] as FilterStatus[]).map((status) => (
                      <button
                        key={status}
                        type="button"
                        role="tab"
                        aria-selected={filterStatus === status}
                        className={`tab-btn ${
                          filterStatus === status ? "is-active" : ""
                        }`}
                        onClick={() => setFilterStatus(status)}
                      >
                        {status === "all"
                          ? "All Polls"
                          : status === "open"
                            ? "Open"
                            : "Closed"}
                      </button>
                    ))}
                  </div>

                  <div className="search-box">
                    <input
                      className="text-input"
                      type="search"
                      placeholder="Filter polls or options..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                </div>

                {loadError && <div className="alert alert-error">{loadError}</div>}

                {loading ? (
                  <div className="card empty-state">Loading live polls...</div>
                ) : visiblePolls.length === 0 ? (
                  <div className="card empty-state">
                    No polls match your filter yet. Create one on the left to get started.
                  </div>
                ) : (
                  <div className="polls-stack">
                    {visiblePolls.map((poll) => (
                      <PollCard
                        key={poll.id}
                        poll={poll}
                        onUpdated={handlePollUpdated}
                        onDeleted={handlePollDeleted}
                        onOpenSlug={(slug) =>
                          navigateTo(`/p/${encodeURIComponent(slug)}`)
                        }
                      />
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

import { describe, expect, it } from "vitest";
import companion from "../src/ohmyhost/companion.js";

interface PollRow {
  id: number;
  slug: string;
  question: string;
  allow_multiple: boolean;
  closed: boolean;
  created_at: string;
}

interface OptionRow {
  id: number;
  poll_id: number;
  label: string;
  votes: number;
  position: number;
}

function createFakeDb() {
  const polls: PollRow[] = [];
  const options: OptionRow[] = [];
  let pollSeq = 1;
  let optionSeq = 1;

  const query = async ({ text, values = [] }: { text: string; values?: unknown[] }) => {
    const sql = text.replace(/\s+/g, " ").trim();
    const ok = (command: string, rows: unknown[]) => ({ command, rowCount: rows.length, rows });
    if (sql === "SELECT 1 AS ok") return ok("SELECT", [{ ok: 1 }]);
    if (sql.includes("FROM polls WHERE slug = $1") && sql.startsWith("SELECT id, slug")) {
      return ok("SELECT", polls.filter((p) => p.slug === String(values[0])));
    }
    if (sql.startsWith("SELECT id FROM polls WHERE slug = $1")) {
      return ok("SELECT", polls.filter((p) => p.slug === String(values[0])).map((p) => ({ id: p.id })));
    }
    if (sql.startsWith("SELECT id, slug, question, allow_multiple, closed, created_at FROM polls")) {
      let rows = [...polls];
      if (sql.includes("closed = FALSE")) rows = rows.filter((r) => !r.closed);
      if (sql.includes("closed = TRUE")) rows = rows.filter((r) => r.closed);
      return ok("SELECT", rows.sort((a, b) => b.id - a.id));
    }
    if (sql.startsWith("SELECT id, poll_id, label, votes, position FROM poll_options WHERE poll_id IN")) {
      const ids = new Set(values.map(Number));
      return ok("SELECT", options.filter((o) => ids.has(o.poll_id)));
    }
    if (sql.startsWith("SELECT id FROM poll_options WHERE poll_id = $1")) {
      return ok("SELECT", options.filter((o) => o.poll_id === Number(values[0])).map((o) => ({ id: o.id })));
    }
    if (sql.startsWith("SELECT id, poll_id, label, votes, position FROM poll_options WHERE poll_id = $1")) {
      return ok("SELECT", options.filter((o) => o.poll_id === Number(values[0])));
    }
    if (sql.startsWith("INSERT INTO polls")) {
      const row: PollRow = {
        id: pollSeq++,
        slug: String(values[0]),
        question: String(values[1]),
        allow_multiple: Boolean(values[2]),
        closed: Boolean(values[3]),
        created_at: new Date().toISOString(),
      };
      polls.push(row);
      return ok("INSERT", [row]);
    }
    if (sql.startsWith("INSERT INTO poll_options")) {
      const pollId = Number(values[0]);
      const inserted: OptionRow[] = [];
      for (let i = 1; i < values.length; i += 2) {
        const opt: OptionRow = {
          id: optionSeq++,
          poll_id: pollId,
          label: String(values[i]),
          votes: 0,
          position: Number(values[i + 1]),
        };
        options.push(opt);
        inserted.push(opt);
      }
      return ok("INSERT", inserted);
    }
    if (sql.startsWith("UPDATE poll_options SET votes = votes + 1")) {
      const pollId = Number(values[0]);
      const poll = polls.find((p) => p.id === pollId);
      if (!poll || poll.closed) return ok("UPDATE", []);
      const targetIds = new Set(values.slice(1).map(Number));
      const updated = options.filter((o) => o.poll_id === pollId && targetIds.has(o.id));
      for (const o of updated) o.votes += 1;
      return ok("UPDATE", updated.map((o) => ({ id: o.id })));
    }
    if (sql.startsWith("UPDATE polls SET question = $1")) {
      const poll = polls.find((p) => p.id === Number(values[3]));
      if (!poll) return ok("UPDATE", []);
      poll.question = String(values[0]);
      poll.allow_multiple = Boolean(values[1]);
      poll.closed = Boolean(values[2]);
      return ok("UPDATE", [poll]);
    }
    if (sql.startsWith("DELETE FROM polls WHERE id = $1")) {
      const id = Number(values[0]);
      const idx = polls.findIndex((p) => p.id === id);
      if (idx < 0) return ok("DELETE", []);
      polls.splice(idx, 1);
      return ok("DELETE", [{ id }]);
    }
    throw new Error(`Unhandled SQL in test double: ${sql}`);
  };

  return {
    query: async ({ text, sql, values, params }: { text?: string; sql?: string; values?: unknown[]; params?: unknown[] }) =>
      query({ text: text ?? sql ?? "", values: values ?? params ?? [] }),
    transaction: async (queries: readonly { text?: string; sql?: string; values?: unknown[]; params?: unknown[] }[]) => {
      const results = [];
      for (const q of queries) results.push(await query({ text: q.text ?? q.sql ?? "", values: q.values ?? q.params ?? [] }));
      return results;
    },
  };
}

describe("date-poll companion API", () => {
  it("reports health, creates polls, records votes, enforces closed state, and deletes polls", async () => {
    const db = createFakeDb();
    const env = { OHMYHOST_DATABASE: db as unknown as Parameters<typeof companion.fetch>[1]["OHMYHOST_DATABASE"] };

    const health = await companion.fetch(new Request("https://app.example/api/health"), env);
    expect(health.status).toBe(200);
    await expect(health.json()).resolves.toMatchObject({ ok: true, db: true });

    const createdRes = await companion.fetch(
      new Request("https://app.example/api/polls", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: "launch-sync",
          question: "When should we run the kickoff?",
          allow_multiple: false,
          options: ["Mon 10:00", "Tue 14:00"],
        }),
      }),
      env,
    );
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as { slug: string; options: { id: number }[] };
    expect(created.slug).toBe("launch-sync");
    expect(created.options).toHaveLength(2);

    const voteRes = await companion.fetch(
      new Request("https://app.example/api/polls/launch-sync/vote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ option_id: created.options[1].id }),
      }),
      env,
    );
    expect(voteRes.status).toBe(200);
    const afterVote = (await voteRes.json()) as { total_votes: number; options: { votes: number }[] };
    expect(afterVote.total_votes).toBe(1);
    expect(afterVote.options[1].votes).toBe(1);

    const closeRes = await companion.fetch(
      new Request("https://app.example/api/polls/launch-sync", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ closed: true }),
      }),
      env,
    );
    expect(closeRes.status).toBe(200);
    await expect(closeRes.json()).resolves.toMatchObject({ closed: true });

    const closedVoteRes = await companion.fetch(
      new Request("https://app.example/api/polls/launch-sync/vote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ option_id: created.options[0].id }),
      }),
      env,
    );
    expect(closedVoteRes.status).toBe(409);
    await expect(closedVoteRes.json()).resolves.toMatchObject({ error: "poll_closed" });

    const delRes = await companion.fetch(
      new Request("https://app.example/api/polls/launch-sync", { method: "DELETE" }),
      env,
    );
    expect(delRes.status).toBe(200);
  });
});

import {
  createPrivateDatabaseClient,
  type CustomerDatabaseBinding,
  type CustomerDatabaseParameter,
} from "@ohmyhost/customer-runtime/database";

export interface Env {
  OHMYHOST_DATABASE: CustomerDatabaseBinding;
}

type DbRow = Readonly<Record<string, unknown>>;

export interface PollOptionDto {
  id: number;
  poll_id: number;
  label: string;
  votes: number;
  position: number;
  percentage: number;
}

export interface PollDto {
  id: number;
  slug: string;
  question: string;
  allow_multiple: boolean;
  closed: boolean;
  created_at: string;
  total_votes: number;
  options: PollOptionDto[];
}

function jsonError(
  error: string,
  message: string,
  status: number,
  extra?: Record<string, unknown>,
): Response {
  return Response.json({ error, message, ...(extra ?? {}) }, { status });
}

function parsePositiveId(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const num = Number(raw.trim());
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return null;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 6);
}

async function readJsonBody(
  request: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false }> {
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

function serializePoll(row: DbRow, optionRows: readonly DbRow[]): PollDto {
  const rawOptions = optionRows
    .map((opt) => ({
      id: Number(opt.id),
      poll_id: Number(opt.poll_id),
      label: String(opt.label ?? ""),
      votes: Number(opt.votes ?? 0),
      position: Number(opt.position ?? 0),
    }))
    .sort((a, b) => a.position - b.position || a.id - b.id);

  const totalVotes = rawOptions.reduce((sum, opt) => sum + opt.votes, 0);
  const options: PollOptionDto[] = rawOptions.map((opt) => ({
    ...opt,
    percentage:
      totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 1000) / 10 : 0,
  }));

  return {
    id: Number(row.id),
    slug: String(row.slug ?? ""),
    question: String(row.question ?? ""),
    allow_multiple: Boolean(row.allow_multiple),
    closed: Boolean(row.closed),
    created_at: String(row.created_at ?? ""),
    total_votes: totalVotes,
    options,
  };
}

async function findPollRow(
  db: ReturnType<typeof createPrivateDatabaseClient>,
  idOrSlug: string,
): Promise<DbRow | null> {
  const numericId = parsePositiveId(idOrSlug);
  if (numericId !== null) {
    const { rows } = await db.query({
      text: `
        SELECT id, slug, question, allow_multiple, closed, created_at
        FROM polls
        WHERE id = $1
      `,
      values: [numericId],
    });
    return rows[0] ?? null;
  }

  const normalizedSlug = idOrSlug.trim().toLowerCase();
  if (!normalizedSlug) return null;
  const { rows } = await db.query({
    text: `
      SELECT id, slug, question, allow_multiple, closed, created_at
      FROM polls
      WHERE slug = $1
    `,
    values: [normalizedSlug],
  });
  return rows[0] ?? null;
}

async function loadPollWithOptions(
  db: ReturnType<typeof createPrivateDatabaseClient>,
  pollRow: DbRow,
): Promise<PollDto> {
  const pollId = Number(pollRow.id);
  const { rows: optionRows } = await db.query({
    text: `
      SELECT id, poll_id, label, votes, position
      FROM poll_options
      WHERE poll_id = $1
      ORDER BY position ASC, id ASC
    `,
    values: [pollId],
  });
  return serializePoll(pollRow, optionRows);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const db = createPrivateDatabaseClient(env.OHMYHOST_DATABASE);

    if (method === "GET" && path === "/api/health") {
      try {
        const { rows } = await db.query({
          text: "SELECT 1 AS ok",
          values: [],
        });
        const isOk = rows[0]?.ok === 1;
        return Response.json(
          { ok: isOk, db: isOk },
          { status: isOk ? 200 : 500 },
        );
      } catch (err) {
        return Response.json(
          {
            ok: false,
            db: false,
            error: err instanceof Error ? err.message : "database_error",
          },
          { status: 500 },
        );
      }
    }

    if (method === "GET" && path === "/api/polls") {
      const conditions: string[] = [];
      const values: CustomerDatabaseParameter[] = [];

      const statusParam = url.searchParams.get("status")?.trim();
      if (statusParam === "open") {
        conditions.push("closed = FALSE");
      } else if (statusParam === "closed") {
        conditions.push("closed = TRUE");
      }

      const qParam = url.searchParams.get("q")?.trim();
      if (qParam) {
        values.push(`%${qParam}%`);
        const idx = values.length;
        conditions.push(`(question ILIKE $${idx} OR slug ILIKE $${idx})`);
      }

      const whereClause =
        conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const { rows: pollRows } = await db.query({
        text: `
          SELECT id, slug, question, allow_multiple, closed, created_at
          FROM polls
          ${whereClause}
          ORDER BY created_at DESC, id DESC
        `,
        values,
      });

      if (pollRows.length === 0) {
        return Response.json({ polls: [] });
      }

      const pollIds = pollRows.map((r) => Number(r.id));
      const placeholders = pollIds.map((_, idx) => `$${idx + 1}`).join(", ");
      const { rows: optionRows } = await db.query({
        text: `
          SELECT id, poll_id, label, votes, position
          FROM poll_options
          WHERE poll_id IN (${placeholders})
          ORDER BY poll_id ASC, position ASC, id ASC
        `,
        values: pollIds,
      });

      const optionsByPoll = new Map<number, DbRow[]>();
      for (const opt of optionRows) {
        const pid = Number(opt.poll_id);
        const list = optionsByPoll.get(pid);
        if (list) {
          list.push(opt);
        } else {
          optionsByPoll.set(pid, [opt]);
        }
      }

      const polls = pollRows.map((row) =>
        serializePoll(row, optionsByPoll.get(Number(row.id)) ?? []),
      );

      return Response.json({ polls });
    }

    if (method === "POST" && path === "/api/polls") {
      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonError(
          "invalid_json",
          "Request body must be a JSON object.",
          400,
        );
      }
      const body = parsed.data;

      const question =
        typeof body.question === "string" ? body.question.trim() : "";
      if (!question) {
        return jsonError(
          "validation_error",
          "Poll question is required.",
          400,
        );
      }
      if (question.length > 240) {
        return jsonError(
          "validation_error",
          "Poll question must be 240 characters or fewer.",
          400,
        );
      }

      if (!Array.isArray(body.options)) {
        return jsonError(
          "validation_error",
          "Poll options must be an array of at least 2 choices.",
          400,
        );
      }

      const cleanLabels: string[] = [];
      for (const item of body.options) {
        let label = "";
        if (typeof item === "string") {
          label = item.trim();
        } else if (item && typeof item === "object" && !Array.isArray(item)) {
          const rawLabel = (item as Record<string, unknown>).label;
          if (typeof rawLabel === "string") {
            label = rawLabel.trim();
          }
        }
        if (label) {
          cleanLabels.push(label.slice(0, 140));
        }
      }

      if (cleanLabels.length < 2) {
        return jsonError(
          "validation_error",
          "Provide at least 2 non-empty poll options.",
          400,
        );
      }
      if (cleanLabels.length > 12) {
        return jsonError(
          "validation_error",
          "A poll can have at most 12 options.",
          400,
        );
      }

      const allowMultiple = Boolean(body.allow_multiple);
      const closed = Boolean(body.closed);

      const customSlug =
        typeof body.slug === "string" && body.slug.trim()
          ? slugify(body.slug)
          : "";
      if (typeof body.slug === "string" && body.slug.trim() && !customSlug) {
        return jsonError(
          "validation_error",
          "Slug must contain alphanumeric characters or hyphens.",
          400,
        );
      }

      const baseSlug = customSlug || slugify(question) || "poll";
      let slug = customSlug || `${baseSlug}-${randomSuffix()}`;

      if (customSlug) {
        const { rows: existingSlug } = await db.query({
          text: "SELECT id FROM polls WHERE slug = $1",
          values: [customSlug],
        });
        if (existingSlug.length > 0) {
          return jsonError(
            "slug_taken",
            `The slug "${customSlug}" is already in use.`,
            409,
          );
        }
      } else {
        for (let attempt = 0; attempt < 4; attempt++) {
          const { rows: clash } = await db.query({
            text: "SELECT id FROM polls WHERE slug = $1",
            values: [slug],
          });
          if (clash.length === 0) break;
          slug = `${baseSlug}-${randomSuffix()}`;
        }
      }

      const { rows: createdPolls } = await db.query({
        text: `
          INSERT INTO polls (slug, question, allow_multiple, closed)
          VALUES ($1, $2, $3, $4)
          RETURNING id, slug, question, allow_multiple, closed, created_at
        `,
        values: [slug, question, allowMultiple, closed],
      });
      const createdPoll = createdPolls[0];
      const pollId = Number(createdPoll.id);

      const optionValues: CustomerDatabaseParameter[] = [pollId];
      const valueTuples: string[] = [];
      for (let i = 0; i < cleanLabels.length; i++) {
        const labelIdx = optionValues.length + 1;
        optionValues.push(cleanLabels[i]);
        const posIdx = optionValues.length + 1;
        optionValues.push(i);
        valueTuples.push(`($1, $${labelIdx}, 0, $${posIdx})`);
      }

      const { rows: createdOptions } = await db.query({
        text: `
          INSERT INTO poll_options (poll_id, label, votes, position)
          VALUES ${valueTuples.join(", ")}
          RETURNING id, poll_id, label, votes, position
        `,
        values: optionValues,
      });

      return Response.json(serializePoll(createdPoll, createdOptions), {
        status: 201,
      });
    }

    const voteMatch = path.match(/^\/api\/polls\/([^/]+)\/vote$/);
    if (voteMatch && method === "POST") {
      const idOrSlug = decodeURIComponent(voteMatch[1]);
      const pollRow = await findPollRow(db, idOrSlug);
      if (!pollRow) {
        return jsonError("not_found", "Poll not found.", 404);
      }

      if (Boolean(pollRow.closed)) {
        return jsonError(
          "poll_closed",
          "This poll is closed and no longer accepts votes.",
          409,
        );
      }

      const parsed = await readJsonBody(request);
      if (!parsed.ok) {
        return jsonError(
          "invalid_json",
          "Request body must be a JSON object.",
          400,
        );
      }
      const body = parsed.data;

      const selectedIds: number[] = [];
      const seen = new Set<number>();

      if (Array.isArray(body.option_ids)) {
        for (const rawId of body.option_ids) {
          const parsedId = parsePositiveId(rawId);
          if (parsedId !== null && !seen.has(parsedId)) {
            seen.add(parsedId);
            selectedIds.push(parsedId);
          }
        }
      } else if (body.option_id !== undefined) {
        const parsedId = parsePositiveId(body.option_id);
        if (parsedId !== null) {
          seen.add(parsedId);
          selectedIds.push(parsedId);
        }
      }

      if (selectedIds.length === 0) {
        return jsonError(
          "validation_error",
          "Provide option_id or a non-empty option_ids array.",
          400,
        );
      }

      if (!Boolean(pollRow.allow_multiple) && selectedIds.length > 1) {
        return jsonError(
          "multiple_not_allowed",
          "This poll only allows selecting a single option.",
          400,
        );
      }

      const pollId = Number(pollRow.id);
      const { rows: validOptionRows } = await db.query({
        text: "SELECT id FROM poll_options WHERE poll_id = $1",
        values: [pollId],
      });
      const validIds = new Set(validOptionRows.map((r) => Number(r.id)));
      for (const id of selectedIds) {
        if (!validIds.has(id)) {
          return jsonError(
            "invalid_option",
            `Option ${id} does not belong to this poll.`,
            400,
          );
        }
      }

      const placeholders = selectedIds
        .map((_, idx) => `$${idx + 2}`)
        .join(", ");
      const { rows: updatedRows } = await db.query({
        text: `
          UPDATE poll_options
          SET votes = votes + 1
          WHERE poll_id = $1
            AND id IN (${placeholders})
            AND EXISTS (
              SELECT 1 FROM polls p WHERE p.id = poll_options.poll_id AND p.closed = FALSE
            )
          RETURNING id
        `,
        values: [pollId, ...selectedIds],
      });

      if (updatedRows.length === 0) {
        return jsonError(
          "poll_closed",
          "This poll is closed and no longer accepts votes.",
          409,
        );
      }

      const freshPollRow = await findPollRow(db, String(pollId));
      if (!freshPollRow) {
        return jsonError("not_found", "Poll not found.", 404);
      }
      const updatedPoll = await loadPollWithOptions(db, freshPollRow);
      return Response.json({
        ...updatedPoll,
        voted_option_ids: selectedIds,
      });
    }

    const pollMatch = path.match(/^\/api\/polls\/([^/]+)$/);
    if (pollMatch) {
      const idOrSlug = decodeURIComponent(pollMatch[1]);
      const pollRow = await findPollRow(db, idOrSlug);
      if (!pollRow) {
        return jsonError("not_found", "Poll not found.", 404);
      }
      const pollId = Number(pollRow.id);

      if (method === "GET") {
        const poll = await loadPollWithOptions(db, pollRow);
        return Response.json(poll);
      }

      if (method === "PATCH") {
        const parsed = await readJsonBody(request);
        if (!parsed.ok) {
          return jsonError(
            "invalid_json",
            "Request body must be a JSON object.",
            400,
          );
        }
        const body = parsed.data;

        let nextQuestion = String(pollRow.question ?? "");
        if (body.question !== undefined) {
          if (typeof body.question !== "string" || !body.question.trim()) {
            return jsonError(
              "validation_error",
              "Poll question cannot be empty.",
              400,
            );
          }
          if (body.question.trim().length > 240) {
            return jsonError(
              "validation_error",
              "Poll question must be 240 characters or fewer.",
              400,
            );
          }
          nextQuestion = body.question.trim();
        }

        let nextAllowMultiple = Boolean(pollRow.allow_multiple);
        if (body.allow_multiple !== undefined) {
          if (typeof body.allow_multiple !== "boolean") {
            return jsonError(
              "validation_error",
              "allow_multiple must be a boolean.",
              400,
            );
          }
          nextAllowMultiple = body.allow_multiple;
        }

        let nextClosed = Boolean(pollRow.closed);
        if (body.closed !== undefined) {
          if (typeof body.closed !== "boolean") {
            return jsonError(
              "validation_error",
              "closed must be a boolean.",
              400,
            );
          }
          nextClosed = body.closed;
        }

        const { rows: updatedRows } = await db.query({
          text: `
            UPDATE polls
            SET question = $1,
                allow_multiple = $2,
                closed = $3
            WHERE id = $4
            RETURNING id, slug, question, allow_multiple, closed, created_at
          `,
          values: [nextQuestion, nextAllowMultiple, nextClosed, pollId],
        });

        const updatedPoll = await loadPollWithOptions(db, updatedRows[0]);
        return Response.json(updatedPoll);
      }

      if (method === "DELETE") {
        const { rows } = await db.query({
          text: "DELETE FROM polls WHERE id = $1 RETURNING id",
          values: [pollId],
        });
        if (rows.length === 0) {
          return jsonError("not_found", "Poll not found.", 404);
        }
        return Response.json({ deleted: true, id: Number(rows[0].id) });
      }
    }

    return Response.json({ error: "not_found" }, { status: 404 });
  },
};

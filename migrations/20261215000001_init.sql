CREATE TABLE IF NOT EXISTS polls (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  question TEXT NOT NULL,
  allow_multiple BOOLEAN NOT NULL DEFAULT FALSE,
  closed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS poll_options (
  id BIGSERIAL PRIMARY KEY,
  poll_id BIGINT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  votes INTEGER NOT NULL DEFAULT 0 CHECK (votes >= 0),
  position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_polls_created_at ON polls (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_poll_options_poll_pos ON poll_options (poll_id, position ASC, id ASC);

INSERT INTO polls (slug, question, allow_multiple, closed)
SELECT v.slug, v.question, v.allow_multiple, v.closed
FROM (
  VALUES
    ('q4-kickoff-slot', 'Which time works best for our Q4 Product Kickoff?', TRUE, FALSE),
    ('stack-priority-2027', 'What should our engineering team ship first next sprint?', FALSE, FALSE),
    ('offsite-city-vote', 'Where should we host the annual team offsite?', FALSE, TRUE)
) AS v(slug, question, allow_multiple, closed)
WHERE NOT EXISTS (SELECT 1 FROM polls);

INSERT INTO poll_options (poll_id, label, votes, position)
SELECT p.id, o.label, o.votes, o.position
FROM (
  VALUES
    ('q4-kickoff-slot', 'Tue, Dec 16 · 10:00 AM CET', 14, 0),
    ('q4-kickoff-slot', 'Wed, Dec 17 · 2:00 PM CET', 21, 1),
    ('q4-kickoff-slot', 'Thu, Dec 18 · 11:00 AM CET', 9, 2),
    ('q4-kickoff-slot', 'Fri, Dec 19 · 9:30 AM CET', 5, 3),
    ('stack-priority-2027', 'Real-time collaborative cursors', 32, 0),
    ('stack-priority-2027', 'SSO / SAML enterprise login', 27, 1),
    ('stack-priority-2027', 'Webhook & Slack notifications', 19, 2),
    ('offsite-city-vote', 'Lisbon, Portugal', 28, 0),
    ('offsite-city-vote', 'Berlin, Germany', 18, 1),
    ('offsite-city-vote', 'Barcelona, Spain', 22, 2)
) AS o(slug, label, votes, position)
JOIN polls p ON p.slug = o.slug
WHERE NOT EXISTS (SELECT 1 FROM poll_options);

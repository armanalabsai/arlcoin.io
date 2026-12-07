-- ARL for universities: class codes (packages/mcp/src/classroom.ts). Tokens are stored only as
-- SHA-256 hashes; students are known by the nickname their teacher gave them, nothing else.
CREATE TABLE IF NOT EXISTS edu_logins (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  email TEXT NOT NULL CHECK (length(email) <= 254),
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS edu_sessions (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  email TEXT NOT NULL CHECK (length(email) <= 254),
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS edu_courses (
  id TEXT PRIMARY KEY CHECK (length(id) = 16),
  teacher_email TEXT NOT NULL CHECK (length(teacher_email) <= 254),
  title TEXT NOT NULL CHECK (length(title) <= 80),
  secret TEXT NOT NULL CHECK (length(secret) = 64),
  open_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS edu_courses_teacher_idx ON edu_courses (teacher_email, created_at);
CREATE TABLE IF NOT EXISTS edu_members (
  id TEXT PRIMARY KEY CHECK (length(id) = 16),
  course_id TEXT NOT NULL REFERENCES edu_courses (id),
  nickname TEXT NOT NULL CHECK (length(nickname) <= 40),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  joined_at INTEGER NOT NULL,
  UNIQUE (course_id, nickname)
);
CREATE TABLE IF NOT EXISTS edu_submissions (
  request_id TEXT PRIMARY KEY CHECK (length(request_id) = 66),
  member_id TEXT NOT NULL REFERENCES edu_members (id),
  course_id TEXT NOT NULL REFERENCES edu_courses (id),
  repository TEXT NOT NULL CHECK (length(repository) <= 300),
  commit_sha TEXT NOT NULL CHECK (length(commit_sha) <= 64),
  submitted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS edu_submissions_course_idx ON edu_submissions (course_id, member_id, submitted_at);

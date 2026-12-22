CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  title TEXT NOT NULL DEFAULT 'IEEE MCQ Exam',
  duration_min INTEGER NOT NULL DEFAULT 30,
  per_student INTEGER NOT NULL DEFAULT 0,      -- 0 = every question
  max_violations INTEGER NOT NULL DEFAULT 3,   -- auto-submit on this violation
  negative REAL NOT NULL DEFAULT 0,            -- marks cut per wrong answer
  seb_only INTEGER NOT NULL DEFAULT 0,
  is_open INTEGER NOT NULL DEFAULT 0,
  open_batch TEXT NOT NULL DEFAULT '',         -- '' = all batches
  reg_open INTEGER NOT NULL DEFAULT 0,         -- 1 = students can register themselves
  team_size INTEGER NOT NULL DEFAULT 4         -- 1 = every student writes alone
);
INSERT OR IGNORE INTO settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  question TEXT NOT NULL,
  options TEXT NOT NULL,                       -- JSON array of 2 to 4 options
  answer INTEGER NOT NULL,                     -- index of the correct option
  marks REAL NOT NULL DEFAULT 1
);

-- One row per login. For a team, roll holds the team ID (TEAM001) and name the team name.
CREATE TABLE IF NOT EXISTS students (
  roll TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  batch TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '',               -- not used any more
  device TEXT,
  token TEXT,
  phone TEXT,                                  -- login is roll number + phone
  registered_at INTEGER,
  is_team INTEGER NOT NULL DEFAULT 0,
  login_by TEXT                                -- roll number of the member who logged in
) WITHOUT ROWID;

-- A roll number is the primary key, so nobody can be in two teams.
CREATE TABLE IF NOT EXISTS members (
  roll TEXT PRIMARY KEY,
  team TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  pos INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS members_team ON members (team);

CREATE TABLE IF NOT EXISTS attempts (
  roll TEXT PRIMARY KEY,
  paper TEXT NOT NULL,                         -- JSON [[questionId, [option order]], ...]
  answers TEXT NOT NULL DEFAULT '{}',          -- JSON {questionId: chosen position}
  started_at INTEGER NOT NULL,
  deadline INTEGER NOT NULL,
  finished_at INTEGER,
  reason TEXT,                                 -- submitted | violations | time | admin
  violations INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS violations (
  roll TEXT NOT NULL,
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  at INTEGER NOT NULL,
  cleared INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (roll, id)
) WITHOUT ROWID;

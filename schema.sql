-- Mintcode database. Safe to run again (every line says IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw TEXT NOT NULL,
  created INTEGER NOT NULL
);
-- kind 'web' = a browser login, 'api' = a token made in Settings for the mint tool
CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  name TEXT,
  created INTEGER NOT NULL,
  expires INTEGER
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS repos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  private INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  UNIQUE(owner_id, name)
);
CREATE INDEX IF NOT EXISTS repos_updated ON repos(updated);
-- a line is a branch: a name that points at the newest save
CREATE TABLE IF NOT EXISTS refs (
  repo_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  head TEXT,
  PRIMARY KEY (repo_id, name)
);
-- a save is a whole snapshot: its tree maps every file path to a content hash
CREATE TABLE IF NOT EXISTS saves (
  repo_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  parent TEXT,
  message TEXT NOT NULL,
  author TEXT NOT NULL,
  time INTEGER NOT NULL,
  tree TEXT NOT NULL,
  PRIMARY KEY (repo_id, id)
);
CREATE TABLE IF NOT EXISTS blobs (
  hash TEXT PRIMARY KEY,
  enc TEXT NOT NULL,
  content TEXT NOT NULL,
  size INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS repo_blobs (
  repo_id INTEGER NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (repo_id, hash)
);
CREATE TABLE IF NOT EXISTS stars (
  repo_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (repo_id, user_id)
);
CREATE TABLE IF NOT EXISTS hits (
  key TEXT NOT NULL,
  window INTEGER NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (key, window)
);

-- ---- added in version 2 (the Worker also makes these by itself) ----
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS marks (repo_id INTEGER NOT NULL, name TEXT NOT NULL, save_id TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, PRIMARY KEY (repo_id, name));
CREATE TABLE IF NOT EXISTS issues (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL, number INTEGER NOT NULL, user_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'open', created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE (repo_id, number));
CREATE INDEX IF NOT EXISTS issues_repo ON issues(repo_id, state, number);
CREATE TABLE IF NOT EXISTS issue_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, issue_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS issue_comments_issue ON issue_comments(issue_id, id);
CREATE TABLE IF NOT EXISTS collaborators (repo_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (repo_id, user_id));
CREATE INDEX IF NOT EXISTS collaborators_user ON collaborators(user_id);
CREATE TABLE IF NOT EXISTS forks (repo_id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS forks_parent ON forks(parent_id);

-- ---- added in version 3 (labels, pull requests, reactions, notifications, following, profiles, topics, settings) ----
CREATE TABLE IF NOT EXISTS labels (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE, color TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', UNIQUE (repo_id, name));
CREATE TABLE IF NOT EXISTS issue_labels (issue_id INTEGER NOT NULL, label_id INTEGER NOT NULL, PRIMARY KEY (issue_id, label_id));
CREATE TABLE IF NOT EXISTS issue_assignees (issue_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (issue_id, user_id));
CREATE TABLE IF NOT EXISTS prs (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL, number INTEGER NOT NULL, user_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'open', source_repo_id INTEGER NOT NULL, source_line TEXT NOT NULL, target_line TEXT NOT NULL, head_save TEXT NOT NULL, base_save TEXT, merged_save TEXT, merged_by INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE (repo_id, number));
CREATE INDEX IF NOT EXISTS prs_repo ON prs(repo_id, state, number);
CREATE TABLE IF NOT EXISTS pr_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, pr_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'comment', created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS pr_comments_pr ON pr_comments(pr_id, id);
CREATE TABLE IF NOT EXISTS reactions (kind TEXT NOT NULL, target_id INTEGER NOT NULL, user_id INTEGER NOT NULL, emoji TEXT NOT NULL, PRIMARY KEY (kind, target_id, user_id, emoji));
CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, actor_id INTEGER NOT NULL, kind TEXT NOT NULL, repo_id INTEGER, ref TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, id);
CREATE TABLE IF NOT EXISTS watchers (repo_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (repo_id, user_id));
CREATE TABLE IF NOT EXISTS follows (follower INTEGER NOT NULL, followee INTEGER NOT NULL, PRIMARY KEY (follower, followee));
CREATE INDEX IF NOT EXISTS follows_followee ON follows(followee);
CREATE TABLE IF NOT EXISTS profiles (user_id INTEGER PRIMARY KEY, bio TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS pins (user_id INTEGER NOT NULL, repo_id INTEGER NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, repo_id));
CREATE TABLE IF NOT EXISTS repo_topics (repo_id INTEGER NOT NULL, topic TEXT NOT NULL, PRIMARY KEY (repo_id, topic));
CREATE INDEX IF NOT EXISTS repo_topics_topic ON repo_topics(topic);
CREATE TABLE IF NOT EXISTS repo_settings (repo_id INTEGER NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (repo_id, k));

-- ---- added in version 4 (profile pictures) ----
CREATE TABLE IF NOT EXISTS avatars (user_id INTEGER PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL);
-- version 5
CREATE TABLE IF NOT EXISTS bans (user_id INTEGER PRIMARY KEY, reason TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS announcements (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created INTEGER NOT NULL, ends INTEGER);
CREATE TABLE IF NOT EXISTS repo_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, reporter_id INTEGER NOT NULL, repo_id INTEGER NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, admin TEXT NOT NULL, action TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS featured (repo_id INTEGER PRIMARY KEY, created INTEGER NOT NULL);
-- version 6: spoons, knives and whisks
CREATE TABLE IF NOT EXISTS pr_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, pr_id INTEGER NOT NULL, kind TEXT NOT NULL, target_line TEXT NOT NULL, save_id TEXT, user_id INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS pr_actions_pr ON pr_actions(pr_id);
CREATE TABLE IF NOT EXISTS whisks (pr_id INTEGER PRIMARY KEY, variation TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS whisk_sources (whisk_pr_id INTEGER NOT NULL, source_pr_id INTEGER NOT NULL, position INTEGER NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', PRIMARY KEY (whisk_pr_id, source_pr_id));
CREATE INDEX IF NOT EXISTS whisk_sources_src ON whisk_sources(source_pr_id);

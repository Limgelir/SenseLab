-- One committed event is the source of truth. The other two tables are projections.
CREATE TABLE attempts (
  id INTEGER PRIMARY KEY,
  profile_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  pack_version INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  correct_sense TEXT NOT NULL,
  chosen_sense TEXT NOT NULL,
  hint_used INTEGER NOT NULL CHECK (hint_used IN (0,1)),
  correct INTEGER NOT NULL CHECK (correct IN (0,1)),
  cue_matched INTEGER NOT NULL CHECK (cue_matched IN (0,1)),
  answered_at TEXT NOT NULL,
  request_json TEXT NOT NULL CHECK (json_valid(request_json)),
  response_json TEXT NOT NULL CHECK (json_valid(response_json)),
  UNIQUE(profile_id, event_id),
  UNIQUE(profile_id, sequence)
) STRICT;

CREATE INDEX recent_questions ON attempts (profile_id,pack_version,question_id,sequence DESC);
CREATE INDEX confusion_totals ON attempts (profile_id,correct_sense,chosen_sense) WHERE correct=0;

CREATE TABLE sense_state (
  profile_id TEXT NOT NULL,
  sense TEXT NOT NULL,
  first_sequence INTEGER NOT NULL,
  last_mistake TEXT,
  independent_total INTEGER NOT NULL DEFAULT 0,
  independent_correct INTEGER NOT NULL DEFAULT 0 CHECK (independent_correct BETWEEN 0 AND independent_total),
  stage INTEGER NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 3),
  review_at TEXT,
  review_question TEXT,
  CHECK ((review_at IS NULL) = (review_question IS NULL)),
  PRIMARY KEY(profile_id,sense),
  FOREIGN KEY(profile_id,first_sequence) REFERENCES attempts(profile_id,sequence)
) STRICT;

CREATE TABLE sessions (
  profile_id TEXT PRIMARY KEY,
  pack_version INTEGER NOT NULL,
  last_sequence INTEGER NOT NULL,
  last_answered_at TEXT NOT NULL,
  target_sense TEXT NOT NULL,
  next_question TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('lesson','review')),
  FOREIGN KEY(profile_id,last_sequence) REFERENCES attempts(profile_id,sequence),
  FOREIGN KEY(profile_id,target_sense) REFERENCES sense_state(profile_id,sense)
) STRICT;

PRAGMA application_id=1397050963;
PRAGMA user_version=1;

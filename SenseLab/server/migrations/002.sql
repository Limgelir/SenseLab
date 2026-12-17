-- Additive only. Legacy events, sessions and due dates stay byte-for-byte replayable.
CREATE TABLE v2_packs (
  version INTEGER PRIMARY KEY CHECK (version >= 2),
  bundle TEXT NOT NULL CHECK (json_valid(bundle))
) STRICT;

CREATE TABLE v2_attempts (
  profile_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  pack_version INTEGER NOT NULL REFERENCES v2_packs(version),
  request_json TEXT NOT NULL CHECK (json_valid(request_json)),
  response_json TEXT NOT NULL CHECK (json_valid(response_json)),
  replays INTEGER NOT NULL DEFAULT 0 CHECK (replays >= 0),
  PRIMARY KEY(profile_id, sequence),
  UNIQUE(profile_id, event_id)
) STRICT;

-- One consistent projection per profile. Includes every pending word and sense, including cross-word switches.
CREATE TABLE v2_profiles (
  profile_id TEXT PRIMARY KEY,
  last_sequence INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (json_valid(state) AND json_extract(state,'$.lastSequence')=last_sequence),
  FOREIGN KEY(profile_id, last_sequence) REFERENCES v2_attempts(profile_id, sequence)
) STRICT;

PRAGMA user_version=2;

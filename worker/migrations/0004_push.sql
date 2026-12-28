-- Where to wake a Chrome installation, given to it by Google's push service. Deleted with it.
ALTER TABLE installations ADD COLUMN push TEXT;
-- One signing key per deployment, made on first use. It can only sign empty wake-ups.
CREATE TABLE push_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  public_key TEXT NOT NULL,
  private_key TEXT NOT NULL
);

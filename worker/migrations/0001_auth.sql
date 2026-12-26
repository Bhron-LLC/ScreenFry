-- Browser and OAuth credentials are independent. No account or browser data here.
CREATE TABLE installations (
  id TEXT PRIMARY KEY,
  browser TEXT NOT NULL CHECK (browser IN ('chrome','safari'))
);
CREATE TABLE pairing (
  code_hash TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL UNIQUE REFERENCES installations(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX pairing_expiry ON pairing(expires_at);

CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  redirect TEXT NOT NULL,
  method TEXT NOT NULL,
  secret_hash TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX client_age ON oauth_clients(created_at);

-- Session, consent preview and the resulting one-minute authorization code.
-- Only the preview holds pairing hashes. Only a consented flow has device ids.
CREATE TABLE oauth_flows (
  flow_hash TEXT PRIMARY KEY,
  cookie_hash TEXT NOT NULL,
  client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  challenge TEXT NOT NULL,
  first_hash TEXT,
  second_hash TEXT,
  code_hash TEXT UNIQUE,
  first_id TEXT REFERENCES installations(id) ON DELETE CASCADE,
  second_id TEXT REFERENCES installations(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX flow_expiry ON oauth_flows(expires_at);
CREATE INDEX flow_first ON oauth_flows(first_id);
CREATE INDEX flow_second ON oauth_flows(second_id);
CREATE INDEX flow_client ON oauth_flows(client_id);

CREATE TABLE grants (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(id),
  assistant TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE,
  access_until INTEGER NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX grant_expiry ON grants(expires_at);
CREATE INDEX grant_client ON grants(client_id);
CREATE TABLE grant_links (
  grant_id TEXT NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  installation_id TEXT NOT NULL REFERENCES installations(id) ON DELETE CASCADE,
  PRIMARY KEY(grant_id, installation_id)
);
CREATE INDEX linked_browser ON grant_links(installation_id);
CREATE TABLE spent_refresh (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES grants(id) ON DELETE CASCADE
);
CREATE INDEX refresh_family ON spent_refresh(grant_id);

-- A re-pair takes effect only after the PKCE exchange. Leave the previous
-- grant's other browser and every other assistant's permissions untouched.
CREATE TRIGGER replace_link AFTER INSERT ON grant_links BEGIN
  DELETE FROM grant_links
  WHERE installation_id = NEW.installation_id AND grant_id <> NEW.grant_id
    AND (SELECT assistant FROM grants WHERE id=grant_links.grant_id)
      = (SELECT assistant FROM grants WHERE id=NEW.grant_id);
END;
CREATE TRIGGER unlink_last AFTER DELETE ON grant_links BEGIN
  DELETE FROM grants WHERE id = OLD.grant_id AND NOT EXISTS
    (SELECT 1 FROM grant_links WHERE grant_id = OLD.grant_id);
END;

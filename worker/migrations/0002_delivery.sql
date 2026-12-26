CREATE TABLE attempts (
  id TEXT PRIMARY KEY, minute INTEGER NOT NULL, count INTEGER NOT NULL
);
CREATE INDEX attempts_by_minute ON attempts(minute);

-- The sequence is global, including across assistants and reconnects.
CREATE TABLE requests (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  grant_id TEXT NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  retry_key TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(grant_id, retry_key)
);
CREATE INDEX requests_by_time ON requests(created_at);

-- Only an undelivered row needs the site, requested setting or installation.
CREATE TABLE deliveries (
  revision INTEGER NOT NULL REFERENCES requests(revision) ON DELETE CASCADE,
  browser TEXT NOT NULL,
  installation_id TEXT,
  restriction TEXT,
  payload TEXT,
  expires_at INTEGER,
  acknowledged_at INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  PRIMARY KEY(revision, browser)
);
CREATE INDEX pending_by_device ON deliveries(installation_id, restriction)
  WHERE installation_id IS NOT NULL;
CREATE INDEX pending_by_expiry ON deliveries(expires_at) WHERE expires_at IS NOT NULL;

CREATE TRIGGER clear_details AFTER UPDATE OF status ON deliveries
WHEN NEW.status NOT IN ('password','pending','permission') BEGIN
  UPDATE deliveries SET installation_id=NULL, restriction=NULL, payload=NULL, expires_at=NULL
    WHERE revision=NEW.revision AND browser=NEW.browser;
END;
CREATE TRIGGER replace_older AFTER INSERT ON deliveries BEGIN
  UPDATE deliveries SET status=CASE WHEN expires_at <=
    (SELECT created_at FROM requests WHERE revision=NEW.revision)
    THEN 'expired' ELSE 'superseded' END
    WHERE installation_id=NEW.installation_id AND restriction=NEW.restriction
      AND revision<NEW.revision;
END;
CREATE TRIGGER stop_delivery AFTER DELETE ON grant_links BEGIN
  UPDATE deliveries SET status='disconnected'
    WHERE installation_id=OLD.installation_id AND revision IN
      (SELECT revision FROM requests WHERE grant_id=OLD.grant_id);
END;

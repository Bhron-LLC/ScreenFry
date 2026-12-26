-- A Google client registers several exact callbacks, separated by spaces in
-- oauth_clients.redirect. Each flow remembers the one it started with.
ALTER TABLE oauth_flows ADD COLUMN redirect TEXT NOT NULL DEFAULT '';

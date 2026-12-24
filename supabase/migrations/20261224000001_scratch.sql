-- The student's scratch-pad text at the moment he checked an answer (trimmed to 500 characters by the app).
alter table attempts add column if not exists scratch text;

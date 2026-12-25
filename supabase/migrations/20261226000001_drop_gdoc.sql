-- The Google Doc is no longer a source: Classroom is read by the collector.
-- Old imports with source 'gdoc' stay on record, so the imports check keeps that value.
alter table public.settings drop column if exists gdoc_id;

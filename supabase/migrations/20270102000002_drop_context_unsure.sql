-- The class-notes review no longer keeps a "not sure about" list.
alter table class_context drop column if exists unsure;

-- More floor objects, and an indoor/outdoor area on each plan.

ALTER TABLE floor_plans ADD COLUMN area TEXT NOT NULL DEFAULT 'indoor';

CREATE TABLE floor_items_v2 (
  id INTEGER PRIMARY KEY,
  floor_plan_id INTEGER NOT NULL REFERENCES floor_plans(id),
  kind TEXT NOT NULL CHECK(kind IN ('bar','stage','dj','entrance','wc','wall','label','plant','door','window','umbrella','sofa','kitchen')),
  label TEXT,
  x REAL NOT NULL,
  y REAL NOT NULL,
  w REAL NOT NULL,
  h REAL NOT NULL,
  rotation REAL NOT NULL DEFAULT 0,
  color TEXT
);

INSERT INTO floor_items_v2(id, floor_plan_id, kind, label, x, y, w, h, rotation, color)
SELECT id, floor_plan_id, kind, label, x, y, w, h, rotation, color FROM floor_items;

DROP TABLE floor_items;
ALTER TABLE floor_items_v2 RENAME TO floor_items;

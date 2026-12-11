-- События воронки опросника: одна строка = один посетитель сделал шаг в этот день (повторы не считаются).
CREATE TABLE IF NOT EXISTS ev (
  day TEXT NOT NULL,          -- дата по Алматы, YYYY-MM-DD
  sid TEXT NOT NULL,          -- случайный номер браузера, без имени и телефона
  ev TEXT NOT NULL,           -- visit, start, q2..q5, lead
  src TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (day, sid, ev)
);
CREATE INDEX IF NOT EXISTS ev_day ON ev(day, ev);

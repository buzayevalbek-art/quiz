-- Примерный город посетителя по интернет-подключению (без IP-адреса).
ALTER TABLE ev ADD COLUMN city TEXT NOT NULL DEFAULT '';

-- Ответы владельца людям, написавшим боту (10.12.2026): какое уведомление у владельца относится к какому чату.
-- Применить: npx wrangler d1 execute qazaq-trainer-stats --remote --file=migrate-2026-12-10-dialogs.sql
CREATE TABLE IF NOT EXISTS tg_dialogs (owner_msg INTEGER PRIMARY KEY, chat INTEGER NOT NULL, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tg_dialogs_ts ON tg_dialogs (ts);

-- What the requester says wrote the work ("chatgpt", "claude", ...), when it says so (packages/mcp/src/queue.ts).
ALTER TABLE requests ADD COLUMN assistant TEXT CHECK (assistant IS NULL OR length(assistant) <= 40);

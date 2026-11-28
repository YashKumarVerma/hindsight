// Pure, so scripts/*.ts can import it under plain node. Override with DATABASE_URL.
export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/claude_history"

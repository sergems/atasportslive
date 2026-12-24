// Ensures modules that validate required env vars at import time can be loaded in unit tests.
process.env.DATABASE_URL ||= "postgresql://test:test@localhost:5432/test";
process.env.SESSION_SECRET ||= "test-secret";

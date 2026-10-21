import { defineWorkersConfig, readD1Migrations } from "@cloudflare/vitest-pool-workers/config";

const migrations = await readD1Migrations("./migrations");

export default defineWorkersConfig({
  test: {
    setupFiles: ["./test/setup.ts"],
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            DEV_MODE: "true",
            EMAIL_CODE_PEPPER: "test-pepper",
            GOOGLE_CLIENT_ID: "test-client-id",
            GOOGLE_JWKS_URL: "https://example.test/jwks"
          }
        }
      }
    }
  }
});

import { defineRailway, github, preserve, project, service } from "railway/iac";

// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "sanctum";

export default defineRailway(() => {
  const sanctum = service("sanctum", {
    source: github("EPW80/sanctum"),
    start: "node server.js",
    healthcheck: "/health",
    healthcheckTimeout: 30,
    deploy: {
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 3,
    },
    // builder from CaC: "NIXPACKS"
    env: {
      AUTH_TOKEN: preserve(),
      CORS_ORIGIN: preserve(),
      MONGODB_URI: preserve(),
      PUBLIC_URL: preserve(),
      STRIPE_SECRET_KEY: preserve(),
      ANALYTICS_ENABLED: preserve(),
      AI_ENABLED: preserve(),
      OPENAI_API_KEY: preserve(),
      OPENAI_MODEL: preserve(),
      AI_EMBEDDING_MODEL: preserve(),
      AI_INPUT_USD_PER_MILLION: preserve(),
      AI_OUTPUT_USD_PER_MILLION: preserve(),
      AI_EMBEDDING_USD_PER_MILLION: preserve(),
    },
  });
  return project("captivating-wholeness", {
    resources: [sanctum],
  });
});

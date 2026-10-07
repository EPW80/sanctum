# AI authoring in sanctum

The admin compose view now has a writing assistant. Give it an idea; it calls an archive search tool, drafts markdown with a category and tags, cites exact passages used for tone or facts, and submits the result to an independent editor model. The result fills the editor as a **draft**. The owner reviews it and explicitly chooses publish or schedule. The agent has no publish, delete, file system, web browsing, or arbitrary database-write tool.

## Enable locally or on Railway

Set `AI_ENABLED=true`, `OPENAI_API_KEY`, and `OPENAI_MODEL` in the backend environment, then restart/redeploy the app. Choose a model your OpenAI project can access that supports Responses API function calling and structured outputs. The controls stay hidden unless all three are set. On Railway, add the variables to the existing Sanctum app service; use the existing MongoDB connection. No new service or database migration is needed. Secrets never reach the browser. Published text and the author's prompt are sent to OpenAI; unpublished archive posts and media are excluded.

Optional `AI_EMBEDDING_MODEL` enables vectors alongside keyword retrieval. Set current per-million-token prices in `AI_INPUT_USD_PER_MILLION`, `AI_OUTPUT_USD_PER_MILLION`, and (when using embeddings) `AI_EMBEDDING_USD_PER_MILLION` to display a cost estimate. No pricing is assumed. Provider billing may differ from these estimates.

## Workflow and publish gate

1. Open admin → new post → writing assistant. Write a prompt (up to 2000 characters).
2. Choose **draft an idea**. Existing text requires confirmation before replacement.
3. Inspect the draft, evaluation issues, source quotes, token usage, and elapsed time.
4. Edit as needed, then **check current text**. Evaluation does not replace edits.
5. Save a draft at any time. Publish or schedule only after the current title, content, category and tags pass. Media is outside these text evaluations and needs human review.

The server binds approval to a SHA-256 fingerprint of canonical post fields, rather than a browser boolean. It also verifies cited passages are still public and unchanged at publication time. Existing AI provenance persists through saves and cannot be cleared to skip checks. Human-written posts keep their existing flow. This gate tracks app-created AI provenance; it cannot detect AI text pasted as an ordinary new post. A passing model review is evidence, not a guarantee of factual accuracy or moderation. Owner review remains necessary.

**Recent drafts** restores the last twenty runs, including a checkpointed draft from a failed evaluation. Rechecking produces a new run linked to its parent. Text edited while a request is running is preserved; the result remains available in history. Completed and failed run records persist in MongoDB (`airuns`). A process crash can leave a run marked running/retrieving/evaluating: checkpointed drafts can be recovered, but inference is not automatically resumed. History and run details require admin authentication.

## Retrieval

The search tool reads at most the 100 most recent published posts, split into 900-character passages with 200-character overlap, capped at 500 passages. Chunk IDs include the post ID, offset and content hash so edits invalidate old vectors. BM25 ranks keyword matches. When embeddings are enabled, cosine similarity and BM25 rankings combine through reciprocal rank fusion. Returned sources contain post links and exact text; draft citations must quote retrieved text exactly. Empty archives permit prompt-only drafts. Evaluation of edits revalidates source text against the current public archive.

Vectors are cached in MongoDB (`aiembeddings`) for thirty days, partitioned by embedding model. A cold query embeds up to eight keyword candidates (or eight recent passages when there are no matches); full semantic recall within the bounded corpus requires a backfill:

```sh
npm run ai:index             # free preview: report missing chunks
npm run ai:index -- --write  # embed missing chunks; incurs provider charges
```

Backfill defaults to a 200000-token budget, configurable with `AI_INDEX_TOKEN_BUDGET` (7000–1000000). It writes each batch independently, so rerunning continues missing work. Deleted/unpublished posts' cached vectors are excluded by the fresh public corpus. Embedding errors fall back to keyword retrieval and appear in the run trace. For a much larger archive, replace this bounded adapter with a persistent full-corpus index (e.g. Postgres/pgvector); migrating the CMS database is unnecessary for this implementation.

## Reliability and observability

The orchestration is an explicit state machine built on the Responses API, keeping the existing Node 18+ stack and no-build frontend. The agent gets four model turns, one search call per turn, and a separate evaluator. The first turn forces retrieval. Unknown tools, malformed arguments, incomplete outputs, unsupported quotes, invalid post fields, or evaluator failures fail closed. No model-supplied approval is trusted without server checks and an independent review.

Each run has a ninety-second provider deadline, thirty-second per-request timeout, at most one retry for 429/5xx, and a shared 32000-token budget across generation, review and embeddings. Conservative input-size reservation prevents starting calls without output headroom; actual usage is recorded after each response. This is a bounded spend control, not a billing-exact hard monetary cap. One inference run is allowed per Node process; existing authenticated write rate limits also apply. Multi-replica deployments need a shared admission/spend limiter before scaling this feature.

Run records checkpoint sources, draft, evaluation, trace, model, usage and duration. Structured completion logs include the run ID, state and usage but exclude prompts, content and credentials. History exposes usage and cost estimates in the admin UI; detailed traces are available via authenticated `GET /api/ai/runs/:runId`. Provider failures leave saved posts unchanged and allow ordinary draft saves. Disable new inference with `AI_ENABLED=false`; existing provenance and publication checks still apply.

## Evals and validation

```sh
npm run test:ai  # offline golden set, retrieval, tool policy, judge and provider failures
npm test         # includes auth + publication integration tests; local MongoDB required
npm run test:ui  # browser flows and existing theme snapshots
```

`test/fixtures/ai-golden.json` covers exact citations, fabricated quotes, missing evidence, invalid schema and invented post links. Mocked agent tests cover required tool use, unauthorized writes, bounded turns and independent judgement; provider tests cover usage, budget, incomplete output and retry behavior. API tests ensure edited/blocked drafts cannot publish or schedule and stored provenance cannot be removed. These are deterministic offline regression evals. They do not measure live-model writing quality: extend the golden set with real prompts and expected source IDs, and run a separately budgeted live evaluation before choosing a production model.

API implementation follows the official [function calling guide](https://developers.openai.com/api/docs/guides/function-calling) and [structured output guide](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses).

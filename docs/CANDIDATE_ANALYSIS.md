# Phase 2: candidate analysis

`coordinate` in `src/analysis.ts` is an **opt-in external writer**, not a verdict or a merge operation. The tests use fake HTTP responses; neither passing tests nor an existing green build is live evidence. The Phase 1 `qualityGate` lookup for an external scanner's digest does not implement this PR protocol.

## Required caller and repository policy

- Require explicit local approval for this exact repository, SonarQube Cloud project, immutable `main` SHA, nonsecret source transmission, candidate branch, draft PR and resulting Actions/Cloud activity. Never derive authorization, repository or project from model output. Verify the local baseline against the approved Git commit and enforce the protected-file allowlist, secret checks, independent execution, regression and diff checks **before** calling. File names alone cannot identify every protected test or oracle.
- Review the approved baseline's `.github/workflows/build.yml` and **all** automation that a same-repository branch/PR can trigger. Require the trusted OIDC scanner bound exclusively to this repository/project, an up-to-date target analysis, no untrusted analysis publishers or revision overrides, no automatic merges, no candidate-controlled execution with credentials, and protected `main` and `nemesis/` refs. The coordinator checks the workflow file is present and unchanged, not the semantics of arbitrary workflows. Neither it nor its tests run target code or write to a checkout.
- Supply a repository-scoped GitHub credential allowed to create refs and PRs and trigger CI (Contents and Pull requests write, Actions read), plus a separate Cloud Browse token when required. Never log or persist input, pass tokens to models, or use a runner token that suppresses the PR event. Only `https://api.github.com` and `https://sonarcloud.io` are supported; no redirects, other regions, enterprise hosts or remote-provided URLs.
- Verify plan eligibility beforehand. [SonarQube Cloud PR analysis](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/pull-request-analysis) describes Free-plan limitations involving merge into main. Do **not** assume an open draft can get a pre-merge result. If the [subscription](https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/subscription-plans), repository or CI does not support this, route to review. Never merge to obtain evidence or replace the PR gate with a branch or project gate. PR gates assess new code; they do not certify the entire repository.

## Interface

```ts
coordinate(input: {
  repo: string; project: string; baseSha: string;
  files: Record<string, string>; digest: string;
  githubToken: string; sonarToken?: string; timeoutMs?: number;
  claim: (operation: string) => boolean;
}): Promise<AnalysisEvidence>

interface AnalysisEvidence {
  gate: 'passed' | 'failed' | 'pending' | 'unavailable';
  revision?: string; pullRequest?: number; runId?: number;
  analysisId?: string; analysisDate?: string;
}
```

`repo` is `owner/name`, `project` the approved project key, `baseSha` a full lowercase 40-hex Git SHA. Supply **only changed** existing normal `100644` `.ts` files under `src/`, with slash-delimited ASCII paths (≤240 characters), no test/spec/declaration files or test/fixture/oracle directories. No adds, deletes, symlinks or mode changes. Limit: 1–32 files, nonempty valid Unicode without NUL, ≤256 Ki UTF-16 code units each, ≤1 MiB encoded candidate JSON. `digest` is lowercase hex SHA-256 of UTF-8 `JSON.stringify(Object.entries(files).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0))`, with no whitespace or newline normalization. It is **not** the Git revision.

`claim` must synchronously commit an atomic durable insert-once **before** returning `true` for a new operation, `false` on conflict. Maintain a stable journal across restarts and serialize work per candidate. Keys are `analysis:<identity>:tree|commit|ref|pr` (one suffix per operation); `identity` is lowercase SHA-256 of JSON `[repo.toLowerCase(),baseSha,digest]`. Never recycle the journal or retry a terminal review as a fresh experiment. Persist returned evidence against that approved input/experiment; only the independent Arbiter can accept the verified diff.

The default budget is 180 s (integer `timeoutMs` 1–600000). Requests use a shared deadline, ≤10 s each, ≤100 requests, ≤4 MiB per decoded response. Polls are spaced 5 s apart while budget allows. `pending` means a matching run/analysis has not finished or appeared. `failed` requires a matching `ERROR` gate. Invalid inputs, network or schema errors, unsuccessful runs, ignored green conditions, ambiguous evidence and unresolved claims give `unavailable`. Only `passed` is positive evidence. Return values omit source, credentials, raw responses and diagnostics.

## Proof and recovery

1. Confirm `main` still points to `baseSha`. Build one [tree](https://docs.github.com/en/rest/git/trees) using inline content on the approved tree, then one [commit](https://docs.github.com/en/rest/git/commits) with that sole parent and digest marker. Read back and compare the complete recursive trees, including modes and unchanged object IDs. Fetch each changed blob by ID and compare its declared size and complete base64 content against the proposed UTF-8 bytes before publishing the ref or accepting recovery. Truncation is not acceptable.
2. Create a deterministic candidate-specific [ref](https://docs.github.com/en/rest/git/refs?apiVersion=2022-11-28) `nemesis/<identity>` and [draft PR](https://docs.github.com/en/rest/pulls/pulls) to `main`. On replay verify existing objects and the unique PR (including closed PRs in discovery); never update, delete, reopen, force-push, merge or duplicate them. Lost tree/commit receipts without a visible matching ref require review. A lost ref/PR receipt can be reconciled by reading the exact remote state. Never redispatch a claimed mutation on ambiguous absence.
3. Require one [workflow run](https://docs.github.com/en/rest/actions/workflow-runs) for `build.yml`, `pull_request`, the exact repo, head, base and PR number, completed successfully. GitHub's [PR event](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) can check out a synthetic merge commit. If Cloud reports only that merge SHA, a short SHA, or no revision, this is **not** proof for the candidate head.
4. [Cloud PR listing](https://api-docs.sonarsource.com/content/cloud/v1/openapi/apiproject_pull_requests/api_project_pull_requests_list) must identify the approved project’s PR, exact GitHub URL, branch, target, full `commit.sha`, analysis timestamp no earlier than run creation, and gate status. See the [Cloud response example](https://community.sonarsource.com/t/how-to-get-the-quality-gate-satus-and-the-revision-of-an-analysed-pr-over-web-api/88216). [Project history](https://api-docs.sonarsource.com/content/cloud/v1/openapi/apiproject_analyses/api_project_analyses_search) documents long-lived branches, not PR lookup. Use [gate status](https://api-docs.sonarsource.com/content/cloud/v1/openapi/apiqualitygates/api_qualitygates_project_status) by `analysisId` when supplied; otherwise use **both** `projectKey` and `pullRequest`. Require the same exact revision, date, ID (if any) and matching status in snapshots bracketing the gate query, `OK` and `ignoredConditions: false` for a pass. Never synthesize an analysis ID. Recheck run, refs and draft before returning a pass.

The PR-scoped read is not an atomic snapshot or a cryptographic run-to-analysis attestation. It relies on protected refs, one trusted publisher, and no concurrent rescan or gate changes. If those preconditions cannot be enforced, do not authorize this path. The v1 gate endpoint is marked deprecated; if required fields or the endpoint disappear, fail closed rather than weakening the check.

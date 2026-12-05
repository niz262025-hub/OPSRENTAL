# OpsRental private Storage production rollout — approval required

Baseline: f199f9cb1f87335d08621eb88cd609fc17a1c2dd, PR #5. Existing CI and isolated rehearsal evidence is retained. Work 2 reported production has zero legacy documents and no private bucket; isolated staging has two compatible documents with no missing objects or ambiguous ownership. These counts are reported evidence, not a new audit.

## Approval and dependencies

No step below authorizes a production write. Require Stage 1 LOCK, OpsRental hosted certification in approved sequence, verified target project, recovery readiness, and explicit owner approval for the specific rollout. Keep document access disabled until verification completes. Keep the existing staging-only SQL guards unchanged. Do not execute the intentionally failing production review draft.

## Supported idempotent bucket provisioning

Using the authorized production Storage administration API or dashboard, inspect bucket ID opsrental-private. If absent, create it as private with the existing staging specification: 3145728 bytes maximum, MIME types application/pdf, image/png, image/jpeg, text/plain. If present, leave all settings unchanged; verify privacy and compatible limits. Stop on a public or incompatible bucket; never silently alter it. If creation reports a conflict, re-read the bucket and verify rather than overwriting it. Do not use SQL to insert or delete Storage metadata.

## Access controls and sequencing

Before enabling uploads, review the existing production storage.objects policies and grants. Apply an explicitly approved production-bound equivalent of rental_storage_deny_guard.sql: a restrictive policy for all operations and roles covered by PUBLIC, denying rows whose bucket_id is opsrental-private in both USING and WITH CHECK. Preserve unrelated policies and verify the policy definition after deployment. If the named policy already exists, compare its definition and stop on mismatch rather than replacing it silently. Do not apply the staging-only script in production.

The restrictive policy blocks direct ordinary-client access; it does not constrain service-role access or previously issued signed URLs. Keep the service-role credential server-only. The application proxy must enforce live session, entitlement, organization membership and document ownership, canonical organization_id/document_id paths, and no-store responses. Retain existing upload reservation, quota and reconciliation controls. Do not enable trial or commercial access as part of bucket provisioning.

## Acceptance and evidence

Record approved project reference, migration order, candidate SHA, recovery point, bucket configuration and policy definition, without credentials or customer identifiers. Verify the bucket is private, direct anonymous/authenticated access is denied, and approved synthetic application-proxy upload/read/delete works within its organization while cross-organization access is denied. Reuse prior staging evidence; these are targeted production rollout checks only after approval. Stop on any failure and leave access disabled. Record the actual outcomes; no PASS is implied by this procedure.

## Recovery

If provisioning or verification fails, disable document access and stop writes. Restore the prior application deployment if necessary. Keep newly created private bucket and restrictive policy in place unless an approved recovery review establishes removal is safe. Do not delete a bucket or objects to roll back. Preserve metadata and reconcile pending/deleting rows using the existing document-recovery procedure and authorized Storage API. Do not restore production data without separate approval.

## Owner approval package

Candidate: existing PR #5 plus this documentation-only procedure. Prior CI runs 47285130969 and 47285130868 apply to f199f9c. No functional code change is made by this document. Approval remains pending for production schema changes, bucket creation, policy installation, deployment and targeted smoke tests. Hosted certification and commercial activation remain separate gates.

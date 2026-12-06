# Integrity test results

Generated 2026-12-06T13:39:21.725Z. Seed 4242, campaign size 20. **20/20 passed.**

| ID | Area | Scenario | Expected | Actual | Result |
|---|---|---|---|---|---|
| TC-01 | Registration | Citizen registers an FIR in batch mode | 201, status PENDING, signed receipt, no transaction yet | 201, status PENDING, receipt signed, tx none | Pass |
| TC-02 | Validation | FIR with too-short title and description | 400 Bad Request | 400 | Pass |
| TC-03 | Access control | Submit FIR without a token | 401 Unauthorized | 401 | Pass |
| TC-04 | Access control | Citizen opens the officer FIR queue | 403 Forbidden | 403 | Pass |
| TC-05 | Access control | Officer uses the citizen registration endpoint | 403 Forbidden | 403 | Pass |
| TC-06 | Access control | Citizen opens another citizen's FIR | 404 Not Found | 404 | Pass |
| TC-07 | Receipt | Public verification of a fresh receipt (pending) | signature valid, signer = system, FIR found, hash matches, not yet anchored | signature true, found true, hash true, anchored false | Pass |
| TC-08 | Receipt | Receipt whose fingerprint was edited by the holder | signature does not match the system signer | signer matches false | Pass |
| TC-09 | Pending window | Officer verifies an FIR awaiting its batch | PENDING (mode pending), not TAMPERED | PENDING (pending) | Pass |
| TC-10 | Pending window | Text edited in the database while pending (hash untouched) | TAMPERED: columns no longer match the hashed JSON | TAMPERED, columns match false | Pass |
| TC-11 | Batch anchoring | Worker anchors 23 pending FIRs | all anchored, sharing Merkle roots and transactions | anchored after 179 s in 1 transaction(s), 1 root(s) | Pass |
| TC-12 | Verification | Officer verifies an unaltered anchored FIR | OK (merkle_batch), proof valid, root on chain | OK (merkle_batch), proof true, root on chain true | Pass |
| TC-13 | Verification | Citizen verifies their own anchored FIR | OK | OK | Pass |
| TC-14 | Verification | FIR restored after a pending tamper is anchored and verified | OK | OK | Pass |
| TC-15 | Tamper detection | Text edited after anchoring (hash untouched) | TAMPERED | TAMPERED, columns match false | Pass |
| TC-16 | Tamper detection | Text, JSON and hash rewritten consistently after anchoring | TAMPERED: Merkle proof fails against the on-chain root | TAMPERED, proof false | Pass |
| TC-17 | Tamper detection | Original record restored and verified again | OK | OK | Pass |
| TC-18 | Pending window | Consistent rewrite before anchoring (forged hash was batched) | database-to-chain check OK (known limit); receipt check detects the change | officer verify OK; receipt signature true, receipt hash matches false | Pass |
| TC-19 | Permissioning | Unauthorised account calls anchorBatch on the contract | reverted with NotAnchorer | NotAnchorer | Pass |
| TC-20 | Tamper campaign | 20 anchored FIRs, random naive/smart tampers (seed 4242) | every tampered FIR flagged, no honest FIR flagged | detected 8/8 tampered (100.0%), false positives 0/12 | Pass |

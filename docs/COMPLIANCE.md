# Requirement compliance checklist

Status key: **PASS** = implemented and tested, with the evidence listed. **BUILT, NOT RUN** = code exists but has not been executed yet. **PARTIAL** = only part is verified. Nothing is marked PASS without a test run.

Evidence date: 2026-12-10. Commands run from each `*/backend` folder: `..\..\.venv\Scripts\python -m pytest -v`.

## Test runs

| Suite | Database | Result |
|---|---|---|
| `rescuelink/backend/tests/test_rescuelink.py` | MongoDB 7.0.28, replica set rs0, db `rescuelink_test` | **17 passed** |
| `queuewise/backend/tests/test_queuewise.py` | SQLite 3.50.4, file `data/queuewise_test.db` | **17 passed** |
| `findback/backend/tests/test_findback.py` | MySQL 8.0.45, db `findback_test` | **24 passed** |
| Frontend production builds (`npx vite build`) | n/a | **3 of 3 built** without errors |
| `check-all.py` after `start-all.bat` (real ports) | all three | **15 of 15 checks passed**: "ALL SIX SERVICES OK" |

## Acceptance criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | FindBack runs on 3000 | PASS | Started by `start-all.bat`. `check-all.py` passed. |
| 2 | RescueLink runs on 3001 | PASS | Started by `start-all.bat`. `check-all.py` passed. |
| 3 | QueueWise runs on 3002 | PASS | Started by `start-all.bat`. `check-all.py` passed. |
| 4 | Three APIs on 8001, 8002, 8003 | PASS | All three APIs are healthy and serve `/docs` (200). |
| 5 | MySQL, MongoDB, SQLite functional | PASS | Checked in each database directly. MySQL `findback`: 6 InnoDB tables with seed rows. MongoDB `rescuelink`: 6 validated collections on rs0. SQLite `queuewise.db`: 7 tables. |
| 6 | Each frontend talks only to its own API | PASS | `check-all.py`: each API answers CORS for its own frontend and refuses the other two. |
| 7 | Real COMMIT and ABORT/ROLLBACK | PASS | All three test suites pass, plus live runs on the real ports. FindBack rollback was caused by MySQL error 1452 (`rolled_back`, verified) and its commit was verified. |
| 8 | Diagrams match implementation | PASS | `docs/DIAGRAMS.md`. Each diagram names its source file. |
| 9 | All three apps pass their tests | PASS | 24 + 17 + 17 = 58 passed. |
| 10 | All six run simultaneously | PASS | `start-all.bat` on 3000–3002 and 8001–8003, then `check-all.py`: ALL SIX SERVICES OK. |

## Feature checklist

### FindBack (MySQL)
| Feature | Status | Test |
|---|---|---|
| Register/login, bcrypt hash | PASS | `test_register_hashes_password_and_rejects_duplicates` |
| Report lost / found, validation | PASS | `test_report_lost_item`, `test_report_found_item`, `test_report_validation` |
| Photo upload (magic bytes, 5 MB) | PASS | `test_photo_upload_validation` |
| Browse, search, filter | PASS | `test_search_and_filter`, `test_sql_injection_in_search_is_treated_as_text` |
| Smart matching (estimate, not proof) | PASS | `test_matching_ranks_the_right_item_first`, `test_matching_excludes_unrelated_items` |
| Claim / approve / reject, verification gate | PASS | `test_claim_requires_verification_confirmation`, `test_claim_approval_commits`, `test_claim_rejection`, `test_cannot_approve_already_claimed_item` |
| Private claimant data hidden | PASS | `test_public_found_list_hides_private_fields`, `test_claim_private_data_only_for_admin` |
| COMMIT / ROLLBACK demo | PASS | `test_commit_demo_changes_database`, `test_rollback_leaves_no_partial_changes` |
| Least-privilege DB user | PASS | `setup_db.py` creates `findback_app` with rights only on `findback` and `findback_test` |

### RescueLink (MongoDB)
| Feature | Status | Test |
|---|---|---|
| Incident reporting + validation (API and `$jsonSchema`) | PASS | `test_report_incident`, `test_incident_validation`, `test_database_validator_backs_up_the_api` |
| Resource availability | PASS | `test_resource_availability_listed`, `test_insufficient_resources_abort`, `test_admin_crud_resources` |
| Recommendation (not auto-dispatch) | PASS | `test_recommendation_ranks_qualified_nearby_responder` |
| Responder assignment | PASS | `test_assignment_commits` |
| Duplicate assignment prevention | PASS | `test_duplicate_assignment_prevented`, `test_unique_index_blocks_duplicates_even_without_the_api` |
| COMMIT / ABORT | PASS | `test_commit_demo`, `test_abort_leaves_no_partial_writes` |
| Roles, hashing, NoSQL injection | PASS | `test_password_is_hashed_and_roles_enforced`, `test_nosql_injection_in_login_is_rejected` |
| Map view | PARTIAL | Leaflet page compiles and is served. Not checked in a browser (the browser tool was unavailable). Map tiles need internet. |

### QueueWise (SQLite)
| Feature | Status | Test |
|---|---|---|
| Ticket generation (standard/priority) | PASS | `test_generate_standard_ticket`, `test_generate_priority_ticket`, `test_ticket_validation` |
| Prioritization rules + anti-starvation | PASS | `test_anti_starvation_rule_first`, `test_priority_tickets_then_standard_turn`, `test_priority_rules_are_configurable` |
| Serve, skip, recall, cancel | PASS | `test_serving_completes_previous_ticket`, `test_skip_and_recall`, `test_cancel`, `test_two_counters_never_get_the_same_ticket` |
| Queue history | PASS | `test_queue_history_records_every_step` |
| Wait estimate, statistics, display | PASS | `test_generate_standard_ticket` (estimate), `test_statistics`, `test_display_board_is_public` |
| COMMIT / ROLLBACK | PASS | `test_commit_demo`, `test_rollback_leaves_no_partial_changes` |

## Visibility
- Every page has a live status bar showing the UI, the API (online or offline) and the database (engine, version, name). It refreshes every 10 s.
- Each app has a **Database** page with live tables or collections, row counts and the newest rows. It is limited to privileged roles, and password hashes are never sent.

## Known gaps and notes
- FindBack connects as MySQL `root`, taken from the project `.env` at the user's request. The `findback_app` least-privilege account is only used by `setup_db.py` without `--use-env-account`.
- No page was clicked through in a real browser. The checks were production builds, HTTP checks and the API test suites.
- There are no automated frontend tests.

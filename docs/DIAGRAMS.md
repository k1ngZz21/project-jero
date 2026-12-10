# Diagrams

All diagrams are Mermaid. They render on GitHub and in VS Code's Markdown preview. Each one is taken from the code named under it.

## 1. Overall system architecture

```mermaid
flowchart LR
  subgraph FB[FindBack: Lost and Found]
    FBW[React + Vite<br/>localhost:3000] -->|REST + JWT| FBA[FastAPI<br/>localhost:8001]
    FBA -->|PyMySQL, parameterized SQL<br/>user findback_app| FBD[(MySQL 8<br/>db: findback)]
    FBA --> UP[/uploads/ folder<br/>validated photos/]
  end
  subgraph RL[RescueLink: Emergency Response]
    RLW[React + Vite + Leaflet<br/>localhost:3001] -->|REST + JWT| RLA[FastAPI<br/>localhost:8002]
    RLA -->|PyMongo sessions| RLD[(MongoDB 7<br/>replica set rs0<br/>db: rescuelink)]
    RLW -.->|map tiles| OSM[OpenStreetMap]
  end
  subgraph QW[QueueWise: Smart Queue]
    QWW[React + Vite<br/>localhost:3002] -->|REST + JWT| QWA[FastAPI<br/>localhost:8003]
    QWA -->|sqlite3, BEGIN IMMEDIATE| QWD[(SQLite file<br/>data/queuewise.db)]
  end
```

Each API allows CORS only from its own frontend (`*_FRONTEND_ORIGIN`). No API opens another system's database. Credentials live only in each backend's `.env`.

## 2. FindBack MySQL ERD
Source: `findback/backend/sql/schema.sql`

```mermaid
erDiagram
  users ||--o{ lost_items : reports
  users ||--o{ found_items : reports
  users ||--o{ item_claims : "claims (claimant_id)"
  users ||--o{ item_claims : "reviews (reviewed_by)"
  users ||--o{ item_recovery_logs : performed_by
  item_categories ||--o{ lost_items : categorizes
  item_categories ||--o{ found_items : categorizes
  found_items ||--o{ item_claims : "is claimed by"
  lost_items |o--o{ item_claims : "linked to"
  found_items ||--o{ item_recovery_logs : "history of"
  item_claims |o--o{ item_recovery_logs : "logged by"

  users { int id PK
    varchar full_name
    varchar email UK
    varchar phone
    varchar password_hash "bcrypt"
    enum role "user|admin"
    datetime created_at }
  item_categories { int id PK
    varchar name UK
    varchar description }
  lost_items { int id PK
    int user_id FK
    int category_id FK
    varchar title
    text description
    varchar color
    varchar location
    date date_lost
    varchar photo_path
    enum status "open|recovered|closed"
    datetime created_at }
  found_items { int id PK
    int user_id FK
    int category_id FK
    varchar title
    text description
    varchar color
    varchar location
    date date_found
    varchar photo_path
    varchar hidden_details "private"
    varchar storage_location
    enum status "available|claim_pending|claimed|returned"
    datetime created_at }
  item_claims { int id PK
    int found_item_id FK
    int lost_item_id FK "nullable"
    int claimant_id FK
    text verification_details "private"
    enum status "pending|approved|rejected"
    int reviewed_by FK
    datetime reviewed_at
    varchar review_note
    datetime created_at }
  item_recovery_logs { int id PK
    int found_item_id FK
    int claim_id FK
    varchar action
    int performed_by FK
    varchar notes
    datetime created_at }
```

## 3. RescueLink MongoDB document structure
Source: `rescuelink/backend/setup_db.py`. Every collection has a `$jsonSchema` validator (`validationAction: error`).

```mermaid
classDiagram
  class users { ObjectId _id; string username (unique); string full_name; enum role reporter|dispatcher|admin; string password_hash; date created_at }
  class incidents { ObjectId _id; string title; string description; enum category; enum priority low|medium|high|critical; enum status reported|assigned|in_progress|resolved|cancelled; Location location; int people_affected; string[] required_skills; Need[] required_resources; string reported_by; date created_at; date updated_at }
  class responders { ObjectId _id; string name; string unit; string[] skills; int level 1-3; enum status available|assigned|off_duty; Location location; string[] equipment; ObjectId current_assignment; date updated_at }
  class resources { ObjectId _id; enum type; string name; string station; int total ≥0; int available ≥0 }
  class assignments { ObjectId _id; ObjectId incident_id; ObjectId responder_id; Reserved[] resources; enum status active|completed|cancelled; string assigned_by; string note; date created_at; date closed_at }
  class incident_logs { ObjectId _id; ObjectId incident_id; string action; string actor; string details; date at }
  class Location { double lat; double lng; string address }
  class Need { enum type; int quantity }
  class Reserved { ObjectId resource_id; string name; int quantity }
  incidents *-- Location
  responders *-- Location
  incidents *-- Need
  assignments *-- Reserved
  assignments --> incidents : incident_id
  assignments --> responders : responder_id
  Reserved --> resources : resource_id
  incident_logs --> incidents : incident_id
```

Indexes that enforce rules: `users.username` unique; `assignments` partial unique `{incident_id, responder_id}` and `{responder_id}` where `status = "active"` (duplicate-assignment prevention).

## 4. QueueWise SQLite ERD
Source: `queuewise/backend/sql/schema.sql`

```mermaid
erDiagram
  customers ||--o{ queue_tickets : holds
  service_categories ||--o{ queue_tickets : "queue for"
  service_categories |o--o{ service_counters : "served at (NULL = all)"
  service_counters |o--o{ queue_tickets : serves
  service_counters |o--o| queue_tickets : current_ticket_id
  queue_tickets ||--o{ queue_history : "events of"
  service_counters |o--o{ queue_history : at
  service_categories ||--o{ service_statistics : "daily totals"

  customers { int id PK
    text name
    text phone
    text priority_type "none|senior|pwd|pregnant|emergency"
    text created_at }
  service_categories { int id PK
    text code UK
    text name UK
    real avg_service_minutes
    int priority_enabled
    int priority_ratio "1-10"
    int max_wait_minutes "anti-starvation"
    int active }
  service_counters { int id PK
    text name UK
    int category_id FK
    text status "open|closed"
    text staff_name
    int current_ticket_id FK
    int priority_streak }
  queue_tickets { int id PK
    text ticket_number "UK with service_date"
    text service_date
    int customer_id FK
    int category_id FK
    text queue_type "standard|priority"
    text status "waiting|serving|served|skipped|cancelled"
    int counter_id FK
    int recall_count
    text issued_at
    text called_at
    text completed_at }
  queue_history { int id PK
    int ticket_id FK
    int counter_id FK
    text action "CHECK issued|called|served|skipped|recalled|cancelled|completed"
    text note
    text created_at }
  service_statistics { int id PK
    text service_date
    int category_id FK
    int tickets_issued
    int tickets_served
    int tickets_skipped
    int tickets_cancelled
    int total_wait_seconds
    int total_service_seconds }
  staff_users { int id PK
    text username UK
    text full_name
    text role "staff|admin"
    text password_hash }
```

`staff_users` is a seventh table, added only for counter-staff login. The six required tables are as specified.

## 5. FindBack transaction flowchart: claim approval
Source: `findback/backend/app/transactions.py::approve_claim`

```mermaid
flowchart TD
  A([POST /api/claims/id/approve<br/>admin, verification_confirmed=true]) --> B[START TRANSACTION]
  B --> C[SELECT claim FOR UPDATE<br/>SELECT found_item FOR UPDATE]
  C --> D{claim pending AND item<br/>not claimed/returned?}
  D -- no --> R[ROLLBACK]
  D -- yes --> E[UPDATE item_claims → approved<br/>reject other pending claims]
  E --> F[UPDATE found_items → claimed<br/>UPDATE lost_items → recovered]
  F --> G[INSERT item_recovery_logs]
  G -- MySQL error e.g. 1452 FK --> R
  G -- ok --> H[COMMIT]
  H --> OK([200 committed + step log])
  R --> NO([409 rolled_back + step log<br/>no row changed])
```

## 6. RescueLink transaction flowchart: responder assignment
Source: `rescuelink/backend/app/transactions.py::assign_responder`

```mermaid
flowchart TD
  A([POST /api/assignments<br/>dispatcher]) --> S1[start_session]
  S1 --> S2[start_transaction<br/>readConcern snapshot, writeConcern majority]
  S2 --> S3{responder available AND<br/>no active assignment on this incident?}
  S3 -- no --> X[abort_transaction]
  S3 -- yes --> S4{each resource<br/>available ≥ quantity?}
  S4 -- no --> X
  S4 -- yes --> S5[insert_one assignments]
  S5 --> S6[update_one responders<br/>status available → assigned]
  S6 -- matched 0 --> X
  S6 --> S7[update_one resources<br/>$inc available −qty if available ≥ qty]
  S7 -- validator error 121 / not modified --> X
  S7 --> S8[update incident → assigned<br/>insert incident_logs]
  S8 --> C[commit_transaction]
  C --> OK([201 committed])
  X --> NO([409 aborted<br/>no document changed])
```

## 7. QueueWise transaction flowchart: serve the next customer
Source: `queuewise/backend/app/queue_logic.py::serve_next`

```mermaid
flowchart TD
  A([POST /api/counters/id/serve-next<br/>staff]) --> B[BEGIN IMMEDIATE]
  B --> C{counter open?}
  C -- no --> R[ROLLBACK]
  C -- yes --> D[Select next eligible ticket]
  D --> D1{standard ticket waited ≥ max_wait?}
  D1 -- yes --> P[pick oldest starving standard ticket]
  D1 -- no --> D2{priority waiting AND<br/>streak < priority_ratio?}
  D2 -- yes --> P2[pick oldest priority ticket]
  D2 -- no --> P3[pick oldest standard ticket<br/>or oldest of the only kind waiting]
  P --> E
  P2 --> E
  P3 --> E
  D -- none waiting --> R
  E[UPDATE queue_tickets → serving<br/>WHERE status='waiting'] --> F[finish counter's previous ticket<br/>UPDATE service_counters current_ticket_id, streak]
  F --> G[INSERT queue_history 'called'<br/>UPDATE service_statistics]
  G -- CHECK / FK error --> R
  G -- ok --> H[COMMIT]
  H --> OK([200 committed + reason])
  R --> NO([409 rolled_back<br/>file unchanged])
```

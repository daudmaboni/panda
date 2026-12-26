# Muundo wa mfumo

Seva moja (Express, Socket.IO) na database moja (PostgreSQL yenye PostGIS). Simu zinaonyesha tu: seva ndiyo inayoamua hali ya safari, nauli, utambulisho na salio.

```mermaid
stateDiagram-v2
  [*] --> SEARCHING
  SEARCHING --> ACCEPTED: dereva mmoja
  SEARCHING --> NO_DRIVER: muda umeisha
  SEARCHING --> CANCELLED
  ACCEPTED --> ARRIVED: karibu na abiria
  ACCEPTED --> CANCELLED
  ARRIVED --> IN_PROGRESS: PIN sahihi
  ARRIVED --> CANCELLED
  IN_PROGRESS --> COMPLETED
```

```mermaid
erDiagram
  users ||--o{ user_roles : ana
  users ||--o{ sessions : ana
  zones ||--o{ places : ina
  zones ||--o{ fare_rules : ina
  zones ||--|| road_networks : ina
  users ||--o| drivers : ni
  drivers ||--o{ driver_vehicles : hutumia
  vehicles ||--o{ driver_vehicles : hutumika
  drivers ||--o{ shifts : hufanya
  drivers ||--o| driver_positions : yuko
  fare_rules ||--o{ quotes : hupima
  users ||--o{ quotes : huomba
  quotes ||--o| rides : huwa
  drivers ||--o{ rides : huendesha
  rides ||--o{ offers : hutumwa
  rides ||--o{ ride_events : hurekodi
  rides ||--o{ position_history : hupita
  rides ||--o| payments : hulipwa
  rides ||--o| receipts : ina
  rides ||--o{ ratings : hupimwa
  rides ||--o{ cases : huripotiwa
  rides ||--o| regulator_reports : huripotiwa
  ledger_transactions ||--|{ ledger_entries : ina
  rides ||--o{ ledger_transactions : hulipiwa
  cases ||--o{ case_notes : ina
```

Majedwali mengine: `documents`, `reviews`, `shift_plans`, `fare_caps`, `adjustments`, `trip_shares`, `ride_messages`, `provider_events`, `idempotency_keys`, `outbox`, `audit_log`.

## Maamuzi muhimu

| Jambo | Njia iliyotumika |
|---|---|
| Madereva wawili wanakubali pamoja | Safari inafungwa kwenye database wakati wa kukubali. Index za kipekee zinakataa dereva au abiria kuwa na safari mbili hai |
| Kubonyeza mara mbili, jibu kupotea | `Idempotency-Key`: ombi lilelile hurudishiwa jibu lilelile. Quote moja hutoa safari moja tu |
| Nauli | Quote inahifadhi kanuni na kiwango. Nauli ya mwisho haizidi quote. Kipimo kikishindikana huamuliwa na mtu |
| PIN | Hutolewa kwa abiria pekee baada ya dereva kukubali. Database ina hash tu |
| Fedha | Shilingi nzima, leja ya pande mbili isiyohaririwa. Kosa husahihishwa kwa ingizo jipya |
| Matukio na arifa | Huandikwa pamoja na mabadiliko kwenye `outbox`, kisha hutumwa. Hitilafu hurudiwa bila kurudia matokeo |
| Watoa huduma | Kila mmoja ana interface na mfano wa ndani. Production haianzi bila adapter halisi iliyosajiliwa |
| Miji | Mipaka, maeneo, barabara, bei na muda wa kutafuta ni safu za database |
| Data ya simu | Abiria huhifadhi rasimu tu. Dereva huhifadhi GPS na hatua moja inayosubiri mtandao |

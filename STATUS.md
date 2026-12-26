# Hali ya kazi

Imesasishwa 26 Desemba 2026.

## Matokeo ya majaribio

Yaliendeshwa kwenye Linux, Node 22, PostgreSQL 16 na Chromium.

| Amri | Matokeo |
|---|---|
| `npm run typecheck` | Safi |
| `npm run test:unit` | 53 kati ya 53 yamepita |
| `npm run test:integration` | 58 kati ya 58 yamepita, PostgreSQL halisi |
| `npm run test:e2e` | 11 kati ya 11 yamepita, yakiwa yamegawanywa kwa faili tatu sambamba |
| `npm run build` | Imefaulu, na hakuna zana za demo ndani yake |
| `npm run demo -- --reset` | Imeanza kutoka kwenye nakala mpya ya repo baada ya `npm ci` |
| `npm run db:backup-check` | Nakala imerejeshwa na leja, malipo, safari na kumbukumbu vinalingana |
| Production bila siri, au na siri bila adapter | Seva inakataa kuanza |

Majaribio yote pia yalipita kwenye GitHub Actions, kwa PostgreSQL ya Docker.

Jaribio la skrini za admin lilishindwa mara moja bila sababu kurekodiwa. Baada ya hapo lilipita mara 20 mfululizo. Likijirudia, chunguza `test-results/`.

Haijajaribiwa: Docker image na `db:up` kupitia Docker Compose (Docker haikuwepo), Safari/iOS, simu halisi, mzigo wa watumiaji wengi.

| Kigezo cha mahitaji | Kinathibitishwa na |
|---|---|
| T01 hadi T06: viti, bei, ombi mara mbili, mashindano, PIN, kughairi | `tests/integration/rides.test.ts`, `tests/e2e/trip.test.ts` |
| T07: GPS na simu kuzimwa | `tests/e2e/recovery.test.ts` kwa wavuti. **Android halisi bado** |
| T08 hadi T10: fedha, nyaraka, dharura, LATRA ya mfano, nakala rudufu | `tests/integration/money-and-operations.test.ts` |

## Hatua za mpango

| Hatua | Hali |
|---|---|
| A. Uwanja, bei na ofisi | Kazi ya watu. Orodha iko `docs/LAUNCH.md` |
| B. Safari kamili | Imekamilika kwa demo |
| C. Nyaraka, arifa, mtandao dhaifu | Imekamilika kwa wavuti. App ya Android haijajengwa |
| D. Malipo, LATRA, uendeshaji | Imekamilika kwa mifano ya ndani. Sandbox halisi zinahitaji mikataba |
| E. Jaribio dogo la huduma | Baada ya vibali |

## Yaliyobaki, kwa mpangilio

1. App ya dereva ya React Native yenye GPS ya nyuma ya skrini, kwenye simu halisi.
2. Adapter halisi, moja baada ya nyingine, sandbox ikipatikana. Anza na SMS na ramani.
3. Kutekeleza muda wa kuhifadhi data uliothibitishwa kisheria, na zana za nakala na ufutaji wa taarifa za mtu.
4. Kuunganisha tahadhari za ufuatiliaji, jaribio la mzigo na ukaguzi wa usalama wa nje.

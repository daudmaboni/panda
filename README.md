# Panda Rukwa

Mfumo wa kuomba bodaboda na bajaji, umeanza na Sumbawanga. Jina ni la muda na linabadilishwa kwenye `config/brand.json`.

> **Hii ni demo ya ndani.** Watu, vyombo, ramani, SMS, malipo na taarifa za LATRA ni vya kubuni. Hakuna ujumbe unaotumwa wala fedha inayotozwa. Bei, bajeti na muda ni makadirio ya kujaribu, na masharti ya kisheria yathibitishwe upya kabla ya huduma halisi.

Hali ya kazi, matokeo ya majaribio na yaliyobaki: [STATUS.md](STATUS.md).

## Kuendesha

Unahitaji Node.js 22.12 au zaidi, na Docker Desktop. Bila Docker, PostgreSQL 16 au zaidi yenye PostGIS inatosha. Kwenye Mac, faili moja ya [Postgres.app](https://postgresapp.com/downloads.html) (takriban MB 113 kwa toleo la 16) ina zote mbili; iweke kwenye Applications.

```bash
npm ci
npm run demo
```

Fungua:

| Programu | Anwani |
|---|---|
| Abiria | http://localhost:4000/abiria/ |
| Dereva | http://localhost:4000/dereva/ |
| Admin | http://localhost:4000/admin/ |

`npm run demo -- --reset` **inafuta data ya demo** na kuanza upya na data ileile ya mwanzo.

### Hatua moja moja, kwa developer

```bash
cp .env.example .env
npm run db:up        # PostgreSQL na PostGIS kwenye mlango 5433
npm run db:migrate
npm run db:seed      # kuirudia hakubadilishi kitu
npm run dev          # http://localhost:5173/abiria/  /dereva/  /admin/
```

## Demo ya dakika tano

Skrini ya kuingia ina orodha ya akaunti za demo. Bonyeza jina na utaingia bila kuandika namba.

1. **Dereva:** fungua `/dereva/`, ingia kama **Amani**, bonyeza *Sipatikani* iwe *Napatikana*.
2. **Abiria:** fungua `/abiria/` kwenye kichupo kingine, ingia kama **Neema**. Chagua Soko la Matola hadi Stendi ya Katumba, *Endelea*, kisha *Omba bodaboda*.
3. **Dereva:** *Kubali safari*, *Sogea hadi kwa abiria*, *Nimefika*. Weka PIN iliyo kwenye skrini ya abiria, kisha *Anza safari*.
4. **Dereva:** *Endesha hadi mwisho wa njia*, *Tumefika*, *Nimepokea TSh…*. Abiria anaona "Imelipwa", risiti na sehemu ya kutoa nyota.
5. **Admin:** fungua `/admin/`, ingia kama **Mmiliki**, *Safari*, bonyeza namba ya safari uone mfululizo wa matukio, kamisheni na leja.

**Madereva wawili kugombea:** fungua `/dereva/` kwenye dirisha la faragha kama **Zawadi**, wote wawe hewani, kisha wabonyeze *Kubali* pamoja. Mmoja tu anapata.
**Mtandao kukatika:** kwenye kivinjari cha dereva chagua DevTools, Network, Offline, kisha maliza safari. Hatua inasubiri kwenye simu na inatumwa mara moja mtandao ukirudi.

## Akaunti za mfano

| Namba | Jina | Nafasi |
|---|---|---|
| +255600000001, 002 | Neema, Baraka | Abiria |
| +255600000011, 012 | Amani, Zawadi | Bodaboda DEMO 001 na 002 |
| +255600000013, 014 | Juma, Rehema | Bajaji DEMO 003 na 004 |
| +255600000015 | Elia | Dereva anayesubiri uhakiki |
| +255600000016 | Fatuma | Dereva ambaye bima imeisha |
| +255600000021 | Mmiliki | Kila kitu cha kusoma, kupendekeza bei, kuidhinisha marejesho |
| +255600000022 | Uendeshaji | Safari, zamu, matukio, kumbukumbu |
| +255600000023 | Mhakiki | Kuhakiki madereva na vyombo, kuidhinisha bei |
| +255600000024 | Mhudumu | Safari na matukio |
| +255600000025 | Mhasibu | Malipo, madeni, marejesho |

## Majaribio

```bash
npm run typecheck
npm run test:unit          # kanuni za bei, leja, GPS
npm run test:integration   # seva kwenye PostgreSQL halisi
npm run test:e2e           # vivinjari halisi (mara ya kwanza: npx playwright install chromium)
npm run build              # toleo la production, linakataa ikiwa zana za demo zimeingia
npm run db:backup-check    # nakala rudufu, kuirejesha na kulinganisha
npm run openapi            # huandika docs/openapi.json
```

Kila jaribio hutengeneza database yake na kuifuta. Data ya demo haiguswi.

## Muundo

```
apps/api        seva moja: moduli za safari, madereva, malipo, admin
apps/rider      abiria         apps/driver   dereva        apps/admin   dawati
packages/domain     kanuni bila mtandao: bei, hali za safari, leja, ruhusa
packages/contracts  aina na uthibitishaji wa kila njia ya API
packages/providers  SMS, ramani, njia, malipo, uhakiki, LATRA, arifa: interface na mfano wake
packages/ui         sehemu za pamoja za skrini
db/migrations, db/seeds     muundo wa data na data ya mfano
```

Mchoro wa data na maamuzi: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). API: [docs/openapi.json](docs/openapi.json).

## Kuongeza mji mwingine

Mji ni data, si msimbo. Nakili `db/seeds/zones/mpanda.json`, badilisha mipaka, maeneo, barabara na mipaka ya bei, kisha:

```bash
npm run zone:import -- njia/ya/mbeya.json
```

Mmiliki anapendekeza bei, mhakiki anaidhinisha, kisha mmiliki anafungua eneo kwenye *Bei na mipaka*.

## Nyaraka nyingine

[Uendeshaji](docs/OPERATIONS.md) · [Faragha](docs/PRIVACY.md) · [Uzinduzi na vibali](docs/LAUNCH.md) · [Leseni za maktaba](docs/LICENCES.md)

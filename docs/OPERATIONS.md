# Uendeshaji

## Mazingira

| | Demo | Staging | Production |
|---|---|---|---|
| `APP_MODE` | `demo` | `demo`, database na siri zake | `production` |
| Watu | Wa kubuni | Wa kubuni | Halisi, baada ya vibali |
| Watoa huduma | Mifano ya ndani | Mifano, kisha sandbox zao | Mikataba halisi |
| Zana za demo | Zipo | Zipo | Hazimo kwenye build |

Leo **production haiwezi kuanza**, hata siri zote zikijazwa, kwa sababu hakuna adapter halisi. Hilo ni la makusudi: `LIVE_ADAPTERS` kwenye `packages/providers/src/factory.ts` ni tupu. Staging isiwe wazi kwa umma, kwani ina kitufe cha kuingia bila SMS.

Kujenga image: `docker build -f infra/Dockerfile -t ride .`. Weka HTTPS mbele yake, `TRUST_PROXY=true` na `ALLOWED_ORIGINS`. Endesha `npm run db:migrate` kutoka kwenye repo kabla ya kuwasha toleo jipya.

## Ufuatiliaji

| Kitu | Chanzo | Hatua |
|---|---|---|
| Seva iko hai | `GET /healthz` kila dakika | Isipojibu mara 3, mpigie wa zamu |
| Kazi zilizokwama | `stuckJobs` kwenye `/healthz` | Zikizidi 0 kwa dakika 5, angalia `last_error` kwenye `outbox` |
| Hitilafu na ucheleweshaji | Logi za JSON zenye `requestId`, bila namba, PIN wala GPS | Hitilafu 5xx zaidi ya 1% au p95 zaidi ya sekunde 1 |
| Malipo yaliyokwama | Admin, Fedha, "Yanayohitaji uamuzi" | Yaishe siku hiyohiyo |
| Leja | Admin, Fedha, Mizania | Isipolingana, simamisha malipo kwa madereva |
| Dharura | Admin, Matukio | Ipokelewe ndani ya dakika 2. Baada ya hapo inapanda ngazi |
| Taarifa za LATRA | Admin, Taarifa za LATRA | Tofauti ifungwe kabla ya siku inayofuata |
| Gharama | Bili za SMS, ramani na malipo | Weka kikomo kwa mtoa huduma na tahadhari ya 80% |

Hakuna huduma ya nje ya tahadhari iliyounganishwa bado. Viwango hapo juu ni vya kuanzia.

## Nakala rudufu

`npm run db:backup-check` huchukua nakala, huirejesha kwenye database ya muda, hulinganisha leja, malipo, safari na kumbukumbu, kisha hufuta ya muda. Faili hubaki `backups/` na lina data yote, kwa hiyo lilindwe.

Kwa huduma halisi: nakala ya kila siku iliyosimbwa kwenye eneo tofauti, kumbukumbu za WAL, na zoezi la kurejesha kila mwezi. Kurejesha:

1. Zima seva.
2. `createdb ride_new && pg_restore --no-owner --exit-on-error -d ride_new faili.dump`
   Zana za PostgreSQL ziwe toleo lilelile la seva.
3. Elekeza `DATABASE_URL` kwenye `ride_new`, washa seva, hakikisha Mizania inalingana.
4. Usifute database ya zamani hadi mmiliki athibitishe.

## Kubadili siri

| Siri | Athari |
|---|---|
| `APP_SECRET` | Hufungua siri za hatua ya pili za admin na PIN za safari hai. Subiri safari ziishe, badili, kisha sajili upya hatua ya pili za wasimamizi. Watu walioingia hawatolewi: kuwatoa wote, futa safu za `sessions` |
| Nywila ya database | Badili kwenye PostgreSQL na `DATABASE_URL` pamoja |
| Siri za watoa huduma | Weka mpya, hakikisha inafanya kazi, kisha futa ya zamani kwa mtoa huduma |

Badili mara moja siri ikivuja au mtu mwenye ufikiaji akiondoka.

## Zamu

**Kuanza:** ingia kwa akaunti yako mwenyewe, angalia Matukio, angalia madereva hewani, piga simu ya majaribio ya namba ya msaada.
**Wakati wa zamu:** dharura kwanza. Bonyeza *Pokea tukio* kabla ya kupiga simu, ili abiria aone kuna mtu. Andika kila hatua kwenye tukio.
**Kumaliza:** hakuna dharura isiyo na mtu. Mkabidhi anayekuja matukio yaliyo wazi kwa jina.

## Taarifa zikivuja

1. Msimamizi wa tukio azuie ufikiaji: zima akaunti au seva, badili siri.
2. Hifadhi ushahidi: nakala ya logi na `audit_log`. Usifute kitu.
3. Andika kilichoathirika, watu wangapi, tangu lini.
4. Mjulishe afisa wa ulinzi wa taarifa mara moja. Yeye ndiye anaamua kuhusu PDPC na walioathirika, kwa muda uliowekwa na sheria.
5. Rekebisha chanzo, thibitisha, kisha rudisha huduma. Andika funzo.

## Kurudi toleo la awali

1. Fungua toleo la awali la image. Migrations huongeza tu, kwa hiyo toleo moja la nyuma linafanya kazi na database mpya. Jaribu hilo staging kabla ya kila toleo.
2. Data ikiharibika, zuia maombi mapya kwa kufunga eneo kwenye *Bei na mipaka*, acha safari hai ziishe, kisha rejesha nakala.
3. Bei mbaya: pendekeza toleo jipya lenye viwango vya awali. Safari zilizokubaliwa hazibadiliki.

## Demo ya mtandaoni (Railway)

Demo iko kwenye mradi wa Railway unaoitwa `panda-rukwa-demo`, wenye huduma mbili: `panda` (seva) na `Postgres`. Inajengwa kwa `npm run build:demo`, inawashwa kwa `npm run start:hosted-demo`, na afya yake inakaguliwa kwenye `/healthz`. Railway bado haina ruhusa ya GitHub, kwa hiyo huduma `panda` hutumia image `node:22-bookworm`, na amri yake ya kuwasha huchukua tawi `panda-rukwa-v1`, huijenga, kisha huiwasha. Push haiisasishi yenyewe: *Redeploy* kwenye Railway ndiyo huchukua kodi mpya. Ni ya kuonyesha tu: data ni za mfano na `APP_MODE=demo`. Render haikutumika kwa sababu anwani za `onrender.com` hazikufunguka kwenye mtandao wa mmiliki (Desemba 2026).

- **Mipangilio ya seva:** `APP_MODE=demo`, `APP_SECRET` (herufi 32 au zaidi, za nasibu), `DEMO_PASSWORD`, `DATABASE_URL`, `HOST=0.0.0.0`, `TRUST_PROXY=true`, `WEB_DIST=dist/web`, pamoja na vikomo vilivyolegezwa vilivyo kwenye `.env.example`. `PORT` ni 8080.
- **Nenosiri:** `DEMO_PASSWORD` linalinda kila ukurasa na API, kwa sababu kitufe cha demo kinamruhusu yeyote kuingia kama mmiliki. Demo iliyo nyuma ya proxy haiwaki bila nenosiri la herufi 8 au zaidi. Ukilibadilisha, kila aliyekuwa ndani ataulizwa upya.
- **Kuwasha:** `npm run start:hosted-demo` huandaa jedwali, huweka data ya mfano, kisha huwasha seva. Kuirudia hakuharibu data.
- **Mipaka ya majaribio:** salio la mwanzo la Railway huisha baada ya siku 30 au likitumika lote, na demo husimama.
- **Database nyingine:** badilisha `DATABASE_URL` pekee. Inahitaji PostgreSQL 16 au zaidi yenye `postgis` na `btree_gist`.

## Jaribio dogo la faragha

Ni `APP_MODE=pilot`: watu wachache wanaofahamiana, safari za bure, ramani halisi ya Sumbawanga. Hakuna SMS, malipo, leja wala taarifa kwa LATRA. Hifadhidata yake ni ya peke yake, kamwe si ile ya demo.

- **Kujenga na kuwasha:** `npm run build:pilot`, kisha `npm run start:pilot`. Kuwasha tena hakufuti kitu.
- **Mipangilio:** `APP_MODE=pilot`, `APP_SECRET` (herufi 32 au zaidi, za nasibu), `OWNER_CODE` (herufi 16 au zaidi), `DATABASE_URL`, `HOST=0.0.0.0`, `PORT`, `TRUST_PROXY=true`, `WEB_DIST=dist/web`.
- **Watu:** mmiliki huingia `/admin/` kwa `OWNER_CODE`, kisha huongeza watu kwenye *Watu wa jaribio*. Kila mtu hupewa namba ya siri ya tarakimu 8 inayoonekana mara moja. Makosa matano hufunga namba kwa dakika 15.
- **Hati:** mmiliki huziona kwa macho na kuandika tarehe tu. Hakuna nakala inayopakiwa.
- **Dereva:** GPS ya kivinjari hufanya kazi skrini ikiwa imewashwa na app ikiwa mbele. App huizuia skrini kuzima dereva akiwa kazini.
- **Kubadili `OWNER_CODE`:** badilisha kigezo na uwashe tena. Vipindi vya zamani vya mmiliki hufungwa. Kubadili `APP_SECRET` hufanya namba zote za siri zisifanye kazi.
- **Ramani:** `db/pilot/sumbawanga.json` hutengenezwa na `scripts/zone-map.py`. Chanzo ni © OpenStreetMap contributors (ODbL) kupitia Overture Maps, na jina hilo lazima libaki kwenye ramani.

Kabla ya kutoza nauli au kufungua kwa watu wasiofahamiana, rudi kwenye `docs/LAUNCH.md`.

# WareHouse
Praćenje stanja magacina (React + Firebase, Spark plan, bez Cloud Functions).

## Uloge
| Uloga | Šta sme |
|---|---|
| **Master admin** | Prati firme (odobrava/odbija). Ne knjiži ništa. Nalog se pravi ručno u kolekciji `masters`. |
| **Admin** | Sve u svojoj firmi: korisnici, lokacije, šifrarnik, minimumi, knjiženje, odobravanje, storno. |
| **Rukovodilac** | Vidi sve. Odobrava izlaz, storno i popis (knjiži razlike). Podešava minimume i „nabavka pokrenuta“. Dodaje/menja šifrarnik i lokacije. |
| **Magacioner** | Knjiži ulaz i prenos, šalje izlaz na odobrenje, potvrđuje nacrte, traži storno, šalje popis na odobrenje, **dodaje** artikle i lokacije. |
| **Administrativac** | Vidi lager i izveštaje. Priprema nacrte ulaza/izlaza/prenosa i upisuje brojanje u nacrt popisa. Ne knjiži. |

## Tok dokumenata
```
nacrt ──► proknjizen            (ulaz, prenos: knjiži magacioner/admin)
nacrt ──► cekanje ──► proknjizen / odbijen   (izlaz: odobrava rukovodilac/admin, ne sam sebi; admin sme)
proknjizen ──► storniran        (storno: rukovodilac/admin)
proknjizen + stornoZahtev ──► (magacioner traži, rukovodilac/admin odlučuje)
```
Knjiženi dokument se ne menja ni ne briše; ispravka je storno + novi unos.

## Popis (početni, periodični, godišnji, vanredni)
`draft → cekanje (magacioner šalje) → confirming → confirmed` (potvrđuje rukovodilac ili admin; admin može direktno).
Razlika (popisano − stanje po sistemu na kraj dana) se knjiži kao kretanje tipa `popis`.
Opcije: komisija, slepo brojanje (onaj ko broji ne vidi stanje po sistemu).
Ako se knjiženje prekine, popis ostaje u stanju `confirming`; pritisak na „Potvrdi popis“ nastavlja.

## Šta pravila baze (`firestore.rules`) garantuju
- Firme su potpuno odvojene (`companies/{cid}/...`); korisnik čita samo svoju firmu.
- Kretanje i stanje se mogu upisati samo uz dokument koji je **u istoj transakciji** proknjižen
  (`knjizenAt`/`stornoAt` == vreme zahteva), pa se izlaz ne može proknjižiti zaobilaženjem odobrenja i ne može se „ponoviti“ kasnije.
- Kretanja tipa `popis` upisuju samo rukovodilac/admin, i samo dok je popis u stanju `confirming`/`confirmed`.
- `movements` se samo dopisuje; `docs` i `popisi` se ne brišu (osim nacrta).
- Ograničenje koje pravila ne mogu da zatvore bez servera: količine u kretanjima ne proveravaju se naspram stavki dokumenta.
  Svako kretanje ima autora (`createdBy`) i vezu na dokument, pa se odstupanje vidi u Istoriji.

## Arhiviranje
Artikal i lokacija se **arhiviraju** (`active:false`) umesto brisanja kad imaju istoriju. Arhiviranje je blokirano dok ima stanja.
Brisanje je moguće samo ako nema nijednog kretanja (artikal: admin/rukovodilac; lokacija: admin).

## Uvoz iz aplikacije za nabavku
Ulaz → „Uvoz iz nabavke“: Excel sa kolonama `ŠIFRA`, `KOLIČINA` (opciono `LOKACIJA`, `DOBAVLJAČ`, `BROJ NARUDŽBINE`, `OTPREMNICA`).
Redovi se učitavaju u formu kao nacrt (neispravni se preskaču i navode). `BROJ NARUDŽBINE` se čuva kao `eksterniId`;
ista narudžbina ne može da se uveze dvaput. Direktna veza između dva Firebase projekta ostaje za kasnije.

## Objava
1. Kod: `git push` (Actions objavljuju na Firebase Hosting i GitHub Pages).
2. Pravila: Firebase konzola → Firestore → Rules → nalepi `firestore.rules` → Publish (odmah posle objave koda).

# Radar provozoven

Aplikace (PWA) pro obchodní tým: seznam všech prodejních míst v Praze 1 a 2, mapa s barvou podle toho, jestli tam máte distribuci, dlaždice pro oslovení (Nový lead / Osloveno / Uzavřeno), nové provozovny a změny nájemců a export do Excelu. Běží na PC i na mobilu, hostuje se zdarma na GitHub Pages.

Po nasazení běží na **ukázkových datech** (firmy, IČO a polohy jsou smyšlené). Skutečná data se doplní podle části „Odkud vzít data“.

## 1. Nasazení na GitHub (cca 10 minut)

1. Na GitHubu vytvořte nový repozitář s názvem **`rv-6c-f296524d9`** (veřejný). Název je záměrně náhodný, aby se na adresu nikdo nenaklikal.
2. Nahrajte do něj obsah této složky (tlačítko *Add file → Upload files*, nebo `git push`). Důležité je, aby ve složce byla i skrytá složka `.github`.
3. *Settings → Pages → Build and deployment → Source:* vyberte **GitHub Actions**.
4. *Settings → Actions → General → Workflow permissions:* zvolte **Read and write permissions** (kvůli ukládání denních aktualizací).
5. Záložka *Actions* → **Radar – aktualizace dat a nasazení** → *Run workflow*. Po pár minutách je web na adrese
   `https://<vaše-github-jméno>.github.io/rv-6c-f296524d9/`

Web má `noindex` i `robots.txt`, takže ho vyhledávače nemají indexovat. Není to ale zámek: kdo zná adresu, otevře ho. Adresa obsahuje vaše GitHub jméno.

## 2. Instalace jako aplikace

- **PC (Chrome nebo Edge):** v adresním řádku ikona instalace, nebo tlačítko *Nainstalovat aplikaci* v hlavičce.
- **Android (Chrome):** menu ⋮ → *Instalovat aplikaci*.
- **iPhone (Safari):** *Sdílet* → *Přidat na plochu*.

Aplikace se po první návštěvě otevře i bez internetu (mapové podklady potřebují připojení).

## 3. Práce s aplikací

- **Změny:** nové provozovny, změny nájemce a zrušené provozovny s adresou, IČO, oborem a odkazem na Mapy.cz. Stav oslovení se přepíná kliknutím.
- **Dlaždice:** stejné leady jako kanban, karty jdou přetahovat nebo posouvat tlačítkem.
- **Mapa:** tmavý plný bod = máte distribuci, červený kroužek = nemáte, modrý kruh kolem bodu = nový nález.
- **Všechna POS:** celý seznam míst s filtry.
- **Export do Excelu:** jedním kliknutím .xlsx se dvěma listy (Změny, Všechna POS) podle aktuálních filtrů.
- **Data a import** (tlačítko vpravo nahoře):
  1. *Seznam provozoven* (Excel nebo CSV): při dalším nahrání aplikace sama porovná, co je nové, kde se změnil nájemce a co zaniklo.
  2. *Seznam distribuce* (Excel nebo CSV se sloupci IČO a/nebo Adresa): podle něj se obarví mapa.

Nahrané seznamy, stavy oslovení i seznam distribuce zůstávají **jen v prohlížeči daného zařízení**. Nikam se neposílají a nejsou v repozitáři. Na jiném zařízení je proto třeba je nahrát znovu.

Rozpoznávané názvy sloupců (bez ohledu na diakritiku a velikost písmen): `IČP`, `IČO`, `Název`, `Adresa` (nebo `Ulice` + `ČP` + `ČO`), `PSČ`, `Městská část`, `NACE`, volitelně `Lat` a `Lon`. Úplný seznam je v `site/diff.js` (objekt `CANDIDATES`).

## 4. Odkud se berou data (automaticky)

Důležité zjištění (26.–27. 11. 2026): otevřená data ČSÚ (ROS) obsahují jen sídla firem a ARES vrací provozovny jen k jednomu IČO. Žádný veřejný seznam „všechny provozovny v Praze 1 a 2“ není. Proto je ve výchozím stavu zapnutý **automat `scripts/ares-scan.js`**, který se spouští každý den v GitHub Actions:

1. **Nové firmy bez ohledu na sídlo:** z ROS vezme všechny subjekty vzniklé za posledních 90 dní a každou po 7 dnech znovu zkontroluje v ARES (provozovna se v rejstříku často objeví až později).
2. **Firmy, které už mají provozovnu v P1/P2:** kontrola každé 3 dny (nová provozovna, zrušení, změna nájemce).
3. **Pomalý průchod:** všechny firmy se sídlem v Praze 1/2 se postupně projdou podle IČO (dávka max. 60 000 dotazů na běh). První kolo trvá řádově dny. Dávno existující provozovny se uloží potichu jako výchozí stav, jako nové se hlásí jen ty, které vznikly za posledních 45 dní.

**Co automat nezachytí:** starou firmu se sídlem mimo Prahu 1/2, která si poprvé otevře provozovnu v P1/P2. Není nová a nemáme ji v seznamu známých. Částečně pomůže proměnná `CRAWL_SEAT` (např. `Praha` místo výchozího `Praha ?[12]`), ale průchod se tím hodně prodlouží. Úplné pokrytí dá jen zdroj od Vodafonu nebo od dodavatele dat (viz níže).

**Neověřeno:** z mého prostředí se k ARES ani ČSÚ nedalo připojit. Automat jsem zkoušel jen proti falešným odpovědím. Při prvním běhu zkontrolujte v *Actions* log. Může se stát, že se jmenují jinak sloupce v ROS (skript pak vypíše jejich seznam a skončí chybou), nebo že ARES omezuje počet dotazů (skript sám zpomaluje a zkouší znovu; ladit lze `CONCURRENCY`, `MAX_CALLS`).

Další možnosti:

- **CSV od Vodafonu/dodavatele:** nastavte proměnnou `SOURCE_URL` na adresu CSV (nebo ZIP) a automat přes ARES se vypne, používá se CSV. Ručně se dá seznam nahrát i v aplikaci (*Data a import*).
- **Vypnutí synchronizace:** proměnná `SYNC` = `off`.
- **Oznámení na mobil (volitelné):** v *Secrets* nastavte `NTFY_TOPIC` (náhodný řetězec), v mobilu nainstalujte aplikaci ntfy a přihlaste se k odběru. Případně `NOTIFY_WEBHOOK_URL` (např. Power Automate pro Teams).
- Zkouška lokálně (Node 20): `MODE=ares SCAN_ICO=12345678 GEOCODE=0 node scripts/sync.js`, nebo s CSV: `SOURCE_FILE=soubor.csv GEOCODE=0 node scripts/sync.js`.

Souřadnice nových míst se dohledávají přes Nominatim (max. 1 dotaz za sekundu) a ukládají do `state/geocache.json`. Městská část se určuje z textu „Praha 1/2“ nebo z PSČ. Stav automatu je v `state/ares.json`.

### Jak automat hledá co nejúčinněji

- **Nové firmy podle data vzniku, ne podle sídla.** Z ROS se každý den vezmou subjekty vzniklé za posledních 90 dní. Čím je firma mladší, tím častěji se kontroluje v ARES (do 14 dní každé 2 dny, do 45 dní každých 5 dní, potom po 10 dnech), protože provozovna se v rejstříku objeví se zpožděním.
- **Pomalý průchod sídel v P1/P2 podle oboru.** Nejdřív se procházejí firmy s hlavním oborem obchod, stravování a služby (CZ-NACE 47, 56, 96, 55, 82, 79), potom ostatní. Spolky, SVJ a podobné právní formy bez živnostenských provozoven se přeskakují (`FORMS`).
- **Zpomalení při odmítnutí.** ARES občas odpoví 403 při příliš rychlém sledu dotazů. Automat pak počká, zpomalí (výchozí rychlost 6 dotazů za sekundu, `ARES_RPS`) a znovu to zkusí.
- **Souřadnice z RUIAN** podle kódu adresního místa, který ARES u provozovny vrací. Mapa tak ukazuje všechna místa, ne jen ta nová.
- Provozovny se kontrolují v každém běhu jen u firem, které na řadě jsou. Průběh je v `state/ares.json`.

## 5. Jak se pozná změna nájemce

Místo se pozná podle normalizované adresy (bez diakritiky, „nám.“ = „náměstí“, popisné a orientační číslo sjednocené). Pak:

- nový IČP na adrese, kde nikdo nebyl → **nová provozovna**;
- stará provozovna zanikla a na stejné adrese vznikla nová s **jiným IČO** (ve stejném běhu, nebo do 90 dní) → **změna nájemce** (s názvem a IČO předchozího nájemce);
- nový IČP se **stejným IČO** na stejné adrese → nic (jen přečíslování);
- provozovna zanikla a nikdo na ni nenavázal → **zrušeno**.

Kód je v `site/diff.js` a pokrývají ho testy: `node tests/diff.test.js`.

Datum zjištění je den, kdy aplikace nebo synchronizace změnu poprvé uviděla, ne den, kdy změnu provedl úřad.

## 6. Struktura

```
site/                 to, co se zveřejní na webu
  index.html, style.css, app.js
  diff.js             sdílená logika (prohlížeč i synchronizace)
  sw.js, manifest.webmanifest, icon*.png/svg   offline režim a instalace
  data/data.json      data (zatím ukázková)
  vendor/             Leaflet (mapa) a SheetJS (Excel), bez CDN
scripts/sync.js       denní synchronizace
scripts/ares-scan.js  automat přes ARES (nové firmy, známé firmy, průchod sídel)
scripts/make-demo.js  generátor ukázkových dat
tests/diff.test.js    testy porovnání
.github/workflows/pages.yml   plán (každý den) a nasazení
```

Po úpravě souborů v `site/` zvyšte číslo verze v `site/sw.js` (`CACHE = 'radar-v2'`), jinak si zařízení mohou ještě chvíli držet starou verzi.

## 7. Záložka AI

Záložka **AI** umí chatovat nad daty, která právě vidíte (podle filtrů): shrnout nové nálezy, vybrat top leady, navrhnout trasy pro OZ nebo napsat oslovení. Zdroj odpovědí si přepnete:

- **Ollama (lokální):** model běží na vašem počítači. Povolte stránku v Ollamě: `setx OLLAMA_ORIGINS "https://queex1709.github.io"` (Windows) a Ollamu restartujte. Na mobilu `localhost` nefunguje.

AI dostane souhrn čísel a až 60 nejnovějších událostí jako text. Odpovědi je třeba kontrolovat.

## 7b. Notifikace a třídění

Gemini je vypnuté (podmínky Googlu pro EHP vyžadují placenou službu). Kategorie určují pravidla v `site/diff.js`; dříve uložené odhady v `site/data/ai-types.json` se dál používají.

V repozitáři: Settings → Secrets and variables → Actions. `NTFY_TOPIC` (tajný název tématu v aplikaci ntfy) zapne push notifikace o nových místech.

- Kanceláře se v aplikaci výchozím nastavením skrývají (karty SIM se tam nedistribuují). Přepínač **Jen prodejní místa** ukazuje místa, kam se karty dávají (večerky, potraviny, trafiky, suvenýry, směnárny, mobily a foto, zastavárny, a místa ze seznamu distribuce). Hotely, restaurace, služby a kanceláře skrývá. Obecné obchody s neznámým sortimentem jsou jen mezi změnami se štítkem „ověřit“. Pravidla: `salesKind` v `site/diff.js`. Operátoři (O2, T-Mobile, Vodafone) se nezobrazují vůbec.
- **Nově dohledáno:** zahájení je o víc než 75 dní starší než zjištění. Nepočítá se mezi nové provozovny a neposílá se v notifikaci.
- **Virtuální adresy:** na adrese s více než 20 místy a méně než 30 % konkrétních obchodů se služby a nezařazené záznamy schovají pod přepínačem Jen prodejní místa.
- Notifikace (`scripts/notify.js`) chodí po nočním běhu jen o nových místech, která ještě nebyla oznámena. Stav je v `state/notified.json`.
- Skóre leadů a štítek HORKÝ: čerstvost + typ provozu + AI. Místa s naší distribucí skóre nemají.

## 8. Poznámky

- Plánované úlohy GitHub Actions se mohou zpozdit. Pokud vím, ve veřejném repozitáři se po 60 dnech bez aktivity vypínají. Případně je znovu zapněte v záložce Actions.
- Verze akcí ve workflow (`checkout@v4`, `setup-node@v4`, `configure-pages@v5`, `upload-pages-artifact@v3`, `deploy-pages@v4`) jsou podle stavu, který znám. Pokud GitHub nějakou odmítne, zvyšte číslo verze.
- Mapové podklady jsou z OpenStreetMap (lehké použití v souladu s jejich pravidly). Pro větší provoz zvolte vlastní poskytovatele dlaždic.
- Zveřejněná data (`site/data/data.json`) jsou veřejná. Dejte pozor, aby v nich nebyly údaje, které zveřejnit nechcete (např. jména fyzických osob).
- Knihovny: Leaflet (BSD-2) a SheetJS Community Edition (Apache-2.0), licence jsou ve `site/vendor/`.

## Sdílený seznam distribuce (šifrovaný)

Repozitář i web jsou veřejné, proto je seznam míst s distribucí (od Kláry) na webu **jen zašifrovaný** (`site/data/distribution.enc.json`, AES-256-GCM, klíč z hesla přes PBKDF2). Prostý text se do repa nikdy neukládá (`.gitignore`). Heslo se zadá jednou v aplikaci (Data a import) a dešifruje se v prohlížeči. Heslo ani rozšifrovaný seznam se neukládají, v zařízení zůstane jen neexportovatelný klíč; po novém zašifrování seznamu se heslo zadá znovu.

Aktualizace seznamu: připravit JSON `{"source":"…","at":"RRRR-MM-DD","rows":[{"s":"Ulice číslo","n":"Název","o":"P1"}]}` mimo repo a spustit
`DIST_PASS="heslo" node scripts/encrypt-distribution.js soubor.json`, poté commit `distribution.enc.json`.

Pozor: starší verze souboru v historii gitu zůstaly veřejně dostupné. Pokud je obsah pro Vodafone důvěrný, je jediné spolehlivé řešení založit repozitář znovu.

## Sdílené stavy oslovení (Firebase, zdarma)

1. Firebase Console → Authentication: zapnout Email/Password, vytvořit účty (Users → Add user) a v Settings → User actions vypnout „Enable create (sign-up)“.
2. Firestore → Rules: vložit obsah `firestore.rules`, doplnit e-maily týmu, Publish.
3. V aplikaci: Data a import → Sdílené stavy.

Tarif Spark neumí zálohy. Jako zálohu si jednou týdně stáhněte Excel; historie změn je ve Firestore v kolekci `history`.
